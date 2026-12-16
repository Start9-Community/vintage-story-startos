import type { T } from '@start9labs/start-sdk'
import {
  defaultCopiesKept,
  defaultCopyIntervalHours,
  storeJson,
} from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { logAction } from '../../utils'

const { InputSpec, Value } = sdk

const off = 'off'

const chosenVolume = () =>
  storeJson.read((s) => s.scheduledCopies?.volume ?? null).once()

/** Writable volumes, plus the chosen one even after it lost read/write access. */
const volumeChoices = async (effects: T.Effects) => {
  const granted = await sdk.getSharedVolumes(effects).once()
  const choices: Record<string, string> = { [off]: i18n('Off') }
  for (const v of granted) if (!v.readonly) choices[v.id] = v.name
  const chosen = await chosenVolume()
  if (chosen && !(chosen in choices)) {
    const name = granted.find((v) => v.id === chosen)?.name
    choices[chosen] =
      `${name ?? i18n('Chosen volume')} (${i18n('no read/write access')})`
  }
  return choices
}

const inputSpec = async ({ effects }: { effects: T.Effects }) =>
  InputSpec.of({
    volume: Value.select({
      name: i18n('Shared Volume'),
      description: i18n(
        'Where to save the copies, in the vintage-story/scheduled folder. Only volumes this service has read/write access to are listed. Off stops the copies and keeps the ones already made.',
      ),
      default: off,
      // Typed by volume id, so the stored id is a valid prefill.
      values: await volumeChoices(effects),
    }),
    intervalHours: Value.number({
      name: i18n('Hours Between Copies'),
      description: i18n(
        'The first copy is made as soon as you save, if the server is running. A copy that fails is skipped until the next one.',
      ),
      required: true,
      default: defaultCopyIntervalHours,
      integer: true,
      min: 1,
      max: 168,
      step: 1,
      units: i18n('hours'),
    }),
    keep: Value.number({
      name: i18n('Copies to Keep'),
      description: i18n(
        'Per world. After each copy, older scheduled copies of the same world are deleted from vintage-story/scheduled. Nothing else on the volume is ever deleted, including copies made with Copy World.',
      ),
      required: true,
      default: defaultCopiesKept,
      integer: true,
      min: 1,
      max: 100,
      step: 1,
      units: null,
    }),
  })

/**
 * Settings for the scheduled-copies daemon (startos/worlds.ts
 * `runScheduledCopies`). Saving applies live, never restarts the game, and
 * clears `lastRunAt` so the new settings are tried at once.
 */
export const scheduleCopies = sdk.Action.withInput(
  'schedule-copies',
  async () => ({
    name: i18n('Schedule World Copies'),
    description: i18n(
      'Regularly save a copy of the world being played to a shared volume, keeping the most recent ones. Off by default.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: i18n('Worlds'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => {
    const settings = await storeJson.read((s) => s.scheduledCopies).once()
    if (!settings) return {}
    return {
      volume: settings.volume ?? off,
      intervalHours: settings.intervalHours,
      keep: settings.keep,
    }
  },
  async ({ effects, input }) => {
    const volume = input.volume === off ? null : input.volume
    await storeJson.merge(effects, {
      scheduledCopies: {
        volume,
        intervalHours: input.intervalHours,
        keep: input.keep,
        lastRunAt: null,
      },
    })
    logAction(i18n('Schedule World Copies'), { ...input, volume })
    return {
      version: '1',
      title: i18n('Schedule World Copies'),
      message: volume
        ? i18n(
            'Saved. If the server is running, the first copy starts within a minute; the Scheduled Copies health check shows how it went.',
          )
        : i18n(
            'Scheduled copies are off. The copies already made stay on the volume.',
          ),
      result: null,
    }
  },
)
