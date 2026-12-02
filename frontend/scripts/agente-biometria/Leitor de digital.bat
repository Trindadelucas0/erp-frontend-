@echo off
title ERP - Leitor de digital
chcp 65001 >nul
cd /d "%~dp0"

rem Programa do leitor de digital (Nitgen Hamster DX). Deixe esta janela aberta.
rem Para testar sem o leitor: "Leitor de digital.bat" --simulador
node agente-biometria.mjs %*
pause
