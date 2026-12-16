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
- `start9/exports/` — files being handed to the browser (**Copy World** downloads) or to a shared volume; StartOS deletes each download once delivered, and the shared-volume action removes its local staging file after each attempt.
- `start9/uploads/` — files arriving from the browser or a shared volume (**Import World**, a rules file for **Game Rules (JSON)**); each import has its own staging file. Both folders are emptied whenever StartOS initializes the service (install, update, restore, server reboot), which drops uploads from abandoned forms.

**Shared volumes.** The game never mounts shared drives or network shares. **Copy World** and **Import World** use temporary `shared-volume` subcontainers, with the granted volume at `/mnt/shared` and only the needed scratch directory at `/data` during a transfer. Neither action follows symlinks on a shared volume. Copy World prepares a hidden partial file and renames it into `vintage-story/` when complete, without replacing older copies. The package keeps completed shared copies until the user removes them with File Browser or from another computer. Import World lists `.vcdbs` files up to three folders deep, skips hidden paths and reads volumes read-only. Discovery omits volumes whose scan does not complete within ten seconds; browser upload remains available. If StartOS reports the selected source unavailable on submission, the action returns "Shared Volume Offline" without affecting the game. The `scheduled-copies` daemon (see **Schedule World Copies**) writes the same way into `vintage-story/scheduled/`, and is the only code that deletes on a shared volume.

**Worlds.** Each world is one SQLite file, `Saves/<id>.vcdbs`, where `<id>` is a lower-case, dash-separated name the package derives from the world's display name (`default` for the first world, the game's own default file name). The server runs one world. `activeWorld` selects the save for the next start; `WorldConfig.SaveFileLocation` holds the save applied to the game. During a switch these can differ until the old game process exits. While the server runs, the game also keeps `<file>-wal` and `<file>-shm` journal files next to the active world; a clean stop folds them back in. A `Saves/*.vcdbs` file copied in by hand appears in the world list too.

Pointing the game at a file that does not exist makes it create a new world there, from the name, seed, play style and rules in `WorldConfig`. An existing world keeps its own seed, name and rules: the game logs `Using world seed: <config seed>` even when it loads an existing world, but `/info seed` shows that the world's own seed is the one in use. So switching worlds never alters a world.

Every start ends with a `chown -R app:app /data`, so files dropped into the volume by hand (mods, a world) are readable by the server.

## File Models

The package keeps its own settings in `store.json` and copies them into the game's `serverconfig.json` before every start.

**`start9/store.json`** (JSON, package-owned). Seeded with defaults on every init (`merge` keeps existing values). Holds:

