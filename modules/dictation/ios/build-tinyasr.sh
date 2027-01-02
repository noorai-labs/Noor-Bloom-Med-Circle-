#!/usr/bin/env bash
# Builds vendor/TinyASR.xcframework for iPhone and simulator. Run on a Mac with Xcode, before "pod install".
# The EAS hook in package.json runs it. Without the result, the app builds and says dictation is unavailable.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
source "$here/../fetch-tinyasr.sh"

if ! command -v rustup >/dev/null; then
  # The official installer at a fixed version and hash, kept inside the temporary folder.
  case "$(uname -m)" in
    arm64) arch=aarch64 hash=217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8 ;;
    *) arch=x86_64 hash=f97e49b1b02ec47930267463c8f1167971e1cef8b664ef98eabb891cdd420d40 ;;
  esac
  export RUSTUP_HOME="$work/rustup" CARGO_HOME="$work/cargo"
  export PATH="$CARGO_HOME/bin:$PATH"
  curl -fsSL --proto '=https' -o "$work/rustup-init" \
    "https://static.rust-lang.org/rustup/archive/1.29.4/$arch-apple-darwin/rustup-init"
  echo "$hash  $work/rustup-init" | shasum -a 256 -c -
  chmod +x "$work/rustup-init"
  "$work/rustup-init" -y -q --no-modify-path --default-toolchain none
fi
rustup toolchain install "$RUSTUP_TOOLCHAIN" --profile minimal

export IPHONEOS_DEPLOYMENT_TARGET=16.4
for target in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
  rustup target add "$target"
  (cd "$src" && rustup run "$RUSTUP_TOOLCHAIN" cargo build --release --features c-api --target "$target")
done

out="$src/target"
mkdir -p "$out/simulator"
lipo -create "$out/aarch64-apple-ios-sim/release/libtinyasr.a" "$out/x86_64-apple-ios/release/libtinyasr.a" \
  -output "$out/simulator/libtinyasr.a"
rm -rf "$here/vendor"
mkdir -p "$here/vendor/include"
cp "$src/include/tinyasr.h" "$here/vendor/include/"
cp "$src/LICENSE" "$here/vendor/tinyasr-LICENSE.txt"
xcodebuild -create-xcframework \
  -library "$out/aarch64-apple-ios/release/libtinyasr.a" \
  -library "$out/simulator/libtinyasr.a" \
  -output "$here/vendor/TinyASR.xcframework"
