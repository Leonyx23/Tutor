# Sprach-KI (Vorlesen mit Piper) – Herkunft und Lizenzen

Diese Dateien lassen die App Texte direkt im Browser vorlesen, ohne Server und ohne Anfragen nach außen.

| Datei | Herkunft | Lizenz |
|---|---|---|
| `ort.wasm.min.js`, `ort-wasm-simd.wasm` | ONNX Runtime Web 1.18.0 (npm `onnxruntime-web`), Microsoft, <https://github.com/microsoft/onnxruntime> | MIT |
| `piper_phonemize.js`, `piper_phonemize.wasm`, `piper_phonemize.data` | Build von `@diffusionstudio/piper-wasm` 1.0.0 (<https://github.com/diffusion-studio/piper-wasm>, MIT) aus piper-phonemize (<https://github.com/rhasspy/piper-phonemize>, MIT) und espeak-ng (<https://github.com/rhasspy/espeak-ng>, Fork von <https://github.com/espeak-ng/espeak-ng>) | espeak-ng: GPL-3.0-or-later |

Die Dateien sind unverändert. Den Quelltext von espeak-ng und piper-phonemize gibt es unter den oben genannten Adressen;
die GPL-3.0 steht unter <https://www.gnu.org/licenses/gpl-3.0.html>.

Die Stimmen liegen in `../voices/` (siehe dortige `MODEL_CARD`-Dateien): Piper-Stimmen von <https://huggingface.co/rhasspy/piper-voices> (MIT),
trainiert mit den Datensätzen Kerstin und Thorsten-Voice (beide CC0).
