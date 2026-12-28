#!/bin/sh
set -eu

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

NODE_BIN=""
if command -v node >/dev/null 2>&1; then
  NODE_BIN=$(command -v node)
elif [ -x /opt/homebrew/bin/node ]; then
  NODE_BIN=/opt/homebrew/bin/node
elif [ -x /usr/local/bin/node ]; then
  NODE_BIN=/usr/local/bin/node
elif [ -d "${HOME:-}/.nvm/versions/node" ]; then
  for candidate in "$HOME"/.nvm/versions/node/*/bin/node; do
    if [ -x "$candidate" ]; then
      NODE_BIN="$candidate"
    fi
  done
fi

if [ -z "$NODE_BIN" ]; then
  echo "po-backlog MCP server requires Node.js (>= 18), but no node binary was found." >&2
  exit 1
fi

exec "$NODE_BIN" "$DIR/mcp-server.mjs" "$@"
