# Architektur

```
App (Flutter)  ─┐                       ┌─ /              Webversion (React, web/dist/index.html)
Webversion      ├─ HTTPS ─ Nginx ───────┼─ /admin/        Verwaltung (React, web/dist/admin/index.html)
Verwaltung (Web)┘                       ├─ /api/          → Fastify 127.0.0.1:1340 ─ PostgreSQL (lokal)
                                        ├─ /.well-known/apple-app-site-association, assetlinks.json → Backend
                                        └─ /_protected/   internal → /srv/music, Cache (nur per X-Accel-Redirect)
```

App und Web greifen ausschließlich über `/api/v1` zu – nie direkt auf Datenbank oder Dateisystem. Konten, Rollen,
Favoriten, Playlists, Künstler und Veröffentlichungen liegen nur auf dem Server; Änderungen sind deshalb sofort in
App und Web sichtbar (die App lädt beim Öffnen der Seite bzw. beim Zurückkehren neu).

## Webversion (`web/src/player`)

Ein Vite-Projekt, zwei Einstiege: `index.html` (Musik-Web, alle Nutzer) und `admin/index.html` (Verwaltung, bisherige
Funktionen unverändert unter `/admin/…`, inkl. Einladungs- und Kontoseiten). Gemeinsam: API-Client, Cookie-Login mit
CSRF, Ersteinrichtung/E-Mail-Hinweis, Upload-Ablauf.

Funktionen wie in der App: Anmeldung (Anmeldename oder E-Mail), Start, Live-Suche (Begriff in der URL), Mediathek
(gleiche Reihenfolge und Filter, Filter in der URL), Künstler, Alben/EPs/Singles, Songs, Playlists (anlegen, umbenennen,
löschen, Songs hinzufügen/entfernen, öffentlich/privat), Lieblingssongs, Warteschlange, Player (Shuffle, Wiederholung,
Autoplay ähnlicher Titel, Lautstärke, Media Session für Medientasten/Sperrbildschirm), Künstlerbereich mit Upload,
Einstellungen (Anzeigename, E-Mail, Passwort, Streaming-Qualität), Teilen. Browser-Zurück, Neuladen und direkte URLs
funktionieren (Nginx liefert für unbekannte Pfade `index.html`).

| Unterschied zur App | Grund |
|---|---|
| Keine Offline-Downloads | Browser-Speicher wäre groß, nicht dauerhaft garantiert und pro Gerät/Browser getrennt; die Downloads der App bleiben der Weg für offline. |
| Kein Equalizer | Die App nutzt den FFmpeg-Filter von libmpv; im Browser wäre Web Audio nötig (nicht umgesetzt). |
| Warteschlange pro Browser | wird lokal gespeichert (wie in der App pro Gerät). |
| Autoplay der ersten Wiedergabe | Browser blockieren Ton ohne Interaktion; nach einem Neuladen startet die Wiedergabe erst nach einem Klick. |
| Sperrbildschirm | über die Media Session API (Chrome/Edge/Safari; je nach Browser unterschiedlich vollständig). |

## Account-Künstler und Künstlerbereich

- `Artist.ownerUserId` (UNIQUE, Fremdschlüssel, `ON DELETE SET NULL`): ein Konto besitzt höchstens einen Künstler.
  Parallele Anlageversuche scheitern am Index (409). Folgen ist unabhängig davon.
- Anlegen nur mit neuem Namen; vorhandene Katalogkünstler werden nie automatisch einem Konto zugeordnet. Admins können
  in der Verwaltung (Künstler → Spalte „Konto“) gezielt zuordnen.
- Upload im Künstlerbereich (`/api/v1/studio/…`): gleicher Ablauf wie in der Verwaltung, aber nur mit eigenen Uploads,
  Albumkünstler = eigener Künstler, erster Hauptkünstler jedes Tracks = eigener Künstler; weitere Mitwirkende nur aus
  dem Katalog. Erweitern nur eigener Veröffentlichungen. Admins behalten `/api/v1/admin/…` katalogweit.