- `server` (name, description, welcome message, password, max players, PvP) — written by **Configure Server**;
- `whitelistEnabled` — written by **Manage Whitelist**; `true` until then, matching the game's own default;
- `owner` — `{ name, pending }`: the account named in **Configure Server**'s _Your Account Name_ and the set of grants (`whitelist`, `admin`) still to apply; see [Installation and First-Run Flow](#installation-and-first-run-flow);
- `performance` (`viewDistance`, `reducedThreads`, `passTimeWhenEmpty`) — `viewDistance` and `reducedThreads` written by **Performance**, `passTimeWhenEmpty` by **Game Rules**;
- `gameVersion` — `{ mode, version }`, `mode` being `package` (the default), `latest` or `pinned` (with `version`); written by **Configure Server**. Passed to `install-vintagestory` as a version or `latest`;
- `activeWorld` — the id of the world the server runs; written by **Switch World**, and by **New World** / **Import World** with _Play It Now_;
- `scheduledCopies` — `volume` (a shared volume id, or `null` for off), `intervalHours`, `keep`, and `lastRunAt` (when the last scheduled run started, copied or not); written by **Schedule World Copies**, and `lastRunAt` by the `scheduled-copies` daemon;
- `worlds` — one entry per world id: `name`, `seed`, `game` (`playStyle`, and `rules`: only the world rules that differ from the play style's own values) and `rulesKnown`. **Configure Server** writes the active world's `name`, `seed` and preset before the world exists. **Game Rules** and **Game Rules (JSON)** write its rules. The Worlds actions manage the other entries. `rulesKnown` is `false` for a world the package did not create (imported, or found on disk): its real seed and rules live in the file and the package does not claim to know them.

`main` watches `server`, `performance`, `gameVersion`, `activeWorld` and the active world's entry, so a change to any of them restarts the game; a change to `whitelistEnabled`, `scheduledCopies` or another world's entry does not.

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

**World rules after creation.** Once a world's file exists the game keeps the world rules inside the world itself and no longer reads `WorldConfig` from `serverconfig.json` for them (observed: a rule changed in the world survives a restart while `serverconfig.json` still holds the old value). The package changes them on a live server with `/worldconfig <rule> <value>`; the game answers "Restart game world or server to apply changes", and the restart that follows the `store.json` write applies them. A `/worldconfig` change made in game is kept by the world but not seen by the package, which only knows what it last set. Rule commands are sent only when the selected save matches the applied save.

**`Playerdata/playerswhitelisted.json` and `Playerdata/playerdata.json`** are the game's own files. The package only reads them (to prefill **Manage Whitelist** and **Manage Admins** and to confirm their changes); the game writes them when it handles the console commands those actions send.

No environment variables are managed by the package. **Performance**'s thread setting is passed as the game's `--reducedthreads` command-line option (`serverArgs` in `startos/utils.ts`, forwarded by `start-vintagestory`).

## Dependencies

None.

## Network Access and Interfaces

One interface, for the game protocol.

| Interface id | Type  | Port  | Protocol | Purpose                                     |
| ------------ | ----- | ----- | -------- | ------------------------------------------- |
| `game`       | `p2p` | 42420 | TCP, UDP | The address players enter under Multiplayer |

The binding forwards both TCP and UDP on 42420; the game sends player positions over UDP. If a client's UDP does not get through (a network that blocks it), the game logs `UDP: Server did not receive any UDP packets from Client N, telling the client to send positions over TCP.` and play continues over TCP.

Outbound, the server must reach Anego Studios' account servers: every joining player is verified there (`VerifyPlayerAuth`), and **Manage Whitelist** / **Manage Admins** resolve names there. Without internet access nobody can join.

## Installation and First-Run Flow

Install raises a critical task for **Configure Server** (see [Tasks](#tasks)), because the first world's name, seed and play style (its _First World_ group) are only read when that world is generated, on the first start. A fresh install has one world, `default`, which is active. **Game Rules**, **Game Rules (JSON)** and **Performance** can also be run before that first start; it is the only moment the creation-only rules can be chosen (through **Game Rules (JSON)**).

First start, in order:

1. `install-server` downloads and unpacks the package's game release (about 50 MB; the **Game Files** health check shows the progress). This needs internet access.
2. `generate-config` runs `--genconfig` (the volume has no `serverconfig.json` yet).
3. `apply-config` merges the package's keys in.
4. `chown` hands `/data` to `app`.
5. The server opens its port while the world is still loading. Game Server becomes healthy once the game reports startup complete.
6. `apply-owner` sends `/whitelist add <name>` or `/op <name>` for each pending grant. It clears each grant as soon as it sees it in the game's player files and retries only the remaining grants on the next start. The game resolves each name to a player id with Anego's account server. Saving Configure Server while the game is ready also attempts any pending grants.

The whitelist is enforced from the first start. With no account added, nobody can join unless whitelist enforcement is turned off in **Manage Whitelist**. Removing a grant in **Manage Whitelist** or **Manage Admins** also cancels any retry for that grant. Clearing or changing _Your Account Name_ does not revoke access already granted.

## Actions

Thirteen actions in five groups (Setup, Worlds, Game, Players, Info). All of them are user-facing and available whether the service is running or not, except where noted.

**Configure Server** — run it to change the server name, description, welcome message, password, player limit, PvP, **Game Version** (see [Game Server Download and Updates](#game-server-download-and-updates)) or _Your Account Name_, and, while the active world has not been generated, its _First World_ group: World Name, World Seed and Play Style. Writes `store.json`; the values reach `serverconfig.json` on the next start, and saving restarts a running server (players are disconnected for the restart). A changed play style drops any rule overrides stored for that world. _Your Account Name_ is applied only when it changes (see [Installation and First-Run Flow](#installation-and-first-run-flow)). Once the active world's file exists, the whole First World group is locked (an existing world keeps its own); **New World** makes another. Safe to repeat.

**Switch World** — choose which world the server runs, from every world in `store.json` and every `Saves/*.vcdbs` (each listed as _name — size, last saved — play style_, or _not generated yet_). Writes `activeWorld`, which restarts a running server; `apply-config` then points the game at the chosen file, and a world not generated yet is generated on that start. A file found on disk without an entry gets one with `rulesKnown: false`. Every other world is left as it is. Answers "World Selected" without waiting for the restart. Choosing the active world does nothing.

**New World** — add a world with its own name, optional seed (empty = random), play style and, optionally, a rules JSON document (the same format as **Game Rules (JSON)**, checked the same way; its `playStyle` replaces the selected one, and creation-only rules can be set here). Adds an entry to `store.json`; the world's id comes from the name, with `-2`, `-3`… added when taken. With _Play It Now_ (on by default) it also becomes the active world, which restarts a running server and generates it; otherwise it waits in the list. Nothing is generated until the server runs it.

**Copy World** — copy a generated world, kept _On the server_, _Downloaded_ as a `.vcdbs` file, _Both_, or saved to a _Shared volume_ (one entry per volume granted read/write) as `vintage-story/<id>-<date>-<8 random characters>.vcdbs`. For a running world, the action sends `/genbackup` and looks for `Backup complete!` and a new file in `Backups/` before moving the file into place. The wait ends on a service restart or after a 90-second budget. The game can still leave its own backup in `Backups/` after the action stops waiting. Only a save that is not in use and has no WAL is copied directly. During a switch, Copy World does not copy the departing save until it is released. A world-rule change sent with `/worldconfig` but not yet applied by a restart is not in a hot copy (observed: the copy holds the rule's previous value); **Game Rules** restarts right after sending, so this only concerns `/worldconfig` typed by hand. A copy kept on the server becomes a world of its own, _"<name> (copy <date>)"_, with the original's settings, so going back to it is **Switch World**. A download-only copy is removed once delivered. A shared-volume copy answers "Shared Volume Offline" when the drive or share is unreachable, and "Copy Failed" with the error when writing fails. Fails with "Copy Failed" during startup or a switch, if a hot copy is interrupted or takes too long, or if a raw copy would omit a WAL file. It is not a StartOS backup: StartOS backups already contain every world; this is for named snapshots and for taking a world home.

**Schedule World Copies** — off by default. Pick a shared volume (one entry per volume granted read/write, the chosen volume marked _no read/write access_ once it lost that access, or _Off_), _Hours Between Copies_ (1–168, default 24) and _Copies to Keep_ (1–100, default 7). Saving writes `scheduledCopies` with `lastRunAt: null`, so a running server copies within a minute, and never restarts the game. The `scheduled-copies` daemon starts once **Game Server** is ready and checks once a minute. When a run is due, it records `lastRunAt` first, so a failed run is skipped until the next interval rather than retried. It copies the active world with `copyWorld` (the `/genbackup` hot copy, as **Copy World**) and saves it to `vintage-story/scheduled/<id>-<date>-<8 random characters>.vcdbs`, without replacing a file. It then deletes the oldest files of that folder whose whole name matches the same world's pattern (`<id>-YYYY-MM-DD-HH-MM-<8 hex>.vcdbs`) beyond _Copies to Keep_, counting the new copy and never deleting it. Other worlds' copies, Copy World's files and anything else on the volume are never deleted, so the copies of a world that is no longer active stay until the user removes them. Each successful copy logs `[Scheduled Copies] {"world":…,"to":"<volume name>/vintage-story/scheduled/<file>"}`. Results show in the **Scheduled Copies** health check. A failure (volume revoked or made read-only, share offline, hot copy not finished within 90 seconds, write error) only shows there; the game keeps running. Nothing requires this daemon. A **Copy World** of the same running world at the same moment can make one of the two copies fail. After a restore, volume IDs change: the check fails until the volume is chosen again.

**Import World** — upload a `.vcdbs` file (a **Copy World** download, or a singleplayer world from the game's `Saves` folder), or pick one under _Source_ from the granted shared volumes, under a name of your choice. A shared-volume file is copied to `start9/uploads/` first ("Shared Volume Offline" or "Import Failed" if that fails); choosing _The file uploaded below_ with no file answers "No File Chosen". The file must start with the SQLite 3 header; otherwise it is deleted and the action answers "Not a World File". It is then moved to `Saves/<id>.vcdbs` and gets an entry with `rulesKnown: false`. With _Play It Now_ (on by default) it becomes the active world (restarting a running server). A world from another game version, or one that needs mods this server lacks, may not load: the game's log then says why.

**Delete World** — permanently remove a world that is neither selected nor in use by the departing game: its file, its `-wal`/`-shm` files and its `store.json` entry. The active world is not offered, and the action is disabled ("There is no other world to delete.") while the active world is the only one. The confirmation field must read `DELETE`; anything else answers "Nothing Was Deleted". Answers "World Deleted". There is no undo except a copy made beforehand or a StartOS backup.

**Manage Whitelist** — run it to let players in, remove them, or turn enforcement on or off. Only available while the server is running: it writes `/whitelist add|remove <name>` and `/serverconfig whitelistmode on|off` into the console pipe (about 2 seconds per command, no restart), stores the on/off choice in `store.json`, then re-reads `Playerdata/playerswhitelisted.json`. Names the account server does not know are reported back as not added; otherwise it answers "Whitelist Saved". Safe to repeat; an unchanged list sends only the mode command.

**Manage Admins** — run it to give or remove admin rights in game. Only available while the server is running: it sends `/op <name>` for new admins and `/player <name> role <DefaultRoleCode>` for removed ones, then re-reads `Playerdata/playerdata.json` and reports names that were not promoted; otherwise it answers "Admins Saved". No restart. Safe to repeat; an unchanged list sends nothing.

**Game Rules** — 16 everyday rules of the active world, edited relative to its play style (chosen in Configure Server's First World or in New World; it has no play-style field), plus the server-wide _Time Passes With No Players_ (`PassTimeWhenEmpty`, stored in `performance.passTimeWhenEmpty`). Run it before the first start to set up the first world, or later to change those rules on the existing world. Before the world exists it only writes `store.json`. Changing an existing world's rules requires the game to be ready on that save. The action sends changed rules with `/worldconfig` (~0.3 s each), then one `store.json` write restarts the game. The server-wide toggle alone can be saved while stopped. Safe to repeat; unchanged rules send nothing.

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

Three checks.

| Check                | Probes                                                                                                    | Grace period |
| -------------------- | --------------------------------------------------------------------------------------------------------- | ------------ |
| **Game Files**       | the `start9/server/status` line written by `install-server`                                               | 10 seconds   |
| **Game Server**      | a listener on port 42420 (`/proc/net`) and the game's `Dedicated Server now running` line in its main log | 5 minutes    |
| **Scheduled Copies** | the last scheduled run since this start, polled within a second of start, then once a minute              | 10 seconds   |

**Game Files** shows from the start of the service: _checking_, then _downloading <version> — <percent> (<MB> / <MB>)_ and _installing <version>_ while a download runs (as loading), then _Vintage Story <version>_ (success). A success can carry a note when the chosen release could not be installed (no connection, unknown release, failed or mismatched download, a release needing a package update, or an older release than the installed one); the installed release still runs in each case. It fails only when no server is installed and none could be downloaded; the message names the cause.

**Game Server** waits for the game port and the current launch's `Dedicated Server now running` log line. The game opens its port before it has loaded the world. Until the line appears, the check reports _The game server is loading the world_ and console actions refuse to send. A `/stop` during loading exits without saving. If startup stalls or fails, check the service logs for the game's `[Server Fatal]` messages.

**Scheduled Copies** waits for **Game Server**. It then reports _disabled_ while copies are off, _success_ with the next copy's time (UTC) before the first run of this start or with the saved file's path after a copy, and _failure_ with the reason and the next try's time after a failed run. A failure on a volume StartOS reports unusable (access lost or made read-only, share unavailable) turns back to _success_ with a note once StartOS reports it available and writable again; the skipped run is not retried, and saving **Schedule World Copies** copies at once.

Actions log changes as `[<action name>] {…}`, with a localized name and JSON details such as a world's ID, a copy's destination, or the rules saved. The player actions record requested changes and unconfirmed additions. Configure Server logs whether a password is set, not its value. Run Console Command records that a command was sent, without logging its text or the reply.

## Backups and Restore

The `main` volume backup includes every saved world, not only the active one. It excludes `start9/server/` (the downloaded game server) and the action scratch directories `start9/exports/` and `start9/uploads/` (`startos/backups.ts`).

StartOS stops the service before a backup; the stop sends `/stop`, so the game writes the world and merges its SQLite journal before the copy starts. The backup therefore holds consistent worlds, the config, player data, mods and logs. A restored instance downloads the game server on its first start (internet needed), then starts with the same active world and the same world list; nothing else is needed. Shared volumes are not part of it: StartOS backs them up separately, and a restored one must be granted again.

## Limitations and Differences

1. **x86_64 only.** There is no ARM build of the server.
2. **Internet needed to start the first time** (and after a restore), to download the game server. Afterwards the server starts offline on its installed release, though players still need internet to be verified.
3. **One world at a time.** The package keeps several worlds, but the server runs only the active one; players all join that world. Switching restarts the server.
4. **Package-owned keys revert.** The `serverconfig.json` keys listed in [File Models](#file-models) are re-applied on every start; in-game `/serverconfig` changes to them do not survive a restart.
5. **No mod management, web console, or RCON.** Run Console Command covers one-off server commands. Mods can only be added by copying them into `Mods/` in the volume with shell access, while the service is stopped.
6. **Imported worlds' rules are not known.** For a world the package did not create, Game Rules and Game Rules (JSON) start from the play style's values rather than the world's real ones, and Get Server Info shows the play style as _Unknown_. The world itself keeps its own rules.
7. **World rules changed in game are invisible to the package.** A `/worldconfig` typed in game (or through Run Console Command) changes the world, but Game Rules keeps showing the value the package last set and would send its own on the next change of that rule.
8. **The server is not advertised** on the public server list (the game's own default); `/serverconfig advertise on` in game changes that and persists.

## Quick Reference for AI Consumers

```yaml
package_id: vintage-story
image: built from ./Dockerfile (mcr.microsoft.com/dotnet/runtime; no game files)
architectures: [x86_64]
subcontainers: [vintage-story-sub]
volumes:
  main: /data
shared_volumes: optional; mounted only by copy-world, import-world and the scheduled-copies daemon, at /mnt/shared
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
  - schedule-copies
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
  - scheduled-copies
```
