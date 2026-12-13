/**
 * Worlds: the package can keep several, and the server runs one at a time.
 *
 * How the game handles them (each point observed on the real server):
 * - A world is ONE SQLite file. The server runs the file named by
 *   `WorldConfig.SaveFileLocation` in serverconfig.json; the package names them
 *   Saves/<id>.vcdbs. While the server runs, the game also keeps
 *   <file>-wal and <file>-shm next to it; a clean stop folds them back in.
 * - Pointing SaveFileLocation at a file that does not exist makes the game
 *   create a new world there, from WorldConfig's seed, play style and rules.
 * - An existing world keeps its OWN seed, name and rules. The game logs
 *   "Using world seed: <config seed>" even then, but `/info seed` confirms the
 *   world's own seed is the one in use. So switching worlds never alters one.
 * - `/genbackup` writes a consistent copy of the running world to
 *   Backups/<id>-<date>.vcdbs and logs "Backup complete!". That is how the
 *   running world is copied; any other world is a plain file copy.
 */
import { constants } from 'node:fs'
import {
  access,
  copyFile,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  watch,
} from 'node:fs/promises'
import { type T, utils } from '@start9labs/start-sdk'
import { appliedSavePath } from './fileModels/serverconfig.json'
import {
  defaultWorld,
  firstWorldId,
  type StoreSettings,
  storeJson,
  type WorldSettings,
} from './fileModels/store.json'
import { i18n } from './i18n'
import { sdk } from './sdk'
import {
  consoleHasReader,
  dataMount,
  mainLogSize,
  readMainLogSince,
  sendConsoleCommands,
  sleep,
} from './utils'

export const savesDir = 'Saves'
const saveExtension = '.vcdbs'
const backupsDir = 'Backups'
// Package-owned scratch space for files going to or coming from the browser.
export const exportsDir = 'start9/exports'
export const uploadsDir = 'start9/uploads'

/** Volume-relative path of a world's file. */
export const worldSubpath = (id: string) => `${savesDir}/${id}${saveExtension}`
/** The same path as the game sees it inside its container. */
export const worldGamePath = (id: string) => `${dataMount}/${worldSubpath(id)}`

const exists = (subpath: string) =>
  access(sdk.volumes.main.subpath(subpath), constants.F_OK).then(
    () => true,
    () => false,
  )

export const worldFileExistsFor = (id: string) => exists(worldSubpath(id))

export const activeWorldIn = (
  store: Pick<StoreSettings, 'activeWorld' | 'worlds'> | null,
) => {
  const id = store?.activeWorld ?? firstWorldId
  const world: WorldSettings = store?.worlds[id] ?? {
    ...defaultWorld,
    name: id,
    rulesKnown: false,
  }
  return { id, world }
}

const storedWorlds = storeJson.read(({ activeWorld, worlds }) => ({
  activeWorld,
  worlds,
}))

export const activeWorld = async () => activeWorldIn(await storedWorlds.once())

export const activeWorldExists = async () =>
  worldFileExistsFor((await activeWorld()).id)

export const worldSelectedMessage = () =>
  i18n('The server is set to run this world on its next start.')

const gameStopped = async (effects: T.Effects) => {
  const status = await sdk.getStatus(effects).once()
  return (
    status?.desired.main === 'stopped' &&
    status.started === null &&
    !(await consoleHasReader())
  )
}

/** Selecting another world does not release the applied save. */
export const isWorldSaveInUse = async (effects: T.Effects, id: string) =>
  (await appliedSavePath()) === worldGamePath(id) &&
  !(await gameStopped(effects))

/**
 * Turns a display name into a file-safe, unused id: lower-case letters,
 * digits and dashes. Also keeps ids out of the console (no spaces or slashes).
 */
export const newWorldId = async (name: string) => {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'world'
  const known = new Set((await listWorlds()).map((w) => w.id))
  let id = base
  for (let n = 2; known.has(id); n++) id = `${base}-${n}`
  return id
}

export type WorldSummary = {
  id: string
  name: string
  active: boolean
  generated: boolean
  sizeBytes: number
  modified: Date | null
  settings: WorldSettings | null
}

const savesPath = sdk.volumes.main.subpath(savesDir)
const isSave = (name: string) => name.endsWith(saveExtension)
const diskWorldIds = async () =>
  (await readdir(savesPath).catch(() => []))
    .filter(isSave)
    .map((name) => name.slice(0, -saveExtension.length))

const worldIndex = (
  store: Pick<StoreSettings, 'activeWorld' | 'worlds'> | null,
) => ({
  activeId: store?.activeWorld ?? firstWorldId,
  storedIds: Object.keys(store?.worlds ?? {}),
})
const allWorldIds = (
  index: ReturnType<typeof worldIndex>,
  diskIds: string[],
) => [...new Set([...index.storedIds, ...diskIds])]

