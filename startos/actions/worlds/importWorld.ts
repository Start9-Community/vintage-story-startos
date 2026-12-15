import { rename, rm } from 'node:fs/promises'
import type { T } from '@start9labs/start-sdk'
import { defaultWorld, storeJson } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionError, actionMessage, logAction } from '../../utils'
import {
  ensureScratchDirs,
  isSqliteFile,
  listSharedWorldFiles,
  loadFromSharedVolume,
  newUploadPath,
  newWorldId,
  saveExtension,
  sharedVolumeOffline,
  worldSelectedMessage,
  worldSubpath,
} from '../../worlds'

const { InputSpec, Value } = sdk

// Built when the form opens: the upload needs a prepared slot, and the shared
// volumes are searched for world files.
const inputSpec = async ({ effects }: { effects: T.Effects }) => {
  await ensureScratchDirs()
  return InputSpec.of({
    source: Value.select({
      name: i18n('Source'),
      description: i18n(
        'Upload a file below, or take a .vcdbs file from a drive or network share granted to this service in StartOS (a shared volume). Files are listed up to three folders deep; Copy World saves into the vintage-story folder.',
      ),
      default: 'upload',
      values: {
        upload: i18n('The file uploaded below'),
        ...(await listSharedWorldFiles(effects)),
      },
    }),
    file: Value.file({
      name: i18n('World File'),
      description: i18n(
        "A .vcdbs world file: one downloaded with Copy World, or a singleplayer world from the game's Saves folder on your computer. A world from another game version or with mods this server lacks may not load correctly; keep your original file.",
      ),
      uploadId: await sdk.prepareUpload(effects, {
        volume: 'main',
        path: newUploadPath(saveExtension),
      }),
      extensions: [saveExtension],
      required: false,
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
      default: true,
    }),
  })
}

/**
 * Adds a world file, uploaded or copied from a shared volume. It must be an
 * SQLite database (what .vcdbs files are); it then becomes Saves/<id>.vcdbs.
 * The package never saw how the world was created, so its entry is flagged
 * `rulesKnown: false`: its seed and rules live in the file, and Get Server
 * Info reads the seed from the game.
 */
export const importWorld = sdk.Action.withInput(
  'import-world',
  async () => ({
    name: i18n('Import World'),
    description: i18n(
      'Upload a world file, or take one from a shared volume: a backup, or a singleplayer world from your computer',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => null,
  async ({ effects, input }) => {
    const uploadPath = input.file?.path
    const fromShare = input.source !== 'upload'
    const staged = fromShare ? newUploadPath(saveExtension) : uploadPath
    if (!staged) {
      return actionError(
        i18n('No File Chosen'),
        i18n(
          'Upload a world file, or choose one from a shared volume under Source.',
        ),
      )
    }
    try {
      if (fromShare) {
        const loaded = await loadFromSharedVolume(effects, input.source, staged)
        if (loaded === null) return sharedVolumeOffline()
      }
      if (!(await isSqliteFile(staged))) {
        return actionError(
          i18n('Not a World File'),
          i18n('This file is not a Vintage Story world (.vcdbs).'),
        )
      }
      const name = input.name.trim()
      const id = await newWorldId(name)
      await rename(
        sdk.volumes.main.subpath(staged),
        sdk.volumes.main.subpath(worldSubpath(id)),
      )
      await storeJson.merge(effects, {
        ...(input.switchNow ? { activeWorld: id } : {}),
        worlds: { [id]: { ...defaultWorld, name, rulesKnown: false } },
      })
      logAction(i18n('Import World'), {
        world: id,
        name,
        from: fromShare ? input.source : 'upload',
        active: input.switchNow,
      })
      return actionMessage(
        i18n('World Imported'),
        input.switchNow
          ? worldSelectedMessage()
          : i18n(
              'The world is in the list. Choose it with Switch World to play it.',
            ),
      )
    } catch (error) {
      return actionError(i18n('Import Failed'), String(error))
    } finally {
      await rm(sdk.volumes.main.subpath(staged), { force: true })
      if (uploadPath && uploadPath !== staged) {
        await rm(sdk.volumes.main.subpath(uploadPath), { force: true })
      }
    }
  },
)
