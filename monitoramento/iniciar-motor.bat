@echo off
chcp 65001 >nul
title Monitoramento Inteligente - Motor de IA
cd /d "%~dp0"

rem 1) Python instalado?
where py >nul 2>nul
if errorlevel 1 (
  echo Python nao encontrado. Instale o Python 3.11 ou 3.12 em https://www.python.org/downloads/
  echo Marque a opcao "Add python.exe to PATH" na instalacao e rode este arquivo de novo.
  pause
  exit /b 1
)

rem 2) Ambiente isolado (so na primeira vez)
if not exist ".venv\instalado.ok" (
  echo Preparando o motor ^(so na primeira vez, pode levar alguns minutos^)...
  if not exist ".venv\Scripts\python.exe" py -3 -m venv .venv || goto erro
  ".venv\Scripts\python" -m pip install --upgrade pip >nul
  ".venv\Scripts\python" -m pip install -r requirements.txt || goto erro
  echo ok> ".venv\instalado.ok"
)

rem 3) Modelos de IA
".venv\Scripts\python" baixar_modelo.py || goto erro

rem 4) Senha do modulo (so na primeira vez)
if not exist "dados\seguranca.json" (
  echo.
  echo Primeira execucao: defina a senha do Monitoramento Inteligente.
  ".venv\Scripts\python" definir_senha.py || goto erro
)

rem 5) Sobe o motor
echo.
".venv\Scripts\python" iniciar_motor.py
pause
exit /b 0

:erro
echo.
echo Algo deu errado. Copie a mensagem acima e mande pro suporte.
pause
exit /b 1
