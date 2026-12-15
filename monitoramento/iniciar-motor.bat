@echo off
chcp 65001 >nul
title Monitoramento Inteligente - Motor de IA
cd /d "%~dp0"

rem 1) Python instalado? (procura o "py", o "python" e as pastas padrao do instalador)
set "PYEXE="
where py >nul 2>nul && set "PYEXE=py -3"
if not defined PYEXE if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PYEXE="%LOCALAPPDATA%\Programs\Python\Python312\python.exe""
if not defined PYEXE if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" set "PYEXE="%LOCALAPPDATA%\Programs\Python\Python311\python.exe""
if not defined PYEXE if exist "C:\Program Files\Python312\python.exe" set "PYEXE="C:\Program Files\Python312\python.exe""
if not defined PYEXE (
  where python >nul 2>nul && python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PYEXE=python"
)
if not defined PYEXE (
  echo Python nao encontrado.
  echo Instale com:  winget install -e --id Python.Python.3.12
  echo Depois FECHE e ABRA o VS Code ^(ou o terminal^) e rode este arquivo de novo.
  pause
  exit /b 1
)
echo Usando Python: %PYEXE%

rem 2) Ambiente isolado (na primeira vez e sempre que a lista de pacotes mudar)
if exist ".venv\instalado.ok" (
  fc /b requirements.txt ".venv\requisitos.txt" >nul 2>nul || del ".venv\instalado.ok"
)
if not exist ".venv\instalado.ok" (
  echo Preparando o motor ^(instalando pacotes, pode levar alguns minutos^)...
  if not exist ".venv\Scripts\python.exe" %PYEXE% -m venv .venv || goto erro
  ".venv\Scripts\python" -m pip install --upgrade pip >nul
  ".venv\Scripts\python" -m pip install -r requirements.txt || goto erro
  copy /y requirements.txt ".venv\requisitos.txt" >nul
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
