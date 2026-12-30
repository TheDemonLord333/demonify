# Teilbare Links, Universal Links (iOS) und App Links (Android)

## Linkformat

Jeder Inhalt hat einen stabilen HTTPS-Link mit seiner Datenbank-ID:

| Inhalt | Link |
|---|---|
| Song | `https://demonify.thedemonlord333.me/track/{id}` |
| Album, EP, Single (Veröffentlichung) | `https://demonify.thedemonlord333.me/album/{id}` |
| Playlist | `https://demonify.thedemonlord333.me/playlist/{id}` |
| Künstler | `https://demonify.thedemonlord333.me/artist/{id}` |

„Teilen“ gibt es in App (Song-Menü, Album, Künstler, Playlist-Menü → Link kopieren oder Systemdialog) und Web
(Schaltfläche „Teilen“ bzw. Song-Menü „Link teilen“ – auf Handys der Systemdialog, sonst Kopieren).

Zugang bleibt privat: Ohne Anmeldung zeigt die Webversion an derselben Adresse das Login; danach erscheint
direkt der Inhalt. In der App wird das Ziel über Startbildschirm, Anmeldung und Ersteinrichtung mitgenommen.
Gelöschte oder unbekannte Inhalte zeigen „nicht gefunden“.

**Playlists:** standardmäßig privat (auch alle bestehenden). Der Besitzer schaltet „Öffentlich“ in App
(Playlist-Menü) oder Web (Playlistseite) um. Öffentlich = jede angemeldete Person mit dem Link kann sie ansehen und
abspielen, aber nicht ändern. Privat = für andere „nicht gefunden“, auch mit Link. Der Server prüft das bei jedem
Abruf; eine Änderung wirkt sofort, auch für bereits geteilte Links.

## Wie der Link die App öffnet

| Situation | Ergebnis |
|---|---|
| iPhone/Android, App installiert, Domain verifiziert | Betriebssystem öffnet die App direkt am Inhalt (Kaltstart und laufende App) |
| App nicht installiert, Verifizierung fehlt oder das System entscheidet für den Browser | dieselbe URL öffnet die Webversion am Inhalt |
| Windows/Mac/Linux | Webversion. Für eine spätere Desktop-App: Einstellungen → „In Demonify öffnen“ anzeigen (Link `demonify://album/{id}` usw.) – nur sinnvoll, wenn eine Desktop-App dieses Schema registriert. |

Hinweise: Universal Links öffnen die App nicht, wenn der Link in Safari direkt in die Adresszeile getippt wird oder
der Nutzer zuvor „im Browser öffnen“ gewählt hat (iOS merkt sich das; langes Drücken → „In Demonify öffnen“).

## Server (bereits im Code)

- `GET /.well-known/apple-app-site-association` und `GET /.well-known/assetlinks.json` liefert das Backend als JSON;
  Nginx leitet genau diese beiden Pfade weiter (keine Weiterleitung, HTTPS). Werte aus `.env`:
  - `APPLE_APP_IDS` – Standard `LWL7HM459L.me.thedemonlord333.demonify` (Team-ID aus dem Xcode-Projekt + Bundle-ID)
  - `ANDROID_PACKAGE` – Standard `me.thedemonlord333.demonify`
  - `ANDROID_CERT_SHA256` – **muss gesetzt werden** (ohne Wert liefert `assetlinks.json` eine leere Liste → Links öffnen den Browser)
- Universal-Link-Pfade: `/track/*`, `/album/*`, `/playlist/*`, `/artist/*`; `/api/*` und `/admin/*` sind ausgeschlossen.

## Extern bereitzustellende Werte

### Android: SHA-256-Fingerabdruck des Signaturschlüssels

Für die selbst signierte APK (Upload-Keystore aus [android-ios-build.md](android-ios-build.md)), unter Windows z. B.:

```bash
keytool -list -v -keystore C:\Users\<NAME>\demonify-upload.jks -alias demonify
```

Den Wert hinter `SHA256:` (Form `AA:BB:…`) in `/srv/nodeapps/demonify/shared/.env` eintragen:

```
ANDROID_CERT_SHA256=AA:BB:CC:…
```

Wird die App später über Google Play mit „Play App Signing“ verteilt, zusätzlich den Fingerabdruck aus der Play
Console (*Einrichtung → App-Signatur*) kommagetrennt ergänzen. Danach `sudo systemctl restart demonify`.

Prüfen auf dem Gerät (USB-Debugging):

```bash
adb shell pm verify-app-links --re-verify me.thedemonlord333.demonify
```

```bash
adb shell pm get-app-links me.thedemonlord333.demonify
```

Erwartet: `demonify.thedemonlord333.me: verified`. Android prüft beim Installieren; nach einer Änderung der
`.env` die App neu installieren oder den ersten Befehl ausführen.

### iOS: Associated Domains

- Team-ID `LWL7HM459L`, Bundle-ID `me.thedemonlord333.demonify` (aus dem Projekt).
- Apple Developer → *Identifiers* → App-ID → Capability **Associated Domains** aktivieren
  (bei automatischer Signierung erledigt Xcode das). Für Ad-Hoc-Verteilung das Provisioning-Profil danach neu erzeugen
  und herunterladen.
- Apple lädt die Datei über sein CDN; prüfen:

```bash
curl -s https://app-site-association.cdn-apple.com/a/v1/demonify.thedemonlord333.me
```

  Das CDN aktualisiert sich verzögert (bis zu ~24 h). Direkt am Server:

```bash
curl -s https://demonify.thedemonlord333.me/.well-known/apple-app-site-association
```

## Cloudflare

Empfehlung bleibt „DNS only“. Bei aktivem Proxy dürfen die beiden `/.well-known/…`-Dateien weder umgeleitet noch
durch „Bot Fight Mode“/Challenges blockiert werden (Apple und Google rufen sie automatisiert ab).
