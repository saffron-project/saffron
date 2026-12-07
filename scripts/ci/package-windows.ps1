param(
    [Parameter(Mandatory = $true)]
    [string]$Version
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
        '-ldflags', '-w -s -H windowsgui',
        '-o', $exe,
        '.'
    )
} finally {
    Remove-Item -Force $syso -ErrorAction SilentlyContinue
}

New-Item -ItemType Directory -Force -Path $nsisStage | Out-Null
Copy-Item -Recurse -Force (Join-Path $root 'build\windows\nsis\*') $nsisStage
Copy-Item -Force (Join-Path $root 'build\windows\icon.ico') (Join-Path $bin 'icon.ico')
Invoke-Native 'wails3' @('generate', 'webview2bootstrapper', '-dir', $nsisStage)

Push-Location $nsisStage
try {
    Invoke-Native 'makensis' @(
        '-DINFO_PROJECTNAME=saffron',
        '-DINFO_COMPANYNAME=saffron-project',
        '-DINFO_PRODUCTNAME=Saffron',
        "-DINFO_PRODUCTVERSION=$Version",
        '-DINFO_COPYRIGHT=Copyright 2026 Saffron contributors',
        "-DARG_WAILS_AMD64_BINARY=$exe",
        'project.nsi'
    )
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
