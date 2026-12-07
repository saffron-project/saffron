param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath
)

$ErrorActionPreference = 'Stop'

function Get-SignToolPath {
    $command = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($null -ne $command) {
        return $command.Source
    }

    $programFilesX86 = ${env:ProgramFiles(x86)}
    if ([string]::IsNullOrWhiteSpace($programFilesX86)) {
        throw 'signtool.exe was not found on PATH and ProgramFiles(x86) is not set'
    }

    $kitsRoot = Join-Path $programFilesX86 'Windows Kits\10\bin'
    $candidates = @()
    if (Test-Path $kitsRoot) {
        $candidates = Get-ChildItem -Path $kitsRoot -Directory | ForEach-Object {
            $candidatePath = Join-Path $_.FullName 'x64\signtool.exe'
            if (Test-Path $candidatePath) {
                $parsedVersion = $null
                [void][version]::TryParse($_.Name, [ref]$parsedVersion)
                [pscustomobject]@{ Path = $candidatePath; Version = $parsedVersion }
            }
        }
    }

    $candidate = $candidates | Sort-Object -Property Version -Descending | Select-Object -First 1
    if ($null -eq $candidate) {
        throw "signtool.exe was not found on PATH or under $kitsRoot"
    }
    return $candidate.Path
}

function Invoke-SignTool {
    param(
        [Parameter(Mandatory = $true)][string]$SignToolPath,
        [Parameter(Mandatory = $true)][string[]]$Arguments
    )
    & $SignToolPath @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "signtool failed with exit code $LASTEXITCODE"
    }
}

$resolvedFilePath = (Resolve-Path $FilePath).Path
$timestampUrl = $env:WINDOWS_TIMESTAMP_URL
if ([string]::IsNullOrWhiteSpace($timestampUrl)) {
    $timestampUrl = 'http://timestamp.digicert.com'
}

$signArguments = @(
    'sign',
    '/fd', 'SHA256',
    '/tr', $timestampUrl,
    '/td', 'SHA256'
)

$thumbprint = $env:WINDOWS_CERTIFICATE_THUMBPRINT
if (-not [string]::IsNullOrWhiteSpace($thumbprint)) {
    $signArguments += @('/sha1', $thumbprint)
} else {
    $certificatePath = $env:WINDOWS_CERTIFICATE_PATH
    if ([string]::IsNullOrWhiteSpace($certificatePath)) {
        throw 'set WINDOWS_CERTIFICATE_PATH or WINDOWS_CERTIFICATE_THUMBPRINT to sign Windows binaries'
    }
    if (-not (Test-Path $certificatePath)) {
        throw "signing certificate was not found: $certificatePath"
    }
    $signArguments += @('/f', $certificatePath)

    $certificatePassword = $env:WINDOWS_CERTIFICATE_PASSWORD
    if (-not [string]::IsNullOrWhiteSpace($certificatePassword)) {
        $signArguments += @('/p', $certificatePassword)
    }
}

$signArguments += @($resolvedFilePath)
$signtool = Get-SignToolPath
Invoke-SignTool -SignToolPath $signtool -Arguments $signArguments
Invoke-SignTool -SignToolPath $signtool -Arguments @('verify', '/pa', $resolvedFilePath)
Write-Host "signed $resolvedFilePath"
