$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetRoot = if ($env:AGY_CONFIG_DIR) { $env:AGY_CONFIG_DIR } else { Join-Path $env:USERPROFILE ".gemini\config" }

# 1. Check Node.js >= 22.16
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Warning "Node.js not found. Install Node.js >= 22.16 (v24+ recommended) for local-codegraph & safety hook."
} else {
  $ver = (node -p "process.versions.node").Split('.')
  if ([int]$ver[0] -lt 22 -or ([int]$ver[0] -eq 22 -and [int]$ver[1] -lt 16)) {
    Write-Warning "Node.js $(node --version) detected. local-codegraph requires >= v22.16.0 (built-in node:sqlite)."
  }
}

# 2. Ensure target folders exist
New-Item -ItemType Directory -Force -Path $TargetRoot, "$TargetRoot\hooks", "$TargetRoot\skills", "$TargetRoot\plugins\local-codegraph" | Out-Null

# 3. Copy AGENTS.md, hooks, and skills (preserving unrelated user plugins/configs)
Copy-Item (Join-Path $ScriptDir "AGENTS.md") (Join-Path $TargetRoot "AGENTS.md") -Force
Copy-Item (Join-Path $ScriptDir "hooks.json") (Join-Path $TargetRoot "hooks.json") -Force
Copy-Item (Join-Path $ScriptDir "hooks\*") (Join-Path $TargetRoot "hooks\") -Recurse -Force
Copy-Item (Join-Path $ScriptDir "skills\*") (Join-Path $TargetRoot "skills\") -Recurse -Force

# 4. Copy local-codegraph plugin (preserving existing .data/ cache if any)
$PluginSrc = Join-Path $ScriptDir "plugins\local-codegraph"
$PluginDst = Join-Path $TargetRoot "plugins\local-codegraph"
Get-ChildItem $PluginSrc -Force | Where-Object { $_.Name -ne ".data" } | ForEach-Object {
  Copy-Item $_.FullName (Join-Path $PluginDst $_.Name) -Recurse -Force
}

# 5. Generate portable mcp_config.json with current user's exact path
$ServerPath = (Join-Path $PluginDst "server.mjs").Replace('\', '/')
$McpObj = @{
  mcpServers = @{
    "local-codegraph" = @{
      command = "node"
      args = @($ServerPath)
    }
  }
}
$McpObj | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $PluginDst "mcp_config.json") -Encoding UTF8

Write-Host "[OK] Installed agy-pro-setup to $TargetRoot" -ForegroundColor Green
Write-Host "Next: Restart Antigravity to load local-codegraph, skills, and hooks."
