import type { T } from '@start9labs/start-sdk'
import { serverConfigJson, whitelistMode } from './fileModels/serverconfig.json'
import {
  defaultWorld,
  type PerformanceSettings,
  type ServerSettings,
  storeJson,
  type WorldSettings,
} from './fileModels/store.json'
import { worldCreationConfig } from './gameRules'
import { i18n } from './i18n'
import { sdk } from './sdk'
import {
  applyOwnerAccount,
  dataMount,
  gameFilesHealth,
  gamePort,
  gameReady,
  serverArgs,
  serverSubpath,
  wantedGameVersion,
} from './utils'
import { ensureScratchDirs, worldFileExistsFor, worldGamePath } from './worlds'

// First boot generates the spawn area before the port opens.
const firstStartGracePeriod = 300_000
// Saving a large world on shutdown can take a while; don't SIGKILL mid-save.
const shutdownTimeout = 120_000

/** The store.json settings that restart the game when they change. */
export type StartSettings = {
  server: ServerSettings
  performance: PerformanceSettings
  worldId: string
  world: WorldSettings
}

/**
 * Re-asserts the package-owned keys of the game's serverconfig.json. Only call
 * it once the game has generated the file (see the `generate-config` oneshot).
 *
 * Read, change, write (rather than merge) so `WorldConfiguration` is replaced
 * as a whole: a merge would keep rules removed since the last start.
 */
export const applyServerConfig = async (
  effects: T.Effects,
  { server, performance, worldId, world }: StartSettings,
) => {
  const config = await serverConfigJson.read().once()
  if (!config) throw new Error('serverconfig.json not found')
  const whitelistEnabled = await storeJson
    .read((store) => store.whitelistEnabled)
    .once()
  // The world's name, seed, play style and rules are only read by the game
  // when it creates the world; an existing world keeps its own (see
  // startos/worlds.ts). Write them only for a world still to be created.
  const worldExists = await worldFileExistsFor(worldId)
  const saveFileLocation = worldGamePath(worldId)

  await serverConfigJson.write(effects, {
    ...config,
    ServerName: server.name,
    ServerDescription: server.description,
    WelcomeMessage: server.welcomeMessage,
    Password: server.password,
    MaxClients: server.maxPlayers,
    AllowPvP: server.pvp,
    WhitelistMode:
      whitelistEnabled === false ? whitelistMode.off : whitelistMode.on,
    MaxChunkRadius: performance.viewDistance,
    PassTimeWhenEmpty: performance.passTimeWhenEmpty,
    // Fixed by the package: StartOS owns the port and the router.
    Ip: null,
    Port: gamePort,
    Upnp: false,
    WorldConfig: worldExists
      ? { ...config.WorldConfig, SaveFileLocation: saveFileLocation }
      : {
          ...config.WorldConfig,
          WorldName: world.name,
          Seed: world.seed,
          SaveFileLocation: saveFileLocation,
          ...worldCreationConfig(world.game),
        },
  })
}

/**
 * Runs on every start of the service. The chain below runs in order, each step
 * waiting for the one named in its `requires`:
 *
 *   install-server → generate-config → apply-config → chown → vintage-story (the game)
 *   → apply-owner (once the world is loaded)
 *
 * The first four are oneshots: they run to completion on every start, so each
 * is written to be safe to repeat. A "Game Files" health check shows what
 * install-server is doing (checking, downloading with progress, installed).
 */
