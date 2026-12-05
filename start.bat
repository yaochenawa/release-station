@echo off
title 发布站 - 局域网视频站
cd /d "%~dp0"

rem ===== 端口设置（改这里即可；启动前会自动结束占用该端口的旧进程）=====
set PORT=8899

echo.
echo [1/2] 检查端口 %PORT% 是否被占用...
set "KILLED="
for /f "tokens=5" %%a in ('netstat -aon ^| findstr LISTENING ^| findstr /C:":%PORT% "') do (
    echo     发现占用进程 PID=%%a ，正在结束...
    taskkill /F /PID %%a >nul 2>&1
    set "KILLED=1"
)
if defined KILLED (
    echo     已释放端口 %PORT% ，等待 1 秒...
    ping -n 2 127.0.0.1 >nul
) else (
    echo     端口 %PORT% 空闲，无需处理
)

echo [2/2] 正在启动发布站（关闭本窗口即停止服务）...
echo.
node server.js --open
pause
