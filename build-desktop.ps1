# Собирает нативное приложение app\LocalAIDev.exe (C# / WPF, .NET 10, без NuGet-пакетов).
# Ключ -Shortcut дополнительно создаёт/обновляет ярлык «Local AI Dev» на рабочем столе.
param([switch]$Shortcut)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$proj = Join-Path $root 'desktop\LocalAIDev.csproj'
$setupProj = Join-Path $root 'desktop-setup\LocalAIDevSetup.csproj'
$out = Join-Path $root 'app'

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
  Write-Host 'Не найден .NET SDK. Установите: winget install Microsoft.DotNet.SDK.10' -ForegroundColor Red
  exit 1
}
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_NOLOGO = '1'
dotnet build $proj -c Release -o $out --configfile (Join-Path $root 'desktop\NuGet.Config') --nologo -v q
if ($LASTEXITCODE -ne 0) { Write-Host 'Сборка приложения не удалась.' -ForegroundColor Red; exit $LASTEXITCODE }
Write-Host "Готово: $out\LocalAIDev.exe" -ForegroundColor Green

if (Test-Path $setupProj) {
  dotnet build $setupProj -c Release -o $out --configfile (Join-Path $root 'desktop\NuGet.Config') --nologo -v q
  if ($LASTEXITCODE -ne 0) { Write-Host 'Сборка установщика не удалась.' -ForegroundColor Red; exit $LASTEXITCODE }
  Write-Host "Готово: $out\LocalAIDevSetup.exe" -ForegroundColor Green
}

if ($Shortcut) { & (Join-Path $root 'install-shortcut.ps1') }
