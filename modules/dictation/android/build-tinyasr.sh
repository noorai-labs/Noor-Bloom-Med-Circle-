#!/usr/bin/env bash
# Builds libbloomdictation.so (TinyASR and the JNI bridge) for every ABI of the app.
# CI runs this before Gradle. Needs rustup and ANDROID_NDK_ROOT. Without the result, the app builds and says dictation is unavailable.
set -euo pipefail

API=24
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/../fetch-tinyasr.sh"
rustup toolchain install "$RUSTUP_TOOLCHAIN" --profile minimal

tools="$ANDROID_NDK_ROOT/toolchains/llvm/prebuilt/linux-x86_64/bin"
build() {
  local abi=$1 target=$2 clang=$3 flags=${4:-}
  rustup target add "$target"
  (cd "$src" && RUSTFLAGS="$flags" cargo build --release --features c-api --target "$target")
  mkdir -p "$here/src/main/jniLibs/$abi"
  "$tools/$clang$API-clang" -shared -fPIC -O2 -Wall -Werror -I"$src/include" \
    "$here/src/main/cpp/dictation.c" "$src/target/$target/release/libtinyasr.a" \
    -o "$here/src/main/jniLibs/$abi/libbloomdictation.so" \
    -Wl,-s -Wl,--gc-sections -Wl,--exclude-libs,ALL -Wl,-z,max-page-size=16384 -ldl -lm
}
build arm64-v8a aarch64-linux-android aarch64-linux-android
build armeabi-v7a armv7-linux-androideabi armv7a-linux-androideabi "-C target-feature=+neon"
build x86_64 x86_64-linux-android x86_64-linux-android
build x86 i686-linux-android i686-linux-android

mkdir -p "$here/src/main/assets"
cp "$src/LICENSE" "$here/src/main/assets/tinyasr-LICENSE.txt"
