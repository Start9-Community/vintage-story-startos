import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

// `<game version>:<package revision>`. Bump the revision for a package-only
// change; reset it to 0 when the game version changes (see UPDATING.md).
export const current = VersionInfo.of({
  version: '1.22.7:4',
  releaseNotes: {
    en_US:
      'Built with start-sdk 5. Copy World can save a world to a drive or network share granted to the service (a shared volume), and Import World can bring one back from it. The game port now forwards UDP as well as TCP, so players send their positions over UDP as the game intends. Requires StartOS 0.4.3.',
    es_ES:
      'Compilado con start-sdk 5. Copiar mundo puede guardar un mundo en un disco o recurso de red concedido al servicio (un volumen compartido), e Importar mundo puede traerlo de vuelta. El puerto del juego ahora reenvía UDP además de TCP, así que los jugadores envían sus posiciones por UDP como el juego prevé. Requiere StartOS 0.4.3.',
    de_DE:
      'Mit start-sdk 5 gebaut. Welt kopieren kann eine Welt auf einem Laufwerk oder Netzwerkshare speichern, das dem Dienst freigegeben ist (ein freigegebenes Volume), und Welt importieren holt sie von dort zurück. Der Spielport leitet jetzt neben TCP auch UDP weiter, sodass Spieler ihre Positionen wie vom Spiel vorgesehen über UDP senden. Erfordert StartOS 0.4.3.',
    pl_PL:
      'Zbudowano z start-sdk 5. Kopiuj świat może zapisać świat na dysku lub udziale sieciowym udostępnionym usłudze (wolumin współdzielony), a Importuj świat może go stamtąd przywrócić. Port gry przekazuje teraz UDP oprócz TCP, więc gracze wysyłają swoje pozycje przez UDP, tak jak przewiduje gra. Wymaga StartOS 0.4.3.',
    fr_FR:
      "Construit avec start-sdk 5. Copier un monde peut enregistrer un monde sur un disque ou un partage réseau accordé au service (un volume partagé), et Importer un monde peut l'y reprendre. Le port du jeu transmet maintenant l'UDP en plus du TCP : les joueurs envoient leurs positions en UDP, comme le jeu le prévoit. Nécessite StartOS 0.4.3.",
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
