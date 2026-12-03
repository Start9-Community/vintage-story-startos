import { defaultWorld, storeJson } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionMessage } from '../../utils'
import {
  activeWorld,
  listWorlds,
  worldFileExistsFor,
  worldLabel,
} from '../../worlds'

const { InputSpec, Value } = sdk

// Built when the form opens, from the worlds in store.json and on disk.
const inputSpec = async () => {
  const worlds = await listWorlds()
  const { id } = await activeWorld()
  const notGenerated = i18n('not generated yet')
  return InputSpec.of({
    world: Value.select({
      name: i18n('World'),
      description: i18n(
        'Name — size, last saved — play style. The server restarts on the chosen world; the others are kept as they are.',
      ),
      default: id,
      values: Object.fromEntries(
        worlds.map((w) => [w.id, worldLabel(w, notGenerated)]),
      ),
    }),
  })
}

/**
 * Makes another world the active one. main.ts watches `activeWorld`, so the
 * store write restarts a running server, and apply-config points the game at
 * the new file. Each world keeps its own seed and rules (startos/worlds.ts).
 */
export const switchWorld = sdk.Action.withInput(
  'switch-world',
  async () => ({
    name: i18n('Switch World'),
    description: i18n(
      'Choose which world the server runs. Switching restarts the game server if it is running; players are disconnected for a moment.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => ({ world: (await activeWorld()).id }),
  async ({ effects, input }) => {
    const store = await storeJson.read().once()
    if (!store || input.world === store.activeWorld) return null
    // A world found on disk without an entry (copied in by hand) gets one,
    // flagged so the package does not pretend to know its rules.
    const entry = store.worlds[input.world]
      ? {}
      : {
          worlds: {
            [input.world]: {
              ...defaultWorld,
              name: input.world,
              rulesKnown: false,
            },
          },
        }
    await storeJson.merge(effects, { ...entry, activeWorld: input.world })
    return actionMessage(
      i18n('World Switched'),
      (await worldFileExistsFor(input.world))
        ? i18n(
            'The server now runs this world; a running server restarts on it.',
          )
        : i18n(
            'The server now runs this world. It is generated on the next start (right away if the server is running).',
          ),
    )
  },
)
