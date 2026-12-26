<#
.SYNOPSIS
  Apply Folio overlay onto a Firefox source tree and build for Windows.
.PARAMETER FirefoxDir
  Path to unpacked Firefox source matching build/BASE.
.PARAMETER Mode
  artifact (fast JS/CSS), release (x86-64-v2 compatible with older laptops), or studio (x86-64-v3 AVX2 + optional PGO).
.PARAMETER Pgo
  Enable Profile-Guided Optimization (for release/studio modes).
#>
param(
  [Parameter(Mandatory=$true)][string]$FirefoxDir,
  [ValidateSet("artifact","release","studio")][string]$Mode = "artifact",
  [switch]$Pgo
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BaseVer = (Get-Content (Join-Path $PSScriptRoot "BASE") -Raw).Trim()

Write-Host "==> Folio Windows Build Helper" -ForegroundColor Cyan
Write-Host "    Base Firefox: $BaseVer"
Write-Host "    Mode:         $Mode"
Write-Host "    Source dir:   $FirefoxDir"

if (-not (Test-Path (Join-Path $FirefoxDir "mach"))) {
  throw "Firefox source tree not found at '$FirefoxDir' (missing 'mach'). Download Firefox $BaseVer source from https://archive.mozilla.org/pub/firefox/releases/$BaseVer/source/"
}

Write-Host "==> Copying Folio source overlay..." -ForegroundColor Cyan
Copy-Item -Path (Join-Path $RepoRoot "source\*") -Destination $FirefoxDir -Recurse -Force

Write-Host "==> Applying upstream patches..." -ForegroundColor Cyan
$PatchFile = Join-Path $RepoRoot "folio-upstream-changes.patch"
Push-Location $FirefoxDir
try {
  git apply --check $PatchFile 2>$null
  if ($LASTEXITCODE -eq 0) {
    git apply $PatchFile
  } else {
    Write-Host "    git apply check reported existing/partial changes; trying patch -p1 --forward..." -ForegroundColor Yellow
    patch -p1 --forward --input=$PatchFile
  }

  $MozConfigSrc = if ($Mode -eq "artifact") {
    Join-Path $PSScriptRoot "mozconfig.win.artifact"
  } else {
    Join-Path $PSScriptRoot "mozconfig.win"
  }
  Copy-Item -Path $MozConfigSrc -Destination (Join-Path $FirefoxDir "mozconfig") -Force

  $env:FOLIO_CPU_ARCH = if ($Mode -eq "studio") { "v3" } else { "v2" }
  $env:FOLIO_PGO = if ($Pgo) { "1" } else { "0" }

  Write-Host "==> Running mach build (FOLIO_CPU_ARCH=$env:FOLIO_CPU_ARCH, FOLIO_PGO=$env:FOLIO_PGO)..." -ForegroundColor Green
  python mach build
} finally {
  Pop-Location
}
