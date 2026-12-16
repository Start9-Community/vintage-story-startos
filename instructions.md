# Vintage Story

## Documentation

- [Server Config](https://wiki.vintagestory.at/Server_Config/*) — the official wiki page describing every `serverconfig.json` setting.
- [List of server commands](https://wiki.vintagestory.at/List_of_server_commands/*) — the chat commands admins can use in game.

## What you get on StartOS

- A **Game Server** address that players type into Vintage Story under **Multiplayer**.
- The official Vintage Story server, downloaded from vintagestory.at when the service starts, in the release this package was tested with.
- As many worlds as you like, each with its own name, seed and rules. The server runs one at a time, and you switch between them with an action. Every world, with its players, settings and mods, is included in your StartOS backups.
- Actions to configure the server, manage your worlds, the whitelist and admins, and see a summary of the server — without editing files or joining the game.

Every player needs their own Vintage Story account, and the server needs internet access to check those accounts.

To check accounts, the server connects to Vintage Story's account servers itself, so they see your server's internet address. If you publish the server through a tunnel to keep your home IP private, send this service's outbound traffic through that tunnel too. If you use a tunnel for another reason, such as a port your router cannot forward, there is nothing to change.

## Getting set up

1. Run **Configure Server**. Choose the server name, an optional password and the player limit, and enter **Your Account Name** (your Vintage Story account). Under **First World**, choose the world's name, seed (leave it empty for a random world) and play style — this is the only moment they matter, because the world is generated the first time the server starts.
   Optionally, run **Game Rules** now as well, to adjust the play style's rules before the world exists.
2. Start the service. The first start downloads the game server (about 50 MB; **Game Files** shows the progress), then generates the world, which can take a few minutes on a small server. Once it is up, your account is whitelisted and made admin.
3. Run **Manage Whitelist** and add the account names of everyone else who may join. The whitelist is on from the start, so **with no account named, nobody can join, not even you**. To let in anyone who has the address (and the password, if you set one), turn **Enforce Whitelist** off there instead.
4. Give your players the **Game Server** address, including its port.

## Using Vintage Story

### Actions

- **Configure Server** — change the name, description, welcome message, password, player limit, PvP, the game version, or your account name. Saving restarts the server, which disconnects players for a moment. A new account name is whitelisted and made admin; removing it later in **Manage Whitelist** or **Manage Admins** sticks. The first world's name, seed and play style can only be set before the world is generated; for a different one, create a new world.
- **Manage Whitelist** — add or remove players, or turn the whitelist off to let in anyone who has the address (and the password, if you set one). Takes effect immediately, without a restart. If a name is reported as not added, check its spelling: it must be the player's Vintage Story account name.
- **Manage Admins** — give or remove admin rights in game. Takes effect immediately.
- **Get Server Info** — shows the installed and the chosen game version, the port, the active world and its seed, the list of all worlds, the play style, whitelist and admins.

### Updating the game

By default, the server runs the Vintage Story release this package was tested with, and a package update brings the next one. This avoids running a new game release before the package is known to work with it.

To choose otherwise, set **Game Version** in **Configure Server**:

- **Latest stable release**: the service looks for the newest release each time it starts, so restarting the service updates the game.
- **A specific release**: one exact version, written as three numbers separated by dots.

The server never goes back to an older release than the one it has, because that could damage your worlds. After the game changes version, your players may need the same version to join. **Game Files** shows which release is installed, and why if the one you chose could not be installed.

### Worlds (the **Worlds** group)

The server plays one world at a time, the _active_ world. The others wait, untouched, until you switch to them.

- **New World** — create a world with its own name, seed (leave empty for a random one) and play style. With **Play It Now** on, the server switches to it right away and generates it (a running server restarts); with it off, the world waits in the list. You can also paste the text of **Game Rules (JSON)** from another world to start the new one with the same rules.
- **Switch World** — choose which world the server loads next. A running server restarts on it; wait for **Game Server** to be ready before changing that world’s rules.
- **Copy World** — make a copy of a world before trying something risky, or to take it home. **On the server** adds the copy to the world list, so going back to it is just **Switch World**. **Download** gives you a `.vcdbs` file for your computer. **Shared volume** saves the file on a drive or network share (see below). Copying the world being played does not disconnect anyone. Wait for any restart to finish before copying. If a large world does not copy while running, stop the service and try again. Your StartOS backups already include every world; this is for extra copies.
- **Schedule World Copies** — save a copy of the world being played to a drive or network share at regular intervals, keeping the most recent ones (see below). Off until you turn it on.
- **Import World** — upload a `.vcdbs` world file: one you downloaded with **Copy World**, or a singleplayer world from the `Saves` folder of the game on your computer. Or choose, under **Source**, a world file found on a shared volume. A world made with another game version, or with mods this server does not have, may not load; keep your original file.
- **Delete World** — permanently delete a world other than the one selected or still in use. Type `DELETE` to confirm. This cannot be undone, so make a copy first if you may want it back. It is unavailable while you have only one world.

### World copies on a drive or network share

You can keep world copies on an external drive or a network share (NAS), where you can also open them from your computer.

1. In StartOS, open **System → Shared Volumes** and add the drive or share as a volume, if it is not one already.
2. On Vintage Story's **Shared Volumes** page, give it **Read/write** access. **Read** is enough to import worlds but not to save copies.
3. In **Copy World**, choose **Shared volume: <its name>**. Each copy gets its own file in the `vintage-story` folder on the volume.
4. To bring a copy back, open **Import World** and pick the file under **Source**. If the file is a symbolic link, put a copy of the actual file on the volume instead.

If a share is offline or too slow to list, you can still upload a file in **Import World**. Reconnect the share and reopen the form to list its files again. Your StartOS backups of Vintage Story do not include shared volumes: back the volume up on its own.

**Scheduled copies.** In **Schedule World Copies**, choose the volume, how many hours between copies, and how many copies to keep. The first copy is made within a minute if the server is running; the next ones follow the interval. They go to the `vintage-story/scheduled` folder, one file per copy. Once there are more than you chose to keep, the oldest copies **of the same world** are deleted from that folder. Nothing else on the volume is ever deleted. The **Scheduled Copies** health check shows the last result and the time of the next copy. If the share is offline or a copy fails, that copy is skipped and the game keeps running. Once the drive or share is back, the health check says so; save **Schedule World Copies** again to copy right away instead of waiting for the next one. Choose **Off** to stop; the copies already made stay.

Completed copies accumulate in the `vintage-story` folder until you remove them. Scheduled copies of a world you no longer play are not deleted either. To remove old copies, give File Browser **Read/write** access to the same volume and delete them there, or delete them from another computer that can reach the drive or share.

### Game settings (the **Game** group)

- **Game Rules** — adjust the active world's rules, such as what you lose on death, hunger, creature hostility, temporal storms, and the map. They start from the world's play style. Changing an existing world's rules requires a running server and restarts it. **Time Passes With No Players** applies to the whole server, not just the active world.
- **Game Rules (JSON)** — every world rule in one block of text. It opens with your current values, so you can copy it to keep or share a setup, edit it by hand, paste one prepared elsewhere, or upload a `.json` file. If anything in it is wrong, nothing is saved and you are told which line to fix.
- **Performance** — view distance and a lighter mode that uses fewer threads. If the logs keep showing "Server overloaded" while people play, lower the view distance first. One or two of those warnings right after the server starts are normal.
- **Run Console Command** — type any server command (for example `/help`) and see the reply, without joining the game. To stop the server, use the service's Stop button rather than `/stop`.

## Limitations

- The first start, and the first start after restoring a backup, need internet access to download the game server.
- Mods are not managed by the package yet.
- For a world you imported, the package does not know the rules it was created with: **Game Rules** shows the play style's usual values instead, and **Get Server Info** shows the play style as unknown. The world itself keeps its own rules.
