Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$created = $false
$mx = New-Object System.Threading.Mutex($true, 'LocalAIDevTray', [ref]$created)
if (-not $created) { exit }
$base = 'http://127.0.0.1:7471'
$bmp = New-Object Drawing.Bitmap 32, 32
$g = [Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'
$g.Clear([Drawing.Color]::Transparent)
$path = New-Object Drawing.Drawing2D.GraphicsPath
$path.AddArc(1, 1, 12, 12, 180, 90); $path.AddArc(19, 1, 12, 12, 270, 90); $path.AddArc(19, 19, 12, 12, 0, 90); $path.AddArc(1, 19, 12, 12, 90, 90); $path.CloseFigure()
$g.FillPath((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(31, 33, 36))), $path)
$pen = New-Object Drawing.Pen ([Drawing.Color]::FromArgb(224, 169, 59)), 3
$pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
$g.DrawLines($pen, @((New-Object Drawing.Point 9, 10), (New-Object Drawing.Point 15, 16), (New-Object Drawing.Point 9, 22)))
$g.DrawLine($pen, 18, 22, 24, 22)
$ni = New-Object Windows.Forms.NotifyIcon
$ni.Icon = [Drawing.Icon]::FromHandle($bmp.GetHicon()); $ni.Text = 'Local AI Dev'; $ni.Visible = $true
$menu = New-Object Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Открыть окно'); $unload = $menu.Items.Add('Выгрузить модель'); $null = $menu.Items.Add('-'); $quit = $menu.Items.Add('Закрыть полностью')
$show = { Start-Process wscript.exe ('"' + $PSScriptRoot + '\launch.vbs"') }
$open.add_Click($show); $ni.add_DoubleClick($show)
$unload.add_Click({ try { Invoke-RestMethod "$base/api/models/unload" -Method Post | Out-Null; $ni.ShowBalloonTip(2000, 'Local AI Dev', 'Модель выгружена из памяти', 'Info') } catch { $ni.ShowBalloonTip(2000, 'Local AI Dev', 'Не удалось выгрузить модель', 'Warning') } })
$quit.add_Click({ try { Invoke-RestMethod "$base/api/models/unload" -Method Post | Out-Null } catch {}; try { Invoke-RestMethod "$base/api/quit" -Method Post | Out-Null } catch {}; $ni.Visible = $false; [Windows.Forms.Application]::Exit() })
$ni.ContextMenuStrip = $menu
[Windows.Forms.Application]::Run()
