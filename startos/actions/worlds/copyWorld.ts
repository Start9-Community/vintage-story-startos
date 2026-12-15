import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import type { T } from '@start9labs/start-sdk'
import { storeJson } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionError, logAction } from '../../utils'
import {
  activeWorld,
  copyWorld,
  ensureScratchDirs,
  exportsDir,
  listWorlds,
  newWorldId,
  saveExtension,
  saveToSharedVolume,
  sharedFolder,
  sharedVolumeOffline,
  worldLabel,
  worldSubpath,
} from '../../worlds'

const { InputSpec, Value } = sdk

// Shared-volume destinations are keyed `shared:<volume id>`.
const sharedPrefix = 'shared:'

const inputSpec = async ({ effects }: { effects: T.Effects }) => {
  const writable = (await sdk.getSharedVolumes(effects).once()).filter(
    (v) => !v.readonly,
  )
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
        'On the server: the copy appears in the world list, ready to switch to (that is how you restore it). Download: a .vcdbs file for your computer, which Import World can bring back. Shared volume: a .vcdbs file in the vintage-story folder of a drive or network share granted to this service in StartOS, which Import World can also bring back.',
      ),
      default: 'server',
      values: {
        server: i18n('On the server'),
        download: i18n('Download to my computer'),
        both: i18n('Both'),
        ...Object.fromEntries(
          writable.map((v) => [
            `${sharedPrefix}${v.id}`,
            `${i18n('Shared volume')}: ${v.name}`,
          ]),
        ),
      },
    }),
  })
}

const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ')
const fileStamp = () => stamp().replace(/[ :]/g, '-')

const worldNotCopied = () =>
  actionError(
    i18n('Copy Failed'),
    i18n(
      'No copy was made. Wait for the game to finish starting or switching worlds, or check the service logs.',
    ),
  )

const copyToSharedVolume = async (
  effects: T.Effects,
  sharedId: string,
  worldId: string,
) => {
  const copyToken = randomUUID()
  const copyPath = `${exportsDir}/${copyToken}${saveExtension}`
  // Uniqueness only avoids a refused copy: saveToSharedVolume never overwrites.
  const fileName = `${worldId}-${fileStamp()}-${copyToken.slice(0, 8)}${saveExtension}`
  try {
    if (!(await copyWorld(effects, worldId, copyPath))) return worldNotCopied()
    const saved = await saveToSharedVolume(
      effects,
      sharedId,
      copyPath,
      fileName,
    )
    if (saved === null) return sharedVolumeOffline()
    logAction(i18n('Copy World'), {
      world: worldId,
      to: `${sharedId}:${sharedFolder}/${fileName}`,
    })
    return {
      version: '1' as const,
      title: i18n('World Copied'),
      message: `${i18n('The copy is saved on the shared volume, in this folder:')} ${sharedFolder}/${fileName}`,
      result: null,
    }
  } catch (error) {
    return actionError(i18n('Copy Failed'), String(error))
  } finally {
    await rm(sdk.volumes.main.subpath(copyPath), { force: true })
  }
}

/**
 * Copies a world (startos/worlds.ts `copyWorld`): the running one through the
 * game's own `/genbackup`, any other as a plain file copy. A copy kept on the
 * server becomes a world of its own named "<name> (copy <date>)", with the
 * same settings as the original; going back to it is Switch World.
 *
 * StartOS backups already include every world; this is for quick, named
 * snapshots — before a risky build, say — and for taking a world home or onto
 * a drive or network share (a shared volume, saved under `sharedFolder`).
 */
export const copyWorldAction = sdk.Action.withInput(
  'copy-world',
  async () => ({
    name: i18n('Copy World'),
    description: i18n(
      'Save a copy of a world on the server, download it, or save it to a shared volume. This is not a StartOS backup: StartOS backups already include every world.',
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
    if (input.destination.startsWith(sharedPrefix)) {
      return copyToSharedVolume(
        effects,
        input.destination.slice(sharedPrefix.length),
        source.id,
      )
    }
    const keep = input.destination !== 'download'
    const name = `${source.name} (${i18n('copy')} ${stamp()})`
    const copyId = keep ? await newWorldId(name) : null
    const copyPath = copyId
      ? worldSubpath(copyId)
      : `${exportsDir}/${randomUUID()}${saveExtension}`

    if (!(await copyWorld(effects, source.id, copyPath))) {
      return worldNotCopied()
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

    const download =
      input.destination === 'server'
        ? null
        : await sdk.prepareDownload(effects, {
            volume: 'main',
            path: copyPath,
            mime: 'application/octet-stream',
            filename: `${source.id}-${fileStamp()}${saveExtension}`,
          })
    logAction(i18n('Copy World'), {
      world: source.id,
      to: input.destination,
      copy: copyId,
    })
    if (download === null) {
      return {
        version: '1',
        title: i18n('World Copied'),
        message: i18n(
          'The copy is in the world list. Use Switch World to play or restore it.',
        ),
        result: null,
      }
    }
    return {
      version: '1',
      title: i18n('World Copied'),
      message: null,
      // A copy made only for download is removed once delivered.
      result: { type: 'file', value: download, delete: !keep },
    }
  },
)
