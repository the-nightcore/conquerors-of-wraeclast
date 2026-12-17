# Tiny static server + API proxy for the Conquerors of Wraeclast war map.
# The PoE CDN sends no CORS headers, so the browser cannot call it directly;
# this server fetches it server-side and re-serves it at /api/castles.
# Usage:  powershell -File .\serve.ps1 [-Port 8000]
# Then open http://localhost:8000
param([int]$Port = 8000, [int]$CacheSeconds = 60)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
$Upstream = 'https://web.poecdn.com/api/endgame-castles/Conquerors%20of%20Wraeclast'

$Mime = @{
  '.html' = 'text/html; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
  '.png'  = 'image/png'; '.ico' = 'image/x-icon'
}

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
Write-Host "Serving $Root at http://localhost:$Port  (Ctrl+C to stop)"

$cacheJson = $null; $cacheAt = [DateTime]::MinValue

function Send-Bytes($stream, [int]$status, [string]$contentType, [byte[]]$body) {
  $statusText = switch ($status) { 200 { 'OK' } 404 { 'Not Found' } 502 { 'Bad Gateway' } default { 'Error' } }
  $head = "HTTP/1.1 $status $statusText`r`nContent-Type: $contentType`r`nContent-Length: $($body.Length)`r`nAccess-Control-Allow-Origin: *`r`nConnection: close`r`n`r`n"
  $headBytes = [Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($headBytes, 0, $headBytes.Length)
  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
  $stream.Flush()
}
function Send-Text($stream, [int]$status, [string]$contentType, [string]$text) {
  Send-Bytes $stream $status $contentType ([Text.Encoding]::UTF8.GetBytes($text))
}

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      # Browsers open spare/preconnect sockets that may never send a request;
      # without a timeout, ReadLine below would block the single-threaded loop forever.
      $stream.ReadTimeout = 3000
      $client.ReceiveTimeout = 3000
      $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::ASCII)
      $requestLine = $reader.ReadLine()
      if (-not $requestLine) { $client.Close(); continue }
      while ($true) { $line = $reader.ReadLine(); if (-not $line) { break } } # drain headers
      $parts = $requestLine -split ' '
      $path = ($parts[1] -split '\?')[0]
      Write-Host "$(Get-Date -Format HH:mm:ss) $($parts[0]) $path"

      if ($path -eq '/api/castles') {
        if (-not $cacheJson -or ((Get-Date) - $cacheAt).TotalSeconds -gt $CacheSeconds) {
          $payload = Invoke-RestMethod -Uri $Upstream -TimeoutSec 30
          $cacheJson = $payload | ConvertTo-Json -Depth 10 -Compress
          $cacheAt = Get-Date
        }
        Send-Text $stream 200 $Mime['.json'] $cacheJson
      } else {
        if ($path -eq '/') { $path = '/index.html' }
        $relative = $path.TrimStart('/')
        $full = [IO.Path]::GetFullPath((Join-Path $Root $relative))
        if (-not $full.StartsWith([IO.Path]::GetFullPath($Root)) -or -not (Test-Path $full -PathType Leaf)) {
          Send-Text $stream 404 'text/plain; charset=utf-8' 'Not found'
        } else {
          $ext = [IO.Path]::GetExtension($full).ToLower()
          $type = if ($Mime.ContainsKey($ext)) { $Mime[$ext] } else { 'application/octet-stream' }
          Send-Bytes $stream 200 $type ([IO.File]::ReadAllBytes($full))
        }
      }
    } catch {
      Write-Warning "Request failed: $($_.Exception.Message)"
      try { Send-Text $stream 502 'text/plain; charset=utf-8' "Upstream error: $($_.Exception.Message)" } catch {}
    } finally {
      try { $client.Close() } catch {}
    }
  }
} finally {
  $listener.Stop()
}
