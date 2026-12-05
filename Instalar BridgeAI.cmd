@echo off
rem Instala BridgeAI y todo lo que necesita (Node.js, FreeLLMAPI, accesos directos).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