const watchDiskWorldIds = async function* (
  effects: T.Effects,
  abort?: AbortSignal,
) {
  const lifetime = new AbortController()
  effects.onLeaveContext(() => lifetime.abort())
  const signal = abort
    ? AbortSignal.any([abort, lifetime.signal])
    : lifetime.signal
  await mkdir(savesPath, { recursive: true })
  const events = watch(savesPath, { persistent: false, signal })
  const first = events.next()
  void first.catch(() => {})
  try {
    yield await diskWorldIds()
    for (let event = await first; !event.done; event = await events.next()) {
      const { eventType, filename } = event.value
      if (eventType === 'rename' && (filename === null || isSave(filename))) {
        yield await diskWorldIds()
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error
  } finally {
    await events.return?.()
  }
}

/** Reacts to inactive worlds added or removed in the store or on disk. */
export const hasInactiveWorld = (effects: T.Effects) => {
  const stored = storeJson.read(worldIndex)
  return utils.Watchable.combine(
    effects,
    [
      { once: stored.once, watch: (abort) => stored.watch(effects, abort) },
      {
        once: diskWorldIds,
        watch: (abort) => watchDiskWorldIds(effects, abort),
      },
    ] as const,
    ([index, diskIds]) => {
      const current = index ?? worldIndex(null)
      return allWorldIds(current, diskIds).some((id) => id !== current.activeId)
    },
  ).const()
}

/** Includes worlds not yet generated and save files with no store entry. */
export const listWorlds = async (): Promise<WorldSummary[]> => {
  const store = await storedWorlds.once()
  const entries = store?.worlds ?? {}
  const index = worldIndex(store)
  const ids = allWorldIds(index, await diskWorldIds())
  const worlds = await Promise.all(
    ids.map(async (id) => {
      const info = await stat(sdk.volumes.main.subpath(worldSubpath(id))).catch(
        () => null,
      )
      return {
        id,
        name: entries[id]?.name ?? id,
        active: id === index.activeId,
        generated: !!info,
        sizeBytes: info?.size ?? 0,
        modified: info?.mtime ?? null,
        settings: entries[id] ?? null,
      }
    }),
  )
  return worlds.sort((a, b) => a.name.localeCompare(b.name))
}

export const formatSize = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`

const formatDate = (date: Date | null) =>
  date ? date.toISOString().slice(0, 16).replace('T', ' ') : ''

/** One line per world, for selects and summaries. */
export const worldLabel = (w: WorldSummary, notGenerated: string) =>
  [
    w.name,
    w.generated
      ? `${formatSize(w.sizeBytes)}, ${formatDate(w.modified)}`
      : notGenerated,
    w.settings?.rulesKnown !== false ? w.settings?.game.playStyle : null,
  ]
    .filter(Boolean)
    .join(' — ')

/** Removes a world's file and the game's journal files next to it. */
export const deleteWorldFiles = async (id: string) => {
  for (const suffix of ['', '-wal', '-shm']) {
    await rm(sdk.volumes.main.subpath(`${worldSubpath(id)}${suffix}`), {
      force: true,
    })
  }
}

// Leaves time to return before StartOS's 120-second action deadline.
const hotCopyWaitMs = 90_000

/** A hot copy cannot finish through a different StartOS run. */
const copyRunningWorld = async (
  effects: T.Effects,
  id: string,
  destination: string,
): Promise<boolean> => {
  const deadline = performance.now() + hotCopyWaitMs
  const status = sdk.getStatus(effects)
  const runningSince = async () => {
    const current = await status.once()
    return current?.desired.main === 'running' ? current.started : null
  }
  const started = await runningSince()
  if (!started) return false
  const canFinish = async () =>
    (await runningSince()) === started && performance.now() < deadline

  const listBackups = () =>
    readdir(sdk.volumes.main.subpath(backupsDir)).catch(() => [] as string[])
  const before = new Set(await listBackups())
  const logOffset = await mainLogSize()
  if (!(await canFinish())) return false
  const sent = await sendConsoleCommands(
    effects,
    ['/genbackup'],
    0,
    worldGamePath(id),
  )
  if (!sent) return false

  while (await canFinish()) {
    await sleep(1_000)
    const made = (await listBackups()).find(
      (f) => !before.has(f) && f.startsWith(`${id}-`),
    )
    if (
      made &&
      (await readMainLogSince(logOffset)).includes('Backup complete!') &&
      (await canFinish())
    ) {
      await rename(
        sdk.volumes.main.subpath(`${backupsDir}/${made}`),
        destination,
      )
      return true
    }
  }
  return false
}

/** A raw copy never omits an in-use save's journal. */
export const copyWorld = async (
  effects: T.Effects,
  id: string,
  destSubpath: string,
): Promise<boolean> => {
  const { id: activeId } = await activeWorld()
  const destination = sdk.volumes.main.subpath(destSubpath)
  await mkdir(sdk.volumes.main.subpath(destSubpath.replace(/\/[^/]*$/, '')), {
    recursive: true,
  })

  if (id === activeId) {
    if (!(await gameStopped(effects))) {
      return copyRunningWorld(effects, id, destination)
    }
  } else if (await isWorldSaveInUse(effects, id)) {
    return false
  }

  const source = worldSubpath(id)
  if (await exists(`${source}-wal`)) return false
  await copyFile(sdk.volumes.main.subpath(source), destination)
  return true
}

/** First bytes of every SQLite 3 database, which is what a .vcdbs file is. */
export const isSqliteFile = async (subpath: string) => {
  const handle = await open(sdk.volumes.main.subpath(subpath), 'r').catch(
    () => null,
  )
  if (!handle) return false
  try {
    const header = Buffer.alloc(16)
    await handle.read(header, 0, 16, 0)
    return header.toString('latin1') === 'SQLite format 3\u0000'
  } finally {
    await handle.close()
  }
}

// Copy World saves into this folder of a shared volume.
export const sharedFolder = 'vintage-story'
const sharedMount = '/mnt/shared'

/**
 * Runs `fn` in a temporary subcontainer holding the main volume at
 * `dataMount` and a granted shared volume at `sharedMount`. `fn` gets a
 * command runner returning stdout. Null when the volume is offline; a revoked
 * grant or a failing command rejects.
 */
export const withSharedVolume = <R>(
  effects: T.Effects,
  id: string,
  readonly: boolean,
  fn: (run: (command: string[]) => Promise<string>) => Promise<R>,
): Promise<R | null> =>
  sdk.SubContainer.withTemp(
    effects,
    { imageId: 'vintage-story' },
    sdk.Mounts.of().mountVolume({
      volume: sdk.volumes.main,
      subpath: null,
      mountpoint: dataMount,
      readonly: false,
    }),
    'shared-volume',
    async (sub) => {
      const outcome = await sub.tryMountSharedVolume({
        id,
        mountpoint: sharedMount,
        subpath: null,
        readonly,
      })
      if (outcome.kind === 'unavailable') return null
      return fn(async (command) =>
        String(
          (await sub.execFail(command, { user: 'root', timeout: null })).stdout,
        ),
      )
    },
  )

/** Copies a world file from the main volume into `sharedFolder`. */
export const saveToSharedVolume = (
  effects: T.Effects,
  id: string,
  sourceSubpath: string,
  fileName: string,
) =>
  withSharedVolume(effects, id, false, (run) =>
    // Written under a temporary name first: a half-copied file is never
    // mistaken for a world.
    run([
      'sh',
      '-c',
      'mkdir -p "$1" && cp "$2" "$1/$3.part" && mv -f "$1/$3.part" "$1/$3"',
      'sh',
      `${sharedMount}/${sharedFolder}`,
      `${dataMount}/${sourceSubpath}`,
      fileName,
    ]),
  )

/** Copies a world file from a shared volume into the main volume. */
export const loadFromSharedVolume = (
  effects: T.Effects,
  id: string,
  relativePath: string,
  destSubpath: string,
) =>
  withSharedVolume(effects, id, true, (run) =>
    run([
      'cp',
      `${sharedMount}/${relativePath}`,
      `${dataMount}/${destSubpath}`,
    ]),
  )

/**
 * The .vcdbs files on the granted shared volumes, up to three folders deep,
 * keyed for a select field (see `parseSharedFileKey`). Offline or unreadable
 * volumes are skipped.
 */
export const listSharedWorldFiles = async (effects: T.Effects) => {
  const files: Record<string, string> = {}
  for (const grant of await sdk.getSharedVolumes(effects).once()) {
    if (grant.availability === 'unavailable') continue
    const found = await withSharedVolume(effects, grant.id, true, (run) =>
      run([
        'find',
        sharedMount,
        '-maxdepth',
        '3',
        '-type',
        'f',
        '-name',
        `*${saveExtension}`,
        '-not',
        '-path',
        '*/.*',
      ]),
    ).catch(() => null)
    for (const line of (found ?? '').split('\n').sort()) {
      const relativePath = line.slice(sharedMount.length + 1)
      if (!line.startsWith(`${sharedMount}/`) || !relativePath) continue
      files[JSON.stringify([grant.id, relativePath])] =
        `${grant.name}/${relativePath}`
    }
  }
  return files
}

/** The volume id and path a `listSharedWorldFiles` key names, or null. */
export const parseSharedFileKey = (key: string) => {
  try {
    const [id, relativePath] = JSON.parse(key) as unknown[]
    if (
      typeof id !== 'string' ||
      typeof relativePath !== 'string' ||
      relativePath.split('/').some((part) => part === '..' || part === '')
    ) {
      return null
    }
    return { id, relativePath }
  } catch {
    return null
  }
}

/** Creates the package's scratch directories (uploads need their parent). */
export const ensureScratchDirs = async () => {
  for (const dir of [exportsDir, uploadsDir, savesDir]) {
    await mkdir(sdk.volumes.main.subpath(dir), { recursive: true })
  }
}