export const main = sdk.setupMain(async ({ effects }) => {
  console.info(i18n('Starting Vintage Story!'))

  // A change to these settings restarts the game: server settings, the active
  // world, and that world's own settings. The whitelist flag is left out
  // (Manage Whitelist applies it live, apply-config re-reads it), and so are
  // the other worlds' entries.
  const settings = await storeJson
    .read((store) => ({
      server: store.server,
      performance: store.performance,
      gameVersion: store.gameVersion,
      worldId: store.activeWorld,
      world: store.worlds[store.activeWorld] ?? {
        ...defaultWorld,
        name: store.activeWorld,
        rulesKnown: false,
      },
    }))
    .const(effects)
  if (!settings) {
    throw new Error(i18n('store.json not found'))
  }

  // One subcontainer from our image, with the `main` volume mounted where the
  // game keeps its data. The oneshots and the daemon all run in it.
  const subcontainer = sdk.SubContainer.of(
    effects,
    { imageId: 'vintage-story' },
    sdk.Mounts.of().mountVolume({
      volumeId: 'main',
      subpath: null,
      mountpoint: dataMount,
      readonly: false,
    }),
    'vintage-story-sub',
  )

  // The game server's own directory, set up by install-server.
  const serverDir = `${dataMount}/${serverSubpath}/current`

  return (
    sdk.Daemons.of(effects)
      // The package ships no game files. Download the official server from
      // Anego Studios' API/CDN when the chosen release (by default the one
      // this package was tested with) is not the installed one; it never goes
      // back to an older release. Root, as below: the volume is root-owned.
      .addOneshot('install-server', {
        subcontainer,
        exec: {
          command: [
            'install-vintagestory',
            wantedGameVersion(settings.gameVersion),
          ],
          user: 'root',
        },
        requires: [],
      })
      // Shown in StartOS from the start of the service, so a first download
      // (about 50 MB) is visible with its progress.
      .addHealthCheck('game-files', {
        ready: {
          display: i18n('Game Files'),
          fn: gameFilesHealth,
        },
        requires: [],
      })
      // On the very first start there is no serverconfig.json yet. The game's own
      // `--genconfig` writes a complete one (roles included); writing a partial
      // file ourselves makes the server refuse to start. Runs as root because
      // StartOS mounts the volume root-owned; `chown` below fixes ownership.
      .addOneshot('generate-config', {
        subcontainer,
        exec: {
          command: [
            'sh',
            '-c',
            `[ -f ${dataMount}/serverconfig.json ] || dotnet VintagestoryServer.dll --dataPath ${dataMount} --genconfig`,
          ],
          cwd: serverDir,
          user: 'root',
        },
        requires: ['install-server'],
      })
      // Copy the settings chosen in the actions (store.json) into the game's
      // config. Runs in the StartOS JavaScript runtime (no subcontainer), which
      // sees the same volume.
      .addOneshot('apply-config', {
        subcontainer: null,
        exec: {
          fn: async () => {
            await applyServerConfig(effects, settings)
            return null
          },
        },
        requires: ['generate-config'],
      })
      // StartOS mounts volumes owned by root, and the steps above write as root:
      // hand everything to the `app` user the game runs as.
      .addOneshot('chown', {
        subcontainer,
        exec: {
          command: ['chown', '-R', 'app:app', dataMount],
          user: 'root',
        },
        requires: ['apply-config'],
      })
      // The game itself. `start-vintagestory` turns StartOS's SIGTERM into the
      // game's `/stop`, so the world is saved before the process exits.
      .addDaemon('vintage-story', {
        subcontainer,
        exec: {
          command: ['start-vintagestory', ...serverArgs(settings.performance)],
          sigtermTimeout: shutdownTimeout,
        },
        // The game opens its port while still loading the world, so healthy
        // only once it also reports the world loaded.
        ready: {
          display: i18n('Game Server'),
          fn: async () => {
            const listening = await sdk.healthCheck.checkPortListening(
              effects,
              gamePort,
              {
                successMessage: i18n('The game server is accepting players'),
                errorMessage: i18n('The game server is not listening yet'),
              },
            )
            if (listening.result !== 'success' || (await gameReady())) {
              return listening
            }
            return {
              result: 'loading' as const,
              message: i18n('The game server is loading the world'),
            }
          },
          gracePeriod: firstStartGracePeriod,
        },
        requires: ['chown'],
      })
      // Whitelists the account named in Configure Server and makes it admin,
      // once per name; it needs the loaded game to resolve the name.
      .addOneshot('apply-owner', {
        subcontainer: null,
        exec: {
          fn: async () => {
            await applyOwnerAccount(effects)
            return null
          },
        },
        requires: ['vintage-story'],
      })
  )
})
