# Tutor

Ein persönlicher KI-Tutor, der Schritt für Schritt erklärt und dabei an eine Tafel zeichnet.
Läuft komplett im Browser (auch als App auf dem Handy installierbar) und nutzt die kostenlosen
Stufen von **Google Gemini** und, als Reserve, **Groq**.

## Was er kann
- **Thema**: erklärt ein Thema mit Skizzen, Abläufen und Gegenüberstellungen.
- **Prüfung**: geht deine Unterlagen (Fotos, PDF, Text) durch, warnt vor typischen Fallen, Quiz am Ende.
  Dateien bis 2 GB: große PDFs werden über die Gemini-Files-API hochgeladen (dort 48 Stunden gespeichert);
  das Original bleibt auf dem Gerät und wird bei Bedarf automatisch neu hochgeladen.
  Auch Aufnahmen (z. B. Vorlesungsmitschnitt als m4a/mp3), Videos (mp4/mov) und Links zu öffentlichen YouTube-Videos
  (einfach ins Feld einfügen). Videos gehen mit geringer Auflösung an Gemini, damit die kostenlose Minutengrenze reicht.
- **Hausaufgabe**: gibt Hinweise statt der fertigen Lösung und wartet auf deine Antwort.
- **Erklären** (Feynman-Methode): Du erklärst das Thema, der Tutor spielt ein Kind, eine Mitschülerin oder einen Prüfer
  und fragt nach. Was stimmt, schreibt er grün an die Tafel, Lücken und Fehler rot. Am Ende gibt es eine Rückmeldung,
  und jede Lücke wird eine Karteikarte. Diktieren hört bei langen Erklärungen weiter zu.
- Jederzeit dazwischenfragen (Text oder Sprache), „Anders erklären“, „Beispiel aus der Praxis“.
- Vorlesen mit natürlichen Stimmen (Kerstin, Thorsten), die direkt auf dem Gerät laufen (Piper, kein Server, kein Limit,
  nach dem ersten Laden offline). Ohne geladene Stimme spricht die Stimme des Geräts. Diktieren über den Browser.
- Notizen und Quiz am Ende, falsche Antworten werden an der Tafel erklärt. Zum Abschluss eine Mindmap als eigene
  Tafelseite (die App ordnet sie selbst an, damit nichts überlappt).
- **Prüfungsplan**: Prüfung mit Datum, Stichworten und Unterlagen (Skript, Altklausuren, Mitschnitte) eintragen. Gemini
  schätzt die wahrscheinlichen Themen, die App verteilt die Sitzungen bis zum Termin: erst lernen, wichtige Themen später
  dem Prüfer erklären, am Tag davor eine Generalprobe. Die Startseite zeigt, was heute dran ist; fertige Lektionen werden
  abgehakt, Verpasstes lässt sich neu verteilen. Ohne Gemini geht es auch nur mit den eigenen Stichworten.
- **Hören**: „Zum Anhören“ erklärt so, dass man nicht auf die Tafel schauen muss. Jede Lektion lässt sich als Audiodatei
  anhören (Kerstin oder Thorsten sprechen sie auf dem Gerät ein, mit Merksätzen und Fragen zum Mitdenken); sie läuft
  auch bei gesperrtem Bildschirm weiter und lässt sich als WAV speichern.
- **Fächer**: Lektionen bekommen ein Fach (schlägt das Modell vor, im Menü änderbar), die Liste lässt sich danach filtern.
- **Karteikarten**: Jede fertige Lektion legt Karten an (Fragen des Modells und die Quizfragen). Ab dem nächsten Morgen
  kommen sie in die tägliche Wiederholung auf der Startseite, geplant mit FSRS (wie in Anki): Nochmal, Schwer, Gut, Leicht,
  höchstens 20 neue Karten pro Tag, ein Lerntag endet um 4 Uhr. Karten einer Lektion lassen sich auch sofort üben.
- Alle Lektionen werden auf dem Gerät gespeichert und lassen sich wieder abspielen.
- Hell als Karopapier, dunkel als Schiefertafel.

## Einrichten
1. Kostenlosen Gemini-Schlüssel holen: <https://aistudio.google.com/apikey>
2. Optional einen Groq-Schlüssel als Reserve: <https://console.groq.com/keys>
3. In der App unter Einstellungen eintragen. Die Schlüssel bleiben im Browser des Geräts.

Hinweis: In der kostenlosen Gemini-Stufe darf Google Eingaben zur Verbesserung seiner Dienste nutzen.
Der Tutor kann sich irren – Wichtiges mit Skript oder Atlas prüfen.

## Aufbau
- `index.html`, `css/app.css` – Oberfläche
- `js/app.js` – Ablauf der Lektionen
- `js/board.js` – Tafel mit Zeichen-Animation (SVG 800 × 600)
- `js/layout.js` – Prüfen und Anordnen der Tafel-Elemente
- `js/prompt.js` – Anweisungen an das Modell
- `js/plan.js` – Prüfungsplan (Verteilung der Sitzungen, Lerntag ab 4 Uhr)
- `js/mindmap.js` – Anordnung der Mindmap · `js/listen.js` – Hörfassung (Text mit Pausen, WAV)
- `js/media.js` – Dateiarten für Gemini und YouTube-Links
- `js/deck.js`, `js/vendor/ts-fsrs.mjs` – Karteikarten und Wiederholungsplan (FSRS über [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) 6.0.1, MIT, Lizenz in `js/vendor/`)
- `js/providers.js` – Gemini/Groq, Modellwahl und automatischer Wechsel bei Tageslimit
- `js/stream.js` – liest die Antwort Stück für Stück
- `sw.js`, `manifest.webmanifest`, `icons/` – installierbare Web-App, offline nutzbar
- `js/voice.js`, `js/tts-worker.js`, `tts/`, `voices/` – Vorlesen mit Piper: Engine (ONNX Runtime Web, espeak-ng) und zwei
  deutsche Stimmen; Herkunft und Lizenzen in `tts/LIZENZEN.md`
- `avatars/`, `js/avatar.js` – gezeichnete Avatare zu Kerstin und Thorsten (eigene Zeichnungen), Mund und Augen bewegen sich beim Sprechen
- `fonts/` – Schriften Shantell Sans und Atkinson Hyperlegible Next (SIL OFL 1.1, Lizenzen liegen bei), damit nichts von fremden Servern geladen wird

## Sicherheit
- Die Seite erlaubt per Content-Security-Policy nur eigene Skripte und Verbindungen zu Google (Gemini) und Groq.
- Antworten des Modells werden nur als Text und geprüfte Zeichen-Elemente angezeigt, nie als HTML.
- Die Schlüssel liegen im Browser-Speicher dieser Domain. Alle Apps unter leonyx23.github.io teilen sich diese Domain.

## Tests
```
node --test tests/*.test.mjs   # Kernlogik
python3 tests/e2e.py           # Browser-Test mit nachgebauter API (Playwright)
# tests/sw.test.mjs prüft den Service Worker (auch bei hängendem Netz)
```
