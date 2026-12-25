@echo off
cd /d "%~dp0"
set "PYW=D:\HQYJ\FS_AISIMS\tools\Python\pythonw.exe"
if not exist "%PYW%" set "PYW=pythonw"
start "" "%PYW%" "%~dp0plugin_studio.pyw"
