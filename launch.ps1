# Abre BridgeAI: arranca FreeLLMAPI y el servidor del chat si hace falta,
# y muestra el chat en una ventana propia (modo app de Edge o Chrome).
$ErrorActionPreference = 'Stop'

$Here      = Split-Path -Parent $PSCommandPath
# Node 22 portátil: la versión más reciente que haya en %USERPROFILE%\.node22 (la pone install.ps1).
$NodeRoot  = Join-Path $HOME '.node22'
$NodeDir   = Get-ChildItem -LiteralPath $NodeRoot -Directory -Filter 'node-v22.*-win-*' -ErrorAction SilentlyContinue |
    Sort-Object { [Version](($_.Name -replace '^node-v', '') -replace '-win-.*$', '') } -Descending |
    Select-Object -First 1 -ExpandProperty FullName
$Node      = if ($NodeDir) { Join-Path $NodeDir 'node.exe' } else { '' }
$ApiDir    = Join-Path $HOME 'freellmapi\server'
$LogDir    = Join-Path $Here 'logs'
$ChatUrl   = 'http://127.0.0.1:3010'
New-Item -ItemType Directory -Force $LogDir | Out-Null

function Test-Url([string]$Url) {
    try { Invoke-WebRequest $Url -UseBasicParsing -TimeoutSec 2 | Out-Null; return $true }
    catch { return [bool]$_.Exception.Response }   # 401/404 también significa "responde"
}

function Wait-Url([string]$Url, [int]$Seconds) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Url $Url) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Show-Error([string]$Text) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show($Text, 'BridgeAI', 'OK', 'Error') | Out-Null
    exit 1
}

if (-not $Node -or -not (Test-Path $Node)) { Show-Error "No encuentro Node 22 en $NodeRoot. Ejecuta el instalador (Instalar BridgeAI.cmd)." }

# 1. FreeLLMAPI (puerto 3001)
if (-not (Test-Url 'http://127.0.0.1:3001/api/auth/status')) {
    if (-not (Test-Path (Join-Path $ApiDir 'dist\index.js'))) { Show-Error "FreeLLMAPI no está compilado en $ApiDir." }
    $env:PATH = "$NodeDir;$env:PATH"
    Start-Process -FilePath $Node -ArgumentList 'dist/index.js' -WorkingDirectory $ApiDir -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $LogDir 'freellmapi.log') -RedirectStandardError (Join-Path $LogDir 'freellmapi.err.log')
    if (-not (Wait-Url 'http://127.0.0.1:3001/api/auth/status' 60)) {
        Show-Error "FreeLLMAPI no ha arrancado. Revisa $LogDir\freellmapi.err.log"
    }
}

# 2. Servidor del chat (puerto 3010)
if (-not (Test-Url "$ChatUrl/freechat-health")) {
    # Dependencias (pdf.js) la primera vez, o tras clonar el repositorio.
    if (-not (Test-Path (Join-Path $Here 'node_modules\pdfjs-dist'))) {
        $env:PATH = "$NodeDir;$env:PATH"
        $npm = Join-Path $NodeDir 'npm.cmd'
        $p = Start-Process -FilePath $npm -ArgumentList 'install', '--omit=dev', '--no-fund', '--no-audit' -WorkingDirectory $Here -WindowStyle Hidden -Wait -PassThru `
            -RedirectStandardOutput (Join-Path $LogDir 'npm.log') -RedirectStandardError (Join-Path $LogDir 'npm.err.log')
        if ($p.ExitCode -ne 0) { Show-Error "No se pudieron instalar las dependencias. Revisa $LogDir\npm.err.log" }
    }
    Start-Process -FilePath $Node -ArgumentList "`"$Here\server.mjs`"" -WorkingDirectory $Here -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $LogDir 'freechat.log') -RedirectStandardError (Join-Path $LogDir 'freechat.err.log')
    if (-not (Wait-Url "$ChatUrl/freechat-health" 15)) {
        Show-Error "El chat no ha arrancado. Revisa $LogDir\freechat.err.log"
    }
}

# 3. Ventana tipo app
# Chrome primero; Edge solo si no hay Chrome. El panel de FreeLLMAPI que se abre desde la app
# ("Ver todo en el panel") sale en este mismo navegador.
$browsers = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$browser = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($browser) {
    Start-Process -FilePath $browser -ArgumentList "--app=$ChatUrl", '--window-size=1200,820'
} else {
    Start-Process $ChatUrl
}
