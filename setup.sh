#!/usr/bin/env bash
set -euo pipefail

REPO="luckychauhandev/agy-codegraph-rag"
TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

if command -v git >/dev/null 2>&1; then
  git clone --depth 1 "https://github.com/$REPO.git" "$TMP_DIR/repo"
  bash "$TMP_DIR/repo/install.sh"
else
  curl -fsSL "https://github.com/$REPO/archive/refs/heads/main.tar.gz" | tar -xz -C "$TMP_DIR"
  bash "$TMP_DIR/agy-codegraph-rag-main/install.sh"
fi
