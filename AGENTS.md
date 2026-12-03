# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

- Never merge into `serverconfig.json` (or seed it from init) before the game has generated it: a partial file has no `Roles`, and the server dies with "default group code suplayer but no such group exists".
- `WhitelistMode` is the game's enum `0` default, `1` off, `2` on — not a boolean. Observed by running `/serverconfig whitelistmode on|off|default` and reading the file back.
- Anything sent to the console pipe is a server command. Keep every user-supplied value behind a check that rules out spaces and newlines before it is written there: `playerNamePattern` for names, `parseRuleValue` for world rules, the single-line pattern of Run Console Command.
- `startos/worldConfigCatalog.ts` is generated (`scripts/extract-world-config.py`, see UPDATING.md); never edit it by hand.
- Once the world exists, world rules live in the world, not in `serverconfig.json`: change them with `/worldconfig` on a running server, then restart (`saveGameRules` in `startos/gameRules.ts`). Writing `WorldConfiguration` then has no effect.
- Never send a console command before `gameReady` (`startos/utils.ts`) is true: the game listens on its port while still loading, and a `/stop` then exits without saving, so a `/worldconfig` followed by the restart is lost. `sendConsoleCommands` and the Game Server health check both gate on it.
- Never whitelist or op the Configure Server account unconditionally: `applyOwnerAccount` acts only while `owner.pending` is set, so a removal made later in Manage Whitelist or Manage Admins is not undone on the next start. Never write `playerswhitelisted.json` yourself either: each entry needs the player id the game gets from Anego's account server.
- Never copy the active world's `.vcdbs` with a plain file copy while the server runs: part of it is still in the `-wal` journal. Use `copyWorld` (`startos/worlds.ts`), which goes through the game's `/genbackup`.
- Never bake the game server into the image or commit it to the repo, however much faster it would make the first start: the package carries no Anego Studios files on purpose, so it redistributes nothing. `install-vintagestory` downloads the server from Anego's CDN on start.
