// 핫튜브 영상 수집 스크립트
// 사용법: YOUTUBE_API_KEY=키 node scripts/fetch.mjs
// config/tabs.json 기준으로 탭별 영상을 모아 data/<탭>.json 으로 저장합니다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEY = process.env.YOUTUBE_API_KEY;
if (!KEY) { console.error('YOUTUBE_API_KEY 환경변수가 없습니다.'); process.exit(1); }

const API = 'https://www.googleapis.com/youtube/v3/';
let units = 0;
const cost = { search: 100 };

async function yt(path, params) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries({ ...params, key: KEY })) if (v != null) url.searchParams.set(k, v);
  units += cost[path] || 1;
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status}: ${body?.error?.message || ''}`);
  return body;
}

const config = JSON.parse(await readFile(join(root, 'config/tabs.json'), 'utf8'));
const cachePath = join(root, 'data/channels.json');
let channelCache = {};
try { channelCache = JSON.parse(await readFile(cachePath, 'utf8')); } catch {}

const daysAgo = d => new Date(Date.now() - d * 864e5);
const kw = name => name ? new RegExp(config.keywords[name] || name, 'i') : null;

// 채널 핸들 → 업로드 재생목록 ID (한 번 찾으면 data/channels.json 에 저장)
async function resolveChannel(ch) {
  const id = ch.handle || ch.name;
  if (channelCache[id]) return channelCache[id];
  let item;
  if (ch.handle) {
    const r = await yt('channels', { part: 'snippet,contentDetails', forHandle: ch.handle });
    item = r.items?.[0];
  }
  if (!item) {
    const s = await yt('search', { part: 'snippet', type: 'channel', q: ch.name, maxResults: 1 });
    const cid = s.items?.[0]?.snippet?.channelId;
    if (cid) item = (await yt('channels', { part: 'snippet,contentDetails', id: cid })).items?.[0];
  }
  if (!item) { console.warn(`  ! 채널을 찾지 못함: ${ch.name}`); return null; }
  const info = { id: item.id, title: item.snippet.title, uploads: item.contentDetails.relatedPlaylists.uploads };
  channelCache[id] = info;
  return info;
}

// 영상 상세(조회수, 길이 등) 50개씩 가져오기
const detailCache = new Map();
async function details(ids) {
  const need = [...new Set(ids)].filter(id => !detailCache.has(id));
  for (let i = 0; i < need.length; i += 50) {
    const r = await yt('videos', { part: 'snippet,statistics,contentDetails', id: need.slice(i, i + 50).join(','), maxResults: 50 });
    for (const v of r.items || []) detailCache.set(v.id, slim(v));
  }
  return ids.map(id => detailCache.get(id)).filter(Boolean);
}

function slim(v) {
  const t = v.snippet.thumbnails || {};
  return {
    id: v.id,
    title: v.snippet.title,
    channel: v.snippet.channelTitle,
    channelId: v.snippet.channelId,
    published: v.snippet.publishedAt,
    thumb: (t.medium || t.high || t.default || {}).url || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    views: Number(v.statistics?.viewCount || 0),
    likes: Number(v.statistics?.likeCount || 0),
    duration: v.contentDetails?.duration || '',
    cat: v.snippet.categoryId,
    lang: v.snippet.defaultAudioLanguage || v.snippet.defaultLanguage || undefined,
    live: v.snippet.liveBroadcastContent !== 'none' ? v.snippet.liveBroadcastContent : undefined
  };
}

const chartCache = new Map();
async function chart(src) {
  const k = `${src.region}:${src.category || ''}`;
  if (!chartCache.has(k)) {
    const r = await yt('videos', {
      part: 'snippet,statistics,contentDetails', chart: 'mostPopular',
      regionCode: src.region, videoCategoryId: src.category, maxResults: 50
    });
    chartCache.set(k, (r.items || []).map(slim));
  }
  return chartCache.get(k).slice(0, src.max || 25).map((v, i) => ({ ...v, rank: i + 1, region: src.region }));
}

async function search(src) {
  const r = await yt('search', {
    part: 'id', type: 'video', q: src.q, regionCode: src.region || 'KR', relevanceLanguage: src.lang || 'ko',
    order: src.order || 'viewCount', publishedAfter: daysAgo(src.days || 7).toISOString(),
    maxResults: 50, safeSearch: 'moderate', videoDuration: src.short ? 'short' : src.duration
  });
  const list = await details((r.items || []).map(i => i.id.videoId));
  if (!src.q) console.log(`  [넓은 검색 ${src.days}일 ${src.duration || ''}] ${list.length}개: ` + list.slice(0, 15).map(v => `${v.title.slice(0, 20)}(${Math.round(v.views / 1e4)}만)`).join(' / '));
  return list;
}

const uploadsCache = new Map();
async function channels(src) {
  const list = config.channelGroups[src.group] || [];
  const inc = kw(src.include), exc = kw(src.exclude);
  const since = daysAgo(src.days || 7);
  const per = src.perChannel || src.max || 5;
  const out = [];
  for (const ch of list) {
    try {
      const info = await resolveChannel(ch);
      if (!info) continue;
      if (!uploadsCache.has(info.uploads)) {
        const r = await yt('playlistItems', { part: 'contentDetails', playlistId: info.uploads, maxResults: 50 });
        uploadsCache.set(info.uploads, (r.items || []).map(i => i.contentDetails.videoId));
      }
      const vids = await details(uploadsCache.get(info.uploads));
      const picked = vids
        .filter(v => new Date(v.published) >= since)
        .filter(v => !inc || inc.test(v.title))
        .filter(v => !exc || !exc.test(v.title))
        .sort((a, b) => b.views - a.views)
        .slice(0, per)
        .map(v => ({ ...v, source: info.title }));
      out.push(picked);
    } catch (e) { console.warn(`  ! ${ch.name}: ${e.message}`); }
  }
  // 채널별로 번갈아 섞어서 한 언론사에 쏠리지 않게
  const mixed = [];
  for (let i = 0; out.some(l => l[i]); i++) for (const l of out) if (l[i]) mixed.push(l[i]);
  return mixed;
}

// ── 한국 영상 판별 ──────────────────────────────
// 제목에 한글이 있거나, 영상 언어가 한국어이거나, 채널 국가가 한국이면 한국 영상으로 봐요.
const channelCountry = new Map();
const channelSubs = new Map();
async function loadCountries(ids) {
  const need = [...new Set(ids)].filter(id => id && !channelCountry.has(id));
  for (let i = 0; i < need.length; i += 50) {
    const r = await yt('channels', { part: 'snippet,statistics', id: need.slice(i, i + 50).join(','), maxResults: 50 });
    for (const c of r.items || []) {
      channelCountry.set(c.id, c.snippet.country || '');
      if (!c.statistics?.hiddenSubscriberCount) channelSubs.set(c.id, Number(c.statistics?.subscriberCount || 0));
    }
    for (const id of need.slice(i, i + 50)) if (!channelCountry.has(id)) channelCountry.set(id, '');
  }
}
const isKorean = v => /[가-힣]/.test(v.title) || /^ko/i.test(v.lang || '') || channelCountry.get(v.channelId) === 'KR';

// ── 쇼츠 판별 ──────────────────────────────────
// 3분 이하 영상은 youtube.com/shorts/ID 주소가 열리는지(200) 확인해요. 일반 영상은 다른 주소로 넘어가요.
const secs = iso => { const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || ''); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0; };
const shortCache = new Map();
async function isShort(v) {
  if (shortCache.has(v.id)) return shortCache.get(v.id);
  let res = false;
  const len = secs(v.duration);
  if (/#shorts?\b/i.test(v.title)) res = true;
  else if (len > 0 && len <= 180) {
    try {
      const r = await fetch(`https://www.youtube.com/shorts/${v.id}`, { method: 'HEAD', redirect: 'manual' });
      res = r.status === 200;
    } catch { res = len <= 60; }
  }
  shortCache.set(v.id, res);
  return res;
}
async function markShorts(list) {
  for (let i = 0; i < list.length; i += 16) await Promise.all(list.slice(i, i + 16).map(async v => { v.short = await isShort(v); }));
}

