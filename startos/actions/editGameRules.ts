import { storeJson } from '../fileModels/store.json'
import {
  effectiveRules,
  type PlayStyle,
  playStyleOf,
  type RuleCode,
  saveGameRules,
} from '../gameRules'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { activeWorld } from '../worlds'
import { worldRules } from '../worldConfigCatalog'

const { InputSpec, Value } = sdk

/**
 * A curated subset of the game's 64 world rules: the ones that change how the
 * game plays day to day. Every other rule stays reachable through
 * Game Rules (JSON). Bool rules become toggles, dropdown rules selects whose
 * options are the game's own values.
 */
const curatedRules = [
  'deathPunishment',
  'playerlives',
  'playerHealthPoints',
  'playerHungerSpeed',
  'creatureHostility',
  'creatureStrength',
  'foodSpoilSpeed',
  'toolDurability',
  'harshWinters',
  'caveIns',
  'allowFireSpread',
  'allowMap',
  'allowCoordinateHud',
  'temporalStorms',
  'temporalRifts',
  'allowLandClaiming',
] as const satisfies readonly RuleCode[]

type CuratedRule = (typeof curatedRules)[number]

const ruleNames = (): Record<CuratedRule, string> => ({
  deathPunishment: i18n('On Death'),
  playerlives: i18n('Player Lives'),
  playerHealthPoints: i18n('Player Health Points'),
  playerHungerSpeed: i18n('Hunger Speed'),
  creatureHostility: i18n('Creature Hostility'),
  creatureStrength: i18n('Creature Strength'),
  foodSpoilSpeed: i18n('Food Spoil Speed'),
  toolDurability: i18n('Tool Durability'),
  harshWinters: i18n('Harsh Winters'),
  caveIns: i18n('Cave-ins'),
  allowFireSpread: i18n('Fire Spreads'),
  allowMap: i18n('World Map Allowed'),
  allowCoordinateHud: i18n('Coordinates Display Allowed'),
  temporalStorms: i18n('Temporal Storms'),
  temporalRifts: i18n('Temporal Rifts'),
  allowLandClaiming: i18n('Land Claiming'),
})

// Rules whose values are multipliers of the normal speed/strength.
const multiplierRules = new Set<string>([
  'playerHungerSpeed',
  'creatureStrength',
  'foodSpoilSpeed',
  'toolDurability',
])

/** Human label for one of the game's rule values. */
const valueLabel = (code: CuratedRule, value: string): string => {
  if (multiplierRules.has(code)) return `×${value}`
  if (code === 'playerlives' && value === '-1') return i18n('Unlimited')
  const words: Record<string, string> = {
    drop: i18n('Drop inventory'),
    keep: i18n('Keep inventory'),
    aggressive: i18n('Aggressive'),
    passive: i18n('Passive'),
    off: i18n('Off'),
    on: i18n('On'),
    true: i18n('Yes'),
    false: i18n('No'),
    veryrare: i18n('Very rare'),
    rare: i18n('Rare'),
    sometimes: i18n('Sometimes'),
    often: i18n('Often'),
    veryoften: i18n('Very often'),
    invisible: i18n('Invisible'),
    visible: i18n('Visible'),
  }
  // "off" for creature hostility means creatures never attack.
  if (code === 'creatureHostility' && value === 'off')
    return i18n('Never hostile')
  return words[value] ?? value
}

export const playStyleNames = (): Record<PlayStyle, string> => ({
  surviveandbuild: i18n('Survive and Build (standard)'),
  exploration: i18n('Exploration (relaxed)'),
  wildernesssurvival: i18n('Wilderness Survival (hard)'),
  homosapiens: i18n('Homo Sapiens (realistic, no lore)'),
  creativebuilding: i18n('Creative Building (flat world)'),
})

/** The form is built when it opens: options depend on the world. */
const inputSpec = async () => {
  const { game } = (await activeWorld()).world
  const style = playStyleOf(game)
  const current = effectiveRules(style, game.rules)
  // A field's `default` is what the form's Reset button restores: the play
  // style's own values. The current values arrive through the prefill below.
  const defaults = effectiveRules(style, {})

  const ruleFields = Object.fromEntries(
    curatedRules.map((code) => {
      const rule = worldRules[code]
      const name = ruleNames()[code]
      if (rule.type === 'bool') {
        return [
          code,
          Value.toggle({ name, default: defaults[code] === 'true' }),
        ]
      }
      // Keep the current value selectable even if it is not one of the
      // game's own options (Game Rules (JSON) accepts other numbers).
      const options = [
        ...new Set([...rule.values, defaults[code], current[code]]),
      ]
      return [
        code,
        Value.select({
          name,
          default: defaults[code],
          values: Object.fromEntries(
            options.map((value) => [value, valueLabel(code, value)]),
          ),
        }),
      ]
    }),
  ) as Record<CuratedRule, ReturnType<typeof Value.select>>

  return InputSpec.of({
    ...ruleFields,
    passTimeWhenEmpty: Value.toggle({
      name: i18n('Time Passes With No Players'),
      description: i18n(
        "On: days, seasons and crops keep advancing while nobody is connected. Off (the game's default): the world pauses until someone joins.",
      ),
      default: false,
    }),
  })
}

/**
 * Edits the curated rules relative to the active world's play style (set by
 * Configure Server or New World), plus whether time passes on an empty server.
 * Rules not in the form keep the values they already have. See startos/gameRules.ts for how a change reaches
 * the game (stored before the world exists; `/worldconfig` + restart after).
 */
export const editGameRules = sdk.Action.withInput(
  'game-rules',
  async () => ({
    name: i18n('Game Rules'),
    description: i18n(
      "The main gameplay rules of the active world, starting from its play style's values: death, health, hunger, creatures, seasons, temporal storms, map, and whether time passes with no players. Once the world exists, the server must be running, and saving a change restarts it so the game applies it.",
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Game'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => {
    const { game } = (await activeWorld()).world
    const style = playStyleOf(game)
    const current = effectiveRules(style, game.rules)
    const passTimeWhenEmpty =
      (await storeJson
        .read((store) => store.performance.passTimeWhenEmpty)
        .once()) ?? false
    return {
      passTimeWhenEmpty,
      ...Object.fromEntries(
        curatedRules.map((code) => [
          code,
          worldRules[code].type === 'bool'
            ? current[code] === 'true'
            : current[code],
        ]),
      ),
    }
  },
  async ({ effects, input }) => {
    const values = input as Record<string, unknown>
    const { game } = (await activeWorld()).world
    const fromForm = Object.fromEntries(
      curatedRules.map((code) => [code, String(values[code])]),
    )
    return saveGameRules(
      effects,
      playStyleOf(game),
      { ...game.rules, ...fromForm },
      input.passTimeWhenEmpty,
    )
  },
)
