# Tutor

Ein persönlicher KI-Tutor, der Schritt für Schritt erklärt und dabei an eine Tafel zeichnet.
Läuft komplett im Browser (auch als App auf dem Handy installierbar) und nutzt die kostenlosen
Stufen von **Google Gemini** und, als Reserve, **Groq**.

## Was er kann
- **Thema**: erklärt ein Thema mit Skizzen, Abläufen und Gegenüberstellungen.
- **Prüfung**: geht deine Unterlagen (Fotos, PDF, Text) durch, warnt vor typischen Fallen, Quiz am Ende.
  Dateien bis 2 GB: große PDFs werden über die Gemini-Files-API hochgeladen (dort 48 Stunden gespeichert);
  das Original bleibt auf dem Gerät und wird bei Bedarf automatisch neu hochgeladen.
- **Hausaufgabe**: gibt Hinweise statt der fertigen Lösung und wartet auf deine Antwort.
- Jederzeit dazwischenfragen (Text oder Sprache), „Anders erklären“, „Beispiel aus der Praxis“.
- Vorlesen mit natürlichen Stimmen (Kerstin, Thorsten), die direkt auf dem Gerät laufen (Piper, kein Server, kein Limit,
  nach dem ersten Laden offline). Ohne geladene Stimme spricht die Stimme des Geräts. Diktieren über den Browser.
- Notizen und Quiz am Ende, falsche Antworten werden an der Tafel erklärt.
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
