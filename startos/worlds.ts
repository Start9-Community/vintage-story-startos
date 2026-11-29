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
} from 'node:fs/promises'
import {
  defaultWorld,
  storeJson,
  type WorldSettings,
} from './fileModels/store.json'
import { sdk } from './sdk'
import {
  dataMount,
  mainLogSize,
  readMainLogSince,
  sendConsoleCommands,
  sleep,
} from './utils'

export const savesDir = 'Saves'
const backupsDir = 'Backups'
// Package-owned scratch space for files going to or coming from the browser.
export const exportsDir = 'start9/exports'
export const uploadsDir = 'start9/uploads'

/** Volume-relative path of a world's file. */
export const worldSubpath = (id: string) => `${savesDir}/${id}.vcdbs`
/** The same path as the game sees it inside its container. */
export const worldGamePath = (id: string) => `${dataMount}/${worldSubpath(id)}`

const exists = (subpath: string) =>
  access(sdk.volumes.main.subpath(subpath), constants.F_OK).then(
    () => true,
    () => false,
  )

export const worldFileExistsFor = (id: string) => exists(worldSubpath(id))

/** The active world's id and the package's settings for it. */
export const activeWorld = async () => {
  const store = await storeJson.read().once()
  const id = store?.activeWorld ?? 'default'
  const world: WorldSettings = store?.worlds[id] ?? {
    ...defaultWorld,
    name: id,
    rulesKnown: false,
  }
  return { id, world }
}

/** Whether the game has created the active world yet (it does on start). */
export const activeWorldExists = async () =>
  worldFileExistsFor((await activeWorld()).id)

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

/**
 * Every world the package knows of or finds on disk: entries in store.json
 * (including ones not generated yet) plus any Saves/*.vcdbs without one.
 */
export const listWorlds = async (): Promise<WorldSummary[]> => {
  const store = await storeJson.read().once()
  const entries = store?.worlds ?? {}
  const files = await readdir(sdk.volumes.main.subpath(savesDir)).catch(
    () => [] as string[],
  )
  const onDisk = files
    .filter((f) => f.endsWith('.vcdbs'))
    .map((f) => f.slice(0, -'.vcdbs'.length))
  const ids = [...new Set([...Object.keys(entries), ...onDisk])]
  const worlds = await Promise.all(
    ids.map(async (id) => {
      const info = await stat(sdk.volumes.main.subpath(worldSubpath(id))).catch(
        () => null,
      )
      return {
        id,
        name: entries[id]?.name ?? id,
        active: id === (store?.activeWorld ?? 'default'),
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

/**
 * Makes a consistent copy of a world at `destSubpath` (volume-relative).
 * Returns false when the world is the running one and the game could not be
 * reached to make the copy.
 *
 * - Running world: `/genbackup`, then move the game's copy out of Backups/.
 * - Any other world, or a stopped server: a plain copy (a clean stop folds
 *   the journal into the main file, so the file alone is complete).
 */
export const copyWorld = async (
  id: string,
  destSubpath: string,
): Promise<boolean> => {
  const { id: activeId } = await activeWorld()
  const destination = sdk.volumes.main.subpath(destSubpath)
  await mkdir(sdk.volumes.main.subpath(destSubpath.replace(/\/[^/]*$/, '')), {
    recursive: true,
  })

  if (id === activeId) {
    const listBackups = () =>
      readdir(sdk.volumes.main.subpath(backupsDir)).catch(() => [] as string[])
    const before = new Set(await listBackups())
    const logOffset = await mainLogSize()
    if (await sendConsoleCommands(['/genbackup'], 0)) {
      // The game logs "Backup complete!" once its copy is fully written; a
      // large world can take a while. Only lines logged after our command count.
      for (let i = 0; i < 600; i++) {
        await sleep(1_000)
        const made = (await listBackups()).find(
          (f) => !before.has(f) && f.startsWith(`${id}-`),
        )
        const done = (await readMainLogSince(logOffset)).includes(
          'Backup complete!',
        )
        if (made && done) {
          await rename(
            sdk.volumes.main.subpath(`${backupsDir}/${made}`),
            destination,
          )
          return true
        }
      }
      return false
    }
    // Not running: fall through to a plain copy of the cleanly stopped file.
    if (await exists(`${worldSubpath(id)}-wal`)) return false
  }

  await copyFile(sdk.volumes.main.subpath(worldSubpath(id)), destination)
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

/** Creates the package's scratch directories (uploads need their parent). */
export const ensureScratchDirs = async () => {
  for (const dir of [exportsDir, uploadsDir, savesDir]) {
    await mkdir(sdk.volumes.main.subpath(dir), { recursive: true })
  }
}
