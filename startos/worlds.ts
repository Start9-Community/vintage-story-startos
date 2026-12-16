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
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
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
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { type healthFns, type T, utils } from '@start9labs/start-sdk'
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
  actionError,
  consoleHasReader,
  logAction,
  dataMount,
  mainLogSize,
  readMainLogSince,
  sendConsoleCommands,
  sleep,
} from './utils'

export const savesDir = 'Saves'
export const saveExtension = '.vcdbs'
const backupsDir = 'Backups'
// Package-owned scratch space for files going to or coming from the browser.
export const exportsDir = 'start9/exports'
export const uploadsDir = 'start9/uploads'
export const actionScratchDirs = [exportsDir, uploadsDir] as const

/** An upload path reserved for one form or one shared-volume import. */
export const newUploadPath = (extension: string) =>
  `${uploadsDir}/${randomUUID()}${extension}`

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

export const formatDate = (date: Date | null) =>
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

export const sharedFolder = 'vintage-story'
const sharedMount = '/mnt/shared'
const sharedFileDepth = 4
// StartOS gives the whole action form 30 seconds.
const sharedScanBudgetMs = 10_000
const exec = promisify(execFile)

export const sharedVolumeOffline = () =>
  actionError(
    i18n('Shared Volume Offline'),
    i18n(
      'The shared volume could not be reached. Check that its drive or network share is connected, then try again.',
    ),
  )

const scratchMount = (subpath: string, readonly: boolean) =>
  sdk.Mounts.of().mountVolume({
    volume: sdk.volumes.main,
    subpath,
    mountpoint: dataMount,
    readonly,
  })

// Shared world paths never follow symlinks, even while the volume changes.
const restrictSharedMount = async (
  mountpoint: string,
  readonly: boolean,
  signal: AbortSignal,
) => {
  await exec(
    'mount',
    [
      '--internal-only',
      '-o',
      `remount,bind,${readonly ? 'ro=recursive,' : ''}nosymfollow=recursive`,
      '--target',
      mountpoint,
    ],
    { signal },
  )
  const { stdout } = await exec(
    'findmnt',
    [
      '--uniq',
      '--submounts',
      '--noheadings',
      '--raw',
      '--output',
      'VFS-OPTIONS',
      '--mountpoint',
      mountpoint,
    ],
    { signal },
  )
  if (
    stdout
      .trim()
      .split('\n')
      .some((line) => {
        const flags = line.split(',')
        return (
          !flags.includes('nosymfollow') || (readonly && !flags.includes('ro'))
        )
      })
  ) {
    throw new Error('Could not restrict the shared volume mount')
  }
}

/** Command stdout, or null when StartOS reports the source unavailable. */
const runOnSharedVolume = (
  effects: T.Effects,
  id: string,
  {
    readonly,
    command,
    mounts = null,
    abort,
  }: {
    readonly: boolean
    command: string[]
    mounts?: ReturnType<typeof scratchMount> | null
    abort?: AbortSignal
  },
): Promise<string | null> => {
  const lifetime = new AbortController()
  effects.onLeaveContext(() => lifetime.abort())
  const signal = abort
    ? AbortSignal.any([abort, lifetime.signal])
    : lifetime.signal
  return sdk.SubContainer.withTemp(
    effects,
    { imageId: 'vintage-story' },
    mounts,
    'shared-volume',
    async (sub) => {
      signal.throwIfAborted()
      const outcome = await sub.tryMountSharedVolume({
        id,
        mountpoint: sharedMount,
        subpath: null,
        readonly,
      })
      if (outcome.kind === 'unavailable') return null
      signal.throwIfAborted()
      await restrictSharedMount(sub.subpath(sharedMount), readonly, signal)
      const { stdout } = await sub.execFail(command, {
        user: 'root',
        timeout: null,
        abort: signal,
      })
      return String(stdout)
    },
  )
}

/**
 * Saves `$2` as `$1/$3` through a hidden partial file, never replacing a file.
 * With `$4` > 0, then deletes all but the `$4` newest files of `$1` (the new
 * one included) whose whole name matches the extended regex `$5`.
 */
export const sharedSaveScript = `mkdir -p -- "$1"
stage=$(mktemp -d -- "$1/.world-copy.XXXXXXXXXX")
trap 'rm -f -- "$stage/copy.part"; rmdir -- "$stage"' EXIT
umask 022
cat -- "$2" > "$stage/copy.part"
mv -nT -- "$stage/copy.part" "$1/$3"
test ! -e "$stage/copy.part"
[ "$4" -gt 0 ] || exit 0
find "$1" -mindepth 1 -maxdepth 1 -type f -printf '%f\\n' |
  grep -xE -- "$5" | grep -vxF -- "$3" | sort -r | tail -n +"$4" |
  while IFS= read -r old; do rm -f -- "$1/$old"; done`

