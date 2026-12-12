param(
  [string]$OutPath = (Join-Path $PSScriptRoot '..\desktop\Assets\app.ico')
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

function Render-IconPng([int]$sz) {
  $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $pad = [Math]::Max(1.0, $sz * 0.055)
  $box = $sz - 2 * $pad
  $rad = $sz * 0.24

  # Основная графитовая плитка (#17181A) и внутренняя площадка (#1F2124)
  $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 23, 24, 26))
  $outerPath = New-RoundedPath $pad $pad $box $box $rad
  $g.FillPath($bgBrush, $outerPath)

  if ($sz -ge 32) {
    $inPad = $pad + [Math]::Max(1.5, $sz * 0.055)
    $inBox = $sz - 2 * $inPad
    $inRad = [Math]::Max(2.0, $rad - ($inPad - $pad) * 0.7)
    $inBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 31, 33, 36))
    $inPath = New-RoundedPath $inPad $inPad $inBox $inBox $inRad
    $g.FillPath($inBrush, $inPath)
    $inPath.Dispose(); $inBrush.Dispose()
  }

  $borderW = [Math]::Max(1.0, $sz * 0.045)
  $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 59, 63, 70), $borderW)
  $g.DrawPath($borderPen, $outerPath)

  # Янтарная стрелка терминала/кода ">" (#E0A93B)
  $stroke = [Math]::Max(1.8, $sz * 0.105)
  $amberPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 224, 169, 59), $stroke)
  $amberPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $amberPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $amberPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

  $p1 = New-Object System.Drawing.PointF(($sz * 0.28), ($sz * 0.33))
  $p2 = New-Object System.Drawing.PointF(($sz * 0.48), ($sz * 0.50))
  $p3 = New-Object System.Drawing.PointF(($sz * 0.28), ($sz * 0.67))
  $g.DrawLines($amberPen, [System.Drawing.PointF[]]@($p1, $p2, $p3))

  # Светлая черта курсора "_" (#E7E4DC)
  $ivoryPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 231, 228, 220), $stroke)
  $ivoryPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $ivoryPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($ivoryPen, [float]($sz * 0.54), [float]($sz * 0.67), [float]($sz * 0.73), [float]($sz * 0.67))

  # Индикатор активного локального ядра в правом верхнем углу (#92C383)
  if ($sz -ge 24) {
    $dotR = [Math]::Max(2.2, $sz * 0.095)
    $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 146, 195, 131))
    $g.FillEllipse($dotBrush, [float]($sz * 0.73 - $dotR * 0.5), [float]($sz * 0.27 - $dotR * 0.5), [float]$dotR, [float]$dotR)
    $dotBrush.Dispose()
  }

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bytes = $ms.ToArray()
  $ms.Dispose()
  $ivoryPen.Dispose(); $amberPen.Dispose(); $borderPen.Dispose(); $outerPath.Dispose(); $bgBrush.Dispose()
  $g.Dispose(); $bmp.Dispose()
  return ,$bytes
}

$sizes = @(16, 24, 32, 48, 64, 256)
$frames = New-Object 'System.Collections.Generic.List[byte[]]'
foreach ($s in $sizes) {
  $frames.Add([byte[]](Render-IconPng $s))
}

$dir = Split-Path -Parent $OutPath
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }

$fs = [System.IO.File]::Open($OutPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($fs)
# ICONDIR header: Reserved=0, Type=1 (ICO), Count=6
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$sizes.Count)

$offset = 6 + (16 * $sizes.Count)
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]
  $data = [byte[]]$frames[$i]
  $wByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
  $bw.Write($wByte)            # bWidth
  $bw.Write($wByte)            # bHeight
  $bw.Write([byte]0)           # bColorCount
  $bw.Write([byte]0)           # bReserved
  $bw.Write([uint16]1)         # wPlanes
  $bw.Write([uint16]32)        # wBitCount
  $bw.Write([uint32]$data.Length) # dwBytesInRes
  $bw.Write([uint32]$offset)   # dwImageOffset
  $offset += $data.Length
}
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $bw.Write([byte[]]$frames[$i])
}
$bw.Flush()
$bw.Dispose()
$fs.Dispose()
Write-Output ("ICON_CREATED: " + (Resolve-Path $OutPath).Path + " (" + (Get-Item $OutPath).Length + " bytes)")
