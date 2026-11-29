import { readFile, writeFile } from 'node:fs/promises'
import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'
import { sdk } from '../sdk'

// `<game version>:<package revision>`. Bump the revision for a package-only
// change; reset it to 0 when the game version changes (see UPDATING.md).
//
// When this file is next bumped, move this version (and its `up`) into a file
// of its own, e.g. versions/v1.22.7_3.ts, and list it in versions/index.ts:
// its migration converts data written by 1.22.7:2 and earlier, and must keep
// running for anyone still updating from those versions.
export const current = VersionInfo.of({
  version: '1.22.7:3',
  releaseNotes: {
    en_US:
      'Several worlds: New World, Switch World, Back Up World (copy on the server or download), Import World (upload a backup or a singleplayer world) and Delete World. Game rules can now also be exported and imported as a .json file. Your current world becomes the first world in the list, unchanged. The game server is no longer inside the package: it is downloaded from vintagestory.at when the service starts, in the release this package was tested with (another release can be chosen in Configure Server). The first start after this update downloads it (about 50 MB).',
    es_ES:
      'Varios mundos: Nuevo mundo, Cambiar de mundo, Copia de seguridad del mundo (copia en el servidor o descarga), Importar mundo (subir una copia o un mundo de un jugador) y Eliminar mundo. Las reglas del juego también se pueden exportar e importar como archivo .json. Tu mundo actual pasa a ser el primero de la lista, sin cambios. El servidor del juego ya no está dentro del paquete: se descarga de vintagestory.at al iniciar el servicio, en la versión con la que se probó este paquete (se puede elegir otra en Configurar servidor). El primer inicio tras esta actualización lo descarga (unos 50 MB).',
    de_DE:
      'Mehrere Welten: Neue Welt, Welt wechseln, Welt sichern (Kopie auf dem Server oder Download), Welt importieren (eine Sicherung oder eine Einzelspielerwelt hochladen) und Welt löschen. Spielregeln lassen sich jetzt auch als .json-Datei exportieren und importieren. Deine aktuelle Welt wird unverändert die erste Welt der Liste. Der Spielserver ist nicht mehr im Paket enthalten: Er wird beim Start des Dienstes von vintagestory.at heruntergeladen, in der Version, mit der dieses Paket getestet wurde (eine andere lässt sich in Server konfigurieren wählen). Der erste Start nach diesem Update lädt ihn herunter (etwa 50 MB).',
    pl_PL:
      'Wiele światów: Nowy świat, Zmień świat, Kopia zapasowa świata (kopia na serwerze lub pobranie), Importuj świat (wgraj kopię lub świat jednoosobowy) i Usuń świat. Zasady gry można teraz także eksportować i importować jako plik .json. Twój obecny świat staje się pierwszym na liście, bez zmian. Serwer gry nie jest już częścią pakietu: jest pobierany z vintagestory.at przy uruchomieniu usługi, w wersji, z którą ten pakiet był testowany (inną można wybrać w Skonfiguruj serwer). Pierwsze uruchomienie po tej aktualizacji go pobiera (około 50 MB).',
    fr_FR:
      "Plusieurs mondes : Nouveau monde, Changer de monde, Sauvegarder un monde (copie sur le serveur ou téléchargement), Importer un monde (envoyer une sauvegarde ou un monde solo) et Supprimer un monde. Les règles du jeu s'exportent et s'importent aussi en fichier .json. Votre monde actuel devient le premier de la liste, sans changement. Le serveur de jeu n'est plus dans le paquet : il est téléchargé depuis vintagestory.at au démarrage du service, dans la version avec laquelle ce paquet a été testé (une autre se choisit dans Configurer le serveur). Le premier démarrage après cette mise à jour le télécharge (environ 50 Mo).",
  },
  migrations: {
    /**
     * Up to 1.22.7:2 the package managed ONE world: its name and seed were in
     * store.json `server.worldName` / `server.seed`, its play style and rules
     * in a top-level `game`, and its file was always Saves/default.vcdbs.
     * Move them into `worlds.default` and make it the active world. The world
     * file itself is not touched.
     *
     * Works on the raw JSON (the old keys are not in the new schema) and only
     * when an old key is still there, so running it twice changes nothing.
     */
    up: async () => {
      const path = sdk.volumes.main.subpath('start9/store.json')
      const raw = await readFile(path, 'utf-8')
        .then((text) => JSON.parse(text) as Record<string, unknown>)
        .catch(() => null)
      if (!raw) return
      const server = (raw.server ?? {}) as Record<string, unknown>
      const legacy = 'game' in raw || 'worldName' in server || 'seed' in server
      if (!legacy) return

      const { worldName, seed, ...serverRest } = server
      const { game, ...rest } = raw
      const migrated = {
        ...rest,
        server: serverRest,
        activeWorld: 'default',
        worlds: {
          ...((raw.worlds as Record<string, unknown> | undefined) ?? {}),
          default: {
            name: typeof worldName === 'string' ? worldName : 'A new world',
            seed: typeof seed === 'string' ? seed : null,
            game: game ?? { playStyle: 'surviveandbuild', rules: {} },
            rulesKnown: true,
          },
        },
      }
      await writeFile(path, JSON.stringify(migrated, null, 2))
    },
    down: IMPOSSIBLE,
  },
})
