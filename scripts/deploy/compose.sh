#!/usr/bin/env bash
# docker compose with the files this .env asks for: compose.sh ps
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_deploy_env
compose "$@"
