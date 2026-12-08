#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "usage: $0 <version>" >&2
  exit 2
fi

version=$1
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"

bin=build/bin
release_dir="$bin/release"
app="$bin/Saffron.app"
mkdir -p "$bin" "$release_dir"
rm -rf "$app" "$release_dir/saffron_${version}_macos_arm64.dmg" "$bin/Saffron.dmg"

export GOOS=darwin
export GOARCH=arm64
export CGO_ENABLED=1
export MACOSX_DEPLOYMENT_TARGET=12.0
export CGO_CFLAGS="-mmacosx-version-min=12.0"
export CGO_LDFLAGS="-mmacosx-version-min=12.0"

go build -tags production -trimpath -buildvcs=false -ldflags="-w -s -X main.version=$version" -o "$bin/saffron" .

mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$bin/saffron" "$app/Contents/MacOS/saffron"
cp build/darwin/icons.icns "$app/Contents/Resources/icons.icns"
cp build/darwin/Info.plist "$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $version" "$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$app/Contents/Info.plist"

xattr -cr "$app"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"

wails3 tool package \
  --format dmg \
  --name "Saffron" \
  --out "$bin" \
  --volume-icon "build/darwin/icons.icns" \
  --file-icon "build/darwin/icons.icns"

cp "$bin/Saffron.dmg" "$release_dir/saffron_${version}_macos_arm64.dmg"
printf 'created %s\n' "$release_dir/saffron_${version}_macos_arm64.dmg"
