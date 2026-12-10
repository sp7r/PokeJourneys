#!/usr/bin/env bash
# The VM side of deploy/backup.ps1: stages copies of the PokeJourneys server's files in /tmp/pj-backup, readable by
# the SSH user, for the PC to copy, and prints each one's SHA-256 and name.
#   bash backup-remote.sh database       a fresh backup made by the server itself (POST /api/admin/backup), staged
#   bash backup-remote.sh releases       the release APKs on the server: name and size, one per line
#   bash backup-remote.sh stage <apk>... stages those APKs
#   bash backup-remote.sh clean          removes the staged copies
set -euo pipefail
data=/var/lib/pokejourneys
stage=/tmp/pj-backup
me=$(id -un)
case "${1:-}" in
    database)
        key=$(sudo cat "$data/admin-key.txt")
        curl -sf -X POST -H "X-Admin-Key: $key" http://127.0.0.1:5280/api/admin/backup > /dev/null
        name=$(sudo ls -1t "$data/backups" | grep -E '^journeys-[0-9]{8}-[0-9]{6}\.db$' | head -n 1)
        rm -rf "$stage"
        install -d -m 0700 "$stage"
        sudo install -m 0600 -o "$me" "$data/backups/$name" "$stage/$name"
        (cd "$stage" && sha256sum "$name")
        ;;
    releases)
        sudo find "$data/releases" -maxdepth 1 -name '*.apk' -printf '%f %s\n' | sort
        ;;
    stage)
        shift
        install -d -m 0700 "$stage"
        for apk in "$@"; do
            [[ $apk =~ ^[0-9A-Za-z.+-]+\.apk$ ]] || { printf 'Not a release file: %s\n' "$apk" >&2; exit 2; }
            sudo install -m 0600 -o "$me" "$data/releases/$apk" "$stage/$apk"
            (cd "$stage" && sha256sum "$apk")
        done
        ;;
    clean)
        rm -rf "$stage"
        ;;
    *)
        printf 'Usage: bash %s database | releases | stage <apk>... | clean\n' "$0" >&2
        exit 2
        ;;
esac
