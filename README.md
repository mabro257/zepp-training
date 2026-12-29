# Gesundheit – Zepp-Daten auf Netlify

Holt täglich deine Workouts aus der **inoffiziellen** Zepp/Huami-Cloud-API, speichert sie in Netlify Blobs und zeigt ein Dashboard für Laufen, Laufband, Rad draußen und Indoor-Cycling.

## Aufbau

| Teil | Datei | Aufgabe |
|---|---|---|
| Täglicher Sync | `netlify/functions/sync-scheduled.mjs` | täglich 8 und 10 Uhr deutscher Zeit (Cron 6–9 Uhr UTC, andere Stunden enden sofort): Workouts, Pulsverläufe, Schlaf, Ruhepuls, Schritte, Tagespuls, HRV, Hauttemperatur, Stress, SpO2, PAI |
| Manueller Sync | `netlify/functions/sync-now.mjs` | `/api/sync?key=<SYNC_KEY>`, wird vom Sync-Button in Etappen aufgerufen |
| Training-API | `netlify/functions/data.mjs` | `/api/data`: Einheiten und Sync-Status, nur mit Header `x-key: <SYNC_KEY>` |
| Gesundheits-API | `netlify/functions/health.mjs` | `/api/health`: Tageswerte, Tagespuls-Aggregate, Vitalwerte, nur mit Header `x-key: <SYNC_KEY>` |
| Schlüsselprüfung | `lib/auth.mjs` | Prüft `x-key` gegen `SYNC_KEY`; Antworten mit `cache-control: private, no-store` |
| Diagnose | `netlify/functions/debug-health.mjs` | `/api/debug-health?key=<SYNC_KEY>`: welche Gesundheitsdaten die Zepp-Cloud liefert (nur Anzahlen und Feldnamen). `debug-days.mjs`: Datenprüfung in den Einstellungen, je Tag nur vorhanden/fehlt |
| Zepp-Client | `lib/zepp.mjs` | API-Aufrufe und Parser |
| App | `public/index.html` + `public/js/` | `core.js` (Helfer, Statistik), `training.js`, `health.js`, `app.js` (Navigation, Sync) |

Gespeichert wird in Netlify Blobs: `workouts`, `days` (Schlaf inkl. Phasen und Uhrzeiten, Ruhepuls, Schritte), `hrday` (Tagespuls als Stundenmittel und Minuten je 10-bpm-Band, keine Minutenwerte), `vitals` (HRV, Hauttemperatur, Readiness, Stress, SpO2, PAI), `meta`.

## Einrichtung

1. Repo auf GitHub pushen, in Netlify „Add new site → Import from Git“.
2. **Environment Variables** (Site configuration → Environment variables):

   | Variable | Pflicht | Wert |
   |---|---|---|
   | `ZEPP_APP_TOKEN` | ja | Cookie `apptoken` (siehe unten) |
   | `SYNC_KEY` | ja | beliebiger langer Zufallsstring, schützt `/api/sync` |
   | `ZEPP_USER_ID` | nein | wird beim ersten Sync automatisch ermittelt |
   | `ZEPP_API_HOST` | nein | Standard `https://api-mifit.huami.com` |

3. Deploy auslösen.
4. Erstimport: `https://<deine-site>.netlify.app/api/sync?key=<SYNC_KEY>` aufrufen. Pro Aufruf werden die Workout-Liste komplett und die Pulsverläufe für ca. 20 Sekunden geladen. So oft wiederholen, bis `detailsPending` = 0 ist. Danach reicht der tägliche Sync.

### apptoken holen

1. https://user.huami.com/privacy2/index.html öffnen und mit dem Zepp-Account einloggen.
2. DevTools → Application → Cookies → Wert von `apptoken` kopieren.

Das Token läuft nach einiger Zeit ab. Das Dashboard zeigt dann einen Hinweis. Neues Token eintragen, neu deployen (Env-Änderungen greifen erst nach Deploy), `/api/sync?key=…` aufrufen.

