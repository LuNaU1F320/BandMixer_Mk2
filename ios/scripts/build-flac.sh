#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD/build/deps"
for sdk in iphoneos iphonesimulator; do
  if [[ "$sdk" == iphoneos ]]; then arch=arm64; else arch=$(uname -m); fi
  cmake -S "$root/flac" -B "$root/flac-$sdk" -G Xcode \
    -DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT="$sdk" -DCMAKE_OSX_ARCHITECTURES="$arch" \
    -DCMAKE_OSX_DEPLOYMENT_TARGET=18.0 -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED=NO \
    -DBUILD_SHARED_LIBS=OFF -DBUILD_PROGRAMS=OFF -DBUILD_EXAMPLES=OFF -DBUILD_TESTING=OFF \
    -DBUILD_CXXLIBS=OFF -DWITH_OGG=OFF -DWITH_ASM=OFF -DINSTALL_MANPAGES=OFF
  cmake --build "$root/flac-$sdk" --config Release --target FLAC --parallel 3
done
# CMake's Xcode generator places each static archive under its configuration SDK directory.
device=$(find "$root/flac-iphoneos" -name libFLAC.a -type f | head -1)
simulator=$(find "$root/flac-iphonesimulator" -name libFLAC.a -type f | head -1)
test -n "$device" && test -n "$simulator"
if [[ ! -d "$root/FLAC.xcframework" ]]; then
  xcodebuild -create-xcframework -library "$device" -headers "$root/flac/include" \
    -library "$simulator" -headers "$root/flac/include" -output "$root/FLAC.xcframework"
fi
