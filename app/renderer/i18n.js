// Spanish locale for the Windows build. Loaded before the rest of the renderer so that
// every string the UI writes (innerHTML, textContent, titles) goes through the dictionary.
// English stays the default; ES is opt-in and remembered in prefs.json by the main process.
(function () {
  var lang = 'en';
  try { lang = (window.tl && tl.language && tl.language()) || 'en'; } catch (e) {}
  if (lang !== 'en' && lang !== 'es') lang = 'en';

  var ES = {
    // shell
    'Drop a song.': 'Suelta una canción.',
    'Crack the case.': 'Resuelve el caso.',
    'Song CSI goes over every song for evidence': 'Song CSI examina cada canción en busca de pistas',
    'Song CSI goes over every song for evidence: the beat, the key and every chord, written out for guitar, bass, piano or drums. Split it into vocals, drums, bass, both guitars, piano and the rest, then mute any of them while you play along.': 'Song CSI examina cada canción en busca de pistas: el pulso, la tonalidad y todos los acordes, escritos para guitarra, bajo, piano o batería. Sepárala en voces, batería, bajo, las dos guitarras, piano y el resto, y silencia cualquiera mientras tocas.',
    'Instrument splitting and the listening models set themselves up the first time you split a song.': 'La separación de instrumentos y los modelos de escucha se configuran la primera vez que separas una canción.',
    'Songs you open appear here.': 'Las canciones que abras aparecerán aquí.',
    'Open Song': 'Abrir canción',
    'Choose a Song': 'Elegir una canción',
    'Open a song': 'Abrir una canción',
    'Recent': 'Recientes',
    'Library': 'Biblioteca',
    'Made by': 'Creado por',
    'Language': 'Idioma',
    'Theme': 'Tema',
    'Light': 'Claro',
    'Neon': 'Neón',
    'Normal': 'Normal',
    // instruments and views
    'Guitar 1': 'Guitarra 1',
    'Guitar 2': 'Guitarra 2',
    'Guitar options': 'Opciones de guitarra',
    'Guitar split': 'Separación de guitarras',
    'Guitar': 'Guitarra',
    'Bass': 'Bajo',
    'Drums': 'Batería',
    'Vocals': 'Voces',
    'Other': 'Resto',
    'Full mix': 'Mezcla completa',
    'Chart': 'Partitura',
    'Notes': 'Notas',
    'Shapes': 'Formas',
    'Grooves': 'Ritmos',
    'Chords': 'Acordes',
    'Drum Tab': 'Tablatura de batería',
    'Tab': 'Tablatura',
    'Now playing': 'Sonando ahora',
    'NOW': 'AHORA',
    'Bar and beat': 'Compás y pulso',
    'Bars': 'Compases',
    'Bar': 'Compás',
    'Beat': 'Pulso',
    'Capo': 'Capo',
    // transport
    'Play / Pause': 'Reproducir / Pausar',
    'Play': 'Reproducir',
    'Pause': 'Pausar',
    'Loop': 'Bucle',
    'Loop Current Bar': 'Repetir compás actual',
    'Back 5 Seconds': 'Retroceder 5 segundos',
    'Forward 5 Seconds': 'Avanzar 5 segundos',
    'Speed': 'Velocidad',
    'Faster': 'Más rápido',
    'Slower': 'Más lento',
    'Key down': 'Bajar tono',
    'Key up': 'Subir tono',
    'Capo down': 'Bajar capo',
    'Capo up': 'Subir capo',
    'Transpose': 'Transponer',
    'Transpose down': 'Transponer abajo',
    'Transpose up': 'Transponer arriba',
    'Key': 'Tono',
    'Toggle Sidebar': 'Mostrar u ocultar la barra lateral',
    'Zoom Timeline In': 'Acercar la línea de tiempo',
    'Zoom Timeline Out': 'Alejar la línea de tiempo',
    // input / recording
    'Instrument or mic input': 'Entrada de instrumento o micrófono',
    'Instrument or mic': 'Instrumento o micrófono',
    'Instrument': 'Instrumento',
    'Input on': 'Entrada activada',
    'Input': 'Entrada',
    'No input': 'Sin entrada',
    'Turn On Input': 'Activar entrada',
    'Turn Off Input': 'Desactivar entrada',
    'Turn On Mic': 'Activar micrófono',
    'Mic On': 'Micrófono activado',
    'Turn on': 'Activar',
    'Record your performance': 'Graba tu interpretación',
    'Record the song together with your input': 'Graba la canción junto con tu entrada',
    'Record Take': 'Grabar toma',
    'Record': 'Grabar',
    'Stop': 'Detener',
    'Target': 'Objetivo',
    'Level': 'Nivel',
    'Format': 'Formato',
    'Hits': 'Golpes',
    'Echo': 'Eco',
    // engine, install and split
    'Set up instrument splitting': 'Configurar la separación de instrumentos',
    'Get the listening models': 'Obtener los modelos de escucha',
    'Download and Set Up': 'Descargar y configurar',
    'Try Again': 'Reintentar',
    'Setup stopped:': 'La configuración se detuvo:',
    'Starting': 'Iniciando',
    'Downloading the model': 'Descargando el modelo',
    'Loading the model': 'Cargando el modelo',
    'Split into Instruments': 'Separar en instrumentos',
    'Splitting into instruments': 'Separando en instrumentos',
    'Saving the instruments': 'Guardando los instrumentos',
    'Separating the two guitars': 'Separando las dos guitarras',
    'Separating lead and rhythm': 'Separando solista y rítmica',
    'Split into Guitar 1 and Guitar 2': 'Separar en Guitarra 1 y Guitarra 2',
    'Join into One Guitar Track': 'Unir en una pista de guitarra',
    'Swap Guitar 1 and Guitar 2': 'Intercambiar Guitarra 1 y Guitarra 2',
    'Show in Explorer': 'Mostrar en el Explorador',
    'Show in Finder': 'Mostrar en Finder',
    'Remove from Library': 'Quitar de la biblioteca',
    'Removed from library': 'Quitado de la biblioteca',
    'Split the song into instruments first': 'Primero separa la canción en instrumentos',
    'Split the song into instruments to get a guitar track.': 'Separa la canción en instrumentos para obtener una pista de guitarra.',
    'Wait for the split to finish first.': 'Espera a que termine la separación.',
    'This happens once.': 'Esto solo ocurre una vez.',
    'The first split downloads it': 'La primera separación lo descarga',
    'Instrument splitting is ready.': 'La separación de instrumentos está lista.',
    'The listening models are ready.': 'Los modelos de escucha están listos.',
    'This song is already split into instruments.': 'Esta canción ya está separada en instrumentos.',
    'Instrument splitting and the listening models set themselves up': 'La separación de instrumentos y los modelos de escucha se configuran',
    // listening progress
    'Finding the beat': 'Buscando el pulso',
    'Finding the tempo': 'Buscando el tempo',
    'Listening for the beat': 'Analizando el pulso',
    'Listening for the chords': 'Analizando los acordes',
    'Listening to the bass': 'Analizando el bajo',
    'Listening to the drums': 'Analizando la batería',
    'Listening to the guitars': 'Analizando las guitarras',
    'Reading the bass': 'Leyendo el bajo',
    'Reading the harmony': 'Leyendo la armonía',
    'Reading the vocal melody': 'Leyendo la melodía vocal',
    'Reading Guitar 2': 'Leyendo la Guitarra 2',
    'Writing chords': 'Escribiendo acordes',
    'Preparing the audio': 'Preparando el audio',
    'Resampling to 44.1 kHz': 'Remuestreando a 44,1 kHz',
    'Starting the engine': 'Iniciando el motor',
    'Loading the model': 'Cargando el modelo',
    'Downloading the model': 'Descargando el modelo',
    'Listening for each instrument': 'Analizando cada instrumento',
    'Saving the instruments': 'Guardando los instrumentos',
    'Loading the instruments': 'Cargando los instrumentos',
    'The split didn\'t finish': 'La separación no terminó',
    'Split into': 'Separado en',
    'instruments.': 'instrumentos.',
    'Press a number key to mute one.': 'Pulsa un número para silenciar uno.',
    'About': 'Aprox.',
    'Preparing audio': 'Preparando audio',
    'Using the CPU.': 'Usando la CPU.',
    'Using the GPU.': 'Usando la GPU.',
    'Listening': 'Analizando',
    // export
    'Export audio': 'Exportar audio',
    'Export audio: the mix or each track': 'Exportar audio: la mezcla o cada pista',
    'mp3, m4a, wav, aiff, flac or ogg': 'mp3, m4a, wav, aiff, flac u ogg',
    'Export Mix': 'Exportar mezcla',
    'Export': 'Exportar',
    'Separate Tracks': 'Pistas separadas',
    'Choose a track': 'Elige una pista',
    'Everything is muted': 'Todo está silenciado',
    'Mix without': 'Mezcla sin',
    'Only': 'Solo',
    'Writing the file': 'Escribiendo el archivo',
    'Mixing': 'Mezclando',
    'Stopped': 'Detenido',
    'Saved': 'Guardado',
    'The export stopped:': 'La exportación se detuvo:',
    'One file with exactly what you hear': 'Un archivo con exactamente lo que escuchas',
    'Each track as its own file': 'Cada pista en su propio archivo',
    'The whole song as one file': 'La canción completa en un archivo',
    'Keep the speed and key change': 'Mantener el cambio de velocidad y tono',
    '32-bit float': '32 bits en coma flotante',
    '24-bit': '24 bits',
    'What to export': 'Qué exportar',
    // tuner and karaoke
    'Tuner': 'Afinador',
    'Karaoke': 'Karaoke',
    'Lyrics': 'Letras',
    'In tune': 'Afinado',
    'Guide vocal': 'Voz guía',
    'Play a string': 'Toca una cuerda',
    'Microphone access was refused.': 'Se denegó el acceso al micrófono.',
    'Song CSI needs microphone access.': 'Song CSI necesita acceso al micrófono.',
    'Allow microphone access in Windows Settings': 'Permite el acceso al micrófono en Configuración de Windows',
    'Allow it in Windows Settings': 'Permítelo en Configuración de Windows',
    'Turn on an input first': 'Activa primero una entrada',
    'Turn on the mic to see your pitch against the singer': 'Activa el micrófono para ver tu afinación frente a la voz',
    'Plug a guitar into an audio interface': 'Conecta una guitarra a una interfaz de audio',
    'Monitoring adds a little delay': 'La monitorización añade una pequeña latencia',
    'Paste the lyrics here.': 'Pega aquí la letra.',
    'They stay with this song.': 'Se guardan con esta canción.',
    'Paste them in to sing along': 'Pégala para cantar',
    'Take saved': 'Toma guardada',
    'Take not saved': 'Toma no guardada',
    'That take was too short to save.': 'Esa toma es demasiado corta para guardarla.',
    'Close tuner': 'Cerrar afinador',
    'Chromatic': 'Cromático',
    'Lower reference': 'Referencia inferior',
    'Raise reference': 'Referencia superior',
    // help texts and notes
    'Couldn\'t open that file.': 'No se pudo abrir ese archivo.',
    'Couldn\'t open this song:': 'No se pudo abrir esta canción:',
    'Couldn\'t read that file.': 'No se pudo leer ese archivo.',
    'Couldn\'t open that input:': 'No se pudo abrir esa entrada:',
    'Couldn\'t change the speed:': 'No se pudo cambiar la velocidad:',
    'Couldn\'t split the guitars:': 'No se pudo separar las guitarras:',
    'unknown error': 'error desconocido',
    'Click again to remove': 'Haz clic de nuevo para quitar',
    'in the middle': 'en el centro',
    'on the sides': 'en los lados',
    'playing lead': 'tocando solista',
    'playing rhythm': 'tocando rítmica',
    'Only the looped part': 'Solo la parte en bucle',
    'Left: fewer hits. Right: more hits.': 'Izquierda: menos golpes. Derecha: más golpes.',
    'Left: more chord changes. Right: simpler chart.': 'Izquierda: más cambios de acorde. Derecha: partitura más simple.',
    'Playback speed. The pitch stays the same.': 'Velocidad de reproducción. El tono no cambia.',
    'Key change in semitones.': 'Cambio de tono en semitonos.',
    'Double-click to reset.': 'Doble clic para restablecer.',
    'Chord shapes, one per chord': 'Formas de acorde, una por acorde',
    'The notes this part plays': 'Las notas que toca esta parte',
    'How often you\'re within a semitone': 'Qué frecuencia estás a un semitono',
    'Hear yourself through Song CSI': 'Escúchate a través de Song CSI',
    'Tuning for the tab': 'Afinación para la tablatura',
    'Tuning': 'Afinación',
    'Standard': 'Estándar',
    'Cancel': 'Cancelar',
    'Close': 'Cerrar',
    'Done': 'Listo',
    'All chords': 'Todos los acordes',
    'Detect all chord qualities: 7ths, maj7, sus, dim, aug, 6ths': 'Detecta todas las calidades: 7, maj7, sus, dim, aug y 6',
    'Zoom in': 'Acercar',
    'Keep the playhead in view': 'Mantener el cursor de reproducción a la vista',
    'Follow playhead': 'Seguir el cursor de reproducción',
    'Not analyzed': 'Sin analizar',
    'No chords found.': 'No se encontraron acordes.',
    'Reading the notes.': 'Leyendo las notas.',
    'Playback': 'Reproducción',
    'Chart view': 'Vista de partitura',
    'Detail': 'Detalle',
    'Bar': 'Compás',
    'Solo': 'Solo',
    'Mute': 'Silenciar',
    'Volume': 'Volumen',
  };

  var re = null;
  function buildRegex() {
    if (lang !== 'es') { re = null; return; }
    var keys = Object.keys(ES).sort(function (a, b) { return b.length - a.length; }).map(function (k) {
      return k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });
    re = new RegExp(keys.join('|'), 'g');
  }
  function tr(s) {
    if (lang !== 'es' || typeof s !== 'string' || !re) return s;
    return s.replace(re, function (m) { return ES[m]; });
  }
  // Only translate visible text and text attributes - never IDs, classes or data-* values.
  function trHTML(html) {
    if (lang !== 'es' || typeof html !== 'string' || !re) return html;
    return html.replace(/(<[^>]*>)|([^<]+)/g, function (m, tag, text) {
      if (text) return tr(text);
      return tag.replace(/\b(title|aria-label|placeholder|alt)="([^"]*)"/g, function (a, n, v) { return n + '="' + tr(v) + '"'; });
    });
  }
  buildRegex();

  function patch(proto, prop, translate) {
    var d = Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.set) return;
    Object.defineProperty(proto, prop, {
      configurable: true, enumerable: d.enumerable, get: d.get,
      set: function (v) { d.set.call(this, typeof v === 'string' ? translate(v) : v); },
    });
  }
  patch(Element.prototype, 'innerHTML', trHTML);
  patch(Element.prototype, 'outerHTML', trHTML);
  patch(Node.prototype, 'textContent', tr);

  var setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (/^(title|aria-label|placeholder|alt)$/i.test(name)) value = tr(value);
    return setAttribute.call(this, name, value);
  };
  var insertAdjacentHTML = Element.prototype.insertAdjacentHTML;
  Element.prototype.insertAdjacentHTML = function (where, html) { return insertAdjacentHTML.call(this, where, trHTML(html)); };

  function walk(root) {
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false), n;
    while ((n = w.nextNode())) {
      var v = tr(n.nodeValue);
      if (v !== n.nodeValue) n.nodeValue = v;
    }
    var els = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (var i = 0; i < els.length; i++) {
      for (var j = 0; j < ['title', 'aria-label', 'placeholder', 'alt'].length; j++) {
        var a = ['title', 'aria-label', 'placeholder', 'alt'][j];
        var val = els[i].getAttribute(a);
        if (val) els[i].setAttribute(a, tr(val));
      }
    }
  }

  function syncButtons() {
    document.querySelectorAll('#langSeg button').forEach(function (b) {
      b.setAttribute('aria-checked', b.dataset.lang === lang ? 'true' : 'false');
      b.classList.toggle('on', b.dataset.lang === lang);
    });
    document.documentElement.lang = lang;
    document.title = tr('Song CSI');
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#langSeg button');
    if (!b || !window.tl || !tl.setLanguage) return;
    var next = b.dataset.lang;
    if (next === lang) return;
    tl.setLanguage(next).then(function () {
      lang = next;
      buildRegex();
      walk(document);
      syncButtons();
      window.dispatchEvent(new CustomEvent('languagechange', { detail: lang }));
    });
  });

  function init() {
    walk(document);
    syncButtons();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
