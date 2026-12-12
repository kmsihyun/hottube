# 핫튜브 HotTube

세대별, 주제별로 지금 뜨는 유튜브 영상을 모아 보여주는 웹사이트예요.

## 구성
- `index.html`: 화면 전체 (빨강·흰색 디자인, 탭, 검색, 정렬, 영상 바로 재생)
- `config/tabs.json`: 탭별 영상 수집 기준. 채널이나 검색어를 바꾸려면 이 파일만 고치면 돼요.
- `scripts/fetch.mjs`: YouTube API로 영상을 모아 `data/` 폴더에 저장
- `.github/workflows/update.yml`: 6시간마다 자동으로 위 스크립트를 실행

## 처음 한 번 설정
1. **YouTube API 키 만들기**: https://console.cloud.google.com 에서 프로젝트 만들기 → "YouTube Data API v3" 사용 설정 → 사용자 인증 정보에서 API 키 만들기 (무료, 하루 10,000 단위)
2. **GitHub 저장소에 올리기**: 이 폴더 전체를 저장소에 올려요.
3. **키 등록**: 저장소 Settings → Secrets and variables → Actions → New repository secret, 이름 `YOUTUBE_API_KEY`, 값은 1번의 키
4. **첫 수집**: Actions 탭 → "영상 목록 업데이트" → Run workflow
5. **사이트 공개**: Settings → Pages → Deploy from a branch → main / root. 잠시 후 나오는 주소를 공유하면 돼요.

## 할당량
한 번 실행에 약 1,700 단위, 하루 4번이면 약 7,000 단위로 무료 한도(10,000) 안에 들어와요. 방문자가 많아져도 할당량은 늘지 않아요.

## 내 컴퓨터에서 미리 보기
`run.bat`을 더블클릭하면 API 키를 한 번 물어본 뒤, 영상을 모으고 브라우저에서 http://localhost:8080 을 열어줘요. (Node.js 필요)

직접 실행할 때는:
```
YOUTUBE_API_KEY=내키 node scripts/fetch.mjs
node scripts/serve.mjs
```
