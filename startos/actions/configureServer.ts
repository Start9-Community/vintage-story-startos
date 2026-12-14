import {
  defaultMaxPlayers,
  defaultPlayStyle,
  defaultServerName,
  defaultWelcomeMessage,
  defaultWorldName,
  ownerGrantKinds,
  type StoreSettings,
  storeJson,
} from '../fileModels/store.json'
import { type PlayStyle, playStyleNames, playStyleOf } from '../gameRules'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import {
  applyOwnerAccount,
  logAction,
  playerNamePattern,
  sameName,
  withPlayerChanges,
} from '../utils'
import { activeWorldExists, activeWorldIn, worldFileExistsFor } from '../worlds'

const { InputSpec, Value, Variants } = sdk

// The game expects `null`, not an empty string, for "no password" / "random seed".
export const emptyToNull = (value: string | null | undefined) => {
  const trimmed = value?.trim() ?? ''
  return trimmed.length ? trimmed : null
}

// Built when the form opens: First World locks once the active world exists.
const inputSpec = async () => {
  const firstWorld = Value.object(
    {
      name: i18n('First World'),
      description: i18n(
        'Only used when the world is first generated, on the first start. The play style cannot change afterwards.',
      ),
    },
    InputSpec.of({
      name: Value.text({
        name: i18n('World Name'),
        description: i18n('Shown in the world list and in the game.'),
        required: true,
        default: defaultWorldName,
        maxLength: 100,
      }),
      seed: Value.text({
        name: i18n('World Seed'),
        description: i18n('Leave empty for a random world.'),
        required: false,
        default: null,
        maxLength: 100,
      }),
      playStyle: Value.select({
        name: i18n('Play Style'),
        description: i18n(
          "A preset of the world rules, as in the game's Create World screen.",
        ),
        default: defaultPlayStyle,
        values: playStyleNames(),
      }),
    }),
  )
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
    ownerName: Value.text({
      name: i18n('Your Account Name'),
      description: i18n(
        'Your Vintage Story account name. On the next start it is added to the whitelist and made admin. The whitelist is on by default: with it on and no name here or in Manage Whitelist, nobody can join, not even you. Removing it later in Manage Whitelist or Manage Admins sticks.',
      ),
      required: false,
      default: null,
      placeholder: 'PlayerName',
      patterns: [
        {
          regex: playerNamePattern,
          description: i18n(
            'Account names are 2-32 characters: letters, numbers, and underscores.',
          ),
        },
      ],
    }),
    firstWorld: (await activeWorldExists())
      ? firstWorld.withDisabled(
          i18n(
            'The active world already exists and keeps its own name, seed and play style. Use New World for another one.',
          ),
        )
      : firstWorld,
  })
}

const updateUngeneratedWorld = async (
  store: StoreSettings,
  input: { name: string; seed: string | null; playStyle: PlayStyle },
): Promise<StoreSettings['worlds']> => {
  const { id, world } = activeWorldIn(store)
  if (await worldFileExistsFor(id)) return store.worlds
  const { playStyle } = input
  return {
    ...store.worlds,
    [id]: {
      ...world,
      name: input.name.trim(),
      seed: emptyToNull(input.seed),
      game: {
        ...world.game,
        playStyle,
        rules: playStyle === playStyleOf(world.game) ? world.game.rules : {},
      },
    },
  }
}

const updateOwnerAccount = (
  owner: StoreSettings['owner'],
  name: string | null,
): StoreSettings['owner'] => {
  if (owner.name === name) return owner
  if (name && owner.name && sameName(name, owner.name))
    return { ...owner, name }
  return { ...owner, name, pending: name ? [...ownerGrantKinds] : [] }
}

/**
 * First World settings only apply before the active world's save exists.
 * Selecting a different preset replaces that world's rule overrides.
 *
 * `allowedStatuses: 'any'` matters: this action is also the target of the
 * critical install task, which must be runnable while the service is stopped.
 */
export const configureServer = sdk.Action.withInput(
  'configure-server',
  async () => ({
    name: i18n('Configure Server'),
    description: i18n(
      'Server name, password, player limit, PvP, game version, your account, and the first world before it is generated. Saving restarts the game server if it is running.',
    ),
    warning: null,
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
    const { world } = activeWorldIn(store)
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
      ownerName: store.owner.name,
      firstWorld: {
        name: world.name,
        seed: world.seed,
        playStyle: playStyleOf(world.game),
      },
    }
  },
  async ({ effects, input }) => {
    const ownerName = emptyToNull(input.ownerName)
    await withPlayerChanges(() =>
      storeJson.update(effects, async (store) => {
        if (!store) throw new Error(i18n('store.json not found'))
        return {
          ...store,
          worlds: await updateUngeneratedWorld(store, input.firstWorld),
          owner: updateOwnerAccount(store.owner, ownerName),
          gameVersion: {
            ...store.gameVersion,
            mode: input.gameVersion.selection,
            version:
              input.gameVersion.selection === 'pinned'
                ? input.gameVersion.value.version.trim()
                : null,
          },
          server: {
            ...store.server,
            name: input.name.trim(),
            description: emptyToNull(input.description),
            welcomeMessage: input.welcomeMessage,
            password: emptyToNull(input.password),
            maxPlayers: input.maxPlayers,
            pvp: input.pvp,
          },
        }
      }),
    )
    await applyOwnerAccount(effects)
    // The password itself never goes to the logs.
    logAction(i18n('Configure Server'), {
      name: input.name.trim(),
      maxPlayers: input.maxPlayers,
      pvp: input.pvp,
      password: !!emptyToNull(input.password),
      gameVersion: input.gameVersion.selection,
      owner: ownerName,
    })
  },
)
