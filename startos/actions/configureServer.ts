import {
  defaultMaxPlayers,
  defaultServerName,
  defaultWelcomeMessage,
  defaultWorldName,
  storeJson,
} from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { activeWorld, activeWorldExists } from '../worlds'

const { InputSpec, Value, Variants } = sdk

// The game expects `null`, not an empty string, for "no password" / "random seed".
export const emptyToNull = (value: string | null | undefined) => {
  const trimmed = value?.trim() ?? ''
  return trimmed.length ? trimmed : null
}

// Built when the form opens: the world fields lock once the active world exists.
const inputSpec = async () => {
  const locked = (await activeWorldExists())
    ? i18n(
        'The active world already exists and keeps its own name and seed. Use New World for another one.',
      )
    : null
  const lock = <V extends { withDisabled: (m: string) => V }>(value: V) =>
    locked ? value.withDisabled(locked) : value
  return InputSpec.of({
    name: Value.text({
      name: i18n('Server Name'),
      description: i18n('Shown to players in their multiplayer server list.'),
      required: true,
      default: defaultServerName,
      placeholder: defaultServerName,
      maxLength: 100,
    }),
    description: Value.text({
      name: i18n('Server Description'),
      description: null,
      required: false,
      default: null,
      maxLength: 500,
    }),
    welcomeMessage: Value.text({
      name: i18n('Welcome Message'),
      description: i18n(
        'Shown in chat when a player joins. {0} is replaced by the player name.',
      ),
      required: true,
      default: defaultWelcomeMessage,
      maxLength: 500,
    }),
    password: Value.text({
      name: i18n('Server Password'),
      description: i18n(
        'Leave empty for no password. Players are still limited by the whitelist (see Manage Whitelist).',
      ),
      required: false,
      default: null,
      masked: true,
      patterns: [
        {
          regex: '^\\S*$',
          description: i18n('The password cannot contain spaces.'),
        },
      ],
    }),
    maxPlayers: Value.number({
      name: i18n('Max Players'),
      description: i18n(
        'Each connected player costs memory and CPU on your server.',
      ),
      required: true,
      default: defaultMaxPlayers,
      integer: true,
      min: 1,
      max: 128,
      step: 1,
      units: null,
    }),
    pvp: Value.toggle({
      name: i18n('Player-vs-Player (PvP)'),
      description: null,
      default: true,
    }),
    gameVersion: Value.union({
      name: i18n('Game Version'),
      description: i18n(
        "Which Vintage Story server release to download and run.\n- This package's release (recommended): the release this package was tested with; a package update brings the next one\n- Latest stable release: looked up on every start, so restarting the service updates the game\n- A specific release: one exact version, such as 1.22.7\nThe server never goes back to an older release than the one installed, because a world saved by a newer game may not load in an older one. Players may need the same release of the game to join.",
      ),
      default: 'package',
      variants: Variants.of({
        package: {
          name: i18n("This package's release (recommended)"),
          spec: InputSpec.of({}),
        },
        latest: {
          name: i18n('Latest stable release'),
          spec: InputSpec.of({}),
        },
        pinned: {
          name: i18n('A specific release'),
          spec: InputSpec.of({
            version: Value.text({
              name: i18n('Release'),
              description: i18n(
                'A stable Vintage Story release, such as 1.22.7.',
              ),
              required: true,
              default: null,
              placeholder: '1.22.7',
              patterns: [
                {
                  regex: '^[0-9]+\\.[0-9]+\\.[0-9]+$',
                  description: i18n(
                    'Three numbers separated by dots, such as 1.22.7.',
                  ),
                },
              ],
            }),
          }),
        },
      }),
    }),
    worldName: lock(
      Value.text({
        name: i18n('World Name'),
        description: i18n(
          'Only used when the world is first generated, on the first start. Changing it later has no effect on the existing world.',
        ),
        required: true,
        default: defaultWorldName,
        maxLength: 100,
      }),
    ),
    seed: lock(
      Value.text({
        name: i18n('World Seed'),
        description: i18n(
          'Leave empty for a random world. Only used when the world is first generated, on the first start.',
        ),
        required: false,
        default: null,
        maxLength: 100,
      }),
    ),
  })
}

/**
 * Writes the server settings to store.json, plus the ACTIVE world's name and
 * seed while that world is not created yet (afterwards the world keeps its
 * own, and the fields are locked). It does not touch the game's files:
 * main.ts reads store.json with `.const()`, so saving here restarts the service,
 * and the `apply-config` oneshot copies the values into serverconfig.json.
 *
 * `allowedStatuses: 'any'` matters: this action is also the target of the
 * critical install task, which must be runnable while the service is stopped.
 */
export const configureServer = sdk.Action.withInput(
  'configure-server',
  async () => ({
    name: i18n('Configure Server'),
    description: i18n(
      'Server name, password, player limit, PvP, game version, and the name and seed of the active world before it is generated',
    ),
    warning: i18n('Saving restarts the game server if it is running.'),
    allowedStatuses: 'any',
    group: i18n('Setup'),
    visibility: 'enabled',
  }),
  inputSpec,
  // Prefill the form with the current values.
  async () => {
    const store = await storeJson.read().once()
    if (!store) return {}
    const { server } = store
    const { world } = await activeWorld()
    return {
      name: server.name,
      description: server.description,
      welcomeMessage: server.welcomeMessage,
      password: server.password,
      maxPlayers: server.maxPlayers,
      pvp: server.pvp,
      gameVersion:
        store.gameVersion.mode === 'pinned' && store.gameVersion.version
          ? {
              selection: 'pinned' as const,
              value: { version: store.gameVersion.version },
            }
          : store.gameVersion.mode === 'latest'
            ? { selection: 'latest' as const, value: {} }
            : { selection: 'package' as const, value: {} },
      worldName: world.name,
      seed: world.seed,
    }
  },
  async ({ effects, input }) => {
    const { id, world } = await activeWorld()
    const worldPatch = (await activeWorldExists())
      ? {}
      : {
          worlds: {
            [id]: {
              ...world,
              name: input.worldName.trim(),
              seed: emptyToNull(input.seed),
            },
          },
        }
    await storeJson.merge(effects, {
      ...worldPatch,
      gameVersion: {
        mode: input.gameVersion.selection,
        version:
          input.gameVersion.selection === 'pinned'
            ? input.gameVersion.value.version.trim()
            : null,
      },
      server: {
        name: input.name.trim(),
        description: emptyToNull(input.description),
        welcomeMessage: input.welcomeMessage,
        password: emptyToNull(input.password),
        maxPlayers: input.maxPlayers,
        pvp: input.pvp,
      },
    })
  },
)
