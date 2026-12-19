#!/bin/bash
set -euo pipefail

# Xcode Cloud starts this hook in safari/ci_scripts, next to the Xcode project.
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "${CI_PRIMARY_REPOSITORY_PATH:-${SCRIPT_DIR}/../..}"

# WXT requires Node.js 22.12+.
has_recent_node() {
  command -v node >/dev/null 2>&1 && node -e '
    const [major, minor] = process.versions.node.split(".").map(Number);
    process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1);
  '
}

# Xcode Cloud provides Homebrew for build tools.
if ! has_recent_node; then
  export HOMEBREW_NO_AUTO_UPDATE=1
  export PATH="$(brew --prefix node@22)/bin:$PATH"
  # Homebrew can exit with an error after a download that it then recovers
  # from, with Node.js installed all the same. So go by whether Node.js is
  # there rather than by Homebrew's exit code, and try again if it is not.
  for attempt in 1 2 3; do
    brew install node@22 || echo "brew install node@22 reported an error (attempt ${attempt} of 3)"
    if has_recent_node; then
      break
    fi
  done
  if ! has_recent_node; then
    echo "Could not install Node.js 22.12 or newer with Homebrew" >&2
    exit 1
  fi
fi

node --version
npm --version
npm ci --include=dev --no-audit --no-fund
npm run compile
npm run build:safari:web

# The Xcode targets copy this output into the Safari extension during archiving.
test -f .output/safari-mv3/manifest.json
