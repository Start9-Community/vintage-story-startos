import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import {
  actionMessage,
  clearOwnerGrants,
  consoleNotReady,
  logAction,
  missingPlayers,
  playerGrantCommand,
  playerListChanges,
  playerNamePattern,
  readWhitelistedPlayers,
  sendConsoleCommands,
  unresolvedPlayers,
  withPlayerChanges,
} from '../utils'

const { InputSpec, Value, List } = sdk

const inputSpec = InputSpec.of({
  enabled: Value.toggle({
    name: i18n('Enforce Whitelist'),
    description: i18n(
      'On: only the players listed below can join. Off: anyone with a Vintage Story account who knows the address (and the password, if set) can join.',
    ),
    default: true,
  }),
  players: Value.list(
    List.text(
      {
        name: i18n('Whitelisted Players'),
        description: i18n(
          'Vintage Story account names allowed to join while the whitelist is enforced.',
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
 * Edits the whitelist through the running game's console, because the game
 * resolves each account name to its player id with Anego's account server — the
 * package cannot write playerswhitelisted.json itself. Hence 'only-running'.
 *
 * Flow: diff the form against the game's file, send only the needed commands,
 * then read the file back to report names the game refused.
 */
export const manageWhitelist = sdk.Action.withInput(
  'manage-whitelist',
  async () => ({
    name: i18n('Manage Whitelist'),
    description: i18n(
      'Turn the whitelist on or off, and choose which players may join',
    ),
    warning: null,
    allowedStatuses: 'only-running',
    group: i18n('Players'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => ({
    enabled:
      (await storeJson.read((store) => store.whitelistEnabled).once()) ?? true,
    players: await readWhitelistedPlayers(),
  }),
  async ({ effects, input }) =>
    withPlayerChanges(async () => {
      const current = await readWhitelistedPlayers()
      const requested = playerListChanges(current, input.players)
      const { toAdd, toRemove } = requested
      const sent = await sendConsoleCommands(effects, [
        ...toAdd.map((name) => playerGrantCommand('whitelist', name)),
        ...toRemove.map((name) => `/whitelist remove ${name}`),
        `/serverconfig whitelistmode ${input.enabled ? 'on' : 'off'}`,
      ])
      if (!sent) return consoleNotReady()
      await storeJson.merge(effects, { whitelistEnabled: input.enabled })
      await clearOwnerGrants(effects, toRemove, ['whitelist'])

      const rejected = missingPlayers(toAdd, await readWhitelistedPlayers())
      logAction(i18n('Manage Whitelist'), {
        whitelistEnabled: input.enabled,
        requested,
        unconfirmedAdds: rejected,
      })
      if (rejected.length) {
        return unresolvedPlayers(i18n('Some Players Were Not Added'), rejected)
      }
      return actionMessage(
        i18n('Whitelist Saved'),
        input.enabled
          ? i18n('Only the players listed can join.')
          : i18n(
              'The whitelist is off: anyone with the address (and the password, if set) can join.',
            ),
      )
    }),
)
