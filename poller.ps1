# Snapshot poller for the Conquerors of Wraeclast API.
# The API only exposes CURRENT state, so history exists only if you record it.
# Usage:  powershell -File .\poller.ps1                 # every 5 minutes, forever
#         powershell -File .\poller.ps1 -Once           # single snapshot (seeds data/)
#         powershell -File .\poller.ps1 -IntervalMinutes 15 -MaxPolls 96
# Outputs (in .\data\): latest.json, snapshots.jsonl, territory.json, events.json
param(
  [int]$IntervalMinutes = 5,
  [switch]$Once,
  [int]$MaxPolls = 0
)

$ErrorActionPreference = 'Stop'
$Upstream = 'https://web.poecdn.com/api/endgame-castles/Conquerors%20of%20Wraeclast'
$DataDir = Join-Path $PSScriptRoot 'data'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$Utf8 = New-Object Text.UTF8Encoding($false) # no BOM

# NOTE on PowerShell 5.1 array handling: returning arrays from functions and
# ConvertTo-Json -InputObject on single-element arrays both silently mangle
# data (unrolling / {value,Count} wrappers). So lists are kept as
# List[object] (returned with -NoEnumerate) and JSON arrays are written by
# serializing each element and joining manually.
function Read-JsonList($path) {
  $list = New-Object System.Collections.Generic.List[object]
  if (Test-Path $path) {
    try {
      $parsed = Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($null -ne $parsed) {
        # auto-repair files written by the old buggy writer: [{value:[...],Count:n}]
        if ($parsed -is [System.Array] -and $parsed.Count -eq 1 -and
            $null -ne $parsed[0].PSObject.Properties['value'] -and $parsed[0].value -is [System.Array]) {
          $parsed = $parsed[0].value
        }
        if ($parsed -is [System.Array]) { foreach ($i in $parsed) { $list.Add($i) } }
        else { $list.Add($parsed) }
      }
    } catch { Write-Warning "Could not parse $path, starting empty: $($_.Exception.Message)" }
  }
  Write-Output -NoEnumerate $list
}
function Write-JsonList($path, $list) {
  $parts = @()
  foreach ($item in $list) { $parts += (ConvertTo-Json -InputObject $item -Depth 10 -Compress) }
  [IO.File]::WriteAllText($path, "[`n" + ($parts -join ",`n") + "`n]`n", $Utf8)
}
function Write-JsonFile($path, $value) {
  [IO.File]::WriteAllText($path, (ConvertTo-Json -InputObject $value -Depth 10), $Utf8)
}
function Read-JsonFile($path, $default) {
  if (Test-Path $path) {
    try { $v = Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json; if ($null -ne $v) { return $v } } catch {}
  }
  return $default
}

$territoryList = Read-JsonList (Join-Path $DataDir 'territory.json')
$eventsList = Read-JsonList (Join-Path $DataDir 'events.json')

$polls = 0
while ($true) {
  $polls++
  try {
    $now = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $payload = Invoke-RestMethod -Uri $Upstream -TimeoutSec 30
    $castles = @($payload.data)

    # --- territory point ---
    $point = [ordered]@{ t = $now }
    foreach ($f in 'Ezomyte', 'Maraketh', 'Karui') {
      $point[$f] = @($castles | Where-Object faction -eq $f).Count
    }
    $point['commanders'] = [ordered]@{}
    foreach ($f in 'Ezomyte', 'Maraketh', 'Karui') {
      $point['commanders'][$f] = ($castles | Where-Object faction -eq $f | Measure-Object commanders -Sum).Sum
    }
    # skip duplicate point if nothing changed since last poll
    $last = if ($territoryList.Count) { $territoryList[$territoryList.Count - 1] } else { $null }
    $changed = -not $last -or $last.Ezomyte -ne $point.Ezomyte -or $last.Maraketh -ne $point.Maraketh -or $last.Karui -ne $point.Karui
    if ($changed) { $territoryList.Add([pscustomobject]$point) }

    # --- diff against previous snapshot -> events ---
    $prev = Read-JsonFile (Join-Path $DataDir 'latest.json') $null
    if ($prev -and $prev.data) {
      $prevByIndex = @{}
      foreach ($p in @($prev.data)) { $prevByIndex[[int]$p.index] = $p }
      foreach ($c in $castles) {
        $p = $prevByIndex[[int]$c.index]
        if (-not $p) {
          $eventsList.Add([pscustomobject]@{ detected_at = $now; index = $c.index; type = 'captured';
            from = $null; to = $c; captured = $c.captured })
        } elseif ($p.faction -ne $c.faction -or $p.account -ne $c.account -or $p.captured -ne $c.captured) {
          $eventsList.Add([pscustomobject]@{ detected_at = $now; index = $c.index; type = 'flip';
            from = $p; to = $c; captured = $c.captured })
        }
      }
    }

    # --- write outputs ---
    $latest = [pscustomobject]@{ data = $castles; meta = $payload.meta; polled_at = $now }
    Write-JsonFile (Join-Path $DataDir 'latest.json') $latest
    Write-JsonList (Join-Path $DataDir 'territory.json') $territoryList
    Write-JsonList (Join-Path $DataDir 'events.json') $eventsList
    $line = ([pscustomobject]@{ polled_at = $now; meta = $payload.meta; castles = $castles } |
      ConvertTo-Json -Depth 10 -Compress)
    [IO.File]::AppendAllText((Join-Path $DataDir 'snapshots.jsonl'), "$line`n", $Utf8)

    $counts = ($point.GetEnumerator() | Where-Object Key -in 'Ezomyte', 'Maraketh', 'Karui' |
      ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ' '
    Write-Host "[$now] poll #$polls  $counts  events_total=$($eventsList.Count)"
  } catch {
    Write-Warning "Poll failed: $($_.Exception.Message)"
  }

  if ($Once) { break }
  if ($MaxPolls -gt 0 -and $polls -ge $MaxPolls) { break }
  Start-Sleep -Seconds ($IntervalMinutes * 60)
}
