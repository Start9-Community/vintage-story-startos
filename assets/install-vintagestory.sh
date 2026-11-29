#!/bin/bash
# Installs the Vintage Story dedicated server in the data volume, from Anego
# Studios' own release API and CDN. The package ships no game files: this runs
# as a oneshot before every start (startos/main.ts).
#
# Usage: install-vintagestory <version|latest>
#   <version>  that stable release, e.g. 1.22.7 (by default the one this
#              package was tested with, `catalogGameVersion` in startos/utils.ts)
#   latest     the latest stable release, looked up on every start
#
# Nothing is downloaded when the wanted release is already installed, and the
# server never goes back to an older release than the installed one.
#
# The server lives in ${ROOT}/<version>/, with ${ROOT}/current pointing at the
# one to run. Backups leave ${ROOT} out (startos/backups.ts): it is downloaded
# again after a restore.
#
# Progress goes to ${ROOT}/status as one line, shown by the "Game Files"
# health check (gameFilesHealth in startos/utils.ts):
#   checking
#   downloading <version> <bytes>
#   installing <version>
#   ready <version> [<reason> <wanted version>]
#   failed <reason> [<wanted version>]
# where <reason> is offline, unknown, download, md5, dotnet or older.
set -euo pipefail

WANTED="${1:?usage: install-vintagestory <version|latest>}"
ROOT=/data/start9/server
API=https://api.vintagestory.at
CDN=https://cdn.vintagestory.at/
VERSION_RE='^[0-9]+\.[0-9]+\.[0-9]+$'

mkdir -p "${ROOT}"
status() {
  printf '%s\n' "$*" >"${ROOT}/status.tmp"
  mv -f "${ROOT}/status.tmp" "${ROOT}/status"
}

installed=""
if [ -L "${ROOT}/current" ] && [ -f "${ROOT}/current/VintagestoryServer.dll" ]; then
  installed="$(basename "$(readlink "${ROOT}/current")")"
fi

# A release that cannot be installed leaves the installed one running; with
# nothing installed, the service cannot start.
give_up() { # <reason> [<wanted version>]
  rm -rf "${ROOT}/download.tar.gz" "${ROOT}/incoming"
  if [ -n "${installed}" ]; then
    echo "Vintage Story: keeping server ${installed} (${1}${2:+, not installing $2})"
    status ready "${installed}" "$1" "${2:-}"
    exit 0
  fi
  echo "Vintage Story: cannot install the game server (${1}${2:+, release $2})" >&2
  status failed "$1" "${2:-}"
  exit 1
}

status checking
if [ "${WANTED}" = latest ]; then
  target="$(curl -fsS --max-time 30 "${API}/lateststable.txt" | tr -d '[:space:]')" || target=""
  [[ "${target}" =~ ${VERSION_RE} ]] || give_up offline
else
  target="${WANTED}"
  [[ "${target}" =~ ${VERSION_RE} ]] || give_up unknown "${target}"
fi

if [ "${installed}" = "${target}" ]; then
  echo "Vintage Story: server ${installed} is installed"
  status ready "${installed}"
  exit 0
fi
# Never go back to an older release: a world saved by a newer game may not
# load in an older one.
if [ -n "${installed}" ] &&
  [ "$(printf '%s\n%s\n' "${target}" "${installed}" | sort -V | tail -1)" = "${installed}" ]; then
  give_up older "${target}"
fi

releases="$(curl -fsS --max-time 60 "${API}/stable.json")" || give_up offline "${target}"
release="$(jq -r --arg v "${target}" \
  '.[$v].linuxserver // empty | "\(.urls.cdn) \(.md5)"' <<<"${releases}")" ||
  give_up offline "${target}"
[ -n "${release}" ] || give_up unknown "${target}"
read -r url md5 <<<"${release}"
[[ "${url}" == "${CDN}"* && "${md5}" =~ ^[0-9a-f]{32}$ ]] || give_up download "${target}"

size="$(curl -fsSI --max-time 30 "${url}" | tr -d '\r' |
  awk 'tolower($1) == "content-length:" { n = $2 } END { print n + 0 }')" || size=0
echo "Vintage Story: downloading server ${target} from ${url}"
status downloading "${target}" "${size}"
curl -fsSL --retry 3 --max-time 1800 -o "${ROOT}/download.tar.gz" "${url}" ||
  give_up download "${target}"
echo "${md5}  ${ROOT}/download.tar.gz" | md5sum -c --status - || give_up md5 "${target}"

status installing "${target}"
rm -rf "${ROOT}/incoming"
mkdir "${ROOT}/incoming"
tar -xzf "${ROOT}/download.tar.gz" -C "${ROOT}/incoming" || give_up download "${target}"
rm -f "${ROOT}/download.tar.gz"

# The server names the .NET version it was built for; the image carries one
# runtime. A release that needs another one waits for a package update.
need="$(jq -r '.runtimeOptions.tfm // empty' \
  "${ROOT}/incoming/VintagestoryServer.runtimeconfig.json" 2>/dev/null |
  sed -n 's/^net\([0-9]*\)\..*/\1/p')" || need=""
have="$(dotnet --list-runtimes | sed -n 's/^Microsoft\.NETCore\.App \([0-9]*\)\..*/\1/p' |
  sort -n | tail -1)"
if [ -z "${need}" ] || [ "${need}" != "${have}" ]; then
  echo "Vintage Story: server ${target} needs .NET ${need:-?}, this package has .NET ${have}"
  give_up dotnet "${target}"
fi

rm -rf "${ROOT:?}/${target}"
mv "${ROOT}/incoming" "${ROOT}/${target}"
ln -sfn "${target}" "${ROOT}/current.new"
mv -Tf "${ROOT}/current.new" "${ROOT}/current"

# Older releases are not needed again (see "never go back" above).
for dir in "${ROOT}"/*; do
  name="$(basename "${dir}")"
  if [ -d "${dir}" ] && [ ! -L "${dir}" ] && [ "${name}" != "${target}" ] &&
    [[ "${name}" =~ ${VERSION_RE} ]]; then
    rm -rf -- "${dir}"
  fi
done

echo "Vintage Story: server ${target} installed"
status ready "${target}"
