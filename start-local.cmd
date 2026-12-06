@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js 24，再双击此文件。
  echo https://nodejs.org/
  pause
  exit /b 1
)
echo 网站启动后，在浏览器打开 http://127.0.0.1:3000
echo 保持此窗口打开。按 Ctrl+C 可以停止。
node server.mjs
pause
