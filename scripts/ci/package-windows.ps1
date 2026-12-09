param(
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [switch]$AllowUnsigned
)

$ErrorActionPreference = 'Stop'

if ($Version -notmatch '^\d+\.\d+\.\d+$') {
    throw "Version must be numeric X.Y.Z for Windows packaging, got '$Version'"
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root

function Invoke-Native {
    param(
        [Parameter(Mandatory = $true)][string]$Command,
        [Parameter(Mandatory = $true)][string[]]$Arguments
    )
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Command failed with exit code $LASTEXITCODE"
    }
}

$bin = Join-Path $root 'build\bin'
$releaseDir = Join-Path $bin 'release'
$exe = Join-Path $bin 'saffron.exe'
$syso = Join-Path $root 'wails_windows_amd64.syso'
$nsisStage = Join-Path $bin 'nsis'
New-Item -ItemType Directory -Force -Path $bin, $releaseDir | Out-Null
Remove-Item -Recurse -Force $nsisStage -ErrorAction SilentlyContinue
Remove-Item -Force (Join-Path $releaseDir "saffron_${Version}_windows_x86_64-setup.exe") -ErrorAction SilentlyContinue

$infoTemplate = Get-Content (Join-Path $root 'build\windows\info.json') -Raw | ConvertFrom-Json
$infoTemplate.fixed.file_version = $Version
$infoTemplate.fixed.product_version = $Version
$infoTemplate.info.'0409'.FileVersion = $Version
$infoTemplate.info.'0409'.ProductVersion = $Version
$infoPath = Join-Path $bin 'windows-info.json'
[System.IO.File]::WriteAllText($infoPath, ($infoTemplate | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))

$env:GOOS = 'windows'
$env:GOARCH = 'amd64'
$env:CGO_ENABLED = '0'
if ($env:SAFFRON_REQUIRE_UPDATE_KEY -eq 'true' -and [string]::IsNullOrWhiteSpace($env:UPDATE_SIGNING_PUBLIC_KEY)) {
    throw 'UPDATE_SIGNING_PUBLIC_KEY is required for releases'
}
$updateVersion = $env:UPDATE_VERSION
if ([string]::IsNullOrWhiteSpace($updateVersion)) {
    $updateVersion = $Version
}
$updateKeyFlags = ''
if (-not [string]::IsNullOrWhiteSpace($env:UPDATE_SIGNING_PUBLIC_KEY)) {
    $updateKeyFlags = " -X saffron/internal/app.updatePublicKey=$($env:UPDATE_SIGNING_PUBLIC_KEY)"
}
$ldflags = "-w -s -H windowsgui -X saffron/internal/app.version=$Version -X saffron/internal/app.updateVersion=$updateVersion$updateKeyFlags"

try {
    Invoke-Native 'wails3' @(
        'generate', 'syso',
        '-arch', 'amd64',
        '-icon', (Join-Path $root 'build\windows\icon.ico'),
        '-manifest', (Join-Path $root 'build\windows\wails.exe.manifest'),
        '-info', $infoPath,
        '-out', $syso
    )
    Invoke-Native 'go' @(
        'build',
        '-tags', 'production',
        '-trimpath',
        '-buildvcs=false',
        '-ldflags', $ldflags,
        '-o', $exe,
        '.'
    )
} finally {
    Remove-Item -Force $syso -ErrorAction SilentlyContinue
}

$signingScript = Join-Path $root 'scripts\ci\sign-windows-file.ps1'
$signingEnabled = -not [string]::IsNullOrWhiteSpace($env:WINDOWS_CERTIFICATE_PATH) -or -not [string]::IsNullOrWhiteSpace($env:WINDOWS_CERTIFICATE_THUMBPRINT)
if ($signingEnabled) {
    Invoke-Native 'powershell.exe' @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $signingScript,
        '-FilePath', $exe
    )
} else {
    Write-Host 'Windows signing is not configured; building unsigned Windows binaries'
}

$updateZip = Join-Path $releaseDir "saffron_${Version}_windows_x86_64-update.zip"
$updateStage = Join-Path $bin 'update-zip'
Remove-Item -Recurse -Force $updateStage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $updateStage | Out-Null
Copy-Item -Force $exe (Join-Path $updateStage 'saffron.exe')
Remove-Item -Force $updateZip -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $updateStage 'saffron.exe') -DestinationPath $updateZip -CompressionLevel Optimal
Remove-Item -Recurse -Force $updateStage

New-Item -ItemType Directory -Force -Path $nsisStage | Out-Null
Copy-Item -Recurse -Force (Join-Path $root 'build\windows\nsis\*') $nsisStage
if ($signingEnabled) {
    Copy-Item -Force $signingScript (Join-Path $nsisStage 'sign-windows-file.ps1')
}
Copy-Item -Force (Join-Path $root 'build\windows\icon.ico') (Join-Path $bin 'icon.ico')
Invoke-Native 'wails3' @('generate', 'webview2bootstrapper', '-dir', $nsisStage)

$makensisArguments = @(
    '-DINFO_PROJECTNAME=saffron',
    '-DINFO_COMPANYNAME=saffron-project',
    '-DINFO_PRODUCTNAME=Saffron',
    "-DINFO_PRODUCTVERSION=$Version",
    '-DINFO_COPYRIGHT=Copyright 2026 Saffron contributors',
    "-DARG_WAILS_AMD64_BINARY=$exe"
)
if ($signingEnabled) {
    $makensisArguments += '-DSAFFRON_SIGNING'
}
$makensisArguments += 'project.nsi'

Push-Location $nsisStage
try {
    Invoke-Native 'makensis' $makensisArguments
} finally {
    Pop-Location
}

$installer = Join-Path $bin 'saffron-amd64-installer.exe'
if (-not (Test-Path $installer)) {
    throw "expected installer was not created: $installer"
}
$destination = Join-Path $releaseDir "saffron_${Version}_windows_x86_64-setup.exe"
Copy-Item -Force $installer $destination
Write-Host "created $destination"