## Laden und Zwischenspeicher

- `/api/data` liefert die Einheiten ohne Puls-, Tempo- und Steigungsverläufe. Was die Auswertungen daraus brauchen (Entkopplung, Bestleistungen, Pace bei Puls, steigungsbereinigtes Tempo, Maximalpuls), rechnet `lib/derive.mjs` vor und schickt es als `drv` mit. Gleiche Logik wie in `public/js/training.js`: wer dort rechnet, muss beide Stellen ändern. Die Verläufe einer Einheit holt die Detailansicht über `/api/workout?id=`.
- `/api/data` und `/api/health` geben einen Stand (`version`, aus den ETags der Blobs) mit. Schickt die App ihn im Header `x-have` zurück und hat sich nichts geändert, kommt nur `{ unchanged: true }`. Daten und Stand kommen aus demselben Lesevorgang. Alle Zugriffe laufen über `lib/store.mjs` (sofort konsistentes Lesen), weil Netlify Blobs sonst bis zu 60 s nach dem Sync alte Werte liefert.
- Die App speichert den letzten Stand und geladene Verläufe im Browser (IndexedDB `zepp`), zeigt ihn beim Öffnen sofort und gleicht im Hintergrund ab, auch beim Zurückkehren in die App. „Schlüssel löschen“ in den Einstellungen leert diesen Speicher.

## Reiter

- **Heute:** ein Tagesurteil (Erholung zuerst / Locker bleiben / Normal erholt / Gut erholt) aus Ruhepuls, HRV, Schlaf gegen Bedarf, Hauttemperatur und Trainingsbelastung; Infekt-Warnung mit „Wie fühlst du dich?“; Tagebuch (abends oben); Trainingsempfehlung; Schlafenszeit für heute Abend; letzte 7 Tage; die 3 wichtigsten Erkenntnisse.
- **Schlaf:** letzte Nacht mit Phasenverlauf, Schlafbedarf und -defizit, Regelmäßigkeit, Dauer, Score, Einschlaf-/Aufwachzeiten, Wochentage, Phasenanteile.
- **Körper:** Ruhepuls, HRV, Hauttemperatur, SpO2, Stress (jeweils nur, wenn die Zepp-Cloud sie liefert), Tagespuls nach Uhrzeit, Schritte, aktive Minuten.
- **Training:** Unterreiter Übersicht (Empfehlung, Leitplanken, Zonen), Einheiten (mit Detailansicht), Fortschritt, Analyse.
- **Erkenntnisse:** alle Zusammenhänge an einem Ort, mit Sprunglinks: Alkohol (inkl. Menge und 2. Nacht), Schlaf, Körper, Training, Infekt-Check.
- **Einstellungen** (Zahnrad oben rechts): Benachrichtigungen, Datenstand inkl. Alkohol-Historie und CSV-Import, Stufe der Infekt-Warnung, Schlüssel.

Der Reiter Erkenntnisse (`public/js/erkenntnisse.js`) zeigt der Reihe nach: Auffälliges mit Tipp, Einflüsse als Balken (Länge = Effektstärke), Alkohol, Entwicklung früher → heute, Infekt-Warnung. Texte, Fallzahlen und Tabellen sind eingeklappt.

Der Reiter Heute (`public/js/heute.js`) zeigt der Reihe nach: Tagesurteil mit Grund, Körpersignale gegen den eigenen Normalbereich, Plan für Training und Abend, Tagebuch, Wochenübersicht, eine Erkenntnis.

Das Tagesurteil gilt in Heute und Training gleich: der schwächere Wert aus Gesundheit und Trainingsbelastung zählt. Wer als krank eingetragen ist (heute, oder gestern ohne neuen Eintrag), bekommt „Erholung zuerst“. Fachbegriffe haben ein „?“ mit Erklärung. Kein Diagramm hat zwei y-Achsen; zusammengehörige Größen stehen in zwei Diagrammen untereinander.

