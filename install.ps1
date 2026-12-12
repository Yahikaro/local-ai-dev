# Установщик Local AI Dev для Windows 10/11.
# Ставит обязательное (Node.js, Ollama), по желанию дополнительное (Git, модели), создаёт ярлык.
# Запуск: двойной клик по Install.cmd. Ключи: -Yes (отвечать "да" на все вопросы), -DryRun (только показать, что будет сделано).
param([switch]$Yes, [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }
function Ask($q, $def = $true) {
  if ($Yes) { return $true }
  $s = if ($def) { 'Д/н' } else { 'д/Н' }
  $a = Read-Host "$q [$s]"
  if (-not $a) { return $def }
  return $a -match '^(д|да|y|yes)$'
}
function Have($cmd) { return [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function RefreshPath { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function WingetInstall($id, $name) {
  if (-not (Have winget)) { Say "Не найден winget. Установите $name вручную, затем запустите установщик снова." Yellow; return $false }
  Say "Устанавливаю $name (winget)..." Cyan
  if ($DryRun) { Say "  [проба] winget install -e --id $id" DarkGray; return $true }
  winget install -e --id $id --accept-source-agreements --accept-package-agreements --silent | Out-Host
  RefreshPath
  return $true
}
function NodeOk {
  if (-not (Have node)) { return $false }
  $v = (node -v).TrimStart('v').Split('.')
  return ([int]$v[0] -gt 22) -or ([int]$v[0] -eq 22 -and [int]$v[1] -ge 13)
}

Say '=== Local AI Dev: установка ===' Green
Say 'Всё бесплатное, регистрации и карты не нужны. Внешних библиотек у самого приложения нет.'

# --- обязательное ---
Say "`n1. Обязательные компоненты" Green
if (NodeOk) { Say "Node.js: есть ($(node -v))" } else { WingetInstall 'OpenJS.NodeJS.LTS' 'Node.js LTS' | Out-Null; if (-not $DryRun -and -not (NodeOk)) { Say 'Node.js 22.13+ не найден. Перезапустите установщик после установки или поставьте с nodejs.org.' Red; exit 1 } }
if (Have ollama) { Say 'Ollama: есть' } else { WingetInstall 'Ollama.Ollama' 'Ollama' | Out-Null }

# --- необязательное ---
Say "`n2. Необязательные компоненты" Green
if (-not (Have git)) {
  if (Ask 'Установить Git? Нужен режиму "Код": контрольные точки перед заданиями и откат изменений.') { WingetInstall 'Git.Git' 'Git' | Out-Null }
} else { Say 'Git: есть' }

if (Ask 'Включить ускорение Ollama (flash attention и сжатый кэш контекста)? Меньше памяти на длинный контекст.') {
  if (-not $DryRun) { [Environment]::SetEnvironmentVariable('OLLAMA_FLASH_ATTENTION', '1', 'User'); [Environment]::SetEnvironmentVariable('OLLAMA_KV_CACHE_TYPE', 'q8_0', 'User') }
  Say 'Переменные заданы (вступят в силу после перезапуска Ollama).'
}

# --- модели ---
Say "`n3. Модели" Green
$vram = 0
if (Have nvidia-smi) { try { $vram = [math]::Round([double]((nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | Select-Object -First 1).Trim()) / 1024, 1) } catch {} }
$pick = if ($vram -ge 14) { 'qwen3:14b' } elseif ($vram -ge 6) { 'qwen3:8b' } else { 'qwen3:4b' }
Say ($(if ($vram) { "Видеокарта: $vram ГБ видеопамяти." } else { 'NVIDIA-видеокарта не найдена, модель будет работать на процессоре.' }))
if (Have ollama) {
  if (-not $DryRun) {
    try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 3 | Out-Null } catch { Say 'Запускаю Ollama...'; Start-Process ollama -ArgumentList 'serve' -WindowStyle Hidden; Start-Sleep 4 }
  }
  $have = ''
  if (-not $DryRun) { try { $have = (ollama list) -join ' ' } catch {} }
  if ($have -notmatch [regex]::Escape($pick.Split(':')[0])) {
    if (Ask "Скачать модель $pick для чата и кода? Подходит вашему железу, загрузка несколько ГБ.") { Say "Скачиваю $pick..." Cyan; if (-not $DryRun) { ollama pull $pick } else { Say "  [проба] ollama pull $pick" DarkGray } }
  } else { Say 'Модель из семейства qwen3 уже установлена.' }
  if ($have -notmatch 'nomic-embed-text') {
    if (Ask 'Скачать nomic-embed-text (небольшая, 0.3 ГБ)? Нужна базам знаний для поиска по смыслу.' $false) { if (-not $DryRun) { ollama pull nomic-embed-text } else { Say '  [проба] ollama pull nomic-embed-text' DarkGray } }
  }
}

# --- нативное приложение и ярлык ---
Say "`n4. Приложение и ярлык" Green
if (-not (Test-Path (Join-Path $root 'app\LocalAIDev.exe'))) {
  if (-not (Have dotnet)) { WingetInstall 'Microsoft.DotNet.SDK.10' '.NET SDK 10 (для сборки окна приложения)' | Out-Null }
  if (-not $DryRun) { & (Join-Path $root 'build-desktop.ps1') } else { Say '  [проба] сборка app\LocalAIDev.exe' DarkGray }
} else { Say 'Приложение уже собрано: app\LocalAIDev.exe' }
if (-not $DryRun) { & (Join-Path $root 'install-shortcut.ps1') } else { Say '  [проба] ярлык на рабочем столе' DarkGray }

Say "`nГотово. Запустите ярлык «Local AI Dev». Подбор модели и контекста под ваше железо: Настройки → Модели и железо." Green
if (-not $DryRun -and (Ask 'Запустить приложение сейчас?')) { Start-Process wscript.exe ('"' + (Join-Path $root 'launch.vbs') + '"') }
# tray.ps1 больше не нужен: значок в трее теперь встроен в LocalAIDev.exe
