# Detiene el servidor del chat y FreeLLMAPI arrancados por launch.ps1.
$NodeDir = Join-Path $HOME '.node22\node-v22.23.5-win-x64'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.ExecutablePath -like "$NodeDir*" -and ($_.CommandLine -match 'server\.mjs|dist[/\\]index\.js') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
