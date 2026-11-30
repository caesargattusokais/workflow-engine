@echo off
REM Start the OpenAI-compatible -> Ollama native proxy for qwen3:8b.
REM The app container reaches this via host.docker.internal:9999/v1.
REM Run this after Ollama is up, and keep the window open (or use a task scheduler).
cd /d "%~dp0"
echo Starting Ollama protocol proxy on http://127.0.0.1:9999/v1 ...
python -S ollama-proxy.py
pause
