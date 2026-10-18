@echo off
chcp 65001 > nul
title BandMixer Mk2
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch.ps1"
