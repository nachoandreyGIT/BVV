$ErrorActionPreference = "Stop"

$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $chrome)) {
    $chrome = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
}
if (-not (Test-Path $chrome)) {
    throw "No se encontró Chrome ni Edge para generar las capturas."
}

$mobileDir = Split-Path -Parent $PSScriptRoot
$htmlPath = Join-Path $mobileDir "emulador-capturas-playstore.html"
$htmlUri = ([System.Uri]$htmlPath).AbsoluteUri
$outDir = Join-Path $mobileDir "capturas-appstore\iphone-6.9"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$screens = @(
    @{ Id = 1; Name = "01_inicio_boton_sos.png" },
    @{ Id = 2; Name = "02_menu_navegacion.png" },
    @{ Id = 3; Name = "03_cuenta_regresiva_sos.png" },
    @{ Id = 4; Name = "04_ayuda_en_camino.png" },
    @{ Id = 5; Name = "05_centro_de_avisos.png" },
    @{ Id = 6; Name = "06_estado_de_socio.png" },
    @{ Id = 7; Name = "07_mi_perfil_y_sonidos.png" }
)

Add-Type -AssemblyName System.Drawing

$targetW = 1320
$targetH = 2868

foreach ($s in $screens) {
    $rawPath = Join-Path $outDir ("_raw_" + $s.Name)
    $finalPath = Join-Path $outDir $s.Name
    $url = "${htmlUri}?capture=1&platform=ios&screen=$($s.Id)&w=440&h=956&scale=1.5"

    $proc = Start-Process -FilePath $chrome -ArgumentList @(
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=2",
        "--window-size=660,1434",
        "--virtual-time-budget=2000",
        "--screenshot=$rawPath",
        $url
    ) -NoNewWindow -Wait -PassThru

    if ($proc.ExitCode -ne 0 -or -not (Test-Path $rawPath)) {
        throw "Error capturando pantalla $($s.Id)"
    }

    # Convertir a 24bpp RGB (sin canal alfa) y garantizar exactitud 1320x2868 px
    $src = [System.Drawing.Image]::FromFile($rawPath)
    $bmp = New-Object System.Drawing.Bitmap($targetW, $targetH, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($src, 0, 0, $targetW, $targetH)
    $g.Dispose()
    $srcW = $src.Width
    $srcH = $src.Height
    $src.Dispose()

    $bmp.Save($finalPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Remove-Item $rawPath -Force

    Write-Host "OK $($s.Name): raw=${srcW}x${srcH} -> final=${targetW}x${targetH} (24bppRgb)"
}
