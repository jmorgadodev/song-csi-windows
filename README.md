# Song CSI para Windows

Port a Windows del reproductor/análisis **Song CSI 2.3** de
[witheringtodeath](https://github.com/witheringtodeath/witheringtodeath.github.io).

La app original solo se publica como `.app` de Electron para macOS Apple Silicon. Este
proyecto toma su código (extraído de `app.asar` y de `Resources/engine`), lo adapta al
runtime de Windows y lo empaqueta con Electron 33 para `win32-x64`.

## Qué hace

- Detecta tempo, compás y tonalidad, y nombra los acordes (modelo BTC).
- Separa la canción en voces, batería, bajo, dos guitarras, piano y resto (Demucs `htdemucs_6s`).
- Escribe tablaturas de guitarra, bajo, piano y batería, y separa guitarra solista y rítmica.
- Incluye afinador, karaoke con puntuación, grabación y exportación a WAV/FLAC.

Todo se ejecuta en local. El motor (Python + PyTorch + Demucs + modelos) se descarga la
primera vez que se separa una canción, igual que en la versión de Mac.

## Estructura

```
app/                 Código de Electron (main, preload, renderer)
  main.js            Proceso principal, adaptado a Windows
  renderer/          Interfaz (HTML/CSS/JS)
engine/              separate.py, analyze.py y el modelo BTC (fuera del asar)
scripts/             Empaquetado, icono, zip y prueba end-to-end
site/                Copia del sitio de GitHub Pages, con descarga para Windows
build/icon.ico       Icono generado a partir del PNG de 512 px del sitio
dist/                Artefactos de compilación (no versionar)
```

## Compilar

Requiere Node 18+ en Windows.

```powershell
npm install
npm run icon     # genera build/icon.ico (solo si cambia el icono)
npm run build    # empaqueta en dist/Song-CSI-win-x64 y crea el .zip
```

Resultado:

- `dist/Song-CSI-win-x64/Song CSI.exe` — app portable.
- `dist/Song-CSI-win-x64.zip` — mismo contenido listo para distribuir.

## Probar

```powershell
npm run e2e          # lanza la app, instala el motor si falta, separa una canción de prueba
node scripts/e2e.mjs --quick   # solo arranque + estado del motor
```

La prueba habla con el renderer por el protocolo de DevTools (CDP) y comprueba: estado
del motor, importación, separación (6 stems), acordes/beats y notas.

## Renderizado tipo Guitar Pro

Se evaluaron estos proyectos (datos de GitHub a 27/11/2026):

| Proyecto | Licencia | Uso posible |
| --- | --- | --- |
| [CoderLine/alphaTab](https://github.com/CoderLine/alphaTab) | MPL-2.0 | Renderizado GP3–GP8 de máxima calidad; exige generar un archivo GP y es más pesado. |
| [vexflow/vexflow](https://github.com/vexflow/vexflow) | MIT | **Elegido**: partitura de tablatura en SVG con plillas, figuras y compases; se integró en `renderer/tabview.js`. |
| [opensheetmusicdisplay](https://github.com/opensheetmusicdisplay/opensheetmusicdisplay) | BSD-3 | Renderiza MusicXML vía VexFlow; útil si se quisiera exportar partitura. |
| [cwitkowitz/guitar-transcription-continuous](https://github.com/cwitkowitz/guitar-transcription-continuous) (FretNet) | MIT | SOTA en tablatura, pero sin checkpoint publicado: requiere entrenar con GuitarSet. |
| [yongyizang/SynthTab](https://github.com/yongyizang/SynthTab) | CC BY-NC 4.0 | Dataset y modelos, solo uso no comercial; incompatible con distribución libre. |
| [RiccardoVib/Noise2Fret](https://github.com/RiccardoVib/Noise2Fret) | MIT | Arquitectura de difusión para audio→tab; sin pesos liberados. |
| [JackJamesLoth/Audio2Tab](https://github.com/JackJamesLoth/Audio2Tab) | sin licencia | Promete `.gp5`, pero el checkpoint aún no está publicado. |
| [natecdr/tuttut](https://github.com/natecdr/tuttut) y [vipul-sharma20/tayuya](https://github.com/vipul-sharma20/tayuya) | MIT | MIDI→tab con HMM/Viterbi; confirman el enfoque usado en `fretAll`. |
| [Sidmaz666/open-fret](https://github.com/Sidmaz666/open-fret) | sin licencia | Muy buen motor MIDI→tab, pero no se puede incorporar por falta de licencia. |
| [magenta/mt3](https://github.com/magenta/mt3) | Apache 2.0 | Checkpoint multitrack; podría reemplazar a Basic Pitch, pero es T5X (muy pesado) y da MIDI, no tab. |

Conclusión: no hay un modelo audio→tab listo para usar con pesos y licencia libre que supere a los
actuales sin entrenamiento. La mejora realizable es separar **detección** (BTC + Basic Pitch, ya
integrados) de **notación** (VexFlow) y usar un Viterbi de digitación como el de `tuttut`.

La vista **Tab** muestra ahora sistemas SVG estilo Guitar Pro (compás, plillas, figuras) y
debajo conserva la tablatura ASCII para copiar/exportar. En tema claro los colores se invierten
automáticamente. El aviso de licencia MIT está en `LICENSES/vexflow.txt`.

## Tablatura y acordes

- El modelo BTC ya no se reduce a 4 calidades: salen **14** (maj, m, 7, m7, dim, aug,
  6, m6, maj7, m(maj7), dim7, m7♭5, sus2, sus4). El interruptor **All chords / Todos los
  acordes** las activa todas (por defecto) o solo las básicas.
- Suavizado de 3 fotogramas sobre las probabilidades y Viterbi con penalización de
  cambio reforzada, para evitar parpadeos de acorde.
- La tablatura incluye una **fila de ritmo**: `v` = rasgueo abajo, `^` = arriba (extraído
  de los ataques detectados). En la tab de notas, `q/e/s/h` indica corchea, semicorchea,
  etc., y `·` el sostenimiento.
- Las definiciones de acorde para las calidades nuevas se generan automáticamente con
  una búsqueda de posiciones en el mástil.
- Al cambiar el algoritmo se sube `ANALYSIS_VERSION` a 2: los análisis antiguos se
  recalculan solos al abrir la canción.

## Idioma (EN / ES)

La app arranca en inglés (como el original). En la esquina inferior izquierda de la
barra lateral hay un selector **EN / ES** junto al selector de tema. Al elegir ES:

- Se traducen textos, títulos y mensajes de la interfaz (incluidos los generados dinámicamente).
- Los menús nativos de Windows también cambian a español.
- La preferencia se guarda en `%LOCALAPPDATA%\Song CSI\prefs.json`, así que se recuerda al reiniciar.
- Las exportaciones de tablaturas mantienen la notación musical original.

La traducción se implementa en `renderer/i18n.js`: un diccionario EN→ES y un parche
de los setters de `innerHTML`, `textContent` y atributos de texto. Solo se traduce el
texto visible y los atributos `title`/`aria-label`/`placeholder`/`alt`; los IDs, clases
y datos internos nunca se tocan (un reemplazo genérico había roto los botones `sepCancel`
y `sepClose`, que dejaba el panel pegado en 2 %). Las cadenas sin traducir se muestran
en inglés.

### Preparación del audio

Si `mixWav()` falla al renderizar la mezcla (Web Audio), `separate()` usa `tl.prepareWav(id)`:
el proceso principal ejecuta `engine/prepare.py` con el Python del motor, decodifica el
archivo original y genera un WAV de 44,1 kHz. Así el panel nunca se queda pegado en 2 %.
Mientras se prepara el audio hay un contador de segundos y, si algo falla, aparece un
panel de error con **Reintentar**.

## Cambios respecto a la versión de Mac

| Área | macOS original | Windows |
| --- | --- | --- |
| Python del motor | `python/bin/python3` (aarch64/x86_64-apple-darwin) | `python\python.exe` (x86_64-pc-windows-msvc) |
| Descompresión | `tar -xzf` | Extractor tar.gz propio en Node (sin depender de `tar.exe`) |
| Datos de usuario | `~/Library/Application Support/Song CSI` | `%LOCALAPPDATA%\Song CSI` (el motor pesa ~2 GB) |
| Procesos | `kill('SIGTERM')` | `taskkill /T /F` para matar el árbol de Python |
| Consolas | — | `windowsHide: true` en cada `spawn` |
| Instancia | varias ventanas | instancia única (evita dos escrituras al mismo `meta.json`) |
| Abrir archivos | evento `open-file` | argumento de línea de comandos + `second-instance` |
| Textos | Finder, ⌘, System Settings | Explorer, Ctrl+, Configuración de Windows |
| Menú | menú de app de macOS | menú `File/Edit/Playback/Tools/View/Help` + Acerca de |
| PyTorch | última versión | `torch==2.5.1` / `torchaudio==2.5.1` (Demucs 4.0.1 no carga pesos con torch 2.6) |

El resto de la lógica (biblioteca, stems, exportación, modelos) es idéntica.

## Limitaciones

- No está firmada: SmartScreen mostrará "Windows protegió tu PC". Hay que pulsar
  **Más información → Ejecutar de todas formas**.
- Solo `win32-x64`. En Windows ARM funciona por emulación x64.
- La separación usa CPU (no se instala CUDA). En un portátil, una canción de 4 minutos
  puede tardar varios minutos.
- El primer arranque necesita internet para bajar Python (~41 MB), PyTorch (~200 MB),
  Demucs y los modelos. En total el motor ocupa unos 2 GB en `%LOCALAPPDATA%`.

## Créditos y licencia

Código original de witheringtodeath_ (sitio CC0-1.0; la app se declara MIT).
Modelos: Demucs (Meta AI, MIT), Beat This! (JKU Linz, MIT), BTC (Park et al., MIT),
Basic Pitch (Spotify, Apache 2.0), Electron (MIT). Tipografías: Instrument Serif y
Geist Mono (SIL OFL).

Song CSI es un proyecto independiente y no está afiliado a CBS ni a la serie CSI.