Schlaf und Körper: Pfeile und Kalender oben wählen einen anderen Tag (`#schlaf/JJJJ-MM-TT`, `#koerper/JJJJ-MM-TT`); der Tag erscheint in den Verläufen als gestrichelte Linie. Kacheln springen zum passenden Verlauf weiter unten. Verläufe markieren Krankheitstage (grau, die 3 Tage danach heller) und Alkohol (Dreieck oben; bei Nachtwerten am Morgen danach), mit Erklärung unter dem Diagramm und im Tooltip. SpO₂ zeigt den letzten Messwert der 14 Tage davor; ohne Messung in 90 Tagen nur einen Hinweis. Nach dem Eintrag zeigt das Tagebuch nur noch eine Zeile mit „Ändern“.

Krankheitstage: Ein „Krank“ (Tagesfrage oder „Ich bin krank“) markiert den Tag und die 3 Tage danach. Diese Tage zählen nicht zu den 30-Tage-Basiswerten und nicht zu den Zusammenhängen, damit ein Infekt die Normalwerte nicht verschiebt.

## Gesundheits-Auswertungen

| Auswertung | Kombiniert |
|---|---|
| Schlafbedarf | Median der Nächte vor Wochenendtagen (90 Tage), begrenzt auf 7–9 h |
| Schlafdefizit | letzte 7 Nächte gegen Bedarf, Überschuss zählt zur Hälfte |
| Schlafenszeit | übliche Aufwachzeit an Arbeitstagen − Bedarf − 15 min, bei Defizit 30 min früher |
| Regelmäßige Schlafenszeit | Abweichung der Einschlafzeit × Schlafscore und Ruhepuls |
| Arbeitstag und Wochenende | Schlafmitte und Dauer (sozialer Jetlag) |
| Schlafdefizit und Erholung | Defizit über 3 Nächte × Ruhepuls |
| Später Sport und Schlaf | harte Einheiten ab 19 Uhr gegen vor 17 Uhr × Schlafscore und Tiefschlaf |
| Aktive Tage und Schlaf | Schritte (oberes gegen unteres Viertel) × Schlafscore |
| Stress am Abend | Abendstress × Tiefschlaf und Schlafscore |
| HRV-Trend | 7 Tage gegen 5 Wochen davor |

Alle Vergleiche mit Welch-Test und Fallzahl, „belastbar“ ab |t| ≥ 2.

## Leistungsanalyse Laufen

- **Steigungsbereinigte Pace:** aus Zepps `equivPace`. Wird für Laufökonomie, Entkopplung und Pace bei festem Puls verwendet.
- **Pace bei festem Puls:** je Lauf lineare Regression Tempo ~ Puls (±15 bpm um den Referenzpuls, ab Minute 10). Referenzpulse = Median deiner Ø-Pulse der letzten 90 Tage ±10 bpm.
- **Bestleistungskurve:** schnellste Durchschnittspace über 1 min bis 1 h aus den Tempoverläufen.
- **Critical Speed:** Distanz = CS × Zeit + D′ über die 90-Tage-Bestleistungen von 3 bis 30 min. Aussagekraft hängt davon ab, ob die Bestleistungen harte Belastungen waren (Puls ≥ 84–86 % HRmax). Daraus: Pace-Zonen, Pace-Vorgaben in der Empfehlung, Prognose 5 km / 10 km / Halbmarathon (Riegel, Exponent 1,06).

## Trainingsempfehlung

Die Empfehlung für heute kombiniert:
- **Bereitschaft** (Ruhepuls und Schlaf gegen deinen Basiswert, Form, Belastungssprung)
- **Abstand zur letzten harten Einheit** gegen deine **persönliche Erholungszeit** (aus dem Ruhepuls nach harten Tagen)
- **Harte Einheiten der Woche** (max. 2) und **Wochenziel** (Belastung 8 % über Fitnessniveau, Entlastung bei Belastungssprung, stark negativer Form oder steigendem Ruhepuls)
- **Laufumfang** gegen die 10-%-Grenze und Beinbelastung der letzten 3 Tage → Laufen oder Rad
- **Intensitätsverteilung und Ökonomie-Trend** → Art der Qualitätseinheit (Schwelle, VO₂max, Tempo)
- **Deine typischen Einheitsdauern** der letzten 8 Wochen und **deine Pulszonen in bpm**

