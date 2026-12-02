#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PLUGIN_NAME="agy-companion"
PLUGINS_ROOT="${ANTIGRAVITY_CONFIG_DIR:-$HOME/.gemini/config}/plugins"
TARGET_DIR="$PLUGINS_ROOT/$PLUGIN_NAME"

MODE="copy"
if [[ "${1:-}" == "--link" ]]; then
  MODE="link"
fi

mkdir -p "$PLUGINS_ROOT"

if [[ -L "$TARGET_DIR" ]]; then
  rm -f "$TARGET_DIR"
elif [[ -e "$TARGET_DIR" ]]; then
  rm -rf "$TARGET_DIR"
fi

if [[ "$MODE" == "link" ]]; then
  ln -s "$REPO_DIR" "$TARGET_DIR"
  echo "Symlinked $TARGET_DIR -> $REPO_DIR"
else
  mkdir -p "$TARGET_DIR"
  cp -R "$REPO_DIR/plugin.json" "$REPO_DIR/hooks.json" "$REPO_DIR/mcp_config.json" "$REPO_DIR/package.json" "$REPO_DIR/LICENSE" "$REPO_DIR/README.md" "$REPO_DIR/README_EN.md" "$TARGET_DIR/"
  cp -R "$REPO_DIR/assets" "$REPO_DIR/rules" "$REPO_DIR/sidecars" "$REPO_DIR/src" "$REPO_DIR/scripts" "$TARGET_DIR/"
  echo "Installed $PLUGIN_NAME to $TARGET_DIR"
fi
