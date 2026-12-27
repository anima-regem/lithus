#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if ! command -v npm >/dev/null 2>&1 && [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
  source "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use
  nvm use default
fi
if ! command -v npm >/dev/null 2>&1; then
  printf 'Lithus requires Node.js 20 or newer. Install it and run this launcher again.\n' >&2
  exit 1
fi
if [[ ! -d node_modules ]]; then
  npm install
fi
if [[ ! -f dist/src/index.js ]]; then
  npm run build
fi
exec npm start -- "$@"
