# Unsere Küche

Wochenplan (Termine + Essen), geteilte Einkaufsliste mit Preisschätzung und wöchentliche Angebote.
Statische Web-App auf GitHub Pages, Daten in Firebase Firestore (Projekt `planer-5a4fa`).

## Einmalige Einrichtung in Firebase
1. **Authentication → Sign-in method:** E-Mail/Passwort aktiv.
2. **Authentication → Users:** zwei Nutzer anlegen (ihr beide).
3. **Authentication → Settings → User actions:** „Enable create (sign-up)“ **ausschalten**.
4. **Authentication → Settings → Authorized domains:** `<github-name>.github.io` hinzufügen.
5. **Firestore → Regeln:** Inhalt von `firestore.rules` einfügen und veröffentlichen.

## Angebotssuche (GitHub Action)
1. Firebase → Projekteinstellungen → Dienstkonten → „Neuen privaten Schlüssel generieren“ (JSON-Datei).
2. GitHub-Repo → Settings → Secrets and variables → Actions → New secret
   Name `FIREBASE_SERVICE_ACCOUNT`, Inhalt = kompletter Inhalt der JSON-Datei. Datei danach löschen.
3. Actions → „Angebote suchen“ → „Run workflow“ zum Testen. Danach läuft sie jeden Montag.

Schlägt die Suche fehl (z. B. weil kaufDA die Seite umgebaut hat), schickt GitHub eine E-Mail.
Die Einkaufsliste funktioniert davon unabhängig weiter.

## Aufs iPhone
Seite in Safari öffnen → Teilen → „Zum Home-Bildschirm“.
