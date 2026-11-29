# Updating the upstream version

Upstream is the official Vintage Story Linux server, `vs_server_linux-x64_<version>.tar.gz`. The package does not carry it: `assets/install-vintagestory.sh` downloads it on start. By default it downloads the release named by `catalogGameVersion` in `startos/utils.ts`, so **a game update reaches users through a package release** (users who chose _Latest stable release_ in Configure Server get it on their next restart). The package pins:

- the **.NET runtime base image** (`FROM` in `Dockerfile`): a game release built for another .NET major version is not installed until this changes;
- the **game release** `catalogGameVersion` in `startos/utils.ts`, which the world-rule catalog (`startos/worldConfigCatalog.ts`) is generated from, and which is also the `<game version>` part of the package version.

Every new stable game release therefore calls for a package release.

## Determining the upstream version

Latest stable game version:

```bash
curl -s https://api.vintagestory.at/lateststable.txt
```

The .NET major version the server needs is the `tfm` in `VintagestoryServer.runtimeconfig.json` inside its archive (`net10.0` → .NET 10). Tags for the base image:

```bash
curl -s https://mcr.microsoft.com/v2/dotnet/runtime/tags/list | jq -r '.tags[]' | grep -E '^10\.0\.[0-9]+-noble$'
```

## Applying the bump

1. `Dockerfile`: if the server's `tfm` changed, or a newer runtime patch exists, update the `FROM mcr.microsoft.com/dotnet/runtime:<tag>` line.
2. Regenerate the world-rule catalog from the new server, so Game Rules and Game Rules (JSON) validate against the new game's rules:

   ```bash
   curl -fsSLO https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_<version>.tar.gz
   mkdir -p /tmp/vs && tar -xzf vs_server_linux-x64_<version>.tar.gz -C /tmp/vs
   python3 scripts/extract-world-config.py /tmp/vs <version> > startos/worldConfigCatalog.ts
   npx prettier --write startos/worldConfigCatalog.ts
   ```

   Then check that every code in `curatedRules` (`startos/actions/editGameRules.ts`) still exists: `npx tsc --noEmit` fails if one was removed.

3. `startos/utils.ts`: set `catalogGameVersion` to that game version. This is what makes default installs download it.
4. `startos/versions/current.ts`: set `version` to `<game version>:0` and write new `releaseNotes`. If `current.ts` still carries an `up` migration (the one in `1.22.7:3` converts one-world installs), first copy the whole file to a historical version file named after it, `v` + the version with `:` replaced by `_` (e.g. `startos/versions/v1.22.7_3.ts`, export renamed to match), list it under `other` in `startos/versions/index.ts`, and drop the migration from `current.ts`: installs still on an older version need it.
