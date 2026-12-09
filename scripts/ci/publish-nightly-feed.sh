#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 4 ]; then
  echo "usage: $0 <target> <version> <rolling-tag> <assets-dir>" >&2
  exit 2
fi

target=$1
version=$2
rolling_tag=$3
assets_dir=$4
tag=nightly
title="Saffron Nightly"

if [[ ! "$target" =~ ^[0-9a-f]{40}$ ]]; then
  echo "nightly target must be a full lowercase commit SHA: $target" >&2
  exit 2
fi
if ! node scripts/ci/assert-newer-version.mjs "$version" >/dev/null 2>&1; then
  echo "invalid nightly version: $version" >&2
  exit 2
fi

expected=(
  "saffron_nightly_windows_x86_64-update.zip"
  "saffron_nightly_macos_arm64-update.zip"
  "saffron_nightly_linux_x86_64.AppImage"
  "saffron_nightly_linux_arm64.AppImage"
  "update.json"
)
assets=()
for file in "${expected[@]}"; do
  if [ ! -f "$assets_dir/$file" ]; then
    echo "missing nightly feed asset: $file" >&2
    exit 1
  fi
  assets+=("$assets_dir/$file")
done

workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
notes=$workdir/notes.md

if gh release view "$tag" >/dev/null 2>&1; then
  current_target=$(git ls-remote origin "refs/tags/$tag" | cut -f1)
  release_assets=$(gh release view "$tag" --json assets --jq '.assets[].name')
  if printf '%s\n' "$release_assets" | grep -Fxq update.json; then
    if ! gh release download "$tag" --pattern update.json --dir "$workdir" --clobber >/dev/null 2>&1; then
      echo "existing nightly update.json could not be downloaded; refusing to overwrite it" >&2
      exit 1
    fi
    current_version=$(node -e 'const fs=require("fs");const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(typeof m.version!=="string")process.exit(2);process.stdout.write(m.version)' "$workdir/update.json")
    if [ "$current_version" != "$version" ] || [ "$current_target" != "$target" ]; then
      node scripts/ci/assert-newer-version.mjs "$version" "$current_version"
    fi
  elif [ "$current_target" != "$target" ]; then
    echo "existing nightly release has no update.json and points at another target; refusing to overwrite it" >&2
    exit 1
  else
    echo "existing nightly release has no update.json; recovering interrupted publication for the same target"
  fi
fi

echo "moving $tag tag to $target"
git push --force origin "$target:refs/tags/$tag"

cat > "$notes" <<EOF2
Rolling prerelease update feed for Saffron $version.

This release uses fixed asset names so each main build replaces the previous update payload. Installers and complete release notes are published in rolling release $rolling_tag.
EOF2

if gh release view "$tag" >/dev/null 2>&1; then
  gh release edit "$tag" --title "$title" --notes-file "$notes" --draft=false --prerelease
else
  gh release create "$tag" --title "$title" --notes-file "$notes" --verify-tag --prerelease --latest=false
fi
payloads=("${assets[@]:0:4}")
manifest=("${assets[@]:4}")
gh release upload "$tag" "${payloads[@]}" --clobber
gh release upload "$tag" "${manifest[@]}" --clobber
