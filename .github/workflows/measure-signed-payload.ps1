param(
  [Parameter(Mandatory)][string]$Payload,
  [Parameter(Mandatory)][string]$ProofFolder,
  [Parameter(Mandatory)][string]$Digest,
  [Parameter(Mandatory)][string]$Tag
)
$ErrorActionPreference = 'Stop'
$data = Join-Path $ProofFolder 'isolated-user'
New-Item -ItemType Directory -Path $data | Out-Null
Set-Content -LiteralPath (Join-Path $data 'settings.json') -Value '{"language":"en","setup":"done","appearance":{"base":"sala"},"tutorialDone":true}' -Encoding ascii
$env:FABER_DATA_DIR = $data
Remove-Item Env:FABER_HIDDEN -ErrorAction SilentlyContinue
$app = Start-Process -FilePath (Join-Path $Payload 'faber.exe') -PassThru
$startup = Join-Path $data 'startup.log'
function Get-ProcessTree {
  $rows = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate, Name, CommandLine
  $tree = [System.Collections.Generic.List[object]]::new()
  $root = $rows | Where-Object ProcessId -eq $app.Id
  if (!$root) { throw 'The signed app exited before the idle sample' }
  $tree.Add($root)
  for ($i = 0; $i -lt $tree.Count; $i++) {
    $parent = $tree[$i]
    foreach ($child in $rows) {
      if ($child.ParentProcessId -eq $parent.ProcessId -and $child.CreationDate -ge $parent.CreationDate -and $child.ProcessId -ne $parent.ProcessId) {
        $tree.Add($child)
      }
    }
  }
  return $tree.ToArray()
}
try {
  $deadline = [DateTime]::UtcNow.AddSeconds(55)
  $painted = $false
  do {
    if ($app.HasExited) { throw 'The signed app exited before painting' }
    if (Test-Path -LiteralPath $startup) {
      $painted = Select-String -LiteralPath $startup -Pattern '\bshown\b.+by=paint\b' -Quiet
    }
    if (!$painted) { Start-Sleep -Milliseconds 500 }
  } until ($painted -or [DateTime]::UtcNow -ge $deadline)
  if (!$painted) { throw 'The release app did not record a real first paint in this Windows session' }
  $samples = foreach ($i in 1..3) {
    Start-Sleep -Seconds 5
    $tree = @(Get-ProcessTree)
    $renderer = @($tree | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -match '--type=renderer\b' })
    if (!$renderer) { throw 'The displayed app has no WebView2 renderer in its own process tree' }
    if ($tree | Where-Object { $_.Name -notin @('faber.exe', 'msedgewebview2.exe') }) { throw 'Unexpected child in the idle process tree' }
    $counters = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, WorkingSetPrivate |
      Where-Object { $_.IDProcess -in $tree.ProcessId })
    if (!$counters -or @($counters | Where-Object IDProcess -eq $app.Id).Count -ne 1 -or
      !($counters | Where-Object { $_.IDProcess -in $renderer.ProcessId -and $_.WorkingSetPrivate -gt 0 })) {
      throw 'The app and renderer private working sets were not both observed'
    }
    [math]::Round((($counters | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB), 1)
  }
  if (($samples | Measure-Object -Maximum).Maximum -gt 400) { throw "Idle memory exceeded 400 MB ($samples)" }
  [pscustomobject]@{ tag=$Tag; digest=$Digest; painted=$true; exactPayloadMemory=$true; idleMemoryMB=@($samples) } |
    ConvertTo-Json | Tee-Object -FilePath (Join-Path $ProofFolder 'signed-payload-memory.json')
} finally {
  if (Test-Path -LiteralPath $startup) { Copy-Item -LiteralPath $startup -Destination $ProofFolder }
  if (!$app.HasExited) { taskkill.exe /PID $app.Id /T /F | Out-Null }
}
