import { configureServer } from '../actions/configureServer'
import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

export const initializeService = sdk.setupOnInit(async (effects, kind) => {
  // Seed defaults on every init; existing values are kept by the merge.
  await storeJson.merge(effects, {})

  if (kind !== 'install') return

  // The world's name and seed are fixed when the world is first generated,
  // which happens on the first start — so ask before that start.
  await sdk.action.createOwnTask(effects, configureServer, 'critical', {
    reason: i18n(
      'Choose your server and world settings before the world is generated on first start',
    ),
  })
})
