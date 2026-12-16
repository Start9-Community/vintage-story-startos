import { FileHelper, z } from '@start9labs/start-sdk'
import { sdk } from '../sdk'

export const defaultServerName = 'Vintage Story Server'
export const defaultWelcomeMessage =
  'Welcome {0}, may you survive well and prosper'
export const defaultMaxPlayers = 16
export const defaultWorldName = 'A new world'
export const defaultPlayStyle = 'surviveandbuild'
export const defaultViewDistance = 12
// The first world's id: its file is Saves/default.vcdbs, the game's own default.
export const firstWorldId = 'default'

const serverSchema = z
  .looseObject({
    name: z.string().catch(defaultServerName),
    description: z.string().nullable().catch(null),
    welcomeMessage: z.string().catch(defaultWelcomeMessage),
    password: z.string().nullable().catch(null),
    maxPlayers: z.number().int().catch(defaultMaxPlayers),
    pvp: z.boolean().catch(true),
  })
  .catch({
    name: defaultServerName,
    description: null,
    welcomeMessage: defaultWelcomeMessage,
    password: null,
    maxPlayers: defaultMaxPlayers,
    pvp: true,
  })

const gameSchema = z
  .looseObject({
    // A play style code from worldConfigCatalog.ts. Only used to create the world.
    playStyle: z.string().catch(defaultPlayStyle),
    // World rules that differ from the play style's own values, as the game's
    // string values. See startos/gameRules.ts.
    rules: z.record(z.string(), z.string()).catch({}),
  })
  .catch({ playStyle: defaultPlayStyle, rules: {} })

/**
 * What the package knows about one world. Its id is the file name:
 * Saves/<id>.vcdbs. Name, seed and rules are only read by the game when it
 * creates the world; afterwards the world keeps its own copy (startos/worlds.ts).
 */
const worldSchema = z.looseObject({
  name: z.string().catch(defaultWorldName),
  seed: z.string().nullable().catch(null),
  game: gameSchema,
  // False for a world brought in by Import World or found on disk: the package
  // never saw its rules, so it cannot show them faithfully.
  rulesKnown: z.boolean().catch(true),
})

const defaultWorld = {
  name: defaultWorldName,
  seed: null,
  game: { playStyle: defaultPlayStyle, rules: {} },
  rulesKnown: true,
}

/**
 * - `package`: the release this package was tested with (`catalogGameVersion`
 *   in startos/utils.ts); a package update brings the next one. The default.
 * - `latest`: the latest stable release, looked up on every start.
 * - `pinned`: `version`, one exact stable release.
 */
export const gameVersionSchema = z
  .looseObject({
    mode: z.enum(['package', 'latest', 'pinned']).catch('package'),
    version: z.string().nullable().catch(null),
  })
  .catch({ mode: 'package', version: null })
export type GameVersionSetting = z.infer<typeof gameVersionSchema>

const performanceSchema = z
  .looseObject({
    viewDistance: z.number().int().catch(defaultViewDistance),
    reducedThreads: z.boolean().catch(false),
    passTimeWhenEmpty: z.boolean().catch(false),
  })
  .catch({
    viewDistance: defaultViewDistance,
    reducedThreads: false,
    passTimeWhenEmpty: false,
  })

export const ownerGrantKinds = ['whitelist', 'admin'] as const
export type OwnerGrant = (typeof ownerGrantKinds)[number]

/** Retries neither a confirmed grant nor an explicitly removed grant. */
const ownerSchema = z
  .looseObject({
    name: z.string().nullable().catch(null),
    pending: z.enum(ownerGrantKinds).array().catch([]),
  })
  .catch({ name: null, pending: [] })

export const defaultCopyIntervalHours = 24
export const defaultCopiesKept = 7

/** Copies of the active world to a shared volume; off while `volume` is null. */
const scheduledCopiesSchema = z
  .looseObject({
    volume: z.string().nullable().catch(null),
    intervalHours: z.number().int().min(1).catch(defaultCopyIntervalHours),
    keep: z.number().int().min(1).catch(defaultCopiesKept),
    // When the last run started, copied or not; null makes the next run due.
    lastRunAt: z.string().nullable().catch(null),
  })
  .catch({
    volume: null,
    intervalHours: defaultCopyIntervalHours,
    keep: defaultCopiesKept,
    lastRunAt: null,
  })

const storeSchema = z.looseObject({
  // Written by Configure Server; a change restarts the server.
  server: serverSchema,
  // Written by Manage Whitelist and applied live, without a restart. On by
  // default, as the game itself does: nobody joins until names are added.
  whitelistEnabled: z.boolean().catch(true),
  // Written by Configure Server; applied by the `apply-owner` oneshot or live.
  owner: ownerSchema,
  performance: performanceSchema,
  // Which game server release to install (assets/install-vintagestory.sh).
  // Written by Configure Server; a change restarts the server.
  gameVersion: gameVersionSchema,
  // The world the server runs. Written by New / Switch / Import World; a change
  // restarts the server.
  activeWorld: z.string().catch(firstWorldId),
  worlds: z
    .record(z.string(), worldSchema)
    .catch({ [firstWorldId]: defaultWorld }),
  // Written by Schedule World Copies and the scheduled-copies daemon; applied
  // live, without a restart.
  scheduledCopies: scheduledCopiesSchema,
})

export type StoreSettings = z.infer<typeof storeSchema>
export type ServerSettings = z.infer<typeof serverSchema>
export type GameSettings = z.infer<typeof gameSchema>
export type WorldSettings = z.infer<typeof worldSchema>
export type PerformanceSettings = z.infer<typeof performanceSchema>
export { defaultWorld }

export const storeJson = FileHelper.json(
  { base: sdk.volumes.main, subpath: 'start9/store.json' },
  storeSchema,
)
