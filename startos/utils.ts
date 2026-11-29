import { constants } from 'node:fs'
import { open, readFile, readlink, stat } from 'node:fs/promises'
import { type healthFns, z } from '@start9labs/start-sdk'
import { i18n } from './i18n'
import { sdk } from './sdk'

// The game release this package is tested with: the one default installs
// download (assets/install-vintagestory.sh), the one
// startos/worldConfigCatalog.ts was generated from, and the `<game version>`
// part of the package version (see UPDATING.md). Configure Server can choose
// the latest stable release or another one instead.
export const catalogGameVersion = '1.22.7'

// Where assets/install-vintagestory.sh keeps the downloaded server
// (volume-relative): <version>/ directories, `current` pointing at the one to
// run, a `status` line, and `download.tar.gz` while downloading.
export const serverSubpath = 'start9/server'

export const gamePort = 42420

// Where the main volume is mounted inside the game subcontainer.
export const dataMount = '/data'

// The role a demoted admin returns to when the server config names none.
export const fallbackRoleCode = 'suplayer'

// Vintage Story account names. Also keeps anything that could smuggle a second
// console command (spaces, newlines, slashes) out of the console pipe.
export const playerNamePattern = '^[A-Za-z0-9_]{2,32}$'

// The named pipe assets/start-vintagestory.sh feeds to the server's stdin.
const consolePath = sdk.volumes.main.subpath('start9/console')

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Sends commands to the running server's console, one per line.
 *
 * The pipe is opened non-blocking so a stopped server fails fast with ENXIO
 * instead of hanging the action. Returns false when nothing is reading it.
 */
export const sendConsoleCommands = async (
  commands: string[],
  // Name lookups go to the Vintage Story account server: give each one time to
  // land before the next command or the caller's read-back.
  delayMs = 2_000,
): Promise<boolean> => {
  let handle
  try {
    handle = await open(consolePath, constants.O_WRONLY | constants.O_NONBLOCK)
  } catch {
    return false
  }
  try {
    for (const command of commands) {
      await handle.write(`${command}\n`)
      await sleep(delayMs)
    }
  } finally {
    await handle.close()
  }
  return true
}

// The game's own player files. Read only; the game writes them itself when it
// handles the console commands the actions send.
const whitelistSchema = z.array(
  z.looseObject({ PlayerName: z.string().nullable().catch(null) }),
)
const playerDataSchema = z.array(
  z.looseObject({
    LastKnownPlayername: z.string().nullable().catch(null),
    RoleCode: z.string().nullable().catch(null),
  }),
)

