$ErrorActionPreference = 'Stop'
$file = "$env:RUNNER_TEMP\Faber_2.0.0_x64-setup.exe"
Invoke-WebRequest -Uri 'https://github.com/startRED/faber/releases/download/v2.0.0/Faber_2.0.0_x64-setup.exe' -OutFile $file
if ((Get-FileHash $file -Algorithm SHA256).Hash -ne '5E80E47BDEA8E55F14F8CD7F5C8DDEA22D6A195D8970F9F406F0639FA1DC8142') { throw 'not the public 2.0.0' }
Start-Process -Wait -FilePath $file -ArgumentList "/S /D=$env:RUNNER_TEMP\feel\two"
# An elevated account's WebView2 takes its debugging port from the machine's policy alone.
reg.exe add 'HKLM\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments' /v faber.exe /d '--remote-debugging-port=9333 --remote-allow-origins=*' /f
# Neither app meets a release to download in the middle of a run.
Add-Content "$env:SystemRoot\System32\drivers\etc\hosts" "`r`n127.0.0.1 github.com`r`n127.0.0.1 api.github.com"
Set-DisplayResolution -Width 1920 -Height 1080 -Force
