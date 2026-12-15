import { serverConfigJson } from '../fileModels/serverconfig.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import {
  actionMessage,
  clearOwnerGrants,
  consoleNotReady,
  fallbackRoleCode,
  logAction,
  missingPlayers,
  playerGrantCommand,
  playerListChanges,
  playerNamePattern,
  readAdmins,
  sendConsoleCommands,
  unresolvedPlayers,
  withPlayerChanges,
} from '../utils'

const { InputSpec, Value, List } = sdk

const inputSpec = InputSpec.of({
  admins: Value.list(
    List.text(
      {
        name: i18n('Admins'),
        description: i18n(
          'Vintage Story account names with full control of the server in game, including its chat commands.',
        ),
      },
      {
        placeholder: 'PlayerName',
        patterns: [
          {
            regex: playerNamePattern,
            description: i18n(
              'Account names are 2-32 characters: letters, numbers, and underscores.',
            ),
          },
        ],
      },
    ),
  ),
})

/**
 * Same pattern as Manage Whitelist: diff, send console commands, read back.
 * `/op` gives the admin role; removal puts the player back on the server's
 * default role (DefaultRoleCode in serverconfig.json).
 */
export const manageAdmins = sdk.Action.withInput(
  'manage-admins',
  async () => ({
    name: i18n('Manage Admins'),
    description: i18n('Choose which players have admin rights in game'),
    warning: null,
    allowedStatuses: 'only-running',
    group: i18n('Players'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => ({ admins: await readAdmins() }),
  async ({ effects, input }) =>
    withPlayerChanges(async () => {
      const current = await readAdmins()
      const requested = playerListChanges(current, input.admins)
      const { toAdd, toRemove } = requested
      const saved = actionMessage(
        i18n('Admins Saved'),
        i18n('The players listed have admin rights in game.'),
      )
      if (!toAdd.length && !toRemove.length) return saved

      const defaultRole =
        (await serverConfigJson
          .read((config) => config.DefaultRoleCode)
          .once()) ?? fallbackRoleCode
      const sent = await sendConsoleCommands(effects, [
        ...toAdd.map((name) => playerGrantCommand('admin', name)),
        ...toRemove.map((name) => `/player ${name} role ${defaultRole}`),
      ])
      if (!sent) return consoleNotReady()
      await clearOwnerGrants(effects, toRemove, ['admin'])

      const rejected = missingPlayers(toAdd, await readAdmins())
      logAction(i18n('Manage Admins'), { requested, unconfirmedAdds: rejected })
      if (rejected.length) {
        return unresolvedPlayers(
          i18n('Some Players Were Not Made Admin'),
          rejected,
        )
      }
      return saved
    }),
)
