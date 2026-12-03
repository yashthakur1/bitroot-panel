#!/usr/bin/env bash
# release-check.sh <tag> — is this tag releasable, and does npm need a publish?
# Prints publish=yes or publish=no; explains itself on stderr.
set -euo pipefail
tag="$1"
version() { node -p "require('./$1').version"; }
die() { echo "error: $*" >&2; exit 1; }

panel="$(version package.json)"
cli="$(version cli/package.json)"
[ "$tag" = "v$panel" ] || die "tag $tag does not match package.json version $panel"

if [ "$tag" = "v$cli" ]; then
  # Re-running a failed release must get past a publish that already happened.
  if [ "$(npm view "bitpanel@$cli" version 2>/dev/null || true)" = "$cli" ]; then
    echo "bitpanel@$cli is already on npm" >&2
    echo "publish=no"
  else
    echo "launcher $cli will be published" >&2
    echo "publish=yes"
  fi
  exit 0
fi

git rev-parse -q --verify "refs/tags/v$cli" >/dev/null || die "cli/package.json is $cli, but there is no tag v$cli"
git diff --quiet "v$cli" HEAD -- cli || die "cli/ changed since v$cli: set cli/package.json to $panel so it is published"
echo "launcher unchanged since $cli; npm skipped" >&2
echo "publish=no"
