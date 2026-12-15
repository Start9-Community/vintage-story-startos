import { defaultPlayStyle, storeJson } from '../../fileModels/store.json'
import {
  normalizeOverrides,
  parseRulesDocument,
  playStyleNames,
} from '../../gameRules'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionMessage, logAction } from '../../utils'
import { newWorldId, worldSelectedMessage } from '../../worlds'
import { emptyToNull } from '../configureServer'

const { InputSpec, Value } = sdk

const inputSpec = InputSpec.of({
  name: Value.text({
    name: i18n('World Name'),
    description: i18n('Shown in the world list and in the game.'),
    required: true,
    default: null,
    placeholder: i18n('My new world'),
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
  switchNow: Value.toggle({
    name: i18n('Play It Now'),
    description: i18n(
      'On: the server switches to the new world right away (restarting if it is running) and generates it. Off: the world waits in the list until you choose it with Switch World.',
    ),
    default: true,
  }),
  rulesJson: Value.textarea({
    name: i18n('Rules (JSON, optional)'),
    description: i18n(
      'Advanced. A document copied from Game Rules (JSON) to start this world with; its "playStyle", if any, replaces the one above. Creation-only rules (size, climate, terrain…) can be set here.',
    ),
    required: false,
    default: null,
    minRows: 3,
    maxRows: 20,
  }),
})

/**
 * Adds a world to store.json; the game creates it the first time the server
 * runs it (startos/worlds.ts). With "Play It Now", it also becomes the active
 * world, which restarts a running server (main.ts watches `activeWorld`).
 */
export const newWorld = sdk.Action.withInput(
  'new-world',
  async () => ({
    name: i18n('New World'),
    description: i18n(
      'Create another world with its own name, seed and play style',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => null,
  async ({ effects, input }) => {
    let style = input.playStyle
    let rules = {}
    if (input.rulesJson?.trim()) {
      const parsed = parseRulesDocument(input.rulesJson, style)
      if (!parsed.ok) return parsed.result
      style = parsed.style
      rules = normalizeOverrides(parsed.style, parsed.values)
    }

    const name = input.name.trim()
    const id = await newWorldId(name)
    await storeJson.merge(effects, {
      ...(input.switchNow ? { activeWorld: id } : {}),
      worlds: {
        [id]: {
          name,
          seed: emptyToNull(input.seed),
          game: { playStyle: style, rules },
          rulesKnown: true,
        },
      },
    })
    logAction(i18n('New World'), {
      world: id,
      name,
      playStyle: style,
      active: input.switchNow,
    })
    return actionMessage(
      i18n('World Created'),
      input.switchNow
        ? worldSelectedMessage()
        : i18n(
            'The world is in the list. Choose it with Switch World to play it.',
          ),
    )
  },
)
