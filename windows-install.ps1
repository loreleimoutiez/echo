param([string]$Distribution = 'Ubuntu')

$ErrorActionPreference = 'Stop'
if ($Distribution -notmatch '^[A-Za-z0-9._-]+$') {
    throw 'Enter a WSL distribution name, such as Ubuntu.'
}

$wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
if (-not $wsl) {
    throw 'This PC does not expose the WSL command. See https://learn.microsoft.com/windows/wsl/install'
}

function Get-WslDistributions {
    try {
        $items = & $wsl.Source --list --quiet 2>$null
        if ($LASTEXITCODE -eq 0) {
            $items | ForEach-Object { ($_ -replace '\x00', '').Trim() } | Where-Object { $_ }
        }
    } catch {
        # WSL can print its installation help before a distribution exists.
    }
}

if ($Distribution -notin @(Get-WslDistributions)) {
    $choice = Read-Host "Install $Distribution in Windows Subsystem for Linux? This requires administrator access and may require a restart [y/N]"
    if ($choice -notmatch '^(y|yes)$') { return }
    $installer = Start-Process -FilePath $wsl.Source -Verb RunAs -ArgumentList @('--install', '--distribution', $Distribution) -Wait -PassThru
    if ($installer.ExitCode -notin @(0, 3010)) { throw 'WSL setup failed. See https://learn.microsoft.com/windows/wsl/install' }
    Write-Output 'Restart Windows if prompted. Open Ubuntu from Start, create your Linux account, and run this installer again.'
    return
}

$versions = (& wsl.exe --list --verbose | Out-String) -replace '\x00', ''
if ($LASTEXITCODE -ne 0 -or $versions -notmatch ("(?m)^\s*\*?\s*" + [regex]::Escape($Distribution) + "\s+.*\s2\s*$")) {
    throw "Echo requires WSL 2. Convert with wsl --set-version $Distribution 2 and run this installer again."
}

& wsl.exe --distribution $Distribution --cd $PSScriptRoot -- bash ./install.sh --guided --no-desktop --no-launch
if ($LASTEXITCODE -ne 0) { throw 'Echo installation inside WSL did not finish.' }
& (Join-Path $PSScriptRoot 'windows-shortcut.ps1') -Distribution $Distribution
Write-Output 'Open Echo (WSL) from the Windows Start menu.'