Die Pulszonen beziehen sich auf den Maximalpuls. Die Empfehlung ersetzt kein Körpergefühl.

## Pulsparameter (automatisch aus Messwerten)

- **Max. Puls:** höchster plausibler Workout-Maximalpuls der letzten 2 Jahre. Ein Wert zählt nur, wenn ein zweiter Wert höchstens 5 bpm darunter liegt, einzelne Sensor-Ausreißer fallen so raus. Getrennt für Laufen und Rad, sobald je Sportart mindestens 8 Einheiten vorliegen (Rad-HRmax liegt meist 5–10 bpm unter Lauf-HRmax).
- **Ruhepuls:** Median des Nacht-Ruhepulses der Uhr über die 30 Tage vor dem jeweiligen Workout. Die Belastung historischer Einheiten wird also mit dem damaligen Ruhepuls berechnet.
- Einschränkung: Wer nie ans Limit geht, bekommt einen zu niedrigen Max. Puls, Zonen erscheinen dann zu hoch.

## Kombinierte Auswertungen

| Auswertung | Kombiniert | Aussage |
|---|---|---|
| Bereitschaft heute | Ruhepuls und Schlaf vs. eigener 30-Tage-Basiswert, Form, Akut/Chronisch | Empfehlung: hart, normal, locker oder Ruhetag, mit Begründung |
| Erholung nach harten Tagen | Tagesbelastung (oberste 20 %) × Ruhepuls der 1.–3. Folgenacht vs. Ruhetage | Wie lange du zur Erholung brauchst, Mindestabstand harter Einheiten |
| Schlaf nach harten Tagen | Tagesbelastung × Schlafdauer der Folgenacht | Ob Training den Schlaf stört |
| Schlaf / Ruhepuls / Form → Laufökonomie | Zustand am Lauftag × Ökonomie relativ zum eigenen Trend | Welche Faktoren deine Laufleistung messbar senken |
| Anpassung über 6 Wochen | Fitness-Entwicklung × Ruhepuls-Entwicklung | Anpassung, Überlastung, Stress/Infekt oder Detraining |
| Monotonie | Streuung der Tagesbelastung × Ruhepuls | Zu gleichförmige Wochen ohne echte Ruhetage |
| Intensität und Fortschritt | Zonenverteilung × Entwicklung der Laufökonomie | Ob die Intensitätsverteilung Fortschritt bringt |

Jeder Zusammenhang wird mit einem Welch-Test geprüft und als **belastbar** (|t| ≥ 2, ca. 95 %) oder **Tendenz** markiert, inklusive Fallzahl. Unter 4–5 Fällen je Gruppe wird nichts angezeigt.

## Kennzahlen

- **Belastung:** TRIMP nach Banister (Männer-Koeffizient 1,92) mit den oben abgeleiteten Pulsparametern. Mit Pulsverlauf sekundengenau, sonst aus Ø-Puls geschätzt (in der Tabelle mit * markiert).
- **Fitness / Ermüdung / Form:** exponentiell gleitende Mittel der Tagesbelastung über 42 bzw. 7 Tage, Form = Fitness − Ermüdung (Vortag).
- **Akut/Chronisch:** Ø Belastung 7 Tage / Ø 28 Tage. 0,8–1,3 gilt als sicherer Bereich, über 1,5 als Belastungssprung.
- **Zonen:** % des max. Pulses: Z1 < 60, Z2 60–70, Z3 70–80, Z4 80–90, Z5 ≥ 90.
- **Laufökonomie:** Meter pro Minute ÷ Ø-Puls, nur Läufe draußen. „vs. Trend“ = Abweichung vom Median der 10 vorherigen Läufe.
- **Tageszuordnung:** Schlaf und Ruhepuls gehören zum Datum des Aufwachens. Die Nacht nach einem Training am Montag ist also der Dienstag.