// ── 음악 플레이리스트 판별 ──────────────────────
// 제목에 플레이리스트·노래 모음 같은 말이 있거나, 음악 카테고리의 20분 넘는 노래 모음이에요. 뉴스 영상은 빼요.
const PLAYLIST_RE = /playlist|플레이리스트|(^|[\s\[(【|'"])플리($|[\s\])】|'",.!])|노래\s?모음|명곡\s?모음|연속\s?(재생|듣기)|광고\s?없는|카페\s?음악|매장\s?음악|공부할\s?때|\d+\s?(시간|hours?)[^|]{0,20}(음악|노래|music|songs?|bgm)|(음악|노래|music|songs?|bgm)[^|]{0,20}\d+\s?(시간|hours?)|\bbgm\s?모음|lofi|lo-fi|work\s?music|study\s?music/i;
const MUSIC_WORD_RE = /mix|모음|music|노래|songs?|ost|bgm|연속|full\s?album|앨범/i;
const isPlaylist = v => v.cat !== '25' && !/뉴스|news/i.test(v.title) &&
  (PLAYLIST_RE.test(v.title) || (v.cat === '10' && secs(v.duration) >= 1200 && MUSIC_WORD_RE.test(v.title)));

const results = {};
const shortsPool = new Map();
const playlistPool = new Map();
const allPool = new Map();
// 빨리 뜨는 정도: 올라온 뒤 지난 시간으로 조회수를 나눠요. 어제 50만회 영상이 2주 전 200만회 영상보다 앞서요.
const trend = v => (v.views || 0) / Math.pow((Date.now() - new Date(v.published)) / 36e5 + 2, 0.85);
async function buildTab(tab) {
  if (results[tab.id]) return results[tab.id];
  let all = [];
  for (const src of tab.sources || []) {
    try {
      if (src.type === 'chart') all.push(...await chart(src));
      else if (src.type === 'search') all.push(...await search(src));
      else if (src.type === 'channels') all.push(...await channels(src));
      else if (src.type === 'pool') all.push(...(tab.playlist ? playlistPool : shortsPool).values());
      else if (src.type === 'all') { const since = daysAgo(src.days || 7); all.push(...[...allPool.values()].filter(v => new Date(v.published) >= since)); }
    } catch (e) { console.warn(`  ! [${tab.id}] ${src.type} 실패: ${e.message}`); }
  }
  const seen = new Set();
  all = all.filter(v => !seen.has(v.id) && seen.add(v.id)).map(v => ({ ...v }));
  await loadCountries(all.map(v => v.channelId));
  await markShorts(all);
  const korea = tab.korea !== false;
  for (const v of all) {
    v.playlist = !v.short && isPlaylist(v);
    if (v.short && isKorean(v)) shortsPool.set(v.id, v);
    if (v.playlist) playlistPool.set(v.id, v);
    if (!v.short && !v.playlist && isKorean(v)) allPool.set(v.id, v);
  }
  // 광고로 돌린 영상(조회수만 높고 좋아요가 거의 없음)은 빼요.
  all = all.filter(v => !(v.views > 2e5 && v.likes / v.views < 0.0015));
  const maxSec = (tab.maxMinutes || 90) * 60;
  if (!tab.longOk && !tab.shorts) all = all.filter(v => v.live || secs(v.duration) <= maxSec);
  all = all.filter(v => (tab.shorts ? v.short : !v.short) && (tab.playlist ? v.playlist : !v.playlist) && (tab.playlist || !korea || isKorean(v)));
  if (tab.sort === 'views') all.sort((a, b) => b.views - a.views);
  if (tab.sort === 'trend' || (tab.sort === 'rank' && korea)) all.sort((a, b) => trend(b) - trend(a));
  all = all.slice(0, tab.limit || 50);
  if (tab.sort === 'rank') {
    const n = {};
    for (const v of all) { const k = korea ? "kr" : v.region; v.rank = n[k] = (n[k] || 0) + 1; }
  }
  for (const v of all) { if (channelSubs.has(v.channelId)) v.subs = channelSubs.get(v.channelId); delete v.short; delete v.playlist; delete v.lang; delete v.source; delete v.cat; }
  results[tab.id] = all;
  return all;
}

await mkdir(join(root, 'data'), { recursive: true });
const updated = new Date().toISOString();
const summary = [];
// 다른 탭 결과를 모아 쓰는 탭(pool, all)은 마지막에 만들어요.
const usesPool = t => (t.sources || []).some(s => s.type === 'pool' || s.type === 'all');
for (const tab of [...config.tabs.filter(t => !usesPool(t)), ...config.tabs.filter(usesPool)]) {
  if (!tab.sources) continue;
  const videos = await buildTab(tab);
  const file = join(root, `data/${tab.id}.json`);
  // 할당량 초과 같은 오류로 영상이 거의 안 모이면 이전 목록을 그대로 둬요.
  let old = [];
  try { old = JSON.parse(await readFile(file, 'utf8')).videos || []; } catch {}
  if (videos.length < 5 && old.length > videos.length) {
    console.warn(`  ! ${tab.label}: 새로 모은 영상이 ${videos.length}개라 이전 목록(${old.length}개)을 유지해요.`);
    summary.push({ id: tab.id, count: old.length, kept: true });
    continue;
  }
  await writeFile(file, JSON.stringify({ id: tab.id, updated, videos }));
  summary.push({ id: tab.id, count: videos.length });
  console.log(`✓ ${tab.label}: ${videos.length}개`);
}
// ── 댓글: 탭별 TOP 10 영상만, 영상당 인기 댓글 20개 (영상 1개당 1 단위, 하루 지난 것만 새로 받기) ──
const commentsPath = join(root, 'data/comments.json');
let comments = {};
try { comments = JSON.parse(await readFile(commentsPath, 'utf8')); } catch {}
const wanted = new Set();
for (const tab of config.tabs) for (const v of (results[tab.id] || []).slice(0, 10)) wanted.add(v.id);
const fresh = {};
for (const id of wanted) {
  const old = comments[id];
  if (old && Date.now() - new Date(old.at) < 864e5) { fresh[id] = old; continue; }
  try {
    const r = await yt('commentThreads', { part: 'snippet', videoId: id, order: 'relevance', maxResults: 20, textFormat: 'plainText' });
    fresh[id] = { at: new Date().toISOString(), list: (r.items || []).map(c => {
      const t = c.snippet.topLevelComment.snippet;
      return { a: t.authorDisplayName, t: (t.textOriginal || '').slice(0, 500), l: t.likeCount || 0, d: t.publishedAt, r: c.snippet.totalReplyCount || 0 };
    }) };
  } catch (e) { if (old) fresh[id] = old; else fresh[id] = { at: new Date().toISOString(), list: [], off: /disabled/i.test(e.message) }; }
}
await writeFile(commentsPath, JSON.stringify(fresh));
console.log(`댓글: 영상 ${Object.keys(fresh).length}개`);
await writeFile(cachePath, JSON.stringify(channelCache, null, 1));
await writeFile(join(root, 'data/meta.json'), JSON.stringify({ updated, tabs: summary, quotaUnits: units }, null, 1));
console.log(`완료. 이번 실행에 쓴 API 할당량: 약 ${units} / 하루 10,000`);
