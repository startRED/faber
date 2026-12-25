# Notes each new process of Faber or of 2.0's browser as it comes, with the version of the program it runs.
param([string]$Out)
$seen = @{}
while ($true) {
  foreach ($p in Get-CimInstance Win32_Process -Filter "Name='faber.exe' OR Name='msedgewebview2.exe'") {
    if ($seen[$p.ProcessId]) { continue }
    $seen[$p.ProcessId] = $true
    $line = "$($p.CommandLine)"; if ($line.Length -gt 260) { $line = $line.Substring(0, 260) }
    if ($p.Name -eq 'faber.exe' -and $p.ExecutablePath -like '*\bin\*') { continue }
    $v = try { (Get-Item -LiteralPath $p.ExecutablePath).VersionInfo.ProductVersion } catch { 'gone' }
    if ($p.Name -eq 'msedgewebview2.exe' -and $line -like '*--type=*') { continue }
    Add-Content -LiteralPath $Out "$($p.CreationDate.ToString('HH:mm:ss.fff')) $($p.Name) $($p.ProcessId) of $($p.ParentProcessId) version=$v $line"
  }
  Start-Sleep -Milliseconds 100
}