/** Reads a JSON file the game owns, or null when it is absent or not the expected shape. */
const readGameJson = async <S extends z.ZodType>(
  subpath: string,
  schema: S,
): Promise<z.infer<S> | null> => {
  try {
    const raw = await readFile(sdk.volumes.main.subpath(subpath), 'utf-8')
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export const readWhitelistedPlayers = async (): Promise<string[]> =>
  (
    (await readGameJson(
      'Playerdata/playerswhitelisted.json',
      whitelistSchema,
    )) ?? []
  )
    .map((entry) => entry.PlayerName ?? '')
    .filter((name) => name.length > 0)

export const readAdmins = async (): Promise<string[]> =>
  ((await readGameJson('Playerdata/playerdata.json', playerDataSchema)) ?? [])
    .filter((entry) => entry.RoleCode === 'admin')
    .map((entry) => entry.LastKnownPlayername ?? '')
    .filter((name) => name.length > 0)

// The game writes every console command's reply to its main log.
const mainLogPath = sdk.volumes.main.subpath('Logs/server-main.log')

/** Current size of the game's main log: an offset to read new lines from. */
export const mainLogSize = () =>
  stat(mainLogPath).then(
    (s) => s.size,
    () => 0,
  )

/**
 * What the game logged since `offset`, as plain text (the game marks its
 * replies up with HTML-like tags).
 */
export const readMainLogSince = async (offset: number) => {
  const handle = await open(mainLogPath, 'r').catch(() => null)
  if (!handle) return ''
  try {
    const { size } = await handle.stat()
    const length = Math.max(0, size - offset)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, offset)
    return buffer
      .toString('utf-8')
      .replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim()
  } finally {
    await handle.close()
  }
}

/**
 * Sends one command and returns what the game logged in reply. Null when the
 * server is not running.
 */
export const runConsoleCommand = async (
  command: string,
): Promise<string | null> => {
  const before = await mainLogSize()
  if (!(await sendConsoleCommands([command], 1_500))) return null
  return readMainLogSince(before)
}

/** Extra command-line options for the game server, from the Performance action. */
export const serverArgs = (performance: { reducedThreads: boolean }) =>
  performance.reducedThreads ? ['--reducedthreads'] : []

/** Compares names case-insensitively, so "Bob" and "bob" never count as two entries. */
export const sameName = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase()

/** An action result that reports a problem, with optional detail lines. */
export const actionError = (
  title: string,
  message: string,
  details: string[] = [],
) => ({
  version: '1' as const,
  title,
  message,
  result: details.length
    ? {
        type: 'single' as const,
        value: details.join('\n'),
        copyable: true,
        qr: false,
        masked: false,
        launchable: false,
      }
    : null,
})

/** An action result that only reports what happened. */
export const actionMessage = (title: string, message: string) => ({
  version: '1' as const,
  title,
  message,
  result: null,
})

/** The installed game server release, or null before the first download. */
export const installedGameVersion = async (): Promise<string | null> =>
  readlink(sdk.volumes.main.subpath(`${serverSubpath}/current`)).then(
    (target) => target.split('/').at(-1) ?? null,
    () => null,
  )

/** The release install-vintagestory is asked for: a version, or `latest`. */
export const wantedGameVersion = (setting: {
  mode: 'package' | 'latest' | 'pinned'
  version: string | null
}) =>
  setting.mode === 'latest'
    ? 'latest'
    : setting.mode === 'pinned' && setting.version
      ? setting.version
      : catalogGameVersion

const formatMb = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MB`

/**
 * The "Game Files" health check: what install-vintagestory reports in its
 * status line (format in assets/install-vintagestory.sh), with the download's
 * progress while it runs.
 */
export const gameFilesHealth =
  async (): Promise<healthFns.HealthCheckResult> => {
    const line = await readFile(
      sdk.volumes.main.subpath(`${serverSubpath}/status`),
      'utf-8',
    ).catch(() => '')
    const [state, first = '', second = '', third = ''] = line
      .trim()
      .split(/\s+/)

    if (state === 'downloading') {
      const total = Number(second) || 0
      const done =
        (await stat(
          sdk.volumes.main.subpath(`${serverSubpath}/download.tar.gz`),
        )
          .then((s) => s.size)
          .catch(() => 0)) || 0
      const progress = total
        ? ` — ${Math.min(100, Math.floor((done / total) * 100))}% (${formatMb(done)} / ${formatMb(total)})`
        : ` — ${formatMb(done)}`
      return {
        result: 'loading',
        message: `${i18n('Downloading the game server')} ${first}${progress}`,
      }
    }
    if (state === 'installing') {
      return {
        result: 'loading',
        message: `${i18n('Installing the game server')} ${first}`,
      }
    }

    // Why a release was not installed: "<reason> [<wanted version>]".
    const reasons: Record<string, string> = {
      offline: i18n(
        'Could not reach vintagestory.at; it will be tried again on the next start.',
      ),
      unknown: i18n(
        'Not a stable Vintage Story release. Check the game version in Configure Server.',
      ),
      download: i18n(
        'The download failed; it will be tried again on the next start.',
      ),
      md5: i18n(
        "The download did not match Anego Studios' checksum and was discarded; it will be tried again on the next start.",
      ),
      dotnet: i18n('This release needs a newer version of this package.'),
      older: i18n(
        'The installed release is newer. The server never goes back to an older release, which could damage the worlds.',
      ),
    }
    const why = (reason: string, wanted: string) =>
      `${wanted ? `${wanted}: ` : ''}${reasons[reason] ?? i18n('See the service logs.')}`

    if (state === 'ready') {
      // "ready <installed> [<reason> <wanted>]"
      return {
        result: 'success',
        message: `Vintage Story ${first}${second ? ` — ${why(second, third)}` : ''}`,
      }
    }
    if (state === 'failed') {
      // "failed <reason> [<wanted>]": nothing is installed, the game cannot start.
      return {
        result: 'failure',
        message: `${i18n('The game server could not be installed.')} ${why(first, second)}`,
      }
    }
    return {
      result: 'loading',
      message: i18n('Checking the game server release'),
    }
  }
