#!/usr/bin/env bash
# Prints one setting from the environment or .env, or the default: env-get.sh RESLOPE_PORT 4300
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_env
printf '%s\n' "${!1:-${2:-}}"
