import { writeFile } from 'node:fs/promises'
import { rulesDocuments } from '../gameRules'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { activeWorld, ensureScratchDirs, exportsDir } from '../worlds'

/**
 * Downloads the active world's rules as a .json file, in exactly the format
 * Game Rules (JSON) and New World accept, so it can be kept, edited, shared,
 * or loaded into another world.
 *
 * The file is written to the volume, handed to StartOS with `prepareDownload`,
 * and deleted by StartOS once delivered (`delete: true`).
 */
export const exportGameRules = sdk.Action.withoutInput(
  'export-game-rules',
  async () => ({
    name: i18n('Export Game Rules'),
    description: i18n("Download the active world's rules as a .json file"),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Game'),
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const { id } = await activeWorld()
    const { current } = await rulesDocuments()
    await ensureScratchDirs()
    const path = `${exportsDir}/game-rules-${id}-${Date.now()}.json`
    await writeFile(
      sdk.volumes.main.subpath(path),
      `${JSON.stringify(current, null, 2)}\n`,
    )
    const download = await sdk.prepareDownload(effects, {
      volume: 'main',
      path,
      mime: 'application/json',
      filename: `vintage-story-game-rules-${id}.json`,
    })
    return {
      version: '1',
      title: i18n('Game Rules'),
      message: null,
      result: { type: 'file', value: download, delete: true },
    }
  },
)
