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

if [[ ! "$tag" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "invalid release tag: $tag" >&2
  exit 2
fi
if [[ ! "$target" =~ ^[0-9a-f]{40}$ ]]; then
  echo "release target must be a full lowercase commit SHA: $target" >&2
  exit 2
fi

shopt -s nullglob
assets=("$assets_dir"/*)
if [ "${#assets[@]}" -eq 0 ]; then
  echo "no release assets found in $assets_dir" >&2
  exit 1
fi

if git ls-remote --exit-code origin "refs/tags/$tag" >/dev/null 2>&1; then
  git fetch --force origin "refs/tags/$tag:refs/tags/$tag"
  tagged_commit=$(git rev-parse "$tag^{commit}")
  if [ "$tagged_commit" != "$target" ]; then
    echo "release tag $tag points to $tagged_commit, not target $target" >&2
    exit 1
  fi
else
  echo "creating tag $tag at $target"
  git push origin "$target:refs/tags/$tag"
fi

if gh release view "$tag" >/dev/null 2>&1; then
  edit=(gh release edit "$tag" --title "$title" --notes-file "$notes" --draft=false --latest=false)
  if [ "$prerelease" = "true" ]; then
    edit+=(--prerelease)
  fi
  "${edit[@]}"
  gh release upload "$tag" "${assets[@]}" --clobber
else
  create=(gh release create "$tag" "${assets[@]}" --title "$title" --notes-file "$notes" --verify-tag --latest=false)
  if [ "$prerelease" = "true" ]; then
    create+=(--prerelease)
  fi
  "${create[@]}"
fi
