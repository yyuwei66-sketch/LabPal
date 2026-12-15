@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title LabPal - local server
echo LabPal  /  Gemini Live
echo.
where.exe node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js is required to start LabPal.
  pause
  exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$name = 'GEMINI_API_KEY';" ^
  "if ([Environment]::GetEnvironmentVariable($name, 'User') -or $env:GEMINI_API_KEY) { exit 0 };" ^
  "Write-Host 'First setup. Paste your Gemini API key here and press Enter.';" ^
  "Write-Host 'This will save GEMINI_API_KEY for your Windows user. Other apps running as you can read it.';" ^
  "Write-Host 'Leave blank to skip setup.';" ^
  "$secret = Read-Host 'Gemini API key' -AsSecureString;" ^
  "try {" ^
  "  if ($secret.Length -eq 0) { exit 0 };" ^
  "  $value = [Net.NetworkCredential]::new('', $secret).Password.Trim();" ^
  "  if (!$value -or $value -match '\s' -or $value.StartsWith('sk-or-')) { throw 'Invalid input' };" ^
  "  [Environment]::SetEnvironmentVariable($name, $value, 'User');" ^
  "  if ([Environment]::GetEnvironmentVariable($name, 'User') -cne $value) { throw 'Save failed' };" ^
  "  Write-Host 'Saved GEMINI_API_KEY for your Windows user.';" ^
  "} catch { Write-Host 'Could not save the key. Check the key and try again.'; exit 1 } finally { $value = $null; $secret.Dispose() }"
if errorlevel 1 (
  pause
  exit /b 1
)
echo Keep this window open while using LabPal. Press Ctrl+C to stop.
node.exe server.cjs --open
if errorlevel 1 pause
