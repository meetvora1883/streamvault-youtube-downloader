@echo off
setlocal EnableExtensions
title StreamVault - Create Clean Source ZIP
cd /d "%~dp0"

set "OUT=%~dp0StreamVault-source.zip"
if exist "%OUT%" del /f /q "%OUT%"

echo ============================================================
echo  StreamVault - Creating clean source ZIP (no builds/deps)
echo ============================================================

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; " ^
  "$root = (Get-Location).Path; " ^
  "$stage = Join-Path $env:TEMP ('sv_zip_' + [guid]::NewGuid().ToString('N').Substring(0,8)); " ^
  "New-Item -ItemType Directory -Path $stage | Out-Null; " ^
  "try { " ^
  "  $excludeDirs = @('.venv','venv','node_modules','.git','.gradle','__pycache__','.pytest_cache','dist','backend-dist','build-tmp','build','www','capacitor-cordova-android-plugins'); " ^
  "  $excludeExts = @('.apk','.aab','.exe','.msi','.zip','.pyc','.pyo','.log'); " ^
  "  $files = Get-ChildItem -Path $root -Recurse -Force -File | Where-Object { " ^
  "    $rel = $_.FullName.Substring($root.Length + 1); " ^
  "    $parts = $rel -split '[\\/]'; " ^
  "    $skip = $false; " ^
  "    foreach ($p in $parts) { if ($excludeDirs -contains $p) { $skip = $true; break } } " ^
  "    if (-not $skip -and ($rel -like 'src\builds\android_apk\android\app\src\main\assets\public\*')) { $skip = $true } " ^
  "    if (-not $skip -and ($rel -eq 'src\builds\android_apk\android\local.properties')) { $skip = $true } " ^
  "    if (-not $skip -and ($excludeExts -contains $_.Extension.ToLower())) { $skip = $true } " ^
  "    -not $skip " ^
  "  }; " ^
  "  foreach ($f in $files) { " ^
  "    $rel = $f.FullName.Substring($root.Length + 1); " ^
  "    $dst = Join-Path $stage $rel; " ^
  "    $dir = Split-Path $dst -Parent; " ^
  "    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null } " ^
  "    Copy-Item -Path $f.FullName -Destination $dst -Force; " ^
  "  } " ^
  "  Compress-Archive -Path (Join-Path $stage '*') -DestinationPath '%OUT%' -CompressionLevel Optimal -Force; " ^
  "  $sizeMB = [math]::Round((Get-Item '%OUT%').Length / 1MB, 2); " ^
  "  Write-Host ('[OK] Created ' + '%OUT%' + ' (' + $files.Count + ' files, ' + $sizeMB + ' MB)'); " ^
  "} finally { Remove-Item -Path $stage -Recurse -Force -ErrorAction SilentlyContinue }"

if errorlevel 1 (
  echo [FAILED] Could not create ZIP file.
  pause & exit /b 1
)
echo.
pause
exit /b 0
