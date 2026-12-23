# One-click start: refreshes the native preview files when needed, then opens the studio.
#Requires -Version 7
[CmdletBinding()]
param(
	# Folder holding your own copy of Layout Studio by lowinclude. Remembered after the first run.
	[string]$AppFolder,
	# DayZ folder. Found through Steam when omitted.
	[string]$DayZFolder,
	# Prepare the preview files again even if nothing changed.
	[switch]$RefreshPreview,
	# Add a desktop shortcut and exit.
	[switch]$CreateShortcut
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

if ($CreateShortcut) {
	$path = Join-Path ([Environment]::GetFolderPath('Desktop')) 'NIH Layout Studio.lnk'
	$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
	$shortcut.TargetPath = Join-Path $repoRoot 'LayoutStudio.cmd'
	$shortcut.WorkingDirectory = $repoRoot
	$shortcut.Save()
	Write-Host "Created $path"
	return
}

$node = (Get-Command node -ErrorAction Stop).Source
$startScript = Join-Path $PSScriptRoot 'Start-NativeStudio.ps1'

# A second start only needs another window.
$running = $null
try { $running = Invoke-RestMethod -Uri 'http://127.0.0.1:48762/status' -TimeoutSec 2 } catch { Write-Verbose 'The studio is not running yet.' }
if ($running -and $running.PSObject.Properties['nativeOnly']) {
	if ($RefreshPreview -or $AppFolder -or $DayZFolder) { throw 'Close the running studio before changing its preview files.' }
	& $startScript -OpenWindowOnly
	return
}

# npm records what it installed in node_modules, so an older record means a pull changed the packages.
$installed = Get-Item (Join-Path $repoRoot 'node_modules/.package-lock.json') -Force -ErrorAction SilentlyContinue
$wanted = Get-Item (Join-Path $repoRoot 'package-lock.json')
if (-not $installed -or $installed.LastWriteTimeUtc -lt $wanted.LastWriteTimeUtc) {
	Write-Host 'Installing the studio packages...'
	Push-Location $repoRoot
	try {
		npm ci
		if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE." }
	}
	finally { Pop-Location }
}

$steamRoots = @()
if ($IsWindows) {
	$steam = Get-ItemProperty 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue
	if ($steam -and $steam.PSObject.Properties['SteamPath']) { $steamRoots += $steam.SteamPath }
}

$out = [IO.Path]::GetTempFileName()
try {
	while ($true) {
		$arguments = @((Join-Path $PSScriptRoot 'native-runtime.mjs'), '--out', $out, '--shell', (Get-Process -Id $PID).Path)
		foreach ($root in $steamRoots) { $arguments += '--steam', $root }
		if ($AppFolder) { $arguments += '--app', $AppFolder }
		if ($DayZFolder) { $arguments += '--dayz', $DayZFolder }
		if ($RefreshPreview) { $arguments += '--force' }
		& $node @arguments
		if ($LASTEXITCODE -eq 0) { break }
		if ($LASTEXITCODE -eq 3) { $AppFolder = (Read-Host 'Folder of your Layout Studio (lowinclude) copy, or Enter to cancel').Trim().Trim('"') }
		elseif ($LASTEXITCODE -eq 4) { $DayZFolder = (Read-Host 'DayZ folder containing DayZDiag_x64.exe, or Enter to cancel').Trim().Trim('"') }
		else { throw 'The preview files could not be prepared.' }
		if (($LASTEXITCODE -eq 3 -and -not $AppFolder) -or ($LASTEXITCODE -eq 4 -and -not $DayZFolder)) { throw 'Cancelled.' }
	}
	$runtime = Get-Content -LiteralPath $out -Raw | ConvertFrom-Json
}
finally { Remove-Item -LiteralPath $out -ErrorAction SilentlyContinue }

$env:NIH_VENDOR_PREVIEW_HOST = $runtime.host
$env:NIH_STAGED_DIAG_DLL = $runtime.diag
$env:NIH_NATIVE_PROJECT = $runtime.project
$env:NIH_DAYZ_ROOT = $runtime.dayz
& $startScript -OpenBrowser -AppWindow
