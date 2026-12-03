import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

// `<game version>:<package revision>`. Bump the revision for a package-only
// change; reset it to 0 when the game version changes (see UPDATING.md).
export const current = VersionInfo.of({
  version: '1.22.7:3',
  releaseNotes: {
    en_US: 'Initial release for StartOS',
    es_ES: 'Versión inicial para StartOS',
    de_DE: 'Erstveröffentlichung für StartOS',
    pl_PL: 'Pierwsze wydanie dla StartOS',
    fr_FR: 'Version initiale pour StartOS',
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
