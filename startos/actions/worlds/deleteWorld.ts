import { storeJson } from '../../fileModels/store.json'
import { i18n } from '../../i18n'
import { sdk } from '../../sdk'
import { actionError, actionMessage } from '../../utils'
import { deleteWorldFiles, listWorlds, worldLabel } from '../../worlds'

const { InputSpec, Value } = sdk

const confirmWord = 'DELETE'
const noWorld = '__none__'

// Built when the form opens. The active world is never offered.
const inputSpec = async () => {
  const worlds = (await listWorlds()).filter((w) => !w.active)
  const notGenerated = i18n('not generated yet')
  const world = Value.select({
    name: i18n('World'),
    description: i18n(
      'The world the server runs cannot be deleted; switch away from it first.',
    ),
    default: worlds[0]?.id ?? noWorld,
    values: worlds.length
      ? Object.fromEntries(
          worlds.map((w) => [w.id, worldLabel(w, notGenerated)]),
        )
      : { [noWorld]: i18n('No other world') },
  })
  return InputSpec.of({
    world: worlds.length
      ? world
      : world.withDisabled(i18n('There is no other world to delete.')),
    confirm: Value.text({
      name: i18n('Type DELETE to Confirm'),
      description: null,
      required: true,
      default: null,
      placeholder: confirmWord,
    }),
  })
}

/**
 * Permanently removes a world that is not the active one: its file, the
 * game's journal files next to it, and its store.json entry. A running server
 * does not hold that file open, so this works in any state.
 */
export const deleteWorld = sdk.Action.withInput(
  'delete-world',
  async ({ effects }) => {
    // Re-exported whenever the world list in store.json changes.
    await storeJson.read((store) => Object.keys(store.worlds)).const(effects)
    const others = (await listWorlds()).filter((w) => !w.active)
    return {
      name: i18n('Delete World'),
      description: i18n(
        'Permanently delete a world that is not in use. This cannot be undone: use Copy World first if you may want it back.',
      ),
      warning: null,
      allowedStatuses: 'any',
      group: i18n('Worlds'),
      visibility: others.length
        ? 'enabled'
        : { disabled: i18n('There is no other world to delete.') },
    }
  },
  inputSpec,
  async () => null,
  async ({ effects, input }) => {
    const store = await storeJson.read().once()
    if (!store || input.world === noWorld) return null
    if (input.confirm.trim() !== confirmWord) {
      return actionError(
        i18n('Nothing Was Deleted'),
        i18n('Type DELETE in capitals to confirm.'),
      )
    }
    if (input.world === store.activeWorld) {
      return actionError(
        i18n('Nothing Was Deleted'),
        i18n(
          'The world the server runs cannot be deleted; switch away from it first.',
        ),
      )
    }
    await deleteWorldFiles(input.world)
    const { [input.world]: _removed, ...worlds } = store.worlds
    await storeJson.write(effects, { ...store, worlds })
    return actionMessage(
      i18n('World Deleted'),
      i18n('The world and its files are gone.'),
    )
  },
)
