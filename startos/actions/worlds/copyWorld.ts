import { storeJson } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionError } from '../../utils'
import {
  activeWorld,
  copyWorld,
  ensureScratchDirs,
  exportsDir,
  listWorlds,
  newWorldId,
  worldLabel,
  worldSubpath,
} from '../../worlds'

const { InputSpec, Value } = sdk

const inputSpec = async () => {
  const worlds = (await listWorlds()).filter((w) => w.generated)
  const { id } = await activeWorld()
  return InputSpec.of({
    world: Value.select({
      name: i18n('World'),
      description: null,
      default: worlds.some((w) => w.id === id) ? id : (worlds[0]?.id ?? null),
      values: Object.fromEntries(worlds.map((w) => [w.id, worldLabel(w, '')])),
    }),
    destination: Value.select({
      name: i18n('Keep the Copy'),
      description: i18n(
        'On the server: the copy appears in the world list, ready to switch to (that is how you restore it). Download: a .vcdbs file for your computer, which Import World can bring back.',
      ),
      default: 'server',
      values: {
        server: i18n('On the server'),
        download: i18n('Download to my computer'),
        both: i18n('Both'),
      },
    }),
  })
}

const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ')

/**
 * Copies a world (startos/worlds.ts `copyWorld`): the running one through the
 * game's own `/genbackup`, any other as a plain file copy. A copy kept on the
 * server becomes a world of its own named "<name> (copy <date>)", with the
 * same settings as the original; going back to it is Switch World.
 *
 * StartOS backups already include every world; this is for quick, named
 * snapshots — before a risky build, say — and for taking a world home.
 */
export const copyWorldAction = sdk.Action.withInput(
  'copy-world',
  async () => ({
    name: i18n('Copy World'),
    description: i18n(
      'Save a copy of a world on the server, or download it. This is not a StartOS backup: StartOS backups already include every world.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => null,
  async ({ effects, input }) => {
    const store = await storeJson.read().once()
    const source = (await listWorlds()).find((w) => w.id === input.world)
    if (!store || !source?.generated) {
      return actionError(
        i18n('Nothing to Copy'),
        i18n('This world has not been generated yet.'),
      )
    }
    await ensureScratchDirs()
    const keep = input.destination !== 'download'
    const name = `${source.name} (${i18n('copy')} ${stamp()})`
    const copyId = keep ? await newWorldId(name) : null
    const copyPath = copyId
      ? worldSubpath(copyId)
      : `${exportsDir}/${source.id}-${Date.now()}.vcdbs`

    if (!(await copyWorld(effects, source.id, copyPath))) {
      return actionError(
        i18n('Copy Failed'),
        i18n(
          'No copy was made. Wait for the game to finish starting or switching worlds, or check the service logs.',
        ),
      )
    }

    if (copyId) {
      await storeJson.merge(effects, {
        worlds: {
          [copyId]: {
            ...(store.worlds[source.id] ?? { rulesKnown: false }),
            name,
          },
        },
      })
    }

    if (input.destination === 'server') {
      return {
        version: '1',
        title: i18n('World Copied'),
        message: i18n(
          'The copy is in the world list. Use Switch World to play or restore it.',
        ),
        result: null,
      }
    }
    const download = await sdk.prepareDownload(effects, {
      volume: 'main',
      path: copyPath,
      mime: 'application/octet-stream',
      filename: `${source.id}-${stamp().replace(/[ :]/g, '-')}.vcdbs`,
    })
    return {
      version: '1',
      title: i18n('World Copied'),
      message: null,
      // A copy made only for download is removed once delivered.
      result: { type: 'file', value: download, delete: !keep },
    }
  },
)
