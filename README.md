# Meine Rechnungen

Eine Handy-App (PWA) zum Sammeln von Kassenbons und Rechnungen: fotografieren, Felder automatisch auslesen lassen, durchsuchen, Ausgaben auswerten und als PDF teilen.

- **Läuft auf iPhone und Android** im Browser und lässt sich wie eine App auf den Home-Bildschirm legen
- **Funktioniert offline**, nachdem sie einmal geöffnet wurde
- **Daten bleiben auf dem Gerät** (IndexedDB), es gibt keinen Server und kein Konto
- **Texterkennung direkt am Handy** (Tesseract, Deutsch), ohne dass Fotos hochgeladen werden
- **Sicherung** als JSON-Datei, zum Übertragen auf ein neues Gerät

## Starten (lokal)

Kein Build-Schritt nötig. Ein beliebiger statischer Webserver reicht:

```bash
python3 -m http.server 8000
# dann http://localhost:8000 öffnen
```

## Veröffentlichen

Die App braucht **HTTPS**, damit Kamera, Offline-Modus und Installation funktionieren. Einfachste Möglichkeit ist GitHub Pages: Repository-Einstellungen → Pages → Branch `main`, Ordner `/ (root)`.

Danach am Handy die Adresse öffnen und:
- **iPhone (Safari):** Teilen → „Zum Home-Bildschirm“
- **Android (Chrome):** ⋮ → „App installieren“

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html`, `style.css` | Oberfläche |
| `app.js` | App-Logik (Liste, Formular, Statistik, Export, Sicherung) |
| `db.js` | Lokaler Speicher (IndexedDB) |
| `ocr.js` | Texterkennung und Auslesen von Geschäft, Artikeln, Betrag und Datum |
| `sw.js` | Service Worker für den Offline-Betrieb |
| `vendor/` | jsPDF und Tesseract.js (lokal, keine externen Abrufe) |

**Bei Änderungen** die Versionsnummer in `sw.js` (`CACHE`) und `app.js` (`APP_VERSION`) erhöhen, damit installierte Apps das Update laden.

## Lizenzen

jsPDF (MIT), Tesseract.js (Apache 2.0), Schrift Overpass (SIL OFL). Siehe `vendor/` und `fonts/`.