/**
 * Publishes a complete copy without replacing retained copies. Only `prune`
 * deletes, and only names matching its pattern in `folder`.
 */
export const saveToSharedVolume = async (
  effects: T.Effects,
  id: string,
  sourceSubpath: string,
  fileName: string,
  {
    folder = sharedFolder,
    prune = null,
  }: { folder?: string; prune?: { keep: number; pattern: string } | null } = {},
) => {
  if (fileName.includes('/') || !sharedWorldPath(`${folder}/${fileName}`)) {
    throw new Error('Invalid shared world filename')
  }
  return runOnSharedVolume(effects, id, {
    readonly: false,
    mounts: scratchMount(exportsDir, true),
    command: [
      'sh',
      '-ec',
      sharedSaveScript,
      'sh',
      `${sharedMount}/${folder}`,
      `${dataMount}/${basename(sourceSubpath)}`,
      fileName,
      String(prune?.keep ?? 0),
      prune?.pattern ?? '',
    ],
  })
}

const sharedWorldPath = (path: string) => {
  const parts = path.split('/')
  return (
    parts.length <= sharedFileDepth &&
    parts.every((part) => part !== '' && !part.startsWith('.')) &&
    !path.includes('\0') &&
    isSave(path)
  )
}

/** The volume id and relative path a select key names, or null. */
export const parseSharedFileKey = (key: string) => {
  try {
    const pair: unknown = JSON.parse(key)
    if (!Array.isArray(pair) || pair.length !== 2) return null
    const [id, relativePath] = pair
    return typeof id === 'string' &&
      id !== '' &&
      typeof relativePath === 'string' &&
      sharedWorldPath(relativePath)
      ? { id, relativePath }
      : null
  } catch {
    return null
  }
}

/** Stages a shared world in the main volume without writing to the share. */
export const loadFromSharedVolume = async (
  effects: T.Effects,
  selection: string,
  destSubpath: string,
) => {
  const file = parseSharedFileKey(selection)
  if (!file) throw new Error('Invalid shared world selection')
  return runOnSharedVolume(effects, file.id, {
    readonly: true,
    mounts: scratchMount(uploadsDir, false),
    command: [
      'sh',
      '-ec',
      'test -f "$1"; cp -- "$1" "$2"',
      'sh',
      `${sharedMount}/${file.relativePath}`,
      `${dataMount}/${basename(destSubpath)}`,
    ],
  })
}

/** Uses only scans that complete within the optional discovery budget. */
export const listSharedWorldFiles = async (effects: T.Effects) => {
  const grants = (await sdk.getSharedVolumes(effects).once()).filter(
    (grant) => grant.availability !== 'unavailable',
  )
  const files: [string, string][] = []
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, sharedScanBudgetMs)
      }),
      Promise.all(
        grants.map(async ({ id, name }) => {
          const found = await runOnSharedVolume(effects, id, {
            readonly: true,
            abort: abort.signal,
            command: [
              'find',
              sharedMount,
              '-maxdepth',
              String(sharedFileDepth),
              '-name',
              '.*',
              '-prune',
              '-o',
              '-type',
              'f',
              '-name',
              `*${saveExtension}`,
              '-printf',
              '%P\\0',
            ],
          }).catch(() => null)
          if (found === null || abort.signal.aborted) return
          for (const path of found.split('\0').slice(0, -1)) {
            if (sharedWorldPath(path)) {
              files.push([JSON.stringify([id, path]), `${name}/${path}`])
            }
          }
        }),
      ),
    ])
  } finally {
    clearTimeout(timer)
    abort.abort()
  }
  return Object.fromEntries(files.sort((a, b) => a[1].localeCompare(b[1])))
}

/** Creates the package's scratch directories (uploads need their parent). */
export const ensureScratchDirs = async () => {
  for (const dir of [...actionScratchDirs, savesDir]) {
    await mkdir(sdk.volumes.main.subpath(dir), { recursive: true })
  }
}

/** UTC minute, file-safe: 2026-12-16-09-30. */
export const fileStamp = () =>
  new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')

/** A shared copy's name; the random part only avoids a refused copy. */
export const sharedCopyName = (worldId: string) =>
  `${worldId}-${fileStamp()}-${randomUUID().slice(0, 8)}${saveExtension}`

export const scheduledFolder = `${sharedFolder}/scheduled`

/** Matches only `sharedCopyName(worldId)` names, as an extended regex. */
export const scheduledCopyPattern = (worldId: string) =>
  `${worldId.replace(/[.[\]()*+?{}|^$\\]/g, '\\$&')}-[0-9]{4}(-[0-9]{2}){4}-[0-9a-f]{8}\\${saveExtension}`

type HealthResult = healthFns.HealthCheckResult

// The last run's outcome since this start; null until a run.
let lastScheduledRun: HealthResult | null = null
// Set when that run failed on a volume StartOS reported unusable.
let clearsWhenVolumeUsable = false

