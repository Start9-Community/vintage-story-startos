import { sdk } from './sdk'
import { serverSubpath } from './utils'
import { actionScratchDirs } from './worlds'

// StartOS stops the service for the backup, and the game saves the world on
// that stop, so a plain copy of the volume is consistent.
//
// The downloaded game server (about 320 MB unpacked) is left out: it is not
// user data, and the first start after a restore downloads it again.
export const { createBackup, restoreInit } = sdk.setupBackups(async () =>
  sdk.Backups.withOptions({
    // Action transfer IDs do not survive a restore.
    exclude: [serverSubpath, ...actionScratchDirs].map((dir) => `/${dir}/`),
  }).addVolume('main'),
)
