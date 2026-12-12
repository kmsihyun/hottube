@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js가 필요해요. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요. & pause & exit /b)
if not exist apikey.txt (
  set /p KEY=YouTube API 키를 붙여넣고 Enter: 
  call echo %%KEY%%> apikey.txt
)
set /p YOUTUBE_API_KEY=<apikey.txt
echo 영상을 모으는 중이에요. 1분 정도 걸려요...
node scripts\fetch.mjs
start "" http://localhost:8080
node scripts\serve.mjs
