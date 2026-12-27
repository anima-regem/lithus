#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != Darwin ]]; then
  printf 'Building a Lithus DMG requires macOS.\n' >&2
  exit 1
fi

mac_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$mac_dir"
version="$(node -p 'require("./package.json").version')"
node_version="v22.24.0"
cache="$mac_dir/.dmg-cache"
release="$mac_dir/release"
mkdir -p "$cache" "$release"
work="$(mktemp -d "$cache/build.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT

stage="$work/stage"
bundle="$stage/Lithus.app/Contents"
resources="$bundle/Resources"
app="$resources/app"
iconset="$work/AppIcon.iconset"
mkdir -p "$bundle/MacOS" "$app" "$iconset"

npm ci
npm run build
cp -R package.json package-lock.json dist public "$app/"
npm --prefix "$app" ci --omit=dev

verify_archive() {
  printf '%s  %s\n' "$1" "$2" | shasum -a 256 -c -s
}

install_runtime() {
  local distribution="node-$node_version-darwin-$1"
  local destination="$resources/runtime/$2"
  local checksum="$3"
  local archive="$cache/$distribution.tar.gz"
  if [[ ! -f "$archive" ]] || ! verify_archive "$checksum" "$archive"; then
    local download="$work/$distribution.tar.gz"
    curl --fail --silent --show-error --location --retry 3 \
      --output "$download" "https://nodejs.org/dist/$node_version/$distribution.tar.gz"
    verify_archive "$checksum" "$download"
    mv -f "$download" "$archive"
  fi
  mkdir -p "$destination"
  tar -xOf "$archive" "$distribution/bin/node" > "$destination/node"
  chmod 755 "$destination/node"
  if [[ "$2" == arm64 ]]; then
    tar -xOf "$archive" "$distribution/LICENSE" > "$resources/Node-LICENSE.txt"
  fi
}

install_runtime arm64 arm64 3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b
install_runtime x64 x86_64 c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741

sdk="$(xcrun --sdk macosx --show-sdk-path)"
for arch in arm64 x86_64; do
  xcrun swiftc -O -sdk "$sdk" -target "$arch-apple-macos12.0" \
    packaging/LithusLauncher.swift -o "$work/Lithus-$arch"
done
xcrun lipo -create "$work/Lithus-x86_64" "$work/Lithus-arm64" -output "$bundle/MacOS/Lithus"
xcrun swift packaging/GenerateIcon.swift "$iconset"
iconutil -c icns -o "$resources/AppIcon.icns" "$iconset"

cp packaging/Info.plist "$bundle/Info.plist"
plutil -replace CFBundleShortVersionString -string "$version" "$bundle/Info.plist"
plutil -replace CFBundleVersion -string "$version" "$bundle/Info.plist"
codesign --force --deep --sign - "$stage/Lithus.app"

ln -s /Applications "$stage/Applications"
dmg="Lithus-$version-universal.dmg"
hdiutil create -volname "Lithus" -srcfolder "$stage" -ov -format UDZO "$work/$dmg"
mv -f "$work/$dmg" "$release/$dmg"
printf 'Created %s\n' "$release/$dmg"
