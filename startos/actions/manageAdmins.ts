import { serverConfigJson } from '../fileModels/serverconfig.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import {
  actionMessage,
  fallbackRoleCode,
  playerNamePattern,
  readAdmins,
  sameName,
  sendConsoleCommands,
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
  async ({ input }) => {
    const current = await readAdmins()
    const desired = [
      ...new Set(input.admins.map((name) => name.trim()).filter(Boolean)),
    ]
    const defaultRole =
      (await serverConfigJson
        .read((config) => config.DefaultRoleCode)
        .once()) ?? fallbackRoleCode

    const toAdd = desired.filter(
      (name) => !current.some((c) => sameName(c, name)),
    )
    const toRemove = current.filter(
      (name) => !desired.some((d) => sameName(d, name)),
    )

    const saved = actionMessage(
      i18n('Admins Saved'),
      i18n('The players listed have admin rights in game.'),
    )
    if (!toAdd.length && !toRemove.length) return saved

    const sent = await sendConsoleCommands([
      ...toAdd.map((name) => `/op ${name}`),
      ...toRemove.map((name) => `/player ${name} role ${defaultRole}`),
    ])
    if (!sent) {
      return {
        version: '1',
        title: i18n('Server Not Reachable'),
        message: i18n(
          'The game server is not accepting console commands. Wait until it has finished starting, then try again.',
        ),
        result: null,
      }
    }

    const after = await readAdmins()
    const rejected = toAdd.filter(
      (name) => !after.some((a) => sameName(a, name)),
    )
    if (rejected.length) {
      return {
        version: '1',
        title: i18n('Some Players Were Not Made Admin'),
        message: i18n(
          'No Vintage Story account was found for these names, or the account server could not be reached. Check the spelling and try again.',
        ),
        result: {
          type: 'single',
          value: rejected.join(', '),
          copyable: false,
          qr: false,
          masked: false,
          launchable: false,
        },
      }
    }
    return saved
  },
)
