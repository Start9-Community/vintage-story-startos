import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

// `<game version>:<package revision>`. Bump the revision for a package-only
// change; reset it to 0 when the game version changes (see UPDATING.md).
export const current = VersionInfo.of({
  version: '1.22.7:5',
  releaseNotes: {
    en_US:
      'New action Schedule World Copies: regularly saves a copy of the world being played to a shared volume, in vintage-story/scheduled, and keeps the most recent ones. Off by default. A Scheduled Copies health check shows each result; a failed copy never stops the game.',
    es_ES:
      'Nueva acción Programar copias del mundo: guarda con regularidad una copia del mundo en juego en un volumen compartido, en vintage-story/scheduled, y conserva las más recientes. Desactivada por defecto. La comprobación Copias programadas muestra cada resultado; una copia fallida nunca detiene el juego.',
    de_DE:
      'Neue Aktion Weltkopien planen: speichert regelmäßig eine Kopie der gespielten Welt auf einem freigegebenen Volume, in vintage-story/scheduled, und behält die neuesten. Standardmäßig aus. Die Statusprüfung Geplante Kopien zeigt jedes Ergebnis; eine fehlgeschlagene Kopie hält das Spiel nie an.',
    pl_PL:
      'Nowa akcja Planuj kopie świata: regularnie zapisuje kopię granego świata na woluminie współdzielonym, w vintage-story/scheduled, i zachowuje najnowsze. Domyślnie wyłączona. Kontrola Zaplanowane kopie pokazuje każdy wynik; nieudana kopia nigdy nie zatrzymuje gry.',
    fr_FR:
      "Nouvelle action Programmer des copies du monde : enregistre régulièrement une copie du monde en cours sur un volume partagé, dans vintage-story/scheduled, et garde les plus récentes. Désactivée par défaut. Le contrôle Copies programmées affiche chaque résultat ; une copie ratée n'arrête jamais le jeu.",
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
