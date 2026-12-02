#!/usr/bin/env bash
set -euo pipefail

PLUGIN_NAME="agy-companion"
PLUGINS_ROOT="${ANTIGRAVITY_CONFIG_DIR:-$HOME/.gemini/config}/plugins"
TARGET_DIR="$PLUGINS_ROOT/$PLUGIN_NAME"
DATA_DIR="${ANTIGRAVITY_APP_DATA_DIR:-$HOME/.gemini/antigravity}/plugin_data/$PLUGIN_NAME"

if [[ -L "$TARGET_DIR" ]]; then
  rm -f "$TARGET_DIR"
  echo "Removed plugin symlink: $TARGET_DIR"
elif [[ -e "$TARGET_DIR" ]]; then
  rm -rf "$TARGET_DIR"
  echo "Removed plugin directory: $TARGET_DIR"
else
  echo "Plugin not installed at: $TARGET_DIR"
fi

if [[ "${1:-}" == "--purge-data" ]] && [[ -d "$DATA_DIR" ]]; then
  rm -rf "$DATA_DIR"
  echo "Purged plugin data: $DATA_DIR"
fi
