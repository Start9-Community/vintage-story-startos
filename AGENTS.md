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
- Send console commands through `sendConsoleCommands`; the pipe opens before the current world has loaded.
- Grant Configure Server's account only the pending permissions. The game must resolve the account to a player id; never edit its player files directly.
- Use `copyWorld` (`startos/worlds.ts`) rather than copying a `.vcdbs` directly; selecting another world does not release the game's open save.
- Never bake the game server into the image or commit it to the repo, however much faster it would make the first start: the package carries no Anego Studios files on purpose, so it redistributes nothing. `install-vintagestory` downloads the server from Anego's CDN on start.
- A new action that changes something calls `logAction` (`startos/utils.ts`) once it has succeeded, with what it did as data. Never pass a password or the text of a secret: the service logs are shown to anyone who can open them.