- Löschen des eigenen Künstlers bzw. einer eigenen Veröffentlichung nutzt die vorhandene Löschlogik (Dateien → Papierkorb,
  Kollaborationen bleiben). Danach kann ein neuer Künstler angelegt werden. Wird das Konto gelöscht, bleibt der Künstler im Katalog ohne Eigentümer.
- Rollen: Admins machen Nutzer in Verwaltung (Web/App) zu Admins. Die Rolle wird bei jeder Anfrage aus der Datenbank
  gelesen – eine Änderung wirkt sofort, auch für bestehende Sitzungen; App und Web passen die Navigation beim
  nächsten Laden bzw. beim Zurückkehren in die App an.

## Backend (`backend/src`)

| Bereich | Datei(en) |
|---|---|
| Konfiguration (Umgebungsvariablen, Pflicht-Secrets) | `config.ts` |
| Auth: Argon2id, Access-Token (15 min, HMAC), rotierende Refresh-Tokens mit Wiederverwendungserkennung, Web-Cookies + CSRF | `services/auth.ts`, `plugins/auth.ts`, `routes/auth.ts` |
| Katalog, Suche (pg_trgm), Bibliothek, Playlists | `routes/*.ts` |
| Streaming: signierte, ressourcengebundene URLs (6 h), Range, X-Accel-Redirect | `routes/stream.ts` |
| Bibliotheksscan | `services/scanner.ts`, `services/layout.ts` |
| Uploads (Abschnitte, Prüfung per ffprobe/libvips) + Ablage | `services/uploads.ts`, `services/commit.ts` |
| Hintergrundaufträge (Scan, Transkodierung, Bereinigung) mit Parallelitätsgrenzen | `services/jobs.ts`, `services/transcoder.ts` |
| Verwaltung (nur ADMIN, serverseitig geprüft) | `routes/admin/*` |
| CLI | `cli/index.ts` |

Fehlerformat überall: `{"error":{"code":"…","message":"…","details":…}}`. Unbekannte Routen → JSON-404.
Authentifizierte Antworten: `Cache-Control: no-store`; Medien `private`. CORS nur für ausdrücklich konfigurierte Origins.
Logs enthalten weder Passwörter noch Tokens (Header geschwärzt, Signaturparameter gekürzt).

## Verbindliche Ablage

```
/srv/music/<Künstler>/<Alben|EPs|Singles>/<JJJJ - Titel>/[<NN - Titel>/]audio.<ext>, cover.<ext>
/srv/music/<Künstler>/artist.jpg
```

- Uploads: Album/EP-Tracks immer in Unterordnern; eine Single mit genau einem Track direkt im Veröffentlichungsordner,
  mehrere Single-Tracks in Unterordnern. Mehrere Discs: `D-NN - Titel` (z. B. `2-03 - Titel`); der Scan versteht zusätzlich `Disc 2/`.
- Sampler: Albumkünstler `Various Artists`, Trackordner `NN - Künstler - Titel`.
- Namensgleiche Veröffentlichungen/Tracks: eindeutiger Ordner mit ID-Zusatz `[abcd1234]` (Vergleich ohne Groß-/Kleinschreibung),
  nie Zusammenführung. Dateien werden exklusiv angelegt (`COPYFILE_EXCL` + `link`) und nie überschrieben.
- Dateinamen werden bereinigt (verbotene Zeichen, reservierte Windows-Namen, Länge).
- Datenbank speichert relative Pfade; Originale bleiben unverändert. Transkodierungen, eingebettete Cover und Covervarianten liegen im Cache (`DATA_DIR/cache`).
- Umbenennungen in der Verwaltung ändern nur die Datenbank, nicht die Ordner (kein Verschieben großer Dateien).

## Cover

Veröffentlichung: `cover.*` im Veröffentlichungsordner → eingebettetes Cover des ersten Tracks.
Song: `cover.*` im Trackordner → eingebettetes Cover (nur wenn es sich vom Veröffentlichungscover unterscheidet).
API liefert pro Track `coverImageId` (effektiv: Songcover → Veröffentlichungscover) und `hasOwnCover`; fehlt beides → Demonify-Platzhalter.
Manuell gesetzte Cover/Metadaten sind gesperrt (`coverLocked`/`metaLocked`) und werden vom Scan nicht überschrieben.

