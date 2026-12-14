import { constants, createReadStream } from 'node:fs'
import { open, readFile, readlink, stat } from 'node:fs/promises'
import { type healthFns, type T, z } from '@start9labs/start-sdk'
import { appliedSavePath } from './fileModels/serverconfig.json'
import { type OwnerGrant, storeJson } from './fileModels/store.json'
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

/**
 * One service-log line per action that changes something, so the logs show
 * what was done and when. JSON keeps user-typed names on a single line.
 */
export const logAction = (action: string, details: Record<string, unknown>) =>
  console.info(`[${action}] ${JSON.stringify(details)}`)

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

// The game's main log: restarted on every launch, and every console command's
// reply is written to it.
const mainLogPath = sdk.volumes.main.subpath('Logs/server-main.log')

const readyMarker = 'Dedicated Server now running'

const worldLoaded = async () => {
  let overlap = ''
  try {
    for await (const chunk of createReadStream(mainLogPath, {
      encoding: 'utf-8',
    })) {
      const text = overlap + chunk
      if (text.includes(readyMarker)) return true
      overlap = text.slice(1 - readyMarker.length)
    }
  } catch {
    return false
  }
  return false
}

/** The game replaces its startup log before opening its listener. */
export const gameServerHealth = async (
  effects: T.Effects,
): Promise<healthFns.HealthCheckResult> => {
  const listening = await sdk.healthCheck.checkPortListening(
    effects,
    gamePort,
    {
      successMessage: i18n('The game server is accepting players'),
      errorMessage: i18n('The game server is not listening yet'),
    },
  )
  if (listening.result !== 'success' || (await worldLoaded())) return listening
  return {
    result: 'starting',
    message: i18n('The game server is loading the world'),
  }
}

const openConsole = async () => {
  try {
    return await open(consolePath, constants.O_WRONLY | constants.O_NONBLOCK)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENXIO') return null
    throw error
  }
}

export const consoleHasReader = async () => {
  const handle = await openConsole()
  if (!handle) return false
  await handle.close()
  return true
}

/** A supplied save path must match the launch owning the open console. */
export const sendConsoleCommands = async (
  effects: T.Effects,
  commands: string[],
  delayMs = 2_000,
  savePath?: string,
): Promise<boolean> => {
  const handle = await openConsole()
  if (!handle) return false
  try {
    if ((await gameServerHealth(effects)).result !== 'success') return false
    if (savePath !== undefined && (await appliedSavePath()) !== savePath) {
      return false
    }
    for (const command of commands) {
      await handle.write(`${command}\n`)
      await sleep(delayMs)
    }
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPIPE') return false
    throw error
  } finally {
    await handle.close()
  }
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

const playerGrants = {
  whitelist: {
    command: (name: string) => `/whitelist add ${name}`,
    read: readWhitelistedPlayers,
  },
  admin: { command: (name: string) => `/op ${name}`, read: readAdmins },
} satisfies Record<
  OwnerGrant,
  { command: (name: string) => string; read: () => Promise<string[]> }
>

export const playerGrantCommand = (grant: OwnerGrant, name: string) =>
  playerGrants[grant].command(name)

let playerChanges = Promise.resolve()

/** Orders startup grants and manual changes to the game's player files. */
export const withPlayerChanges = <R>(change: () => Promise<R>) => {
  const result = playerChanges.then(change)
  playerChanges = result.then(
    () => {},
    () => {},
  )
  return result
}

export const clearOwnerGrants = async (
  effects: T.Effects,
  names: string[],
  grants: OwnerGrant[],
) => {
  if (!names.length || !grants.length) return
  await storeJson.update(effects, (store) => {
    const name = store?.owner.name
    if (!store || !name || !names.some((player) => sameName(player, name))) {
      return null
    }
    const pending = store.owner.pending.filter(
      (grant) => !grants.includes(grant),
    )
    if (pending.length === store.owner.pending.length) return null
    return { ...store, owner: { ...store.owner, pending } }
  })
}

/** The game resolves each pending account grant to an upstream player id. */
export const applyOwnerAccount = (effects: T.Effects) =>
  withPlayerChanges(async () => {
    const owner = await storeJson.read((store) => store.owner).once()
    if (!owner?.name || !owner.pending.length) return
    const { name, pending } = owner
    const sent = await sendConsoleCommands(
      effects,
      pending.map((grant) => playerGrantCommand(grant, name)),
    )
    if (!sent) return

    const confirmed = (
      await Promise.all(
        pending.map(async (grant) => {
          const players = await playerGrants[grant].read()
          return players.some((player) => sameName(player, name)) ? grant : null
        }),
      )
    ).filter((grant) => grant !== null)
    await clearOwnerGrants(effects, [name], confirmed)
    if (confirmed.length !== pending.length) {
      console.warn(
        `Vintage Story: account setup incomplete for ${name}; retrying pending grants on the next start`,
      )
    }
  })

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

export const runConsoleCommand = async (
  effects: T.Effects,
  command: string,
  savePath?: string,
) => {
  const before = await mainLogSize()
  if (!(await sendConsoleCommands(effects, [command], 1_500, savePath))) {
    return null
  }
  return readMainLogSince(before)
}

/** Extra command-line options for the game server, from the Performance action. */
export const serverArgs = (performance: { reducedThreads: boolean }) =>
  performance.reducedThreads ? ['--reducedthreads'] : []

/** Compares names case-insensitively, so "Bob" and "bob" never count as two entries. */
export const sameName = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase()

export const missingPlayers = (names: string[], players: string[]) =>
  names.filter((name) => !players.some((player) => sameName(player, name)))

export const playerListChanges = (current: string[], input: string[]) => {
  const desired = input
    .map((name) => name.trim())
    .filter(
      (name, i, names) =>
        name && names.findIndex((n) => sameName(n, name)) === i,
    )
  return {
    toAdd: missingPlayers(desired, current),
    toRemove: missingPlayers(current, desired),
  }
}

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

export const unresolvedPlayers = (title: string, names: string[]) =>
  actionError(
    title,
    i18n(
      'No Vintage Story account was found for these names, or the account server could not be reached. Check the spelling and try again.',
    ),
    [names.join(', ')],
  )

/** An action result that only reports what happened. */
export const actionMessage = (title: string, message: string) => ({
  version: '1' as const,
  title,
  message,
  result: null,
})

export const consoleNotReady = () =>
  actionMessage(
    i18n('Server Not Reachable'),
    i18n(
      'The game server is not accepting console commands. Wait until it has finished starting, then try again.',
    ),
  )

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
