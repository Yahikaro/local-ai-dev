# Создаёт ярлык «Local AI Dev» на рабочем столе. Запуск: правой кнопкой -> «Выполнить с помощью PowerShell».
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Local AI Dev.lnk'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = "$env:WINDIR\System32\wscript.exe"
$s.Arguments = '"' + (Join-Path $root 'launch.vbs') + '"'
$s.WorkingDirectory = $root
$s.Description = 'Local AI Dev'
$s.Save()
Write-Host "Ярлык создан: $lnk"