## Bibliotheksscan

Idempotent: bekannte Dateien über Pfad + Größe + mtime, verschobene Dateien über Inhalts-Fingerabdruck
(Größe + erste/letzte MiB), fehlerhafte Dateien einzeln als Problem gemeldet, unvollständige Metadaten zur Korrektur markiert.
Gleichzeitige Scans (und Künstler-Löschungen) verhindert ein PostgreSQL-Advisory-Lock.

**Abgleich gelöschter Dateien** (nur nach einem erfolgreichen, nicht abgebrochenen Scan):

- Fehlt eine Datei und wurde ihr Ordner bzw. der nächste vorhandene übergeordnete Ordner vollständig gelesen, gilt sie als
  gelöscht: Der Track verschwindet aus dem Katalog (inkl. Einträgen in Playlists/Favoriten/Verlauf). Ein Album mit
  verbleibenden Tracks bleibt bestehen; eine Veröffentlichung ohne Tracks verschwindet.
- Konnte ein Ordner nicht gelesen werden (Rechte, E/A-Fehler), wird darunter nichts gelöscht – Tracks werden nur
  „nicht verfügbar“ und als Problem gemeldet. Ist das Musikverzeichnis leer, obwohl der Katalog Songs enthält
  (z. B. Datenträger nicht eingehängt), bricht der Scan ab, ohne etwas zu löschen. Nicht lesbares Musikverzeichnis → Abbruch.
- Künstler haben eine Herkunft: `MANUAL` (in der Verwaltung angelegt), `SCAN` (vom Scan erkannt), `LEGACY` (Bestand vor
  dieser Unterscheidung). Nach dem Scan werden `SCAN`-Künstler entfernt, die weder Albumkünstler einer Veröffentlichung
  noch Haupt-/Gastkünstler eines Tracks sind (über alle Ordner). `MANUAL` und `LEGACY` bleiben immer.
  Altbestand einstufen: Verwaltung → Künstler → Spalte „Herkunft“ oder `demonify-cli classify-legacy-artists [--apply]`.
- Wiederholte Scans desselben Zustands ändern nichts.

**Künstler löschen** (Verwaltung → Künstler → „Löschen“, mit Vorschau):

- Eigene Veröffentlichungen (Albumkünstler) werden aus dem Katalog entfernt. Ihre Audiodateien werden **nicht gelöscht**,
  sondern nach `MUSIC_DIR/.demonify-papierkorb/<Zeit> <Name> [id]/<ursprünglicher Pfad>` verschoben. Der Scan ignoriert
  Ordner mit Punkt → nichts kehrt zurück. Wiederherstellen: Dateien zurückverschieben und scannen. Endgültig löschen:
  den Papierkorb-Ordner auf dem Server entfernen.
- Verschoben werden nur die Audiodateien dieser Tracks (jede gehört genau einem Track). Bilder, Ordner und Dateien anderer
  Veröffentlichungen bleiben unangetastet. Schlägt ein Verschieben fehl, wird alles zurückgerollt.
- Fremde/gemeinsame Veröffentlichungen bleiben verfügbar; nur die Mitwirkung wird entfernt. Verliert ein Track dadurch
  alle Hauptkünstler, wird der Albumkünstler Hauptkünstler. Unveränderte Dateien werden beim Scan nicht neu eingelesen,
  der gelöschte Künstler kehrt also nicht zurück (erst wenn eine Datei mit seinem Namen neu hinzukommt oder geändert wird).

## App (`demonify/lib`)

```
core/      Konfiguration, Theme/Design-Tokens, API-Client (Timeouts, Token-Erneuerung), sicherer Speicher, Widgets
features/  auth, home, search, library, catalog, playlists, player (+equalizer), downloads, settings, admin, shell
l10n/      zentrale Texte (app_de.arb)
```

