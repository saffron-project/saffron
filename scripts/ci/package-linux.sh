#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <version> <amd64|arm64>" >&2
  exit 2
fi

version=$1
goarch=$2
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"

case "$goarch" in
  amd64) appimage_arch=x86_64; package_arch=x86_64 ;;
  arm64) appimage_arch=aarch64; package_arch=arm64 ;;
  *) echo "unsupported linux architecture: $goarch" >&2; exit 2 ;;
esac

bin=build/bin
release_dir="$bin/release"
mkdir -p "$bin" "$release_dir"
rm -rf "$bin/appimage-build"
rm -f \
  "$bin/saffron-${appimage_arch}.AppImage" \
  "$bin/saffron.deb" \
  "$bin/saffron.rpm" \
  "$release_dir/saffron_${version}_linux_"*

export GOOS=linux
export GOARCH="$goarch"
export CGO_ENABLED=1
export VERSION="$version"
export GIT_COMMITTER_NAME="Saffron contributors"
export GIT_COMMITTER_EMAIL="saffron-project@users.noreply.github.com"

if [ "${SAFFRON_REQUIRE_UPDATE_KEY:-false}" = "true" ] && [ -z "${UPDATE_SIGNING_PUBLIC_KEY:-}" ]; then
  echo "UPDATE_SIGNING_PUBLIC_KEY is required for releases" >&2
  exit 2
fi
update_version=${UPDATE_VERSION:-$version}
ldflags="-w -s -X saffron/internal/app.version=${version} -X saffron/internal/app.updateVersion=${update_version}"
if [ -n "${UPDATE_SIGNING_PUBLIC_KEY:-}" ]; then
  ldflags="${ldflags} -X saffron/internal/app.updatePublicKey=${UPDATE_SIGNING_PUBLIC_KEY}"
fi

go build -tags production -trimpath -buildvcs=false -ldflags="$ldflags" -o "$bin/saffron" .

wails3 generate appimage \
  -binary "$bin/saffron" \
  -icon build/linux/saffron.png \
  -desktopfile build/linux/saffron.desktop \
  -outputdir "$bin" \
  -builddir "$bin/appimage-build"

mv "$bin/saffron-${appimage_arch}.AppImage" "$release_dir/saffron_${version}_linux_${package_arch}.AppImage"

wails3 tool package -name saffron -format deb -config ./build/linux/nfpm/nfpm.yaml -out "$bin"
mv "$bin/saffron.deb" "$release_dir/saffron_${version}_linux_${package_arch}.deb"

wails3 tool package -name saffron -format rpm -config ./build/linux/nfpm/nfpm.yaml -out "$bin"
mv "$bin/saffron.rpm" "$release_dir/saffron_${version}_linux_${package_arch}.rpm"

printf 'created linux packages in %s\n' "$release_dir"
