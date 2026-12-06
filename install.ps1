# Instalador de BridgeAI para Windows. Lo prepara todo:
#   1. Node.js 22 portátil en %USERPROFILE%\.node22 (sin instalar nada en el sistema)
#   2. BridgeAI en %USERPROFILE%\BridgeAI (o usa la carpeta desde la que se ejecuta)
#   3. FreeLLMAPI en %USERPROFILE%\freellmapi: descarga, dependencias, compilación y .env
#   4. Accesos directos en el escritorio y en el menú Inicio
#   5. Arranca BridgeAI y abre el panel de FreeLLMAPI para crear la cuenta
#
# Uso: doble clic en "Instalar BridgeAI.cmd", o en PowerShell:
#   iwr https://raw.githubusercontent.com/valentinomrtz/BridgeAI/main/install.ps1 -UseBasicParsing -OutFile $env:TEMP\bridgeai-install.ps1; powershell -NoProfile -ExecutionPolicy Bypass -File $env:TEMP\bridgeai-install.ps1
# Se puede ejecutar otra vez sin problema: solo hace lo que falte.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest va mucho más rápido sin barra
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Repo        = 'valentinomrtz/BridgeAI'
$ApiRepo     = 'tashfeenahmed/freellmapi'
$NodeRoot    = Join-Path $HOME '.node22'
$ApiRoot     = Join-Path $HOME 'freellmapi'
$DefaultHome = Join-Path $HOME 'BridgeAI'
$Temp        = Join-Path ([IO.Path]::GetTempPath()) ('bridgeai-install-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))

function Step([string]$Text) { Write-Host ''; Write-Host "==> $Text" -ForegroundColor Cyan }
function Info([string]$Text) { Write-Host "    $Text" }
function Ok([string]$Text)   { Write-Host "    $Text" -ForegroundColor Green }
function Fail([string]$Text) { throw $Text }
function Pause-End { if ($Host.Name -eq 'ConsoleHost' -and $env:BRIDGEAI_CI -ne '1') { Write-Host ''; Read-Host 'Pulsa Enter para cerrar' | Out-Null } }

function Download([string]$Url, [string]$Dest) {
    for ($i = 1; $i -le 3; $i++) {
        try { Invoke-WebRequest -Uri $Url -OutFile $Dest -UseBasicParsing -Headers @{ 'User-Agent' = 'BridgeAI-installer' }; return }
        catch { if ($i -eq 3) { throw } ; Start-Sleep -Seconds (2 * $i) }
    }
}

# Descomprime un ZIP de GitHub (una sola carpeta raíz) y devuelve esa carpeta.
function Expand-GitHubZip([string]$Zip, [string]$Name) {
    $out = Join-Path $Temp $Name
    Expand-Archive -LiteralPath $Zip -DestinationPath $out -Force
    $dirs = @(Get-ChildItem -LiteralPath $out -Directory)
    if ($dirs.Count -ne 1) { Fail "El ZIP de $Name no tiene el formato esperado." }
    return $dirs[0].FullName
}

# Copia el contenido de una carpeta a otra, incluidos los archivos ocultos (.gitignore, .env.example...).
function Copy-Contents([string]$From, [string]$To) {
    New-Item -ItemType Directory -Force $To | Out-Null
    Get-ChildItem -LiteralPath $From -Force | Copy-Item -Destination $To -Recurse -Force
}

# SHA-256 con .NET: Get-FileHash falla en PowerShell 5.1 abierto desde PowerShell 7.
function Get-Sha256([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($Path))) -replace '-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Has-Command([string]$Name) { return [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

# Ejecuta un programa y falla si termina con error.
function Run([string]$Exe, [string[]]$ArgList, [string]$Dir, [string]$What) {
    Push-Location $Dir
    try {
        & $Exe @ArgList
        if ($LASTEXITCODE -ne 0) { Fail "$What ha fallado (código $LASTEXITCODE)." }
    } finally { Pop-Location }
}

Write-Host ''
Write-Host '  BridgeAI - instalador' -ForegroundColor Magenta
Write-Host '  Prepara Node.js, FreeLLMAPI y BridgeAI. Tarda unos minutos la primera vez.'

try {
    if ($env:OS -ne 'Windows_NT') { Fail 'Este instalador es para Windows.' }
    New-Item -ItemType Directory -Force $Temp | Out-Null

    # ---------------------------------------------------------------- 1. Node.js
    Step 'Node.js 22'
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $nodeDir = Get-ChildItem -LiteralPath $NodeRoot -Directory -Filter "node-v22.*-win-$arch" -ErrorAction SilentlyContinue |
        Sort-Object { [Version]($_.Name -replace '^node-v', '' -replace "-win-$arch$", '') } -Descending | Select-Object -First 1
    if ($nodeDir) {
        Ok "Ya está: $($nodeDir.FullName)"
    } else {
        Info 'Buscando la última versión 22 en nodejs.org...'
        $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
        $rel = $null
        foreach ($r in $index) {   # la lista va de más nueva a más antigua
            if ($r.version -like 'v22.*' -and $r.files -contains "win-$arch-zip") { $rel = $r; break }
        }
        if (-not $rel) { Fail 'No encuentro Node.js 22 para Windows en nodejs.org.' }
        $name = "node-$($rel.version)-win-$arch"
        $zip = Join-Path $Temp "$name.zip"
        Info "Descargando $name..."
        Download "https://nodejs.org/dist/$($rel.version)/$name.zip" $zip
        # Comprobar la descarga con la lista oficial de sumas SHA-256.
        $sumsFile = Join-Path $Temp 'SHASUMS256.txt'
        Download "https://nodejs.org/dist/$($rel.version)/SHASUMS256.txt" $sumsFile
        $line = Get-Content -LiteralPath $sumsFile | Where-Object { $_ -match ('\s' + [Regex]::Escape("$name.zip") + '$') } | Select-Object -First 1
        $expected = if ($line) { ($line -split '\s+')[0] } else { '' }
        $actual = Get-Sha256 $zip
        if (-not $expected -or $expected.ToLower() -ne $actual) { Fail 'La descarga de Node.js no coincide con su suma de comprobación.' }
        New-Item -ItemType Directory -Force $NodeRoot | Out-Null
        Info 'Descomprimiendo...'
        # El tar.exe de Windows (bsdtar) es mucho más rápido que Expand-Archive. No vale otro tar del PATH.
        $winTar = Join-Path $env:SystemRoot 'System32\tar.exe'
        if (Test-Path $winTar) { & $winTar -xf $zip -C $NodeRoot; if ($LASTEXITCODE -ne 0) { Fail 'No se pudo descomprimir Node.js.' } }
        else { Expand-Archive -LiteralPath $zip -DestinationPath $NodeRoot -Force }
        $nodeDir = Get-Item (Join-Path $NodeRoot $name)
        Ok "Instalado en $($nodeDir.FullName)"
    }
    $Node = Join-Path $nodeDir.FullName 'node.exe'
    $Npm  = Join-Path $nodeDir.FullName 'npm.cmd'
    $env:PATH = "$($nodeDir.FullName);$env:PATH"
    $hasGit = Has-Command 'git'

    # ---------------------------------------------------------------- 2. BridgeAI
    Step 'BridgeAI'
    $here = if ($PSCommandPath) { Split-Path -Parent $PSCommandPath } else { $null }
    $isPackage = $here -and (Test-Path (Join-Path $here 'server.mjs')) -and (Test-Path (Join-Path $here 'launch.ps1'))
    if ($isPackage -and ((Test-Path (Join-Path $here '.git')) -or ((Resolve-Path $here).Path -eq $DefaultHome))) {
        $AppDir = $here
        Ok "Uso esta carpeta: $AppDir"
    } elseif ($isPackage -and -not (Test-Path (Join-Path $DefaultHome '.git'))) {
        # Paquete descomprimido (p. ej. en Descargas): se copia a su sitio fijo para poder borrar el ZIP.
        # Los datos del usuario (data\) se conservan; solo se actualiza data\version.json.
        $AppDir = $DefaultHome
        Info "Copiando BridgeAI a $AppDir..."
        New-Item -ItemType Directory -Force $AppDir | Out-Null
        Get-ChildItem -LiteralPath $here -Force | Where-Object { $_.Name -ne 'data' -and $_.Name -ne 'node_modules' } |
            Copy-Item -Destination $AppDir -Recurse -Force
        $ver = Join-Path $here 'data\version.json'
        if (Test-Path $ver) {
            New-Item -ItemType Directory -Force (Join-Path $AppDir 'data') | Out-Null
            Copy-Item -LiteralPath $ver -Destination (Join-Path $AppDir 'data\version.json') -Force
        }
        Ok "Instalado en $AppDir. Ya puedes borrar la carpeta descomprimida."
    } elseif (Test-Path (Join-Path $DefaultHome 'server.mjs')) {
        $AppDir = $DefaultHome
        Ok "Ya está: $AppDir (para ponerlo al día usa Ajustes -> Actualizaciones)"
    } else {
        $AppDir = $DefaultHome
        if ($hasGit) {
            Info "Clonando en $AppDir..."
            Run 'git' @('clone', '--depth', '1', "https://github.com/$Repo.git", $AppDir) $HOME 'La descarga de BridgeAI con git'
        } else {
            Info "Descargando en $AppDir..."
            $head = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/commits/main" -UseBasicParsing -Headers @{ 'User-Agent' = 'BridgeAI-installer' }
            $zip = Join-Path $Temp 'bridgeai.zip'
            Download "https://codeload.github.com/$Repo/zip/$($head.sha)" $zip
            $src = Expand-GitHubZip $zip 'bridgeai'
            Copy-Contents $src $AppDir
            # Para que el botón de actualizar sepa qué versión hay instalada.
            New-Item -ItemType Directory -Force (Join-Path $AppDir 'data') | Out-Null
            @{ sha = $head.sha; date = $head.commit.committer.date } | ConvertTo-Json |
                Set-Content -LiteralPath (Join-Path $AppDir 'data\version.json') -Encoding UTF8
        }
        Ok 'Descargado.'
    }
    Info 'Instalando sus dependencias (pdf.js)...'
    Run $Npm @('install', '--omit=dev', '--no-fund', '--no-audit') $AppDir 'npm install de BridgeAI'
    Ok 'Listo.'

    # ---------------------------------------------------------------- 3. FreeLLMAPI
    Step 'FreeLLMAPI'
    # Si BridgeAI o FreeLLMAPI están abiertos, Windows bloquea sus archivos: se paran y se vuelven a abrir al final.
    $stopScript = Join-Path $AppDir 'stop.ps1'
    if (Test-Path $stopScript) { & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -ExecutionPolicy Bypass -File $stopScript }
    if (Test-Path (Join-Path $ApiRoot 'package.json')) {
        Ok "Ya está descargado: $ApiRoot"
    } else {
        if ($hasGit) {
            Info "Clonando en $ApiRoot..."
            Run 'git' @('clone', '--depth', '1', "https://github.com/$ApiRepo.git", $ApiRoot) $HOME 'La descarga de FreeLLMAPI con git'
        } else {
            Info "Descargando en $ApiRoot..."
            $zip = Join-Path $Temp 'freellmapi.zip'
            Download "https://codeload.github.com/$ApiRepo/zip/refs/heads/main" $zip
            $src = Expand-GitHubZip $zip 'freellmapi'
            Copy-Contents $src $ApiRoot
        }
        Ok 'Descargado.'
    }

    $lock  = Join-Path $ApiRoot 'package-lock.json'
    $stamp = Join-Path $ApiRoot 'node_modules\.bridgeai-install-lock'
    $lockHash = Get-Sha256 $lock
    $doneHash = if (Test-Path $stamp) { (Get-Content -LiteralPath $stamp -Raw).Trim() } else { '' }
    if ($doneHash -ne $lockHash) {
        Info 'Instalando dependencias (puede tardar varios minutos)...'
        Run $Npm @('install', '--no-fund', '--no-audit') $ApiRoot 'npm install de FreeLLMAPI'
        Set-Content -LiteralPath $stamp -Value $lockHash -NoNewline -Encoding ascii
        $mustBuild = $true
    } else {
        Ok 'Dependencias al día.'
        $mustBuild = $false
    }
    $serverBuilt = Test-Path (Join-Path $ApiRoot 'server\dist\index.js')
    $panelBuilt  = Test-Path (Join-Path $ApiRoot 'client\dist\index.html')
    if ($mustBuild -or -not $serverBuilt -or -not $panelBuilt) {
        Info 'Compilando el servidor y el panel...'
        Run $Npm @('run', 'build') $ApiRoot 'La compilación de FreeLLMAPI'
    }
    Ok 'Compilado.'

    # .env con una clave de cifrado nueva, solo en instalaciones nuevas. Si ya hay base de datos,
    # FreeLLMAPI usa su clave guardada (.encryption-key junto a la base de datos); poner otra
    # en .env tendría prioridad y dejaría ilegibles las claves de proveedores ya guardadas.
    $envFile = Join-Path $ApiRoot '.env'
    $dbFile  = Join-Path $ApiRoot 'server\data\freeapi.db'
    if (-not (Test-Path $envFile) -and (Test-Path $dbFile)) {
        Ok 'Ya tiene base de datos y su clave de cifrado; no se toca.'
    } elseif (-not (Test-Path $envFile)) {
        $key = (& $Node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))").Trim()
        if ($key -notmatch '^[0-9a-f]{64}$') { Fail 'No se pudo generar la clave de cifrado de FreeLLMAPI.' }
        @("ENCRYPTION_KEY=$key", 'PORT=3001') | Set-Content -LiteralPath $envFile -Encoding ascii
        Ok 'Creado .env con una clave de cifrado nueva (no la compartas).'
    } else {
        Ok '.env ya existe; no se toca.'
    }

    # ---------------------------------------------------------------- 4. Accesos directos
    Step 'Accesos directos'
    $shell = New-Object -ComObject WScript.Shell
    $targets = @(
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'BridgeAI.lnk'),
        (Join-Path ([Environment]::GetFolderPath('Programs')) 'BridgeAI.lnk')
    )
    foreach ($lnk in $targets) {
        $s = $shell.CreateShortcut($lnk)
        $s.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $s.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $AppDir 'launch.ps1')`""
        $s.WorkingDirectory = $AppDir
        $s.IconLocation = Join-Path $AppDir 'bridgeai.ico'
        $s.Description = 'BridgeAI'
        $s.Save()
    }
    Ok 'Creados en el escritorio y en el menú Inicio.'

    # ---------------------------------------------------------------- 5. Arrancar
    Step 'Arrancando BridgeAI'
    & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -ExecutionPolicy Bypass -File (Join-Path $AppDir 'launch.ps1')
    # El panel de modelos y claves, en Chrome si está instalado.
    $chrome = @(
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($env:BRIDGEAI_CI -eq '1') { $chrome = $null } elseif ($chrome) { Start-Process -FilePath $chrome -ArgumentList 'http://localhost:3001' } else { Start-Process 'http://localhost:3001' }

    Write-Host ''
    Write-Host '  BridgeAI está instalado.' -ForegroundColor Green
    Write-Host ''
    Write-Host '  Falta un paso, en el panel de FreeLLMAPI que se acaba de abrir:'
    Write-Host '    1. Crea tu cuenta (email y contraseña).'
    Write-Host '    2. En Keys, añade la clave de al menos un proveedor gratuito (Groq, Gemini, OpenRouter...).'
    Write-Host '    3. En BridgeAI, entra con ese mismo email y contraseña.'
    Write-Host ''
    Write-Host '  A partir de ahora ábrelo con el acceso directo "BridgeAI" del escritorio.'
    Write-Host ''
    Pause-End
} catch {
    Write-Host ''
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host '    Puedes volver a ejecutar el instalador: retoma desde donde se quedó.'
    Pause-End
} finally {
    Remove-Item -LiteralPath $Temp -Recurse -Force -ErrorAction SilentlyContinue
}
