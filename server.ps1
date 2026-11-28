# Server lokal sederhana untuk menguji kaliwarunet TV.
# Dibuka lewat jalankan.bat agar fetch('playlist.m3u') tidak diblokir browser.

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$prefix = 'http://localhost:8080/'

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)
$listener.Start()

Write-Host ""
Write-Host "  kaliwarunet TV - server lokal"
Write-Host "  Buka: $prefix"
Write-Host "  Tekan CTRL+C untuk berhenti"
Write-Host ""

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $response = $context.Response

        try {
            $relative = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath.TrimStart('/'))
            if ([string]::IsNullOrWhiteSpace($relative)) { $relative = 'index.html' }

            $path = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $relative.Replace('/', '\')))

            if (-not $path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
                $response.StatusCode = 403
                continue
            }
            if (-not (Test-Path $path -PathType Leaf)) {
                $response.StatusCode = 404
                continue
            }

            $ext = [IO.Path]::GetExtension($path).ToLowerInvariant()
            $mime = switch ($ext) {
                '.html' { 'text/html; charset=utf-8' }
                '.js'   { 'application/javascript; charset=utf-8' }
                '.css'  { 'text/css; charset=utf-8' }
                '.m3u'  { 'application/vnd.apple.mpegurl; charset=utf-8' }
                '.json' { 'application/json; charset=utf-8' }
                '.png'  { 'image/png' }
                '.svg'  { 'image/svg+xml' }
                default { 'application/octet-stream' }
            }

            $response.ContentType = $mime
            $response.Headers.Add('Cache-Control', 'no-store')
            $response.Headers.Add('Access-Control-Allow-Origin', '*')

            $bytes = [IO.File]::ReadAllBytes($path)
            $response.ContentLength64 = $bytes.Length
            $response.OutputStream.Write($bytes, 0, $bytes.Length)
        }
        catch {
            $response.StatusCode = 500
        }
        finally {
            $response.Close()
        }
    }
}
finally {
    $listener.Stop()
    $listener.Close()
}
