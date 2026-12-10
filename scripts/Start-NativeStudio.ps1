# Windows-only development launcher for the native DESIGN viewport.
# The native service runs in the foreground so Ctrl+C reaches its shutdown handler.
[CmdletBinding()]
param(
	[switch]$CheckOnly,
	[switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nodeCommand = Get-Command node -ErrorAction Stop
$nodeExe = $nodeCommand.Source
$preflight = Join-Path $PSScriptRoot 'native-studio-preflight.mjs'
$nativeService = Join-Path $repoRoot 'tools/native-unified-host/server.mjs'
$viteEntry = Join-Path $repoRoot 'node_modules/vite/bin/vite.js'
$viteProcess = $null

try {
	Push-Location $repoRoot
	& $nodeExe $preflight
	if ($LASTEXITCODE -ne 0) {
		throw "Native Studio preflight failed with exit code $LASTEXITCODE."
	}
	if ($CheckOnly) {
		Write-Host 'PREFLIGHT_COMPLETE — no services started.'
		return
	}

	# Launch Vite as a direct Node child so cleanup targets the exact process
	# started here, not an arbitrary npm or user-managed process.
	$viteArgs = @(('"' + $viteEntry + '"'), '--host', '127.0.0.1', '--port', '5173', '--strictPort')
	$viteProcess = Start-Process -FilePath $nodeExe -ArgumentList $viteArgs -WorkingDirectory $repoRoot -PassThru -NoNewWindow

	$viteReady = $false
	for ($i = 0; $i -lt 50; ++$i) {
		if ($viteProcess.HasExited) {
			throw "Vite exited during startup (exit code $($viteProcess.ExitCode))."
		}
		try {
			$response = Invoke-WebRequest -Uri 'http://127.0.0.1:5173/' -UseBasicParsing -TimeoutSec 2
			if ($response.StatusCode -eq 200) {
				$viteReady = $true
				break
			}
		}
		catch {
			Start-Sleep -Milliseconds 200
		}
	}
	if (-not $viteReady) {
		throw 'Vite did not become ready on 127.0.0.1:5173.'
	}

	Write-Host 'Studio: http://localhost:5173'
	Write-Host 'Native API: http://127.0.0.1:48762'
	Write-Host 'Ctrl+C stops the native service and launcher-owned Vite process.'
	if ($OpenBrowser) {
		Start-Process 'http://localhost:5173' | Out-Null
	}

	# Inherit the console so Node receives Ctrl+C, invokes native host shutdown,
	# and exits before the launcher stops its own Vite process in finally.
	& $nodeExe $nativeService
	if ($LASTEXITCODE -ne 0) {
		throw "Native service exited with code $LASTEXITCODE."
	}
}
finally {
	if ($viteProcess) {
		try {
			$viteProcess.Refresh()
			if (-not $viteProcess.HasExited) {
				Stop-Process -Id $viteProcess.Id -ErrorAction Stop
				$viteProcess.WaitForExit(5000) | Out-Null
			}
			Write-Host 'Launcher-owned Vite process stopped.'
		}
		catch {
			Write-Warning "Unable to stop Vite PID $($viteProcess.Id): $($_.Exception.Message)"
		}
	}
	Pop-Location
}
