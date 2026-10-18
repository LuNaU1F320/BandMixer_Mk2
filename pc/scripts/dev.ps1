param([switch]$Package, [switch]$Check)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$workspaceRoot = Split-Path $projectRoot -Parent
$env:CARGO_HOME = Join-Path $workspaceRoot '.tools/cargo'
$env:RUSTUP_HOME = Join-Path $workspaceRoot '.tools/rustup'
$env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
Push-Location $projectRoot
try {
    if ($Check) { cargo test --manifest-path src-tauri/Cargo.toml }
    elseif ($Package) {
        npm.cmd run package
    } else { npm.cmd run desktop }
    if ($LASTEXITCODE -ne 0) { throw "Build failed: $LASTEXITCODE" }
} finally { Pop-Location }
