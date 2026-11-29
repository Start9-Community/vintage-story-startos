import { i18n } from './i18n'
import { sdk } from './sdk'
import { gamePort } from './utils'

/**
 * Declares the single network interface: the game port.
 *
 * The game speaks its own binary protocol, not HTTP, so the binding has no
 * protocol, no TLS and no HTTP proxy: StartOS forwards raw TCP. A single port
 * binding forwards TCP only; the game notices the missing UDP channel and sends
 * player positions over TCP instead (verified with a real client).
 *
 * `type: 'p2p'` is only a label shown to the user. Where the interface is
 * reachable (LAN, Tor, a domain, Tailscale…) is the user's choice in StartOS.
 */
export const setInterfaces = sdk.setupInterfaces(async ({ effects }) => {
  const gameMulti = sdk.MultiHost.of(effects, 'game')
  const gameOrigin = await gameMulti.bindPort(gamePort, {
    protocol: null,
    // Ask StartOS for the game's default port on the outside as well.
    preferredExternalPort: gamePort,
    addSsl: null,
    secure: { ssl: false },
  })
  const gameInterface = sdk.createInterface(effects, {
    name: i18n('Game Server'),
    id: 'game',
    description: i18n(
      'The address players enter in Vintage Story under Multiplayer',
    ),
    type: 'p2p',
    masked: false,
    schemeOverride: null,
    username: null,
    path: '',
    query: {},
  })
  const gameReceipt = await gameOrigin.export([gameInterface])

  return [gameReceipt]
})
