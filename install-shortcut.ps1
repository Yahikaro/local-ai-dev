# Создаёт ярлык «Local AI Dev» на рабочем столе: запускает app\LocalAIDev.exe с фирменной иконкой.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $root 'app\LocalAIDev.exe'
$ico = Join-Path $root 'desktop\Assets\app.ico'
if (-not (Test-Path $exe)) {
  Write-Host 'Нет app\LocalAIDev.exe. Сначала выполните build-desktop.ps1' -ForegroundColor Red
  exit 1
}
$desk = [Environment]::GetFolderPath('Desktop')
if (-not $desk) { $desk = Join-Path $env:USERPROFILE 'Desktop' }
$lnk = Join-Path $desk 'Local AI Dev.lnk'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = $exe
$s.WorkingDirectory = $root
$s.IconLocation = "$ico,0"
$s.Description = 'Local AI Dev: локальный чат и автономная разработка на моделях Ollama'
$s.Save()
Write-Host "Ярлык создан: $lnk"
