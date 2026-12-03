import { serverConfigJson } from '../fileModels/serverconfig.json'
import { storeJson } from '../fileModels/store.json'
import { playStyleOf } from '../gameRules'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import {
  gamePort,
  catalogGameVersion,
  installedGameVersion,
  readAdmins,
  readWhitelistedPlayers,
  runConsoleCommand,
} from '../utils'
import { activeWorld, listWorlds, worldGamePath, worldLabel } from '../worlds'

const item = (name: string, value: string, copyable = false) => ({
  name,
  description: null,
  type: 'single' as const,
  value,
  copyable,
  qr: false,
  masked: false,
  launchable: false,
})

/**
 * Read-only summary. Prefers what the game actually uses: serverconfig.json
 * for server settings, and — while the server runs — the world's real seed
 * from `/info seed` (an existing world keeps its own, see startos/worlds.ts).
 * Falls back to store.json before the first start generated the config.
 */
export const getServerInfo = sdk.Action.withoutInput(
  'get-server-info',
  async () => ({
    name: i18n('Get Server Info'),
    description: i18n(
      'Show the game version, port, active world and the other worlds, whitelist, and admins',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Info'),
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const store = await storeJson.read().once()
    const config = await serverConfigJson.read().once()
    const whitelist = await readWhitelistedPlayers()
    const admins = await readAdmins()
    const none = i18n('None')

    if (!store) {
      return {
        version: '1',
        title: i18n('Error'),
        message: i18n('store.json not found'),
        result: null,
      }
    }

    const { id: worldId, world } = await activeWorld()
    const worlds = await listWorlds()
    // The game prints the running world's seed alone on the last reply line.
    const liveSeed = (
      await runConsoleCommand(effects, '/info seed', worldGamePath(worldId))
    )
      ?.split('\n')
      .at(-1)
      ?.match(/(-?\d+)\s*$/)?.[1]
    const seed =
      liveSeed ??
      world.seed ??
      (world.rulesKnown ? i18n('Random') : i18n('Unknown'))
    const notGenerated = i18n('not generated yet')

    return {
      version: '1',
      title: i18n('Server Info'),
      message: config
        ? null
        : i18n(
            'The game has not generated its configuration yet. Start the service once to create the world.',
          ),
      result: {
        type: 'group',
        value: [
          item(
            i18n('Game Version'),
            (await installedGameVersion()) ??
              i18n('Not installed yet (downloaded on the first start)'),
          ),
          item(
            i18n('Chosen Game Version'),
            store.gameVersion.mode === 'latest'
              ? i18n('Latest stable release')
              : store.gameVersion.mode === 'pinned' && store.gameVersion.version
                ? store.gameVersion.version
                : `${i18n("This package's release (recommended)")} (${catalogGameVersion})`,
          ),
          item(i18n('Game Port'), String(gamePort), true),
          item(i18n('Server Name'), config?.ServerName ?? store.server.name),
          item(
            i18n('Server Password'),
            (config?.Password ?? store.server.password)
              ? i18n('Set')
              : i18n('Not set'),
          ),
          item(
            i18n('Max Players'),
            String(config?.MaxClients ?? store.server.maxPlayers),
          ),
          item(i18n('Active World'), `${world.name} (${worldId})`),
          item(i18n('World Seed'), seed, true),
          item(
            i18n('Play Style'),
            world.rulesKnown ? playStyleOf(world.game) : i18n('Unknown'),
          ),
          item(
            i18n('Worlds'),
            worlds
              .map(
                (w) => `${w.active ? '▶ ' : ''}${worldLabel(w, notGenerated)}`,
              )
              .join('\n'),
          ),
          item(
            i18n('View Distance'),
            `${config?.MaxChunkRadius ?? store.performance.viewDistance} ${i18n('chunks')}`,
          ),
          item(
            i18n('Use Fewer Threads'),
            store.performance.reducedThreads ? i18n('Yes') : i18n('No'),
          ),
          item(
            i18n('Whitelist Enforced'),
            store.whitelistEnabled ? i18n('Yes') : i18n('No'),
          ),
          item(
            i18n('Whitelisted Players'),
            whitelist.length ? whitelist.join(', ') : none,
          ),
          item(i18n('Admins'), admins.length ? admins.join(', ') : none),
        ],
      },
    }
  },
)
