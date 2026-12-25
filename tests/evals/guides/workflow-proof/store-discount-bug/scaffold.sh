#!/usr/bin/env bash
# Copies the fixture files beside this script into the empty workspace (run with --scaffold).
set -euo pipefail
cp -R "$(dirname "$0")/workspace/." .
