#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_ROOT="${AGY_CONFIG_DIR:-$HOME/.gemini/config}"

# 1. Check Node.js >= 22.16
if ! command -v node >/dev/null 2>&1; then
  echo "Warning: Node.js not found. Install Node.js >= 22.16 (v24+ recommended) for local-codegraph & safety hook." >&2
else
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
  NODE_MINOR="$(node -p "process.versions.node.split('.')[1]")"
  if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 16 ]; }; then
    echo "Warning: Node.js $(node --version) detected. local-codegraph requires >= v22.16.0." >&2
  fi
fi

# 2. Ensure target folders exist
mkdir -p "$TARGET_ROOT/hooks" "$TARGET_ROOT/skills" "$TARGET_ROOT/plugins/local-codegraph"

# 3. Copy AGENTS.md, hooks, and skills
cp -f "$SCRIPT_DIR/AGENTS.md" "$TARGET_ROOT/AGENTS.md"
cp -f "$SCRIPT_DIR/hooks.json" "$TARGET_ROOT/hooks.json"
cp -Rf "$SCRIPT_DIR/hooks/." "$TARGET_ROOT/hooks/"
cp -Rf "$SCRIPT_DIR/skills/." "$TARGET_ROOT/skills/"

# 4. Copy local-codegraph plugin (excluding .data)
for item in "$SCRIPT_DIR/plugins/local-codegraph"/*; do
  base="$(basename "$item")"
  [ "$base" = ".data" ] && continue
  cp -Rf "$item" "$TARGET_ROOT/plugins/local-codegraph/"
done

# 5. Generate portable mcp_config.json with current user's exact path
SERVER_PATH="$TARGET_ROOT/plugins/local-codegraph/server.mjs"
cat > "$TARGET_ROOT/plugins/local-codegraph/mcp_config.json" <<EOF
{
  "mcpServers": {
    "local-codegraph": {
      "command": "node",
      "args": [
        "$SERVER_PATH"
      ]
    }
  }
}
EOF

echo "[OK] Installed agy-pro-setup to $TARGET_ROOT"
echo "Next: Restart Antigravity to load local-codegraph, skills, and hooks."
