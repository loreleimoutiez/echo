param([string]$Distribution = 'Ubuntu')

$ErrorActionPreference = 'Stop'
if ($Distribution -notmatch '^[A-Za-z0-9._-]+$') {
    throw 'Enter the WSL distribution name as listed by wsl --list --quiet.'
}
$echoPath = (& wsl.exe --distribution $Distribution -- sh -lc 'test -x "$HOME/.local/bin/echo-tui" && printf %s "$HOME/.local/bin/echo-tui"' | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $echoPath -notmatch '^/[^"\r\n]+$') {
    throw "Install Echo inside the $Distribution WSL distribution first."
}
$programs = [Environment]::GetFolderPath('Programs')
$destination = Join-Path $programs 'Echo (WSL).lnk'
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($destination)
$terminal = Get-Command wt.exe -ErrorAction SilentlyContinue
if ($terminal) {
    $shortcut.TargetPath = $terminal.Source
    $shortcut.Arguments = "wsl.exe --distribution $Distribution --cd ~ -- `"$echoPath`""
} else {
    $shortcut.TargetPath = (Get-Command wsl.exe).Source
    $shortcut.Arguments = "--distribution $Distribution --cd ~ -- `"$echoPath`""
}
$icon = Join-Path $PSScriptRoot 'assets/echo.ico'
if (Test-Path -LiteralPath $icon) {
    $shortcut.IconLocation = "$icon,0"
}
$shortcut.Description = 'Echo terminal workspace in WSL'
$shortcut.Save()
Write-Output "Installed $destination"
