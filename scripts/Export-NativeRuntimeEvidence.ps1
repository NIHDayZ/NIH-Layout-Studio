# Read-only evidence collection for the native EXE/DLL.
# Does not run either executable, touch the staged project, or change machine state.
[CmdletBinding()]
param(
	[string]$OutputDirectory = (Join-Path $env:TEMP 'NIH-LayoutStudio-Audit')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$targets = @(
	@{ Key = 'NIH_VENDOR_PREVIEW_HOST'; Label = 'NativeHost'; ExpectedName = 'EnfusionPreviewHost.exe' },
	@{ Key = 'NIH_STAGED_DIAG_DLL'; Label = 'DiagnosticDll'; ExpectedName = $null }
)

function Get-FileEvidence {
	param(
		[string]$filePath,
		[string]$label,
		[string]$expectedName
	)

	if (-not [IO.Path]::IsPathRooted($filePath)) {
		throw "$label must be an absolute path."
	}
	$file = Get-Item -LiteralPath $filePath -ErrorAction Stop
	if ($file.PSIsContainer) {
		throw "$label is a directory, expected a file."
	}
	if ($expectedName -and $file.Name -ine $expectedName) {
		throw "$label expected filename $expectedName."
	}
	$hash = Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256
	$signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
	$version = [Diagnostics.FileVersionInfo]::GetVersionInfo($file.FullName)

	return [ordered]@{
		Component = $label
		FileName = $file.Name
		SizeBytes = $file.Length
		Sha256 = $hash.Hash
		LastWriteUtc = $file.LastWriteTimeUtc.ToString('o')
		SignatureStatus = [string]$signature.Status
		SignerSubject = if ($signature.SignerCertificate) { [string]$signature.SignerCertificate.Subject } else { $null }
		FileVersion = [string]$version.FileVersion
		ProductVersion = [string]$version.ProductVersion
		CompanyName = [string]$version.CompanyName
		ProductName = [string]$version.ProductName
		# Intentionally excludes FullName / local path
	}
}

$records = @()
foreach ($target in $targets) {
	$value = [Environment]::GetEnvironmentVariable($target.Key, 'Process')
	if ([string]::IsNullOrWhiteSpace($value)) {
		throw "Missing process environment variable $($target.Key). Configure it using your current native host paths."
	}
	$records += Get-FileEvidence -filePath $value -label $target.Label -expectedName $target.ExpectedName
}

if (-not (Test-Path -LiteralPath $OutputDirectory -PathType Container)) {
	[void](New-Item -ItemType Directory -Path $OutputDirectory -Force)
}
$destination = Join-Path $OutputDirectory 'native-runtime-evidence.json'
$receipt = [ordered]@{
	SchemaVersion = 'phase0a-1'
	CapturedUtc = [DateTime]::UtcNow.ToString('o')
	OperatingSystem = [Environment]::OSVersion.VersionString
	PowerShellVersion = [string]$PSVersionTable.PSVersion
	Components = $records
	ProvenanceVerified = $false
	RedistributionAuthorized = $false
}
$receipt | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $destination -Encoding utf8

Write-Host 'PHASE_0A_LOCAL_BINARY_METADATA_CAPTURED'
Write-Host "Evidence: $destination"
Write-Warning 'Metadata does not prove ownership, Rust independence, or redistribution rights.'
Write-Warning 'Review the generated JSON before sharing; it includes filenames, fingerprints and signer metadata.'
