@echo off
title PrintHub Starter
rem Run this from the project root (the folder that contains backend and frontend).
set ROOT=%~dp0

echo Starting Django API on http://localhost:8000 ...
start "PrintHub Backend" cmd /k "cd /d "%ROOT%backend" && (if exist venv\Scripts\activate call venv\Scripts\activate) && python manage.py runserver"

echo Starting React dev server on http://localhost:5173 ...
start "PrintHub Frontend" cmd /k "cd /d "%ROOT%frontend" && npm install && npm run dev"

echo Open http://localhost:5173 once both windows finish starting.
timeout /t 5
