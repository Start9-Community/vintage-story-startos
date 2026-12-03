<p align="center">
  <img src="icon.png" alt="Vintage Story Logo" width="21%">
</p>

# Vintage Story on StartOS

> Everything not listed in this document should behave the same as upstream Vintage Story.
> If a feature, setting, or behavior is not mentioned here, the upstream
> documentation is accurate and fully applicable — see the Documentation section of
> `instructions.md` for links.

A dedicated server for [Vintage Story](https://www.vintagestory.at/), the survival sandbox game by Anego Studios. The package downloads the official Linux server from Anego Studios when it starts (it ships no game files), in the release it was tested with unless another is chosen, owns a handful of its settings through StartOS actions, keeps several worlds of which it runs one at a time, and reaches its console through a named pipe so the whitelist and admin roles can be managed without joining the game.

## Table of Contents

- [Image and Container Runtime](#image-and-container-runtime)
- [Volume and Data Layout](#volume-and-data-layout)
- [File Models](#file-models)
- [Dependencies](#dependencies)
- [Network Access and Interfaces](#network-access-and-interfaces)
- [Installation and First-Run Flow](#installation-and-first-run-flow)
- [Actions](#actions)
- [Tasks](#tasks)
- [Health Checks](#health-checks)
- [Backups and Restore](#backups-and-restore)
- [Limitations and Differences](#limitations-and-differences)
- [Quick Reference for AI Consumers](#quick-reference-for-ai-consumers)

## Image and Container Runtime

There is no upstream Docker image; the package builds its own from `Dockerfile`. The image holds no game files: the server is downloaded into the volume on start (see [Game Server Download and Updates](#game-server-download-and-updates)).

| Item          | Value                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base image    | Microsoft's .NET runtime image (`mcr.microsoft.com/dotnet/runtime`, Ubuntu), plus `curl`, `jq` and `ca-certificates` for the download                   |
| Game server   | The official `vs_server_linux-x64` archive, downloaded from `cdn.vintagestory.at` to `/data/start9/server/<version>/` and MD5-checked; not in the image |
| Architectures | x86_64 only — Anego Studios publishes no Linux server for ARM, and the archive carries x64 native libraries (SQLite, Zstd, SkiaSharp)                   |
| User          | `app` (uid 1654), which ships with the base image                                                                                                       |
| Entrypoint    | Custom: `start-vintagestory` (`assets/start-vintagestory.sh`); the download is `install-vintagestory` (`assets/install-vintagestory.sh`)                |

`start-vintagestory` creates the named pipe `/data/start9/console`, feeds it to the server's standard input, and runs `dotnet VintagestoryServer.dll --dataPath /data` from `/data/start9/server/current`. On `SIGTERM` it writes `/stop` into the pipe, so the game saves the world and exits on its own, then removes the pipe.

One subcontainer: **`vintage-story-sub`** — it runs the oneshots and the game server. Attach with `start-cli package attach vintage-story -n vintage-story-sub -- <cmd>`.

### Game Server Download and Updates

**Game Version** in **Configure Server** decides which release runs:

| Choice                                             | Release installed                                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------------- |
| **This package's release (recommended)** — default | the one this package was tested with (`catalogGameVersion` in `startos/utils.ts`) |
| **Latest stable release**                          | `https://api.vintagestory.at/lateststable.txt`, looked up on every start          |
| **A specific release**                             | the version typed in (three dot-separated numbers)                                |

By default the game therefore changes only with a package update, so a game release is never run before the package has been tested with it. With **Latest stable release**, restarting the service updates the game.

The `install-server` oneshot runs `install-vintagestory <version|latest>` as root before every start:

1. If the wanted release is the installed one, it stops there: no network access at all (except the lookup for **Latest stable release**).
2. It never installs a release older than the installed one, because a world saved by a newer game may not load in an older one; the installed release keeps running and **Game Files** says so.
3. Otherwise it takes the release's URL and MD5 from `https://api.vintagestory.at/stable.json` (`linuxserver`); a version missing there is refused as not a stable release. It accepts only a URL on `https://cdn.vintagestory.at/`, downloads the archive (about 50 MB), checks the MD5, and unpacks it (about 320 MB).
4. It checks the .NET version the release names (`tfm` in `VintagestoryServer.runtimeconfig.json`) against the image's runtime. A release built for another .NET major version is not installed: it needs a package update that changes the base image.
5. It switches `start9/server/current` to the new release and deletes the older ones.

If any step fails while a server is installed (no internet, unknown release, failed download, MD5 mismatch, .NET mismatch, older release), that server keeps running and the next start tries again. With nothing installed, the oneshot fails and the service does not start; the **Game Files** health check says why. Players' clients may need the same release as the server to join.

The world-rule catalog (`startos/worldConfigCatalog.ts`) is generated from one release, the one named in the package version. A newer game may add rules the package's Game Rules forms do not offer yet; they keep their default values and can still be set with **Run Console Command** (`/worldconfig`).

## Volume and Data Layout

Everything lives in the one volume, mounted at the server's data path.

| Volume | Mount point | Contents                                                                                                                                          |
| ------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main` | `/data`     | The game's whole data path: `serverconfig.json`, `Saves/` (the worlds), `Playerdata/`, `Mods/`, `ModConfig/`, `Logs/`, `Backups/`, `BackupSaves/` |

Package-owned files inside it:

- `start9/server/` — the downloaded game server: `<version>/` (the unpacked release), `current` (a link to the one to run), `status` (what the download step is doing, read by the **Game Files** health check), and `download.tar.gz` while a download runs. Not backed up.
- `start9/store.json` — the settings StartOS actions write (see [File Models](#file-models)).
- `start9/console` — the console pipe; exists only while the server runs.
- `start9/exports/` — files being handed to the browser (**Copy World** downloads); StartOS deletes each one once delivered.
- `start9/uploads/` — files arriving from the browser (**Import World**, a rules file for **Game Rules (JSON)**); each is checked, then moved into place or deleted.

**Worlds.** Each world is one SQLite file, `Saves/<id>.vcdbs`, where `<id>` is a lower-case, dash-separated name the package derives from the world's display name (`default` for the first world, the game's own default file name). The server runs exactly one, the **active world**: the package points `WorldConfig.SaveFileLocation` at `Saves/<activeWorld>.vcdbs`. While the server runs, the game also keeps `<file>-wal` and `<file>-shm` journal files next to the active world; a clean stop folds them back in. A `Saves/*.vcdbs` file copied in by hand appears in the world list too.

Pointing the game at a file that does not exist makes it create a new world there, from the name, seed, play style and rules in `WorldConfig`. An existing world keeps its own seed, name and rules: the game logs `Using world seed: <config seed>` even when it loads an existing world, but `/info seed` shows that the world's own seed is the one in use. So switching worlds never alters a world.

Every start ends with a `chown -R app:app /data`, so files dropped into the volume by hand (mods, a world) are readable by the server.

## File Models

The package keeps its own settings in `store.json` and copies them into the game's `serverconfig.json` before every start.

**`start9/store.json`** (JSON, package-owned). Seeded with defaults on every init (`merge` keeps existing values). Holds:

- `server` (name, description, welcome message, password, max players, PvP) — written by **Configure Server**;
- `whitelistEnabled` — written by **Manage Whitelist**; `true` until then, matching the game's own default;
- `owner` — `{ name, pending }`: the account named in **Configure Server**'s _Your Account Name_. `pending` is set when the name changes and cleared once the game lists that name as whitelisted and admin (see [Installation and First-Run Flow](#installation-and-first-run-flow));
- `performance` (`viewDistance`, `reducedThreads`, `passTimeWhenEmpty`) — `viewDistance` and `reducedThreads` written by **Performance**, `passTimeWhenEmpty` by **Game Rules**;
- `gameVersion` — `{ mode, version }`, `mode` being `package` (the default), `latest` or `pinned` (with `version`); written by **Configure Server**. Passed to `install-vintagestory` as a version or `latest`;
- `activeWorld` — the id of the world the server runs; written by **Switch World**, and by **New World** / **Import World** with _Play It Now_;
- `worlds` — one entry per world id: `name`, `seed`, `game` (`playStyle`, and `rules`: only the world rules that differ from the play style's own values) and `rulesKnown`. The active world's `name` and `seed` are written by **Configure Server** (only before that world exists), its `game` by **Game Rules** and **Game Rules (JSON)**; other entries by the Worlds actions. `rulesKnown` is `false` for a world the package did not create (imported, or found on disk): its real seed and rules live in the file and the package does not claim to know them.

`main` watches `server`, `performance`, `gameVersion`, `activeWorld` and the active world's entry, so a change to any of them restarts the game; a change to `whitelistEnabled` or to another world's entry does not.

**`startos/worldConfigCatalog.ts`** is not a file on the volume but the package's copy of the game's world-rule catalog (64 rules with their types, allowed values and defaults, plus the 5 play-style presets), generated from the official server's `Mods/VSSurvivalMod.dll` and `Mods/VSCreativeMod.dll` by `scripts/extract-world-config.py`. Every rule value the package writes or sends is validated against it.

**`serverconfig.json`** (JSON, game-owned). Never written before it exists: on the first start the `generate-config` oneshot runs the game's own `--genconfig`, because a partial file has no roles and the server refuses to start without them. Then, before every start, the `apply-config` oneshot merges in:

| Key                                                                                       | Value                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ServerName`, `ServerDescription`, `WelcomeMessage`, `Password`, `MaxClients`, `AllowPvP` | from `store.json` `server`                                                                                                                                                                                      |
| `MaxChunkRadius`, `PassTimeWhenEmpty`                                                     | from `store.json` `performance`                                                                                                                                                                                 |
| `WorldConfig.PlayStyle`, `PlayStyleLangCode`, `WorldType`, `WorldConfiguration`           | from the active world's `game` in `store.json`: the play style, its preset values and the overrides — **only while the active world's file does not exist**                                                     |
| `WorldConfig.WorldName`, `WorldConfig.Seed`                                               | from the active world's entry in `store.json`, **only while its file does not exist** — the game ignores them for an existing world, and leaving the last created world's values in place keeps the logs honest |
| `WhitelistMode`                                                                           | `2` (on) or `1` (off) from `store.json`                                                                                                                                                                         |
| `Port`                                                                                    | `42420`                                                                                                                                                                                                         |
| `Ip`                                                                                      | `null` (all addresses)                                                                                                                                                                                          |
| `Upnp`                                                                                    | `false`                                                                                                                                                                                                         |
| `WorldConfig.SaveFileLocation`                                                            | `/data/Saves/<activeWorld>.vcdbs`                                                                                                                                                                               |

Those keys are re-asserted on every start, so a hand edit or an in-game `/serverconfig` change to them reverts at the next restart — change them through the actions instead. Every other key (roles, tick rates, `AdvertiseServer`, mod lists…) belongs to the user and the game: a hand edit made while the service is stopped, or an in-game `/serverconfig` command, survives.

`apply-config` reads the file, changes those keys and writes it back whole (so `WorldConfiguration` is replaced, never merged with stale rules).

**World rules after creation.** Once a world's file exists the game keeps the world rules inside the world itself and no longer reads `WorldConfig` from `serverconfig.json` for them (observed: a rule changed in the world survives a restart while `serverconfig.json` still holds the old value). The package changes them on a live server with `/worldconfig <rule> <value>`; the game answers "Restart game world or server to apply changes", and the restart that follows the `store.json` write applies them. A `/worldconfig` change made in game is kept by the world but not seen by the package, which only knows what it last set. Rule changes always apply to the active world.

**`Playerdata/playerswhitelisted.json` and `Playerdata/playerdata.json`** are the game's own files. The package only reads them (to prefill **Manage Whitelist** and **Manage Admins** and to confirm their changes); the game writes them when it handles the console commands those actions send.

No environment variables are managed by the package. **Performance**'s thread setting is passed as the game's `--reducedthreads` command-line option (`serverArgs` in `startos/utils.ts`, forwarded by `start-vintagestory`).

## Dependencies

None.

## Network Access and Interfaces

One interface, for the game protocol.

| Interface id | Type  | Port  | Protocol | Purpose                                     |
| ------------ | ----- | ----- | -------- | ------------------------------------------- |
| `game`       | `p2p` | 42420 | TCP      | The address players enter under Multiplayer |

The server also binds UDP 42420, but a single StartOS port binding forwards TCP only; the UDP channel is not reachable from outside. The game handles this itself: when no UDP arrives from a client it logs `UDP: Server did not receive any UDP packets from Client N, telling the client to send positions over TCP.` and play continues over TCP. That line is expected, not a fault.

Outbound, the server must reach Anego Studios' account servers: every joining player is verified there (`VerifyPlayerAuth`), and **Manage Whitelist** / **Manage Admins** resolve names there. Without internet access nobody can join.

## Installation and First-Run Flow

Install raises a critical task for **Configure Server** (see [Tasks](#tasks)), because the first world's name, seed and play style (its _First World_ group) are only read when that world is generated, on the first start. A fresh install has one world, `default`, which is active. **Game Rules**, **Game Rules (JSON)** and **Performance** can also be run before that first start; it is the only moment the creation-only rules can be chosen (through **Game Rules (JSON)**).

First start, in order:

1. `install-server` downloads and unpacks the package's game release (about 50 MB; the **Game Files** health check shows the progress). This needs internet access.
2. `generate-config` runs `--genconfig` (the volume has no `serverconfig.json` yet).
3. `apply-config` merges the package's keys in.
4. `chown` hands `/data` to `app`.
5. The server generates the world and opens the port — about 20 seconds on a fast desktop CPU; slower on smaller servers.
6. `apply-owner` (a oneshot that waits for the loaded world) sends `/whitelist add <name>` and `/op <name>` for the account named in Configure Server, when `owner.pending` is set, then re-reads the game's player files and clears `pending` once the name is in both. The name has to go through the console: the game resolves it to a player id with Anego's account server. A name the account server does not know stays pending and is tried again on each start. When Configure Server is saved on a running, loaded server, it applies the name straight away the same way.

The whitelist is enforced from the first start, as in the game itself. With no account named in Configure Server and none added with **Manage Whitelist**, nobody can join; turning the whitelist off in Manage Whitelist is the other way in. Because `pending` is cleared once applied, removing the account later in Manage Whitelist or Manage Admins sticks.

## Actions

Thirteen actions in five groups (Setup, Worlds, Game, Players, Info). All of them are user-facing and available whether the service is running or not, except where noted.

**Configure Server** — run it to change the server name, description, welcome message, password, player limit, PvP, **Game Version** (see [Game Server Download and Updates](#game-server-download-and-updates)) or _Your Account Name_, and, while the active world has not been generated, its _First World_ group: World Name, World Seed and Play Style. Writes `store.json`; the values reach `serverconfig.json` on the next start, and saving restarts a running server (players are disconnected for the restart). A changed play style drops any rule overrides stored for that world. _Your Account Name_ is applied only when it changes (see [Installation and First-Run Flow](#installation-and-first-run-flow)). Once the active world's file exists, the whole First World group is locked (an existing world keeps its own); **New World** makes another. Safe to repeat.

**Switch World** — choose which world the server runs, from every world in `store.json` and every `Saves/*.vcdbs` (each listed as _name — size, last saved — play style_, or _not generated yet_). Writes `activeWorld`, which restarts a running server; `apply-config` then points the game at the chosen file, and a world not generated yet is generated on that start. A file found on disk without an entry gets one with `rulesKnown: false`. Every other world is left as it is. Answers "World Switched". Choosing the active world does nothing.

**New World** — add a world with its own name, optional seed (empty = random), play style and, optionally, a rules JSON document (the same format as **Game Rules (JSON)**, checked the same way; its `playStyle` replaces the selected one, and creation-only rules can be set here). Adds an entry to `store.json`; the world's id comes from the name, with `-2`, `-3`… added when taken. With _Play It Now_ (on by default) it also becomes the active world, which restarts a running server and generates it; otherwise it waits in the list. Nothing is generated until the server runs it.

**Copy World** — copy a generated world, kept _On the server_, _Downloaded_ as a `.vcdbs` file, or _Both_. The running world is copied by the game itself: the action sends `/genbackup`, waits (up to 10 minutes) for the game to log `Backup complete!` and its file to appear in `Backups/`, then moves that file into place; players stay connected. Any other world, or the active world while the server is stopped, is a plain file copy. A world-rule change sent with `/worldconfig` but not yet applied by a restart is not in a hot copy (observed: the copy holds the rule's previous value); **Game Rules** restarts right after sending, so this only concerns `/worldconfig` typed by hand. A copy kept on the server becomes a world of its own, _"<name> (copy <date>)"_, with the original's settings, so going back to it is **Switch World**. A download-only copy is removed once delivered. Fails with "Copy Failed" when the game does not finish its copy, or when the active world still has a journal file while the game is unreachable. It is not a StartOS backup: StartOS backups already contain every world; this is for named snapshots and for taking a world home.

**Import World** — upload a `.vcdbs` file (a **Copy World** download, or a singleplayer world from the game's `Saves` folder) under a name of your choice. The file must start with the SQLite 3 header; otherwise it is deleted and the action answers "Not a World File". It is then moved to `Saves/<id>.vcdbs` and gets an entry with `rulesKnown: false`. With _Play It Now_ (on by default) it becomes the active world (restarting a running server). A world from another game version, or one that needs mods this server lacks, may not load: the game's log then says why.

**Delete World** — permanently remove a world that is not the active one: its file, its `-wal`/`-shm` files and its `store.json` entry. The active world is not offered, and the action is disabled ("There is no other world to delete.") while the active world is the only one. The confirmation field must read `DELETE`; anything else answers "Nothing Was Deleted". Answers "World Deleted". There is no undo except a copy made beforehand or a StartOS backup.

**Manage Whitelist** — run it to let players in, remove them, or turn enforcement on or off. Only available while the server is running: it writes `/whitelist add|remove <name>` and `/serverconfig whitelistmode on|off` into the console pipe (about 2 seconds per command, no restart), stores the on/off choice in `store.json`, then re-reads `Playerdata/playerswhitelisted.json`. Names the account server does not know are reported back as not added; otherwise it answers "Whitelist Saved". Safe to repeat; an unchanged list sends only the mode command.

**Manage Admins** — run it to give or remove admin rights in game. Only available while the server is running: it sends `/op <name>` for new admins and `/player <name> role <DefaultRoleCode>` for removed ones, then re-reads `Playerdata/playerdata.json` and reports names that were not promoted; otherwise it answers "Admins Saved". No restart. Safe to repeat; an unchanged list sends nothing.

**Game Rules** — 16 everyday rules of the active world, edited relative to its play style (chosen in Configure Server's First World or in New World; it has no play-style field), plus _Time Passes With No Players_ (`PassTimeWhenEmpty`, stored in `performance.passTimeWhenEmpty`). Run it before the first start to set up the first world, or later to change those rules on the existing world. Before the world exists it only writes `store.json`. Once the world exists the server must be running, changed rules are sent with `/worldconfig` (~0.3 s each), and the one `store.json` write restarts the game so they apply (players are disconnected for the restart). Refused with "Server Not Reachable" when the world exists and the server is stopped — nothing is stored then. Safe to repeat; unchanged rules send nothing.

In both Game Rules forms the fields' defaults are the play style's own values, so the form's Reset button returns every rule to the play style (the form itself opens on the current values).

**Game Rules (JSON)** — the power-user path: every rule of the active world (64) as one JSON document `{ "playStyle": …, "rules": { … } }`, pasted into the text field or uploaded as a `.json` file (up to 1 MB; a chosen file wins over the text, and is deleted once read). The text field opens pre-filled with every rule's current value, so it is also a quick export. On save, every key and value is checked against the catalog (bool rules take `true`/`false`; dropdown rules take one of the game's values, or any number when all its values are numbers); one bad entry rejects the whole document and nothing is stored. A rule left out of `rules` returns to the play style's value. Once the world exists, a changed `playStyle` or creation-only rule (size, climate, terrain…) is refused. Otherwise it behaves like Game Rules.

**Performance** — view distance (`MaxChunkRadius`, 4–32, game default 12) and fewer threads (`--reducedthreads`; measured 35 → 25 threads, same memory). Writes `store.json`; saving restarts a running server. Lowering view distance is the first answer to repeated "Server overloaded" warnings during play (one or two right after start, while spawn chunks load, are normal).

**Run Console Command** — types one command into the game console and returns what the game logged in reply (read from `Logs/server-main.log`, markup stripped). Only while running. One line starting with `/`; `/stop` is refused (use the service's Stop, which saves the same way). Commands run with full server rights and are not reversible except from a backup.

**Get Server Info** — read-only summary: the installed game version (or _not installed yet_), the chosen game version, port, server name, whether a password is set, player limit, the active world (name, id, seed, play style), every world with its size and last save, view distance, thread setting, whitelist state and names, admins. While the server runs, the seed is the running world's own, read with `/info seed`; otherwise it is the stored one, or _Unknown_ for a world the package did not create. Server values come from `serverconfig.json` when it exists, from `store.json` before the first start.

## Tasks

One task.

| Task                     | Raised by              | Severity   | Cleared by                    |
| ------------------------ | ---------------------- | ---------- | ----------------------------- |
| Run **Configure Server** | a fresh install (only) | `critical` | running Configure Server once |

While it is raised the service cannot start. It never returns after it is cleared, and a restore does not raise it.

## Health Checks

Two checks.

| Check           | Probes                                                                                                    | Grace period |
| --------------- | --------------------------------------------------------------------------------------------------------- | ------------ |
| **Game Files**  | the `start9/server/status` line written by `install-server`                                               | 10 seconds   |
| **Game Server** | a listener on port 42420 (`/proc/net`) and the game's `Dedicated Server now running` line in its main log | 5 minutes    |

**Game Files** shows from the start of the service: _checking_, then _downloading <version> — <percent> (<MB> / <MB>)_ and _installing <version>_ while a download runs (as loading), then _Vintage Story <version>_ (success). A success can carry a note when the chosen release could not be installed (no connection, unknown release, failed or mismatched download, a release needing a package update, or an older release than the installed one); the installed release still runs in each case. It fails only when no server is installed and none could be downloaded; the message names the cause.

**Game Server**: the game opens its port while it is still loading or generating the world, so the check waits for both the port and the log line saying the world is loaded; until then it shows _The game server is loading the world_, which on a first start or a large world lasts a while. The actions that talk to the console (Game Rules, Manage Whitelist, Manage Admins, Run Console Command, a hot Copy World, and the account from Configure Server) wait for that line too and report the server as not reachable before it: a `/stop` sent while the world is still loading exits without saving, so a rule change sent then would be lost. Failing after the grace period means the server exited or is stuck loading: read the service logs, which carry the game's own log lines — a `[Server Fatal]` line names the cause (for example a broken `serverconfig.json` edited by hand, or a mod that fails to load).

## Backups and Restore

The `main` volume is copied except `start9/server/` (the downloaded game server, `exclude` in `startos/backups.ts`), so a backup holds every world, not only the active one, and not the 320 MB of game files.

StartOS stops the service before a backup; the stop sends `/stop`, so the game writes the world and merges its SQLite journal before the copy starts. The backup therefore holds consistent worlds, the config, player data, mods and logs. A restored instance downloads the game server on its first start (internet needed), then starts with the same active world and the same world list; nothing else is needed.

## Limitations and Differences

1. **x86_64 only.** There is no ARM build of the server.
2. **Internet needed to start the first time** (and after a restore), to download the game server. Afterwards the server starts offline on its installed release, though players still need internet to be verified.
3. **TCP only through StartOS.** The game's UDP channel on port 42420 is not forwarded; clients fall back to sending positions over TCP, which the game does on its own.
4. **One world at a time.** The package keeps several worlds, but the server runs only the active one; players all join that world. Switching restarts the server.
5. **Package-owned keys revert.** The `serverconfig.json` keys listed in [File Models](#file-models) are re-applied on every start; in-game `/serverconfig` changes to them do not survive a restart.
6. **No mod management, web console, or RCON.** Run Console Command covers one-off server commands. Mods can only be added by copying them into `Mods/` in the volume with shell access, while the service is stopped.
7. **Imported worlds' rules are not known.** For a world the package did not create, Game Rules and Game Rules (JSON) start from the play style's values rather than the world's real ones, and Get Server Info shows the play style as _Unknown_. The world itself keeps its own rules.
8. **World rules changed in game are invisible to the package.** A `/worldconfig` typed in game (or through Run Console Command) changes the world, but Game Rules keeps showing the value the package last set and would send its own on the next change of that rule.
9. **The server is not advertised** on the public server list (the game's own default); `/serverconfig advertise on` in game changes that and persists.

## Quick Reference for AI Consumers

```yaml
package_id: vintage-story
image: built from ./Dockerfile (mcr.microsoft.com/dotnet/runtime; no game files)
architectures: [x86_64]
subcontainers: [vintage-story-sub]
volumes:
  main: /data
file_models:
  - start9/store.json
  - serverconfig.json
startos_managed_env_vars: []
dependencies: none
interfaces:
  game: { type: p2p, port: 42420 }
actions:
  - configure-server
  - switch-world
  - new-world
  - copy-world
  - import-world
  - delete-world
  - game-rules
  - game-rules-json
  - performance
  - run-console-command
  - manage-whitelist
  - manage-admins
  - get-server-info
tasks:
  - { action: configure-server, severity: critical }
health_checks:
  - game-files
  - vintage-story
```
