#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_ROOT="${AGY_CONFIG_DIR:-$HOME/.gemini/config}"

node_needs_install() {
  if ! command -v node >/dev/null 2>&1; then
    return 0
  fi
  local major minor
  major="$(node -p "process.versions.node.split('.')[0]")"
  minor="$(node -p "process.versions.node.split('.')[1]")"
  if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 16 ]; }; then
    return 0
  fi
  return 1
}

install_node_24() {
  local sudo_cmd=""
  if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    sudo_cmd="sudo"
  fi

  echo "Installing Node.js 24 (required for local-codegraph & safety hook)..."
  local os
  os="$(uname -s)"

  if [ "$os" = "Darwin" ]; then
    if command -v brew >/dev/null 2>&1; then
      brew install node@24 || brew upgrade node@24 || true
      brew link --overwrite --force node@24 >/dev/null 2>&1 || true
    else
      echo "Error: Homebrew not found on macOS. Install Node.js >= 22.16 from https://nodejs.org/" >&2
      exit 1
    fi
  elif [ "$os" = "Linux" ]; then
    if command -v apt-get >/dev/null 2>&1; then
      $sudo_cmd apt-get update -qq
      $sudo_cmd apt-get install -y -qq ca-certificates curl gnupg >/dev/null
      curl -fsSL https://deb.nodesource.com/setup_24.x | $sudo_cmd -E bash - >/dev/null
      $sudo_cmd apt-get install -y -qq nodejs >/dev/null
    elif command -v dnf >/dev/null 2>&1; then
      curl -fsSL https://rpm.nodesource.com/setup_24.x | $sudo_cmd -E bash - >/dev/null
      $sudo_cmd dnf install -y -q nodejs >/dev/null
    elif command -v yum >/dev/null 2>&1; then
      curl -fsSL https://rpm.nodesource.com/setup_24.x | $sudo_cmd -E bash - >/dev/null
      $sudo_cmd yum install -y -q nodejs >/dev/null
    elif command -v apk >/dev/null 2>&1; then
      $sudo_cmd apk add --no-cache nodejs >/dev/null
    else
      echo "Error: Unsupported Linux package manager. Install Node.js >= 22.16 manually." >&2
      exit 1
    fi
  else
    echo "Error: Unsupported OS ($os). Install Node.js >= 22.16 manually." >&2
    exit 1
  fi
}

# 1. Ensure Node.js >= 22.16 is installed
if node_needs_install; then
  install_node_24
fi

if node_needs_install; then
  echo "Error: Node.js >= 22.16 is still not available after install." >&2
  exit 1
fi
echo "[OK] Node.js $(node --version) ready"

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
NODE_BIN="$(command -v node)"
cat > "$TARGET_ROOT/plugins/local-codegraph/mcp_config.json" <<EOF
{
  "mcpServers": {
    "local-codegraph": {
      "command": "$NODE_BIN",
      "args": [
        "$SERVER_PATH"
      ]
    }
  }
}
EOF

echo "[OK] Installed agy-pro-setup to $TARGET_ROOT"
echo "Next: Restart Antigravity to load local-codegraph, skills, and hooks."
