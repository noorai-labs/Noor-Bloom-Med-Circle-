# Sourced by android/build-tinyasr.sh and ios/build-tinyasr.sh. Sets $src to the pinned TinyASR code.
COMMIT=82df8aaa266baacd80f54f80459028dd24e55b31
export RUSTUP_TOOLCHAIN=1.101.0

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
src="$work/tinyasr"

# Only the code: the repository also holds about 2 GB of models.
git init -q "$src"
git -C "$src" remote add origin https://github.com/dkaraush/tinyasr.git
git -C "$src" config remote.origin.promisor true
git -C "$src" config remote.origin.partialclonefilter blob:none
git -C "$src" sparse-checkout set --no-cone /src/ /include/ /Cargo.toml /LICENSE
git -C "$src" fetch -q --depth 1 --filter=blob:none origin "$COMMIT"
git -C "$src" checkout -q FETCH_HEAD
