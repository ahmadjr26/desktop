<#
.SYNOPSIS
  Apply Folio overlay onto a Firefox source tree and build for Windows via MozillaBuild.
.PARAMETER FirefoxDir
  Path to unpacked Firefox source matching build/BASE.
.PARAMETER Mode
  release (baseline x86-64, compatible with older laptops + modern PCs) or studio (AVX2/v3 max speed for modern PCs).
.PARAMETER Pgo
  Enable Profile-Guided Optimization.
.PARAMETER Lto
  Enable Cross-Language ThinLTO (requires >= 24 GB RAM).
#>
param(
  [Parameter(Mandatory=$true)][string]$FirefoxDir,
  [ValidateSet("release","studio")][string]$Mode = "release",
  [switch]$Pgo,
  [switch]$Lto,
  [string]$MozillaBuildDir = "C:\mozilla-build"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BaseVer = (Get-Content (Join-Path $PSScriptRoot "BASE") -Raw).Trim()
$FirefoxAbs = (Resolve-Path $FirefoxDir).Path

Write-Host "==> Folio Windows Build Helper" -ForegroundColor Cyan
Write-Host "    Base Firefox: $BaseVer"
Write-Host "    Mode:         $Mode"
Write-Host "    Source dir:   $FirefoxAbs"

if (-not (Test-Path (Join-Path $FirefoxAbs "mach"))) {
  throw "Firefox source tree not found at '$FirefoxAbs' (missing 'mach'). Download Firefox $BaseVer source from https://archive.mozilla.org/pub/firefox/releases/$BaseVer/source/"
}
if (-not (Test-Path (Join-Path $MozillaBuildDir "start-shell.bat"))) {
  throw "MozillaBuild not found at '$MozillaBuildDir'. Download from https://ftp.mozilla.org/pub/mozilla/libraries/win32/MozillaBuildSetup-Latest.exe"
}

Write-Host "==> Copying Folio source overlay..." -ForegroundColor Cyan
Copy-Item -Path (Join-Path $RepoRoot "source\*") -Destination $FirefoxAbs -Recurse -Force

Write-Host "==> Applying upstream patches..." -ForegroundColor Cyan
$PatchFile = Join-Path $RepoRoot "folio-upstream-changes.patch"
Push-Location $FirefoxAbs
try {
  git -c core.autocrlf=false apply --check --whitespace=nowarn $PatchFile
  if ($LASTEXITCODE -ne 0) { throw "Patch dry-run failed ($LASTEXITCODE)" }
  git -c core.autocrlf=false apply --whitespace=nowarn $PatchFile
  if ($LASTEXITCODE -ne 0) { throw "Patch apply failed ($LASTEXITCODE)" }
} finally {
  Pop-Location
}

$MozSrc = Join-Path $PSScriptRoot "mozconfig.win"
$MozDst = Join-Path $FirefoxAbs "mozconfig"
$mc = [System.IO.File]::ReadAllText($MozSrc) -replace "`r`n", "`n" -replace "`r", "`n"
[System.IO.File]::WriteAllText($MozDst, $mc, (New-Object System.Text.UTF8Encoding($false)))

$env:MOZILLABUILD = $MozillaBuildDir
$env:FOLIO_CPU_ARCH = if ($Mode -eq "studio") { "v3" } else { "v2" }
$env:FOLIO_PGO = if ($Pgo) { "1" } else { "0" }
$env:FOLIO_LTO = if ($Lto) { "1" } else { "0" }

$UnixDir = "/" + ($FirefoxAbs.Substring(0, 1).ToLower()) + ($FirefoxAbs.Substring(2) -replace '\\', '/')
Write-Host "==> Running mach build inside MozillaBuild ($UnixDir)..." -ForegroundColor Green
& (Join-Path $MozillaBuildDir "start-shell.bat") -no-start -defterm -c "set -euo pipefail; cd '$UnixDir'; ./mach --no-interactive bootstrap --application-choice=browser --no-system-changes --no-agentic-tools && ./mach build && ./mach package"
if ($LASTEXITCODE -ne 0) {
  throw "Folio build failed with exit code $LASTEXITCODE"
}
