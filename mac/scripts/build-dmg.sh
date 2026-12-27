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
scrcpy_version="v5.2"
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

fetch_archive() {
  local filename="$1"
  local url="$2"
  local checksum="$3"
  local archive="$cache/$filename"
  if [[ ! -f "$archive" ]] || ! verify_archive "$checksum" "$archive"; then
    local download="$work/$filename"
    curl --fail --silent --show-error --location --retry 3 \
      --output "$download" "$url"
    verify_archive "$checksum" "$download"
    mv -f "$download" "$archive"
  fi
}

install_runtime() {
  local distribution="node-$node_version-darwin-$1"
  local destination="$resources/runtime/$2"
  local archive="$distribution.tar.gz"
  fetch_archive "$archive" "https://nodejs.org/dist/$node_version/$archive" "$3"
  mkdir -p "$destination"
  tar -xOf "$cache/$archive" "$distribution/bin/node" > "$destination/node"
  chmod 755 "$destination/node"
  if [[ "$2" == arm64 ]]; then
    tar -xOf "$cache/$archive" "$distribution/LICENSE" > "$resources/Node-LICENSE.txt"
  fi
}

install_scrcpy() {
  local distribution="scrcpy-macos-$1-$scrcpy_version"
  local destination="$resources/runtime/$2/scrcpy"
  local archive="$distribution.tar.gz"
  fetch_archive "$archive" "https://github.com/Genymobile/scrcpy/releases/download/$scrcpy_version/$archive" "$3"
  mkdir -p "$destination"
  tar -xf "$cache/$archive" -C "$destination" --strip-components 1 \
    "$distribution/adb" "$distribution/scrcpy" "$distribution/scrcpy-server" \
    "$distribution/scrcpy.png" "$distribution/disconnected.png" "$distribution/LICENSE"
  codesign --force --sign - "$destination/adb"
  codesign --force --sign - "$destination/scrcpy"
}

install_scrcpy_notices() {
  local notices="$resources/Mirroring"
  local source="$notices/Source"
  local adb_archive="platform-tools_r37.0.4-darwin.zip"
  local scrcpy_source="scrcpy-source-$scrcpy_version.tar.gz"
  mkdir -p "$source"
  fetch_archive "$adb_archive" "https://dl.google.com/android/repository/$adb_archive" \
    afc79bd65189cd57bbd55ee86cecbf5ceac7df986eb44c089fe20b2797112045
  unzip -p "$cache/$adb_archive" platform-tools/NOTICE.txt > "$notices/ADB-NOTICE.txt"
  fetch_archive "$scrcpy_source" "https://codeload.github.com/Genymobile/scrcpy/tar.gz/refs/tags/$scrcpy_version" \
    c920f5d70b2eec242cf8f227e68ad01a8e75e2e7328ee579940d937986f2ff34
  fetch_archive ffmpeg-9.1.tar.xz https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz \
    1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
  fetch_archive libusb-1.0.30.tar.gz https://codeload.github.com/libusb/libusb/tar.gz/refs/tags/v1.0.30 \
    2ae28adb0bb9558c86135c4e1c11b320b0805461e207a64a6e520a114094bf07
  fetch_archive SDL-release-3.4.22.tar.gz https://codeload.github.com/libsdl-org/SDL/tar.gz/refs/tags/release-3.4.22 \
    57f2e10625fcc9190e3393d1c28dc9162e86c72414c50fff679d3e3c3519c349
  fetch_archive dav1d-1.5.5.tar.xz https://downloads.videolan.org/pub/videolan/dav1d/1.5.5/dav1d-1.5.5.tar.xz \
    ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e
  cp "$cache/$scrcpy_source" "$cache/ffmpeg-9.1.tar.xz" "$cache/libusb-1.0.30.tar.gz" \
    "$cache/SDL-release-3.4.22.tar.gz" "$cache/dav1d-1.5.5.tar.xz" "$source/"
  tar -xOf "$source/ffmpeg-9.1.tar.xz" ffmpeg-9.1/COPYING.LGPLv2.1 > "$notices/LGPL-2.1.txt"
  cp packaging/Mirroring-Notices.txt "$notices/"
}

install_runtime arm64 arm64 3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b
install_runtime x64 x86_64 c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741
install_scrcpy aarch64 arm64 d17e8898825532316eb8b15fb1cd2a2c23059d621b1d5ff5918469c7b2ecf454
install_scrcpy x86_64 x86_64 52abe47b42f851d0514c123fee6973e7973603a4f9fa61edadc77aac710daecc
install_scrcpy_notices

for arch in arm64 x86_64; do
  build_args=(--package-path "$mac_dir/native" --scratch-path "$work/swift-$arch" -c release --arch "$arch")
  swift build "${build_args[@]}" --product LithusApp
  binary_dir="$(swift build "${build_args[@]}" --show-bin-path)"
  cp "$binary_dir/LithusApp" "$work/Lithus-$arch"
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
