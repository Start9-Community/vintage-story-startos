/**
 * World rules ("world config") and play styles.
 *
 * How the game handles them (each point observed on the real server):
 * - A play style is a preset: it sets the world type and the values of many
 *   rules. Rules it does not set keep their own default.
 * - Before the world exists, the game reads `WorldConfig.PlayStyle` and
 *   `WorldConfig.WorldConfiguration` from serverconfig.json and creates the
 *   world with them.
 * - Once the world exists it keeps its own copy of the rules. serverconfig.json
 *   is no longer read for them; `/worldconfig <rule> <value>` in the console
 *   changes one, and the change takes effect when the server restarts.
 * - Rules flagged `creationOnly` (world size, climate…) cannot change after.
 *
 * The package stores, per world, the play style and only the rules that
 * differ from it (store.json `worlds.<id>.game`), so changing the play style
 * before the world is created brings its own values with it. Everything here
 * acts on the ACTIVE world (see startos/worlds.ts).
 */
import type { T } from '@start9labs/start-sdk'
import {
  defaultPlayStyle,
  type GameSettings,
  storeJson,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { actionError, logAction, sendConsoleCommands } from './utils'
import { activeWorld, worldFileExistsFor, worldGamePath } from './worlds'
import { playStyles, worldRules } from './worldConfigCatalog'

export type PlayStyle = keyof typeof playStyles
export type RuleCode = keyof typeof worldRules
export type RuleValues = Record<string, string>

export const ruleCodes = Object.keys(worldRules) as RuleCode[]

export const isPlayStyle = (code: unknown): code is PlayStyle =>
  typeof code === 'string' && Object.hasOwn(playStyles, code)

export const isRuleCode = (code: unknown): code is RuleCode =>
  typeof code === 'string' && Object.hasOwn(worldRules, code)

/** The stored play style, falling back to the game's standard one. */
export const playStyleOf = (game: GameSettings): PlayStyle =>
  isPlayStyle(game.playStyle) ? game.playStyle : defaultPlayStyle

export const playStyleNames = (): Record<PlayStyle, string> => ({
  surviveandbuild: i18n('Survive and Build (standard)'),
  exploration: i18n('Exploration (relaxed)'),
  wildernesssurvival: i18n('Wilderness Survival (hard)'),
  homosapiens: i18n('Homo Sapiens (realistic, no lore)'),
  creativebuilding: i18n('Creative Building (flat world)'),
})

/** A rule's value under a play style when nothing overrides it. */
export const presetValue = (style: PlayStyle, code: RuleCode): string =>
  (playStyles[style].worldConfig as Record<string, string>)[code] ??
  worldRules[code].default

/** Every rule's value: the play style's, then the stored overrides on top. */
export const effectiveRules = (
  style: PlayStyle,
  overrides: RuleValues,
): Record<RuleCode, string> =>
  Object.fromEntries(
    ruleCodes.map((code) => [
      code,
      overrides[code] ?? presetValue(style, code),
    ]),
  ) as Record<RuleCode, string>

/** Keeps only known rules whose value differs from the play style's own. */
export const normalizeOverrides = (
  style: PlayStyle,
  values: RuleValues,
): RuleValues =>
  Object.fromEntries(
    Object.entries(values).filter(
      ([code, value]) => isRuleCode(code) && value !== presetValue(style, code),
    ),
  )

/** The rules whose effective value differs between two sets of overrides. */
export const changedRules = (
  style: PlayStyle,
  before: RuleValues,
  after: RuleValues,
): [RuleCode, string][] => {
  const old = effectiveRules(style, before)
  const next = effectiveRules(style, after)
  return ruleCodes
    .filter((code) => old[code] !== next[code])
    .map((code) => [code, next[code]])
}

/** What serverconfig.json gets for a world that does not exist yet. */
export const worldCreationConfig = (game: GameSettings) => {
  const style = playStyleOf(game)
  const preset = playStyles[style]
  return {
    PlayStyle: style,
    PlayStyleLangCode: preset.langCode,
    WorldType: preset.worldType,
    // The preset's values plus the overrides, so the world gets exactly what
    // the package shows whether or not the game re-applies the preset itself.
    WorldConfiguration: {
      ...preset.worldConfig,
      ...normalizeOverrides(style, game.rules),
    },
  }
}

const numeric = /^-?\d+(\.\d+)?$/

/**
 * Checks one rule value against the game's catalog and returns it as the
 * string the game expects. A dropdown whose options are all numbers also
 * accepts other numbers (the play styles themselves use some, e.g. 6).
 * Every accepted value is free of spaces and newlines, so it is safe to put
 * on a console line.
 */
export const parseRuleValue = (
  code: RuleCode,
  raw: unknown,
): { ok: true; value: string } | { ok: false } => {
  const rule = worldRules[code]
  const value =
    typeof raw === 'boolean' || typeof raw === 'number' ? String(raw) : raw
  if (typeof value !== 'string') return { ok: false }
  if (rule.type === 'bool') {
    return value === 'true' || value === 'false'
      ? { ok: true, value }
      : { ok: false }
  }
  const values = rule.values as readonly string[]
  if (values.includes(value)) return { ok: true, value }
  if (values.every((v) => numeric.test(v)) && numeric.test(value)) {
    return { ok: true, value }
  }
  return { ok: false }
}

/**
 * Saves new rules (and, before the world exists, a new play style).
 *
 * Before the active world exists: stored only; apply-config writes them into
 * serverconfig.json and the game creates the world with them.
 *
 * Once the world exists: the changed rules are sent with `/worldconfig`, then
 * the store is written. main.ts watches the store, so that write restarts the
 * server, which is when the game applies them. The server must be running.
 */
export const saveGameRules = async (
  effects: T.Effects,
  requestedStyle: PlayStyle,
  values: RuleValues,
  // Stored with the rules in one write, so a change restarts the server once.
  passTimeWhenEmpty?: boolean,
) => {
  const { id, world } = await activeWorld()
  const worldExists = await worldFileExistsFor(id)
  const style = worldExists ? playStyleOf(world.game) : requestedStyle
  const rules = normalizeOverrides(style, values)

  if (worldExists) {
    const changes = changedRules(style, world.game.rules, rules).filter(
      ([code]) => !worldRules[code].creationOnly,
    )
    if (changes.length) {
      const sent = await sendConsoleCommands(
        effects,
        changes.map(([code, value]) => `/worldconfig ${code} ${value}`),
        300,
        worldGamePath(id),
      )
      if (!sent) {
        return {
          version: '1' as const,
          title: i18n('Server Not Reachable'),
          message: i18n(
            'The world already exists, so its rules can only be changed once the game server is running. Start the service, wait until it has finished starting, then try again.',
          ),
          result: null,
        }
      }
    }
  }

  await storeJson.update(effects, (store) => {
    if (!store) throw new Error(i18n('store.json not found'))
    const current = store.worlds[id] ?? world
    return {
      ...store,
      performance: {
        ...store.performance,
        passTimeWhenEmpty:
          passTimeWhenEmpty ?? store.performance.passTimeWhenEmpty,
      },
      worlds: {
        ...store.worlds,
        [id]: {
          ...current,
          game: { ...current.game, playStyle: style, rules },
        },
      },
    }
  })
  logAction(i18n('Game Rules'), { world: id, playStyle: style, rules })
  return null
}

/**
 * The complete rule set as a JSON-ready document. `current` gives the values
 * in use; `defaults` gives the play style's own values, which is what a form's
 * Reset button returns to.
 */
export const rulesDocuments = async () => {
  const { game } = (await activeWorld()).world
  const style = playStyleOf(game)
  return {
    style,
    current: { playStyle: style, rules: effectiveRules(style, game.rules) },
    defaults: { playStyle: style, rules: effectiveRules(style, {}) },
  }
}

/**
 * Parses and checks a rules document: `{ "playStyle": …, "rules": { … } }`,
 * as shown by Game Rules (JSON), or written by hand. Every key and
 * value is checked against the game's catalog; on any problem nothing is
 * returned but an action result listing every problem.
 */
export const parseRulesDocument = (
  text: string,
  fallbackStyle: PlayStyle,
):
  | { ok: true; style: PlayStyle; values: RuleValues }
  | { ok: false; result: ReturnType<typeof actionError> } => {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch (e) {
    return { ok: false, result: actionError(i18n('Invalid JSON'), String(e)) }
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    return {
      ok: false,
      result: actionError(
        i18n('Invalid JSON'),
        i18n('Expected an object with "playStyle" and "rules".'),
      ),
    }
  }
  const { playStyle, rules = {} } = doc as {
    playStyle?: unknown
    rules?: unknown
  }
  if (typeof rules !== 'object' || rules === null || Array.isArray(rules)) {
    return {
      ok: false,
      result: actionError(
        i18n('Invalid JSON'),
        i18n('"rules" must be an object.'),
      ),
    }
  }
  if (playStyle !== undefined && !isPlayStyle(playStyle)) {
    return {
      ok: false,
      result: actionError(i18n('Unknown Play Style'), String(playStyle)),
    }
  }

  const problems: string[] = []
  const values: RuleValues = {}
  for (const [code, raw] of Object.entries(rules)) {
    if (!isRuleCode(code)) {
      problems.push(`${code}: ${i18n('unknown rule')}`)
      continue
    }
    const parsed = parseRuleValue(code, raw)
    if (!parsed.ok) {
      const allowed =
        worldRules[code].type === 'bool'
          ? 'true, false'
          : worldRules[code].values.join(', ')
      problems.push(
        `${code}: ${i18n('invalid value')} ${JSON.stringify(raw)} (${allowed})`,
      )
      continue
    }
    values[code] = parsed.value
  }
  if (problems.length) {
    return {
      ok: false,
      result: actionError(
        i18n('Nothing Was Saved'),
        i18n('Fix these rules and try again:'),
        problems,
      ),
    }
  }
  return { ok: true, style: playStyle ?? fallbackStyle, values }
}

/**
 * Once the active world exists its play style and creation-only rules are
 * fixed: the names of those a document would change, if any.
 */
export const frozenChanges = async (style: PlayStyle, values: RuleValues) => {
  const { id, world } = await activeWorld()
  if (!(await worldFileExistsFor(id))) return []
  const { game } = world
  const currentStyle = playStyleOf(game)
  const fixed: string[] = []
  if (style !== currentStyle) fixed.push('playStyle')
  const current = effectiveRules(currentStyle, game.rules)
  const next = effectiveRules(currentStyle, values)
  for (const code of ruleCodes) {
    if (worldRules[code].creationOnly && current[code] !== next[code]) {
      fixed.push(code)
    }
  }
  return fixed
}
