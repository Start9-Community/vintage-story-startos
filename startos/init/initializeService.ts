import { rm } from 'node:fs/promises'
import { configureServer } from '../actions/configureServer'
import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { exportsDir, uploadsDir } from '../worlds'

export const initializeService = sdk.setupOnInit(async (effects, kind) => {
  // Seed defaults on every init; existing values are kept by the merge.
  await storeJson.merge(effects, {})

  // Each form reserves its own upload path; drop what abandoned forms left.
  for (const dir of [exportsDir, uploadsDir]) {
    await rm(sdk.volumes.main.subpath(dir), { recursive: true, force: true })
  }

  if (kind !== 'install') return

  // The first world's name, seed and play style are fixed when it is
  // generated, on the first start — so ask before that start.
  await sdk.action.createOwnTask(effects, configureServer, 'critical', {
    reason: i18n(
      'Choose your server settings, your account and the first world before it is generated on first start',
    ),
  })
})