const volumeUsable = async (effects: T.Effects, volumeId: string) => {
  const grant = (await sdk.getSharedVolumes(effects).once()).find(
    (v) => v.id === volumeId,
  )
  return !!grant && !grant.readonly && grant.availability === 'available'
}

const scheduledSettings = () =>
  storeJson.read((store) => store.scheduledCopies).once()

/** Epoch (always due) before a first run or for an unreadable time. */
const nextRunAt = (settings: StoreSettings['scheduledCopies']) => {
  const last = Date.parse(settings.lastRunAt ?? '')
  return new Date(
    Number.isNaN(last) ? 0 : last + settings.intervalHours * 3_600_000,
  )
}

const scheduleNote = (date: Date) =>
  `${i18n('Next copy around')} ${formatDate(date)} UTC.`

/** The scheduled-copies daemon's health check. */
export const scheduledCopiesHealth = async (
  effects: T.Effects,
): Promise<HealthResult> => {
  const settings = await scheduledSettings()
  if (!settings?.volume) {
    return {
      result: 'disabled',
      message: i18n('Off. Turn them on with Schedule World Copies.'),
    }
  }
  const next = scheduleNote(
    new Date(Math.max(nextRunAt(settings).getTime(), Date.now())),
  )
  // The skipped run stays skipped; only the stale error is cleared.
  if (
    lastScheduledRun?.result === 'failure' &&
    clearsWhenVolumeUsable &&
    (await volumeUsable(effects, settings.volume))
  ) {
    return {
      result: 'success',
      message: `${i18n('The shared volume is usable again. Save Schedule World Copies to copy now.')} ${next}`,
    }
  }
  return lastScheduledRun ?? { result: 'success', message: next }
}

const copyActiveWorldTo = async (
  effects: T.Effects,
  volumeId: string,
  keep: number,
  next: string,
): Promise<HealthResult> => {
  const failure = (message: string, clears = false): HealthResult => {
    clearsWhenVolumeUsable = clears
    return { result: 'failure', message: `${message} ${next}` }
  }
  const grant = (await sdk.getSharedVolumes(effects).once()).find(
    (v) => v.id === volumeId,
  )
  if (!grant || grant.readonly) {
    return failure(
      i18n(
        'The chosen shared volume no longer has read/write access. Grant it on the Shared Volumes page, or choose another in Schedule World Copies.',
      ),
      true,
    )
  }
  const { id: worldId } = await activeWorld()
  const copyPath = `${exportsDir}/${randomUUID()}${saveExtension}`
  const fileName = sharedCopyName(worldId)
  try {
    await ensureScratchDirs()
    if (!(await copyWorld(effects, worldId, copyPath))) {
      return failure(
        i18n('The game did not finish its copy of the world in time.'),
      )
    }
    const saved = await saveToSharedVolume(
      effects,
      volumeId,
      copyPath,
      fileName,
      {
        folder: scheduledFolder,
        prune: { keep, pattern: scheduledCopyPattern(worldId) },
      },
    )
    if (saved === null) {
      return failure(
        i18n(
          'The shared volume could not be reached. Check that its drive or network share is connected.',
        ),
        !(await volumeUsable(effects, volumeId)),
      )
    }
    const to = `${grant.name}/${scheduledFolder}/${fileName}`
    logAction(i18n('Scheduled Copies'), { world: worldId, to })
    return { result: 'success', message: `${i18n('Saved to')} ${to}. ${next}` }
  } catch (error) {
    return failure(String(error))
  } finally {
    await rm(sdk.volumes.main.subpath(copyPath), { force: true })
  }
}

/** Starts a scheduled copy when one is due; never throws. */
export const scheduledCopyTick = async (
  effects: T.Effects,
  now = new Date(),
) => {
  try {
    const settings = await scheduledSettings()
    if (!settings?.volume) {
      lastScheduledRun = null
      return
    }
    if (nextRunAt(settings) > now) return
    clearsWhenVolumeUsable = false
    // Recorded first, so a failed run is skipped rather than retried.
    await storeJson.merge(effects, {
      scheduledCopies: { lastRunAt: now.toISOString() },
    })
    const next = scheduleNote(
      nextRunAt({ ...settings, lastRunAt: now.toISOString() }),
    )
    lastScheduledRun = await copyActiveWorldTo(
      effects,
      settings.volume,
      settings.keep,
      next,
    )
  } catch (error) {
    lastScheduledRun = { result: 'failure', message: String(error) }
  }
}

/** The scheduled-copies daemon: checks once a minute until stopped. */
export const runScheduledCopies = async (
  effects: T.Effects,
  signal: AbortSignal,
) => {
  while (!signal.aborted) {
    await scheduledCopyTick(effects)
    await wait(60_000, undefined, { signal }).catch(() => {})
  }
  return null
}
