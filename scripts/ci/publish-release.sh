#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 6 ]; then
  echo "usage: $0 <tag> <target> <title> <prerelease:true|false> <notes-file> <assets-dir>" >&2
  exit 2
fi

tag=$1
target=$2
title=$3
prerelease=$4
notes=$5
assets_dir=$6

shopt -s nullglob
assets=("$assets_dir"/*)
if [ "${#assets[@]}" -eq 0 ]; then
  echo "no release assets found in $assets_dir" >&2
  exit 1
fi

if gh release view "$tag" >/dev/null 2>&1; then
  edit=(gh release edit "$tag" --title "$title" --notes-file "$notes" --target "$target" --draft=false)
  if [ "$prerelease" = "true" ]; then
    edit+=(--prerelease)
  fi
  "${edit[@]}"
  gh release upload "$tag" "${assets[@]}" --clobber
else
  create=(gh release create "$tag" "${assets[@]}" --title "$title" --notes-file "$notes" --target "$target")
  if [ "$prerelease" = "true" ]; then
    create+=(--prerelease --latest=false)
  fi
  "${create[@]}"
fi
