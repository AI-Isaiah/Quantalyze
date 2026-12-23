#!/usr/bin/env bash
# Install a pinned release binary on a CI runner (Phase 310).
#
#   bash scripts/ci-pinned-bin.sh supabase|gitleaks
#
# Both tools used to be fetched on every run: a GitHub 403 on the Supabase CLI download
# and an API error inside the gitleaks action each turned main red with nothing wrong in
# the change. The archive is now kept by the actions/cache step before the call, keyed on
# this file, and downloaded only on a cache miss.
#
# THE CHECKSUM IS CHECKED ON EVERY USE, cached or fresh, before anything is extracted. The
# hashes are the release assets' sha256. They are never fetched beside the archive: a hash
# that comes with the file it vouches for proves nothing.
#
# The Supabase CLI version must equal the `supabase/setup-cli` version of the other
# workflows, and GITLEAKS_VERSION must be 8.25.0 or later: older scanners silently ignore
# the `[[allowlists]]` form of .gitleaks.toml. Tests hold both.
set -euo pipefail

SUPABASE_VERSION=2.98.2
SUPABASE_SHA256=0f59df9e6837e876f309e0b4f47005133c51296e85a02727b2927f33ed9adb2d
GITLEAKS_VERSION=8.30.1
GITLEAKS_SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb

name="${1:-}"
case "$name" in
  supabase)
    url="https://github.com/supabase/cli/releases/download/v${SUPABASE_VERSION}/supabase_linux_amd64.tar.gz"
    version="$SUPABASE_VERSION" sha256="$SUPABASE_SHA256"
    ;;
  gitleaks)
    url="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
    version="$GITLEAKS_VERSION" sha256="$GITLEAKS_SHA256"
    ;;
  *)
    echo "usage: ci-pinned-bin.sh supabase|gitleaks" >&2
    exit 2
    ;;
esac

cache_dir="${HOME}/.cache/ci-pinned-bin"
archive="${cache_dir}/${name}-${version}.tar.gz"
bin_dir="${RUNNER_TEMP}/ci-pinned-bin/${name}"
mkdir -p "$cache_dir" "$bin_dir"

if [ -f "$archive" ]; then
  echo "${name} ${version}: archive from the cache"
else
  echo "${name} ${version}: downloading ${url}"
  curl -fsSL -o "${archive}.part" "$url"
  mv "${archive}.part" "$archive"
fi
if ! printf '%s  %s\n' "$sha256" "$archive" | sha256sum -c -; then
  echo "::error::${name} ${version}: the archive does not match its pinned sha256. Nothing was extracted or run." >&2
  rm -f "$archive"
  exit 1
fi
tar -xzf "$archive" -C "$bin_dir" "$name"
echo "$bin_dir" >> "$GITHUB_PATH"

if [ "$name" = "supabase" ]; then
  # What supabase/setup-cli set: the CLI pulls its images from ghcr.io, where the job's
  # `docker login` applies.
  echo "SUPABASE_INTERNAL_IMAGE_REGISTRY=ghcr.io" >> "$GITHUB_ENV"
fi