## Bekannte Unsicherheiten

- HRV, Hauttemperatur, Stress, SpO2 und PAI kommen aus `/users/{id}/events` auf einem regionalen Host. Der Sync probiert mehrere Hosts und merkt sich den passenden. Findet er keinen, versucht er es wöchentlich neu; `/api/debug-health` zeigt, was ankommt.

- Die API ist undokumentiert und kann sich jederzeit ändern.
- Paginierung der Workout-Liste, das Format des Pulsverlaufs und die Felder der Tageswerte (`slp.rhr`, Schlafphasen) (`heart_rate` in `run/detail.json`) sind aus Community-Projekten abgeleitet. Liefert der Parser Unplausibles, bleibt `hrBins` leer und die Belastung wird aus dem Ø-Puls geschätzt.
- Sporttyp-Codes: 1 Laufen, 8/11 Laufband, 9 Rad draußen, 10 Indoor-Cycling. Andere landen unter „Sonstiges“. Weitere Codes in `SPORTS` in `public/index.html` ergänzen.

## Sync-Button

Oben rechts in der App. Der Button ruft `/api/sync` so oft auf, bis alle Detaildaten geladen sind (je Aufruf ca. 7,5 Sekunden Budget), und lädt danach die Daten neu.

## Alkohol und Erholung

Die CSV ist nur für die Vergangenheit da: einmal importiert, bleibt sie im Blob `alcohol` gespeichert, neue Tage kommen aus dem Tagebuch. Ein erneuter Import ist nur nötig, wenn ältere Tage fehlen; die Einstellungen zeigen, wie viele CSV-Tage gespeichert sind und welchen Zeitraum sie abdecken. Import unter **Einstellungen → Daten** (`CSV importieren`). Erwartet werden die Spalten `Date` (JJJJ-MM-TT) und `Value`: `NO` = an dem Kalendertag Alkohol (egal wie viel), `YES…` = kein Alkohol. `Notes` wird ignoriert und nicht übertragen.

Die App parst die Datei im Browser und schickt nur Datum und ja/nein an `/api/alcohol` (POST, Header `x-key`). Gespeichert im Blob `alcohol`, bereits vorhandene Tage werden überschrieben, andere bleiben erhalten.

Ausgewertet wird jeweils die Nacht danach: Ruhepuls und HRV als Abweichung vom 30-Tage-Basiswert, Schlafscore, Tiefschlaf, Hauttemperatur. Der Wochenend-Effekt wird herausgerechnet (Mittelwert je Nachtart vor Arbeitstag bzw. vor freiem Tag abgezogen), dann Welch-Test, belastbar ab |t| ≥ 2 und einer Mindestgröße (0,5 bpm, 1 ms, 1 Punkt, 3 min, 0,05 °C), mindestens 5 Fälle je Gruppe. Krankheitstage zählen nicht.

2. Nacht: die Nacht danach, nur wenn am Folgetag kein Alkohol. Nach Menge: 1. Nacht je Tagebuch-Antwort (Kaum, ca. 1,5 l Bier, Noch mehr) gegen Tage ohne Alkohol, ab 5 Tagen je Stufe; die CSV hat keine Menge.

## Tagebuch und Erinnerung

Im Reiter **Heute** fragt die App „Hast du heute Alkohol getrunken?“ mit Nein, Kaum, ca. 1,5 l Bier, Noch mehr (gespeichert als 0–3 im Blob `diary` über `/api/diary`). Für die Auswertung zählt jede Menge über 0 als Tag mit Alkohol. Bei gleichem Datum gilt das Tagebuch vor der CSV. Bis 21 Uhr steht die Frage nur als kleine Zeile da, ab 21 Uhr groß mit allen Antworten. Bis 5 Uhr früh fragt die App nach gestern, falls offen; „Gestern nachtragen“ geht immer.