Zustand: Riverpod 3. Darstellung, Zustand, Datenzugriff, Downloads und Audio sind getrennt.
Lokale Download-Daten (`features/downloads/download_models.dart`) sind bewusst vom Servermodell getrennt.

### Audio

- **Engine: media_kit (libmpv + FFmpeg)** – eine Engine für Android, iOS und später Windows. Spielt alle Bibliotheksformate
  (MP3, FLAC, AAC/M4A, Ogg/Opus, WAV) auch auf iOS, unterstützt HTTP-Range-Seeking.
- **audio_service:** Hintergrundwiedergabe, Benachrichtigung, Sperrbildschirm/Control Center, Bluetooth-/Headset-Tasten.
- **audio_session:** Audiofokus, Anrufe/Unterbrechungen (Pause + Fortsetzen), Ducking, Kopfhörer abgezogen → Pause.
- Quellenwahl: lokaler Download hat immer Vorrang (auch ohne Netz), sonst kurzlebige signierte Streaming-URL.
- Warteschlange, Position, Shuffle und Wiederholung werden pro Benutzer gespeichert und beim Start ohne automatisches Abspielen wiederhergestellt.

### Equalizer (Einstellungen → Klang)

Geprüft wurden: just_audio (Equalizer nur Android, kein iOS), native Lösungen (Android `DynamicsProcessing`/`Equalizer`
am Audio-Session-ID, iOS `AVAudioUnitEQ`/`MTAudioProcessingTap` – würde einen eigenen nativen Player pro Plattform erfordern)
und media_kit. Entscheidung: **FFmpeg-Filter `equalizer` in libmpv**. Die media_kit-Audiobuilds für Android
(`libmpv-android-audio-build` v1.1.8) und iOS (`libmpv-darwin-build` v0.6.0) wurden geprüft: beide enthalten
`--enable-filter=equalizer`. Damit gilt auf beiden Plattformen dieselbe, echte Signalverarbeitung:

- 10 Peaking-Bänder (Bandbreite 1 Oktave): 31, 62, 125, 250, 500 Hz, 1, 2, 4, 8, 16 kHz; −12 … +12 dB.
- Voreinstellungen: Neutral, Bass Boost, Rock, Pop, Elektronisch, Gesang; benutzerdefiniert (automatisch gespeichert); „Zurücksetzen“.
- Headroom: automatische Vorverstärkung = −(stärkste Anhebung) oder manuell −12 … 0 dB (über die mpv-Lautstärke, kubische Skala berücksichtigt).
- Änderungen werden entprellt (60 ms) während der Wiedergabe angewendet; mpv baut dabei die Filterkette neu auf
  (kurze, in der Regel unhörbare Umschaltung).
- Wirkt auf Streaming und Offline-Wiedergabe; Dateien bleiben unverändert. Gespeichert pro Benutzer und Gerät.
- Bluetooth/AirPlay: Der Klang wird im Gerät berechnet und dann übertragen → EQ wirkt. Künftiges Casting (Wiedergabe auf dem Zielgerät) → EQ wirkt nicht; die App weist darauf hin.
- Nimmt die Engine den Filter nicht an, zeigt die App einen Hinweis statt wirkungsloser Regler.

Einschränkung: Die Wirksamkeit auf echten Android-/iOS-Geräten konnte in der Entwicklungsumgebung nicht gehört werden
(keine Geräte/SDKs); geprüft wurden Filtersyntax (FFmpeg), Build-Konfiguration der Bibliotheken und die App-Logik per Tests.

## Konten, E-Mail, Passwort vergessen

Siehe [konten-email.md](konten-email.md).

## Bibliothek (App)

