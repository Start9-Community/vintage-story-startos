import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

// `<game version>:<package revision>`. Bump the revision for a package-only
// change; reset it to 0 when the game version changes (see UPDATING.md).
export const current = VersionInfo.of({
  version: '1.22.8:0',
  releaseNotes: {
    en_US:
      "Installs Vintage Story 1.22.8 by default: Anego Studios rates the vulnerability it fixes as high severity, so update both the server and every player's game, which must be 1.22.8 to join. A server set to a specific release in Configure Server keeps that release. The .NET runtime is updated to 10.0.16.",
    es_ES:
      'Instala Vintage Story 1.22.8 por defecto: Anego Studios califica de gravedad alta la vulnerabilidad que corrige, así que actualiza el servidor y el juego de cada jugador, que debe ser 1.22.8 para entrar. Un servidor configurado con una versión concreta en Configurar servidor conserva esa versión. El entorno .NET se actualiza a 10.0.16.',
    de_DE:
      'Installiert standardmäßig Vintage Story 1.22.8: Anego Studios stuft die behobene Sicherheitslücke als schwerwiegend ein. Aktualisiere daher den Server und das Spiel jedes Spielers, das zum Beitreten 1.22.8 sein muss. Ein Server, der unter Server konfigurieren auf eine bestimmte Version festgelegt ist, behält diese Version. Die .NET-Laufzeit wird auf 10.0.16 aktualisiert.',
    pl_PL:
      'Domyślnie instaluje Vintage Story 1.22.8: Anego Studios ocenia naprawioną lukę jako poważną, więc zaktualizuj serwer i grę każdego gracza, która do dołączenia musi być w wersji 1.22.8. Serwer ustawiony na konkretną wersję w Skonfiguruj serwer zachowuje tę wersję. Środowisko .NET zaktualizowano do 10.0.16.',
    fr_FR:
      "Installe Vintage Story 1.22.8 par défaut : Anego Studios juge grave la faille qu'elle corrige, donc mettez à jour le serveur et le jeu de chaque joueur, qui doit être en 1.22.8 pour se connecter. Un serveur réglé sur une version précise dans Configurer le serveur garde cette version. Le runtime .NET passe en 10.0.16.",
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
