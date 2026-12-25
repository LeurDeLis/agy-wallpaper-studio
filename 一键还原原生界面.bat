@echo off
cd /d "%~dp0"
set "PY=D:\HQYJ\FS_AISIMS\tools\Python\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" "%~dp0cli.py" restore
