$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoDir = Split-Path -Parent $ScriptDir
$PluginName = "agy-companion"
$ConfigRoot = if ($env:ANTIGRAVITY_CONFIG_DIR) { $env:ANTIGRAVITY_CONFIG_DIR } else { Join-Path $HOME ".gemini\config" }
$PluginsRoot = Join-Path $ConfigRoot "plugins"
$TargetDir = Join-Path $PluginsRoot $PluginName

New-Item -ItemType Directory -Force -Path $PluginsRoot | Out-Null

if (Test-Path $TargetDir) {
  Remove-Item -Recurse -Force $TargetDir
}

New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
foreach ($item in @("plugin.json", "hooks.json", "mcp_config.json", "package.json", "LICENSE", "README.md", "README_EN.md", "assets", "rules", "sidecars", "src", "scripts")) {
  Copy-Item -Recurse -Force (Join-Path $RepoDir $item) (Join-Path $TargetDir $item)
}

Write-Host "Installed $PluginName to $TargetDir"