Erinnerung: Web Push um 21 Uhr deutscher Zeit, nur wenn für heute noch nichts eingetragen ist (`netlify/functions/diary-reminder.mjs`, Cron 19 und 20 Uhr UTC, gesendet wird nur, wenn es in Berlin gerade 21 Uhr ist). Einschalten pro Gerät unter Einstellungen (Zahnrad).

Wochenrückblick: sonntags 19 Uhr deutscher Zeit (`netlify/functions/weekly-summary.mjs`, Cron 17 und 18 Uhr UTC, Text aus `lib/weekly.mjs`): Schlaf Ø gegen Vorwoche, Ruhepuls Ø, Einheiten und Dauer, Alkohol-Tage, Krankheitstage. Öffnet den Reiter Erkenntnisse. Sofort senden: Einstellungen → „Wochenrückblick jetzt senden“ (`POST /api/push {weekly:true}`). Auf dem iPhone geht Push nur, wenn die App über Teilen → „Zum Home-Bildschirm“ installiert und von dort geöffnet wurde.

Infekt-Signal: Nach jedem Sync prüft `lib/infection.mjs` dieselbe Regel wie die App (mindestens zwei von Ruhepuls ≥ +3 bpm bzw. 1,5 × Schwankung über Basis, Hauttemperatur ≥ +0,3 °C, HRV ≤ Basis − 1,5 × Schwankung). Trifft sie zu, geht eine Push-Nachricht an alle Abos, höchstens einmal je Messtag (`meta.infectionNotifiedFor`). Geprüft wird erst ab 10 Uhr, also nach dem zweiten Sync, weil die Nacht vorher unvollständig sein kann. Wer heute oder gestern schon „krank“ eingetragen hat, bekommt keine Warnung.

Persönliche Schwellen: Ab 5 beantworteten Signalen passt sich die Regel an (App und `lib/infection.mjs` gleich). Mindestens die Hälfte Fehlalarme → strenger (Ruhepuls ≥ +4 bpm bzw. 2 × Schwankung, Temperatur ≥ +0,4 °C, HRV ≤ Basis − 2 × Schwankung). Mindestens 2 Krankheitsphasen ohne Signal und nicht weniger als Treffer → empfindlicher (2,5 bpm / 1,25 ×, 0,25 °C, 1,25 ×). Sonst Standard. Die aktive Stufe steht unter Erkenntnisse → Infekt-Check und in den Einstellungen.

Gegencheck: Jedes Signal wird im Blob `signals` gemerkt. Die App fragt am Signaltag „Wie fühlst du dich?“ (Fit, Angeschlagen, Krank) und 2–5 Tage danach „Bist du krank geworden?“; zwei Tage nach dem Signal kommt dazu eine Push-Nachfrage, falls noch offen. „Ich bin krank“ im Tagebuch-Kasten meldet Krankheit jederzeit. Antworten über `/api/checkin` im Blob `checkins`. Der Reiter Erkenntnisse zeigt unter „Infekt-Check“: Signale, davon krank geworden (Nachfrage Ja oder „krank“ bis 3 Tage danach), Fehlalarme, Krankheitsphasen ohne Signal bis 3 Tage davor.

Benötigte Environment Variables (einmalig, danach neu deployen):

| Variable | Wert |
|---|---|
| `VAPID_PUBLIC_KEY` | öffentlicher VAPID-Schlüssel |
| `VAPID_PRIVATE_KEY` | privater VAPID-Schlüssel |
| `VAPID_SUBJECT` | optional, Standard `https://zepp-training.netlify.app` |

## Zugriffsschutz

Die App fragt beim ersten Öffnen auf einem Gerät den SYNC_KEY ab und speichert ihn nur dort (localStorage). Ohne Schlüssel liefern `/api/data` und `/api/health` 403. Wird SYNC_KEY in Netlify geändert, fragt die App beim nächsten Öffnen neu.

## Lokal testen

`public/index.html?demo` zeigt das Dashboard mit Beispieldaten. Mit Backend: `npm i && npx netlify dev`.
