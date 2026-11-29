import { readFile, rm } from 'node:fs/promises'
import {
  frozenChanges,
  parseRulesDocument,
  playStyleOf,
  rulesDocuments,
  saveGameRules,
} from '../gameRules'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { actionError } from '../utils'
import { activeWorld, ensureScratchDirs, uploadsDir } from '../worlds'

const { InputSpec, Value } = sdk

// Where an uploaded rules file lands (volume-relative); read, then deleted.
const uploadSubpath = `${uploadsDir}/game-rules.json`

/**
 * All 64 world rules of the active world as one JSON document, either pasted
 * into the text field or sent as a file (the file wins when both are given).
 * The text field opens on the current values, so it doubles as a quick export;
 * Export Game Rules gives the same document as a file to download.
 *
 * Every key and value is checked against the game's own catalog before
 * anything is saved: a typo is reported, never sent to the game.
 */
export const gameRulesJson = sdk.Action.withInput(
  'game-rules-json',
  async () => ({
    name: i18n('Game Rules (JSON)'),
    description: i18n(
      'View, paste, or upload all 64 world rules at once as JSON',
    ),
    warning: i18n(
      'Once the world exists, saving a change restarts the game server so the game applies it.',
    ),
    allowedStatuses: 'any',
    group: i18n('Game'),
    visibility: 'enabled',
  }),
  // Built when the form opens: the text field's default (what Reset restores)
  // is the play style's own values, and the upload needs a prepared slot.
  async ({ effects }) => {
    const { defaults } = await rulesDocuments()
    await ensureScratchDirs()
    return InputSpec.of({
      file: Value.file({
        name: i18n('Rules File'),
        description: i18n(
          'Optional. A .json file from Export Game Rules or written by hand. When a file is chosen, the text below is ignored.',
        ),
        uploadId: await sdk.prepareUpload(effects, {
          volume: 'main',
          path: uploadSubpath,
          maxSize: 1024 * 1024,
        }),
        extensions: ['.json'],
        required: false,
      }),
      json: Value.textarea({
        name: i18n('Game Rules'),
        description: i18n(
          '"playStyle" is used only before the world is created. "rules" maps each rule to the value the game uses; a rule left out takes the play style\'s value. Rules the game only reads when it creates the world (size, climate, terrain…) cannot change once the world exists.',
        ),
        required: false,
        default: JSON.stringify(defaults, null, 2),
        minRows: 12,
        maxRows: 30,
      }),
    })
  },
  async () => ({
    json: JSON.stringify((await rulesDocuments()).current, null, 2),
  }),
  async ({ effects, input }) => {
    let text = input.json ?? ''
    if (input.file) {
      const path = sdk.volumes.main.subpath(input.file.path)
      text = await readFile(path, 'utf-8').catch(() => '')
      await rm(path, { force: true })
    }
    if (!text.trim()) {
      return actionError(
        i18n('Nothing Was Saved'),
        i18n('Paste the rules into the text field or choose a file.'),
      )
    }

    const currentStyle = playStyleOf((await activeWorld()).world.game)
    const parsed = parseRulesDocument(text, currentStyle)
    if (!parsed.ok) return parsed.result

    const fixed = await frozenChanges(parsed.style, parsed.values)
    if (fixed.length) {
      return actionError(
        i18n('Nothing Was Saved'),
        i18n(
          'The world already exists, so these can no longer change. Put back their current values:',
        ),
        fixed,
      )
    }
    return saveGameRules(effects, parsed.style, parsed.values)
  },
)
