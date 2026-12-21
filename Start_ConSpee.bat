@echo off
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 (
 where python >nul 2>&1
 if errorlevel 1 (
  echo Please install Python 3, or open the published ConSpee link.
  pause
  exit /b 1
 )
 set "PYTHON=python"
) else (
 set "PYTHON=py -3"
)
echo ConSpee is starting on this computer. Keep this window open.
echo Press Ctrl+C to stop.
%PYTHON% -c "import http.server as h, functools, threading, webbrowser; server=h.ThreadingHTTPServer(('127.0.0.1',8181),functools.partial(h.SimpleHTTPRequestHandler,directory='dist')); url='http://127.0.0.1:'+str(server.server_port)+'/'; print(url); threading.Timer(.3, webbrowser.open,args=(url,)).start();server.serve_forever()"
if errorlevel 1 pause
