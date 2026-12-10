#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 5 ]; then
  echo "usage: $0 <stable|nightly> <target> <version> <source-release-tag> <assets-dir>" >&2
  exit 2
fi

channel=$1
target=$2
version=$3
source_tag=$4
assets_dir=$5

case "$channel" in
  stable)
    tag=stable
    title="Saffron Stable"
    ;;
  nightly)
    tag=nightly
    title="Saffron Nightly"
    ;;
  *)
    echo "unsupported update feed channel: $channel" >&2
    exit 2
    ;;
esac

if [[ ! "$target" =~ ^[0-9a-f]{40}$ ]]; then
  echo "$channel target must be a full lowercase commit SHA: $target" >&2
  exit 2
fi
if ! node scripts/ci/assert-newer-version.mjs "$version" >/dev/null 2>&1; then
  echo "invalid $channel version: $version" >&2
  exit 2
fi

if [ "$channel" = "nightly" ]; then
  expected=(
    "saffron_nightly_windows_x86_64-setup.exe"
    "saffron_nightly_windows_x86_64-update.zip"
    "saffron_nightly_macos_arm64.dmg"
    "saffron_nightly_macos_arm64-update.zip"
    "saffron_nightly_linux_x86_64.AppImage"
    "saffron_nightly_linux_x86_64.deb"
    "saffron_nightly_linux_x86_64.rpm"
    "saffron_nightly_linux_arm64.AppImage"
    "saffron_nightly_linux_arm64.deb"
    "saffron_nightly_linux_arm64.rpm"
    "SHA256SUMS.txt"
    "update.json"
  )
else
  expected=(
    "saffron_stable_windows_x86_64-setup.exe"
    "saffron_stable_windows_x86_64-update.zip"
    "saffron_stable_macos_arm64.dmg"
    "saffron_stable_macos_arm64-update.zip"
    "saffron_stable_linux_x86_64.AppImage"
    "saffron_stable_linux_x86_64.deb"
    "saffron_stable_linux_x86_64.rpm"
    "saffron_stable_linux_arm64.AppImage"
    "saffron_stable_linux_arm64.deb"
    "saffron_stable_linux_arm64.rpm"
    "SHA256SUMS.txt"
    "update.json"
  )
fi

assets=()
for file in "${expected[@]}"; do
  if [ ! -f "$assets_dir/$file" ]; then
    echo "missing $channel feed asset: $file" >&2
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
      echo "existing $channel update.json could not be downloaded; refusing to overwrite it" >&2
      exit 1
    fi
    current_version=$(node -e 'const fs=require("fs");const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(typeof m.version!=="string")process.exit(2);process.stdout.write(m.version)' "$workdir/update.json")
    if [ "$current_version" != "$version" ] || [ "$current_target" != "$target" ]; then
      node scripts/ci/assert-newer-version.mjs "$version" "$current_version"
    fi
  elif [ "$current_target" != "$target" ]; then
    echo "existing $channel release has no update.json and points at another target; refusing to overwrite it" >&2
    exit 1
  else
    echo "existing $channel release has no update.json; recovering interrupted publication for the same target"
  fi
fi

echo "moving $tag tag to $target"
git push --force origin "$target:refs/tags/$tag"

if [ "$channel" = "nightly" ]; then
  cat > "$notes" <<EOF2
Rolling Nightly build for Saffron $version.

Nightly builds are unstable prerelease software. This release uses fixed asset names so each main build replaces the previous installers and update payloads. Complete release notes are published in rolling release $source_tag.
EOF2
  latest_args=(--latest)
else
  cat > "$notes" <<EOF2
Current stable release for Saffron $version.

This release uses fixed asset names so each stable release replaces the previous installers and update payloads. Complete release notes are published in release $source_tag.
EOF2
  latest_args=(--latest=false)
fi

if gh release view "$tag" >/dev/null 2>&1; then
  gh release edit "$tag" --title "$title" --notes-file "$notes" --draft=false --prerelease=false
  gh release edit "$tag" "${latest_args[@]}"
else
  gh release create "$tag" --title "$title" --notes-file "$notes" --verify-tag --prerelease=false "${latest_args[@]}"
fi
payload_count=$((${#assets[@]} - 1))
payloads=("${assets[@]:0:$payload_count}")
manifest=("${assets[@]:$payload_count:1}")
gh release upload "$tag" "${payloads[@]}" --clobber
gh release upload "$tag" "${manifest[@]}" --clobber