Öffnet ohne Filter, Reihenfolge: 1. Dev-Künstler (von Admins gekennzeichnet, `Artist.isDevArtist`, bei allen Nutzern),
2. eigener Account-Künstler, 3. Lieblingssongs, 4. Downloads (nur App), 5. alle weiteren Einträge (eigene Playlists,
gespeicherte Veröffentlichungen, gefolgte Künstler; sortierbar nach „Zuletzt“ oder Name). Jeder Künstler erscheint nur
einmal, in der höchsten zutreffenden Kategorie. Filter: „Künstler“ zeigt 1., 2. und gefolgte Künstler, „Playlists“
zeigt 3., 4. und Playlists, „Alben“ gespeicherte Veröffentlichungen. Die Chips „Playlists“, „Alben“, „Künstler“ filtern dieselbe Liste;
erneutes Antippen oder × hebt den Filter auf. Der gesamte Katalog (alle Künstler/Veröffentlichungen) liegt hinter dem
Symbol oben rechts.

## Autoplay

Endet die Warteschlange regulär (Titelende, Wiederholen aus), lädt die App `GET /tracks/:id/similar`: zufällig gewählte,
verfügbare Titel mit gleichem Genre und gemeinsamem Künstler, dann gleichem Genre, dann gemeinsamem Künstler.
Der gerade beendete Titel ist ausgeschlossen, kürzlich gespielte werden gemieden. Offline: nur heruntergeladene Titel.
Kein Treffer → Wiedergabe endet. „Song wiederholen“/„Wiederholen“ haben Vorrang; Pause, Stopp und Wiedergabefehler
lösen nichts aus. Startet der Nutzer während der Suche etwas anderes, wird das Ergebnis verworfen.

## Sperrbildschirm-Cover

`NowPlayingArt` (App) liefert das effektive Cover (Songcover, sonst Veröffentlichungscover). Lokale Dateien (Cache oder
Offline-Kopie eines Downloads) werden sofort gemeldet; sonst wird authentifiziert geladen. Fehlversuche werden
wiederholt (bis zu 4-mal, alle 8 s). Ein verspätet geladenes Bild wird nur übernommen, wenn noch derselbe Titel läuft.
Spätere Aktualisierungen des Titels behalten das Bild.

## Teilbare Links, Playlist-Sichtbarkeit, Universal/App Links

Siehe [links-und-apps.md](links-und-apps.md).

## Konten löschen

- **Selbst:** App → Einstellungen → „Konto löschen“ (Passwort zur Bestätigung, `DELETE /api/v1/me`).
- **Administratoren:** Verwaltungswebseite → Benutzer → „Löschen“ bzw. App → Verwaltung → Benutzer → Menü → „Konto löschen“ (`DELETE /api/v1/admin/users/:id`).
- Gelöscht werden Konto, Sitzungen, Playlists, Lieblingssongs, gespeicherte Veröffentlichungen, gefolgte Künstler,
  Hörverlauf, Einstellungen, vom Konto erstellte Einladungen und offene Uploads. Die Musikbibliothek bleibt unverändert.
- Das letzte aktive Administratorkonto kann nicht gelöscht werden (`409 LAST_ADMIN`); das eigene Konto löschen
  Administratoren über die App-Einstellungen, nicht über die Benutzerverwaltung.
- Bei der Selbstlöschung entfernt die App zusätzlich Downloads, Warteschlange und Einstellungen dieses Kontos vom Gerät.
  Andere Geräte des Kontos werden beim nächsten Online-Kontakt abgemeldet; dortige Downloads bleiben bis zum Löschen/Deinstallieren.

## Offline-Downloads und Grenzen

Downloads liegen im privaten App-Speicher (`Application Support/users/<Benutzer-ID>/downloads`), getrennt pro Benutzer;
die App liest nur den Ordner des angemeldeten Benutzers. Beim Abmelden kann der Benutzer sie löschen.
Ehrliche Grenze: Wird ein Konto später serverseitig gesperrt oder ein Song entfernt, kann der Server bereits
heruntergeladene Dateien auf einem Gerät **nicht** fernlöschen. Beim nächsten Online-Start schlägt die
Sitzungsprüfung fehl (Abmeldung); die Dateien bleiben aber bis zum Löschen (Abmelden-Dialog, Downloadverwaltung,
App-Deinstallation) im App-Speicher. Ein gerootetes/jailbroken Gerät kann auf diese Dateien zugreifen.
