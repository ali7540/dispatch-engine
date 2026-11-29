#!/usr/bin/env bash
# Prints the PostGIS Docker image to use on this machine (ADR-0003).
# x86_64 → official image. arm64 (Apple Silicon) → multi-arch community image if it exists,
# otherwise the official amd64 image (Docker Desktop emulates it; slower but works).
set -euo pipefail
if [[ -n "${POSTGIS_IMAGE:-}" ]]; then echo "$POSTGIS_IMAGE"; exit 0; fi
arch="$(uname -m)"
if [[ "$arch" == "arm64" || "$arch" == "aarch64" ]]; then
  if docker manifest inspect imresamu/postgis:17-3.5 >/dev/null 2>&1; then
    echo "imresamu/postgis:17-3.5"; exit 0
  fi
fi
echo "postgis/postgis:17-3.5"
