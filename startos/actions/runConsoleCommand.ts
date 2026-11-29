import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { runConsoleCommand as sendAndRead } from '../utils'

const { InputSpec, Value } = sdk

const inputSpec = InputSpec.of({
  command: Value.text({
    name: i18n('Command'),
    description: i18n(
      'A server command, starting with "/", as an admin would type it in game. Examples: /help, /worldconfig temporalStorms, /serverconfig maxclients. The server reply is shown afterwards.',
    ),
    required: true,
    default: null,
    placeholder: '/help',
    maxLength: 500,
    patterns: [
      {
        // One line only: a newline would smuggle a second command.
        regex: '^/[^\\r\\n]+$',
        description: i18n('One command on a single line, starting with "/".'),
      },
    ],
  }),
})

/**
 * Types one command into the running game's console (through the same pipe as
 * the other actions) and returns what the game logged in reply.
 *
 * `/stop` is refused: it would end the game process behind StartOS's back.
 * Use the service's Stop button instead, which saves the world the same way.
 */
export const runConsoleCommand = sdk.Action.withInput(
  'run-console-command',
  async () => ({
    name: i18n('Run Console Command'),
    description: i18n(
      'Send any server command to the game console and see its reply',
    ),
    warning: i18n(
      'Commands run with full server rights. A command that changes the world cannot be undone except by restoring a backup.',
    ),
    allowedStatuses: 'only-running',
    group: i18n('Game'),
    visibility: 'enabled',
  }),
  inputSpec,
  async () => null,
  async ({ input }) => {
    const command = input.command.trim()
    if (/^\/stop\b/i.test(command)) {
      return {
        version: '1',
        title: i18n('Command Refused'),
        message: i18n(
          "Use the service's Stop button instead of /stop: it saves the world the same way and keeps StartOS informed.",
        ),
        result: null,
      }
    }
    const reply = await sendAndRead(command)
    if (reply === null) {
      return {
        version: '1',
        title: i18n('Server Not Reachable'),
        message: i18n(
          'The game server is not accepting console commands. Wait until it has finished starting, then try again.',
        ),
        result: null,
      }
    }
    return {
      version: '1',
      title: i18n('Server Reply'),
      message: reply
        ? null
        : i18n('The command was sent; the game logged no reply.'),
      result: reply
        ? {
            type: 'single',
            value: reply,
            copyable: true,
            qr: false,
            masked: false,
            launchable: false,
          }
        : null,
    }
  },
)
