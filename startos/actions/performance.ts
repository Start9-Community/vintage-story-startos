import { defaultViewDistance, storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { logAction } from '../utils'

const { InputSpec, Value } = sdk

const inputSpec = InputSpec.of({
  viewDistance: Value.number({
    name: i18n('View Distance'),
    description: i18n(
      'How far around each player, in chunks of 32 blocks, the server loads the world. The game\'s default is 12. Lower it if the logs keep showing "Server overloaded" while people play; each step up costs CPU and memory for every connected player.',
    ),
    required: true,
    default: defaultViewDistance,
    integer: true,
    min: 4,
    max: 32,
    step: 1,
    units: i18n('chunks'),
  }),
  reducedThreads: Value.toggle({
    name: i18n('Use Fewer Threads'),
    description: i18n(
      "Starts the server with the game's own --reducedthreads option: about 20% fewer threads, without greatly reducing performance. Useful when other services share this server.",
    ),
    default: false,
  }),
})

/**
 * Server load settings. Stored in store.json; main.ts watches them, so saving
 * restarts the server, and apply-config / serverArgs pass them to the game.
 */
export const performance = sdk.Action.withInput(
  'performance',
  async () => ({
    name: i18n('Performance'),
    description: i18n(
      'View distance and thread use. Saving restarts the game server if it is running.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Game'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () =>
    (await storeJson
      .read(({ performance: { viewDistance, reducedThreads } }) => ({
        viewDistance,
        reducedThreads,
      }))
      .once()) ?? {},
  async ({ effects, input }) => {
    await storeJson.merge(effects, { performance: input })
    logAction(i18n('Performance'), input)
  },
)
