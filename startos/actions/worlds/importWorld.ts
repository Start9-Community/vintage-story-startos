import { rename, rm } from 'node:fs/promises'
import type { T } from '@start9labs/start-sdk'
import { defaultWorld, storeJson } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionError, actionMessage } from '../../utils'
import {
  ensureScratchDirs,
  isSqliteFile,
  newWorldId,
  uploadsDir,
  worldSubpath,
} from '../../worlds'

const { InputSpec, Value } = sdk

// Where the uploaded world lands before it is checked and moved into Saves/.
const uploadSubpath = `${uploadsDir}/import.vcdbs`

// Built when the form opens: the upload needs a prepared slot.
const inputSpec = async ({ effects }: { effects: T.Effects }) => {
  await ensureScratchDirs()
  return InputSpec.of({
    file: Value.file({
      name: i18n('World File'),
      description: i18n(
        "A .vcdbs world file: one downloaded with Back Up World, or a singleplayer world from the game's Saves folder on your computer.",
      ),
      uploadId: await sdk.prepareUpload(effects, {
        volume: 'main',
        path: uploadSubpath,
      }),
      extensions: ['.vcdbs'],
      required: true,
    }),
    name: Value.text({
      name: i18n('World Name'),
      description: i18n('Shown in the world list.'),
      required: true,
      default: null,
      maxLength: 100,
    }),
    switchNow: Value.toggle({
      name: i18n('Play It Now'),
      description: i18n(
        'On: the server switches to this world right away (restarting if it is running).',
      ),
      default: false,
    }),
  })
}

/**
 * Adds an uploaded world file. It must be an SQLite database (what .vcdbs
 * files are); it then becomes Saves/<id>.vcdbs. The package never saw how the
 * world was created, so its entry is flagged `rulesKnown: false`: its seed and
 * rules live in the file, and Get Server Info reads the seed from the game.
 */
export const importWorld = sdk.Action.withInput(
  'import-world',
  async () => ({
    name: i18n('Import World'),
    description: i18n(
      'Upload a world file: a backup, or a singleplayer world from your computer',
    ),
    warning: i18n(
      'A world from another game version or with mods this server lacks may not load correctly. Keep your original file.',
    ),
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => null,
  async ({ effects, input }) => {
    const uploaded = input.file.path
    if (!(await isSqliteFile(uploaded))) {
      await rm(sdk.volumes.main.subpath(uploaded), { force: true })
      return actionError(
        i18n('Not a World File'),
        i18n('This file is not a Vintage Story world (.vcdbs).'),
      )
    }
    const name = input.name.trim()
    const id = await newWorldId(name)
    await rename(
      sdk.volumes.main.subpath(uploaded),
      sdk.volumes.main.subpath(worldSubpath(id)),
    )
    await storeJson.merge(effects, {
      ...(input.switchNow ? { activeWorld: id } : {}),
      worlds: { [id]: { ...defaultWorld, name, rulesKnown: false } },
    })
    return actionMessage(
      i18n('World Imported'),
      input.switchNow
        ? i18n('The server now runs this world.')
        : i18n(
            'The world is in the list. Choose it with Switch World to play it.',
          ),
    )
  },
)
