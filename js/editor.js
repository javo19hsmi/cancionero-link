/* ==========================================================
   1. VARIABLES GLOBALES DE ESTADO DEL EDITOR
   ========================================================== */
let allSongs = [];             // Lista completa de canciones obtenidas de Firebase
let currentSong = null;        // Canción actualmente seleccionada y en edición
let globalVer = "0";           // Versión global actual de la base de datos
let isEditMode = false;        // Estado de edición de texto maestro (false = modo acordes visuales)
let hasUnsavedChanges = false; // Bandera para advertir si hay cambios sin guardar
let editorListenersAttached = false; // Control para evitar duplicar los eventos del teclado/mouse
let activeChordNode = null;    // Guarda el nodo del acorde actualmente seleccionado (en naranja)
let savedRange = null; // Guarda la última posición conocida del cursor en el texto

/* ==========================================================
   2. EL MOTOR DE RENDERIZADO (TRANSFORMACIONES VISUALES Y CRUDAS)
   ========================================================== */
const Render = {
    // Convierte el texto plano de Firebase a HTML visual para el editor de forma limpia
    toVisual: function(rawText) {
        if (!rawText) return "";
        let html = rawText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        
        // 1. Transformar corchetes en chips de acordes antes de aplicar estilos de texto
        html = html.replace(/\[([^\]]+)\]/g, (match, chord) => {
            return `<span class="chord-chip" contenteditable="false" data-chord="${chord}"></span>`;
        });

        // 2. Aplicar formatos de Markdown asegurando que no rompan los chips adyacentes
        html = html.replace(/\*\*_([\s\S]*?)_\*\*/g, "<b><i>$1</i></b>");
        html = html.replace(/\*\*([\s\S]*?)\*\*/g, "<b>$1</b>");
        html = html.replace(/_([\s\S]*?)_/g, "<i>$1</i>");
        html = html.replace(/\{([\s\S]*?)\}/g, "<b style='color: var(--primary-light); background: rgba(77,182,172,0.1); padding: 2px 6px; border-radius: 4px;'>{$1}</b>");
        
        return html.replace(/\n/g, "<br>");
    },

    // Convierte el contenido visual del editor de vuelta a texto plano para Firebase sin romper palabras
    toRaw: function(htmlElement) {
        let clone = htmlElement.cloneNode(true);
        
        // Recuperar los corchetes originales de los acordes
        clone.querySelectorAll('.chord-chip').forEach(chip => {
            chip.replaceWith(`[${chip.getAttribute('data-chord')}]`);
        });
        
        // Recuperar etiquetas de formato Markdown de forma segura
        clone.querySelectorAll('b').forEach(b => {
            if(b.querySelector('i')) { b.replaceWith(`**_${b.innerText.replace(/\n/g, '')}_**`); } 
            else { b.replaceWith(`**${b.innerText.replace(/\n/g, '')}**`); }
        });
        clone.querySelectorAll('i').forEach(i => i.replaceWith(`_${i.innerText.replace(/\n/g, '')}_`));

        // Normalizar saltos de línea y eliminar los saltos de línea basura dentro de palabras cortadas
        clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
        clone.querySelectorAll('div').forEach(div => { 
            div.prepend('\n'); 
            div.replaceWith(...div.childNodes); 
        });
        
        let rawText = clone.textContent || clone.innerText || "";
        
        // Limpia cualquier salto de línea inesperado que haya quedado cortando una palabra con asteriscos/guiones bajos
        return rawText.replace(/\r/g, '');
    }
};

/* ==========================================================
   3. LISTA DE MOMENTOS LITÚRGICOS DISPONIBLES
   ========================================================== */
const MOMENTS_LIST = [
  "Entrada", "Acto Penitencial", "Gloria", "Salmos", "Aclamación al Evangelio",
  "Credo", "Ofertorio", "Santo", "Aclamaciones", "Doxologia Final",
  "Padre Nuestro/Tuyo es el Reino", "Cordero de Dios", "Comunión", "Meditación", "Salida",
  "Virgen María", "Espíritu Santo", "Animación", "Adoración Eucarística",
  "Adviento", "Navidad", "Cuaresma", "Semana Santa", "Pascua y Pentecostés", "Tiempo Ordinario", "Santo Rosario",
  "Via Crucis", "Pesebre", "Juveniles", "Acción de Gracia", "Misioneros / Vocacionales",
  "Bautismo", "Matrimonios", "Santos y Devociones", "Misa con Niños", "Exequias", "Propios del Ordinario", 
    "Varios"
];

/* ==========================================================
   4. INICIALIZACIÓN DE LA APLICACIÓN Y ESCUCHAS DE FIREBASE
   ========================================================== */
function initApp() {
  // Carga el selector de tonos musicales principales
  const sel = document.getElementById('m-key-sel');
  if (sel) {
    sel.innerHTML = '<option value="">Sin tono</option>';
    ["Do","Dom","Do#","Do#m","Re","Rem","Mi","Mim","Fa","Fam","Fa#","Fa#m","Sol","Solm","La","Lam","Si","Sim"].forEach(k => {
      let v = {"Do":"C","Re":"D","Mi":"E","Fa":"F","Sol":"G","La":"A","Si":"B"}[k.replace('m','')] + (k.includes('m')?'m':'');
      sel.appendChild(new Option(k, v));
    });
  }

  // Escucha versión y carga canciones borrador desde Firebase
  db.ref('version').once('value', s => { globalVer = String(s.val() || "0"); });
  db.ref('canciones_borrador').once('value', s => {
    if (s.exists()) { 
      allSongs = Object.values(s.val()).sort((a,b) => a.title.localeCompare(b.title)); 
      populateSongFilters();
      filterSongs();
    } 
  });
  
  setupEditorListeners();

  // 🚀 DISPARADOR INICIAL: Fuerza la adaptación visual al cargar la página por primera vez
  if (window.innerWidth <= 1100) {
      switchMod('songs');
  }
   /* ==========================================================
   ESCUCHADOR INTELIGENTE DE CAMBIO DE TAMAÑO (RESPONSIVE)
   ========================================================== */
window.addEventListener('resize', () => {
    // Detectamos cuál es la solapa que se encuentra activa actualmente
    const activeTabBtn = document.querySelector('.tab-btn.active');
    if (!activeTabBtn) return;

    // Extraemos el nombre del módulo actual (ej: 'songs', 'announcements')
    const activeModId = activeTabBtn.id.replace('tab-', '');
    
    // Forzamos al módulo activo a recalcular su diseño (grid o flex) según el nuevo ancho
    const targetMain = document.getElementById(`mod-${activeModId}`);
    if (targetMain) {
        if (window.innerWidth <= 1100) {
            targetMain.style.display = 'flex';
            targetMain.style.flexDirection = 'column';
        } else {
            // Si vuelve a ser pantalla grande de PC, restauramos su grilla correspondiente
            targetMain.style.display = 'grid';
        }
    }
});
}

let currentSearchPage = 1;
const SEARCH_PAGE_SIZE = 20;

function toggleGestionTheme() {
  document.body.classList.toggle('light-mode');
  const isLight = document.body.classList.contains('light-mode');
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) btn.innerText = isLight ? '🌙 Oscuro' : '☀️ Claro';
  try {
    localStorage.setItem('gestion_theme_mode', isLight ? 'light' : 'dark');
  } catch(e) {}
}

function actualizarRelojGestion() {
  const clock = document.getElementById('top-clock');
  if (clock) {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    const days = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    clock.innerText = `${timeStr} | ${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]}`;
  }
}
setInterval(actualizarRelojGestion, 1000);

try {
  const savedTheme = localStorage.getItem('gestion_theme_mode');
  if (savedTheme === 'light') {
    document.body.classList.add('light-mode');
    setTimeout(() => {
      const btn = document.getElementById('theme-toggle-btn');
      if (btn) btn.innerText = '🌙 Oscuro';
    }, 100);
  }
} catch(e) {}

/* ==========================================================
   5. FILTRADO Y CARGA DE CANCIONES
   ========================================================== */
// Filtra la lista de canciones en el panel izquierdo según texto, momento, artista y álbum
function filterSongs(resetPage = false) {
  if (resetPage === true) currentSearchPage = 1;
  const searchBox = document.getElementById('song-search-box');
  const btnLimpiar = document.getElementById('btnLimpiarBusqueda');
  const momentFilter = document.getElementById('filter-moment-sel') ? document.getElementById('filter-moment-sel').value : '';
  const artistFilter = document.getElementById('filter-artist-sel') ? document.getElementById('filter-artist-sel').value : '';
  const albumFilter = document.getElementById('filter-album-sel') ? document.getElementById('filter-album-sel').value : '';

  const q = searchBox && searchBox.value ? searchBox.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : '';
  const res = document.getElementById('song-results-list');  
  if (!res) return;
  res.innerHTML = "";
  
  if (btnLimpiar) {
      btnLimpiar.style.display = searchBox && searchBox.value.length > 0 ? 'block' : 'none';
  }
  
  const filtered = allSongs.filter(s => {
    const titleClean = (s.title || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const lyricsClean = (s.lyrics || "")
      .replace(/\[.*?\]/g, "")
      .replace(/[*_#]/g, "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
     
    const matchesText = titleClean.includes(q) || lyricsClean.includes(q);
    const matchesMoment = !momentFilter || (s.moments && s.moments.includes(momentFilter));
    const matchesArtist = !artistFilter || (s.artist && s.artist.trim() === artistFilter);
    const matchesAlbum = !albumFilter || (s.album && s.album.trim() === albumFilter);

    return matchesText && matchesMoment && matchesArtist && matchesAlbum;
  });

  const totalPages = Math.ceil(filtered.length / SEARCH_PAGE_SIZE) || 1;
  if (currentSearchPage > totalPages) currentSearchPage = totalPages;
  if (currentSearchPage < 1) currentSearchPage = 1;

  const pageIndicator = document.getElementById('page-indicator');
  if (pageIndicator) pageIndicator.innerText = `Pág ${currentSearchPage} de ${totalPages} (${filtered.length})`;

  const startIdx = (currentSearchPage - 1) * SEARCH_PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + SEARCH_PAGE_SIZE);

  pageItems.forEach(s => {
    const div = document.createElement('div');  
    div.className = `result-item glass ${currentSong && currentSong.id === s.id ? 'active' : ''}`;
    div.innerText = s.title;
     
    div.onclick = () => {
        if (hasUnsavedChanges && !confirm("Tenés cambios sin guardar. ¿Querés salir perdiendo los cambios?")) return;
        loadSong(s);
    };  
    res.appendChild(div);
  });
}

function prevSongPage() {
  if (currentSearchPage > 1) {
    currentSearchPage--;
    filterSongs(false);
  }
}

function nextSongPage() {
  currentSearchPage++;
  filterSongs(false);
}

// Limpia la caja de búsqueda y vuelve a mostrar toda la lista
function clearSearch() {
    const searchBox = document.getElementById('song-search-box');
    searchBox.value = '';
    document.getElementById('filter-moment-sel').value = '';
    document.getElementById('filter-artist-sel').value = '';
    document.getElementById('filter-album-sel').value = '';
    filterSongs(); // Vuelve a ejecutar el filtro (que ahora mostrará todo y ocultará la X)
    searchBox.focus(); // Deja el cursor titilando en la caja por si querés escribir otra cosa
}

// Carga los datos de una canción seleccionada en los inputs del formulario y en el editor
function loadSong(s) {
  currentSong = JSON.parse(JSON.stringify(s));
  
  document.getElementById('m-title-in').value = s.title || "";
   const idBadge = document.getElementById('song-id-badge');
   if (idBadge) idBadge.innerText = `ID: ${s.id}`;
  document.getElementById('m-key-sel').value = s.key || "";
  document.getElementById('m-rhythm-in').value = s.rhythm || "";
  document.getElementById('m-artist-in').value = s.artist || "";
  document.getElementById('m-album-in').value = s.album || "";
  document.getElementById('m-year-in').value = s.year || "";
  document.getElementById('m-copyright-in').value = s.copyright || "";
  document.getElementById('m-biography-in').value = s.biography || "";
  document.getElementById('m-sheet-in').value = s.sheetMusicLink || "";
  document.getElementById('m-audio-in').value = s.link || "";

  renderMomentsChips(s.moments || ["Varios"]);

  const editor = document.getElementById('lyrics-editor');
  editor.innerHTML = Render.toVisual(usToEs(s.lyrics));
  
  isEditMode = false; 
  hasUnsavedChanges = false;
  clearChordSelection();
  
  document.getElementById('mode-text').innerText = "MODO ACORDES";
  if (document.getElementById('pencil-btn')) document.getElementById('pencil-btn').style.color = "#555";
  
  updateAudioPreview();
  filterSongs();
  setTimeout(autoExpandBio, 50); // Estira el cuadro al cargar la canción
}

// Llena los desplegables de filtros con los datos únicos extraídos de todas las canciones
function populateSongFilters() {
    const momentSel = document.getElementById('filter-moment-sel');
    const artistSel = document.getElementById('filter-artist-sel');
    const albumSel = document.getElementById('filter-album-sel');

    if (!momentSel || !artistSel || !albumSel) return;

    // Guardamos las selecciones actuales para no perderlas si se recarga
    const currentMoment = momentSel.value;
    const currentArtist = artistSel.value;
    const currentAlbum = albumSel.value;

    // Recolectamos valores únicos
    const momentsSet = new Set();
    const artistsSet = new Set();
    const albumsSet = new Set();

    allSongs.forEach(s => {
        if (s.moments && Array.isArray(s.moments)) {
            s.moments.forEach(m => { if (m) momentsSet.add(m); });
        }
        if (s.artist && s.artist.trim() !== '') artistsSet.add(s.artist.trim());
        if (s.album && s.album.trim() !== '') albumsSet.add(s.album.trim());
    });

    // 1. Llenar selector de Momentos (Respetando tu MOMENTS_LIST y con fondo oscuro)
    momentSel.innerHTML = '<option value="" style="background: #1a1a1a; color: #ffffff;">✨ Todos los momentos</option>';
    MOMENTS_LIST.forEach(m => {
        if (momentsSet.has(m)) {
            let opt = new Option(m, m);
            opt.style.background = "#1a1a1a";
            opt.style.color = "#ffffff";
            momentSel.appendChild(opt);
        }
    });
    momentSel.value = currentMoment;

    // 2. Llenar selector de Artistas (Con orden alfabético y fondo oscuro)
    artistSel.innerHTML = '<option value="" style="background: #1a1a1a; color: #ffffff;">Todos</option>';
    Array.from(artistsSet).sort().forEach(a => {
        let opt = new Option(a, a);
        opt.style.background = "#1a1a1a";
        opt.style.color = "#ffffff";
        artistSel.appendChild(opt);
    });
    artistSel.value = currentArtist;

    // 3. Llenar selector de Álbumes (Con orden alfabético y fondo oscuro)
    albumSel.innerHTML = '<option value="" style="background: #1a1a1a; color: #ffffff;">Todos</option>';
    Array.from(albumsSet).sort().forEach(alb => {
        let opt = new Option(alb, alb);
        opt.style.background = "#1a1a1a";
        opt.style.color = "#ffffff";
        albumSel.appendChild(opt);
    });
    albumSel.value = currentAlbum;
}

/* ==========================================================
   6. GESTIÓN DE MOMENTOS LITÚRGICOS (CHIPS Y DIÁLOGOS)
   ========================================================== */
// Dibuja los momentos seleccionados en el panel derecho de la canción
function renderMomentsChips(selectedArr) {
  const container = document.getElementById("moments-container");
  if (!container) return;
  container.innerHTML = "";
  
  const moments = (selectedArr || ["Varios"]).filter(Boolean);
  
  moments.forEach(m => {
    const chip = document.createElement("div");
    chip.className = "chip-selected";
    chip.innerHTML = `
      <span>${m}</span>
      <span class="chip-remove-btn" onclick="removeMoment('${m}')">×</span>
    `;
    container.appendChild(chip);
  });
}

// Abre la ventana flotante (diálogo) con la lista completa de momentos litúrgicos
function openMomentsDialog() {
  const listEl = document.getElementById("full-moments-list");
  if (!listEl) return;
  listEl.innerHTML = "";
  
  const current = new Set(currentSong && currentSong.moments ? currentSong.moments : []);

  MOMENTS_LIST.forEach(m => {
    const d = document.createElement("div");
    d.className = "chip" + (current.has(m) ? " on" : "");
    d.textContent = m;
    d.onclick = () => {
      toggleMoment(m);
      d.classList.toggle("on");
    };
    listEl.appendChild(d);
  });
  
  document.getElementById("moments-dialog").style.display = "flex";
}

// Añade o quita un momento litúrgico de la canción activa
function toggleMoment(m) {
  if (!currentSong) return;
  if (!currentSong.moments) currentSong.moments = [];
  const idx = currentSong.moments.indexOf(m);
  
  if (idx > -1) {
    currentSong.moments.splice(idx, 1);
  } else {
    currentSong.moments.push(m);
  }
  
  if (currentSong.moments.length === 0) currentSong.moments = ["Varios"];
  renderMomentsChips(currentSong.moments);
  markUnsavedChanges();
}

// Remueve un momento al hacer clic en la "×" del chip seleccionado
function removeMoment(m) {
  toggleMoment(m); 
}

// Cierra el diálogo flotante de momentos
function closeMomentsDialog() {
  const dlg = document.getElementById("moments-dialog");
  if (dlg) dlg.style.display = "none";
}

// Devuelve un arreglo con los momentos activos actuales para guardar en Firebase
function getSelectedMoments() {
  if (currentSong && currentSong.moments) return currentSong.moments;
  return ["Varios"];
}

/* ==========================================================
   7. CONTROLES GENERALES DEL EDITOR Y PERMISOS
   ========================================================== */
function markUnsavedChanges() {
    hasUnsavedChanges = true;
}

// Aplica permisos de usuario según su rol y accesos otorgados
function applyPermissions(permissionsArray) {
    const permMap = { 'canciones': 'tab-songs', 'anuncios': 'tab-announcements', 'oraciones': 'tab-prayers', 'guiones': 'tab-scripts' };
    document.querySelectorAll('.tab-btn').forEach(btn => btn.style.display = 'none');
    
    let firstTab = null;
    permissionsArray.forEach(perm => {
        if (permMap[perm]) {
            const btn = document.getElementById(permMap[perm]);
            if (btn) {
                btn.style.display = 'block';
                if (!firstTab) firstTab = permMap[perm];
            }
        }
    });

    if (permissionsArray.includes('super_admin')) {
        document.getElementById('global-pub-btn').style.display = 'block';
        document.getElementById('pencil-btn').style.display = 'block';
        document.querySelectorAll('.tab-btn').forEach(btn => btn.style.display = 'block');
    } else {
        document.getElementById('global-pub-btn').style.display = 'none';
        document.getElementById('pencil-btn').style.display = 'none';
    }

    if (firstTab) document.getElementById(firstTab).click();
}

// Cambia de pestaña principal en la interfaz (Con protección de cambios sin guardar)
function switchMod(mod) {
    // 🛡️ ADVERTENCIA GLOBAL: Si hay cambios sin guardar en cualquier solapa activa, frenamos el cambio
    if (hasUnsavedChanges && !confirm("⚠️ Tenés cambios sin guardar. ¿Querés salir y perder los cambios realizados?")) {
        return; // Cancela el cambio de solapa
    }

    // 1. Ocultamos todos los modulares principales
    document.querySelectorAll('main').forEach(m => m.style.display = 'none');
    
    // 2. Quitamos la clase active de los botones del menú superior
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    
    // 3. Buscamos el módulo seleccionado y le aplicamos el display correcto
    const targetMain = document.getElementById(`mod-${mod}`);
    if (targetMain) {
        if (mod === 'reports' || mod === 'notifications' || window.innerWidth <= 1100) {
            targetMain.style.display = 'flex';
            targetMain.style.flexDirection = 'column';
        } else {
            targetMain.style.display = 'grid'; 
        }

        // PARA EL MÓDULO DE REPORTES Y NOTIFICACIONES
        if (mod === 'reports' && typeof renderReportsModule === 'function') {
            renderReportsModule();
        }
        if (mod === 'notifications' && typeof renderNotificationsModule === 'function') {
            renderNotificationsModule();
        }
    }
    
    // 4. Activamos visualmente el botón superior correspondiente
    const activeBtn = document.getElementById(`tab-${mod}`);
    if (activeBtn) activeBtn.classList.add('active');

    // 5. Controlar visibilidad de botones de acción por pestaña
    const btnTopSave = document.getElementById('btn-top-save');
    const btnBatchImport = document.getElementById('batch-import-btn');
    const btnTopOperador = document.getElementById('btn-top-operador');
    const annTopAction = document.getElementById('ann-top-action-btn');
    const annTopSave = document.getElementById('ann-top-save-btn');
    const prayerTopDelete = document.getElementById('prayer-top-delete-btn');
    const prayerTopCancel = document.getElementById('prayer-top-cancel-btn');
    const prayerTopSave = document.getElementById('prayer-top-save-btn');

    if (btnTopSave) btnTopSave.style.display = (mod === 'songs') ? 'inline-flex' : 'none';
    if (btnBatchImport) btnBatchImport.style.display = (mod === 'songs') ? 'inline-flex' : 'none';
    if (btnTopOperador) btnTopOperador.style.display = (mod === 'songs') ? 'inline-flex' : 'none';

    if (annTopSave) annTopSave.style.display = (mod === 'announcements' && !isViewingArchive) ? 'inline-flex' : 'none';
    if (annTopAction) annTopAction.style.display = (mod === 'announcements' && typeof currentAnnKey !== 'undefined' && currentAnnKey) ? 'inline-flex' : 'none';

    if (prayerTopSave) prayerTopSave.style.display = (mod === 'prayers') ? 'inline-flex' : 'none';
    if (prayerTopCancel) prayerTopCancel.style.display = (mod === 'prayers') ? 'inline-flex' : 'none';
    if (prayerTopDelete) prayerTopDelete.style.display = (mod === 'prayers' && typeof currentPrayerId !== 'undefined' && currentPrayerId) ? 'inline-flex' : 'none';

    const scriptTopAction = document.getElementById('script-top-action-btn');
    const scriptTopSave = document.getElementById('script-top-save-btn');

    if (scriptTopSave) scriptTopSave.style.display = (mod === 'scripts' && (typeof isViewingScriptArchive === 'undefined' || !isViewingScriptArchive)) ? 'inline-flex' : 'none';
    if (scriptTopAction) scriptTopAction.style.display = (mod === 'scripts' && typeof currentScriptKey !== 'undefined' && currentScriptKey) ? 'inline-flex' : 'none';

    const reportsTopCsv = document.getElementById('reports-top-csv-btn');
    if (reportsTopCsv) reportsTopCsv.style.display = (mod === 'reports') ? 'inline-flex' : 'none';

    const notifTopSave = document.getElementById('notif-top-save-btn');
    if (notifTopSave) notifTopSave.style.display = (mod === 'notifications') ? 'inline-flex' : 'none';

    // 5. Control inteligente del botón "Subir Versión Pública" (Solo visible en Cancionero)
    const pubBtn = document.getElementById('global-pub-btn');
    if (pubBtn) {
        pubBtn.style.display = (mod === 'songs' && userRole === 'super_admin') ? 'block' : 'none';
    }
    
    // 6. Control del teclado móvil de acordes (Solo visible en Cancionero)
    const chordBar = document.getElementById('mobileChordBar');
    if (chordBar) {
        chordBar.style.display = (mod === 'songs') ? chordBar.style.display : 'none';
    }
    
    // Al cambiar de solapa con éxito, reseteamos la bandera de cambios pendientes
    hasUnsavedChanges = false;

    if (mod === 'announcements' && typeof reloadAnnouncementsList === 'function') {
        reloadAnnouncementsList();
        if (typeof newAnnouncement === 'function') newAnnouncement(); // Abre limpio el panel
    }
    
    // INICIALIZAR GUIONES
    if (mod === 'scripts') {
        if (!easyMDEInstance) {
            easyMDEInstance = new EasyMDE({ 
                element: document.getElementById('script-content'),
                spellChecker: false,
                status: false,
                toolbar: ["bold", "italic", "heading", "|", "unordered-list", "ordered-list", "|", "preview", "guide"],
                placeholder: "Escribí el guion acá..."
            });
            easyMDEInstance.codemirror.on("change", () => {
                markUnsavedChanges();
            });
        }
        setTimeout(() => easyMDEInstance.codemirror.refresh(), 100);
        if (document.getElementById('script-community-selector').options.length === 0) {
            document.getElementById('script-community-selector').innerHTML = document.getElementById('community-selector').innerHTML;
        }
        reloadScriptsList();
        if (typeof newScript === 'function') newScript(); // Abre limpio el panel
    }
    
    // PARA EL MÓDULO DE ORACIONES
    if (mod === 'prayers') {
        if (typeof renderPrayerList === 'function') {
            renderPrayerList();
        }
        if (typeof newPrayer === 'function') {
            newPrayer(); // Abre limpio el panel de oraciones
        }
    }
}

// Alterna entre el Modo Acordes visuales y el Modo Letra (Texto maestro con corchetes)
function toggleEditMode() {
  if (userRole !== 'super_admin') return;
  isEditMode = !isEditMode;
  const area = document.getElementById('lyrics-editor'); 
  
  if (isEditMode) {
      clearChordSelection();
      area.innerText = Render.toRaw(area);
      document.getElementById('mode-text').innerText = "MODO LETRA (MAESTRO)";
      document.getElementById('pencil-btn').style.color = "#4DB6AC";
  } else {
      area.innerHTML = Render.toVisual(area.innerText);
      document.getElementById('mode-text').innerText = "MODO ACORDES";
      document.getElementById('pencil-btn').style.color = "#555";
  }
  area.focus();
}

/* ==========================================================
   8. SISTEMA DE SELECCIÓN Y EVENTOS DEL EDITOR
   ========================================================== */
function clearChordSelection() {
    if (activeChordNode) {
        activeChordNode.classList.remove('active');
        activeChordNode = null;
    }
}

function selectChord(node) {
    clearChordSelection();
    activeChordNode = node;
    activeChordNode.classList.add('active');
}

function setupEditorListeners() {
  if (editorListenersAttached) return; 
  editorListenersAttached = true;
  
  const area = document.getElementById('lyrics-editor');
if (area) {
    area.setAttribute("inputmode", "none"); // Impide que aparezca el teclado nativo de Android
}
  
  // 1. Detectar clics del mouse para seleccionar un acorde y guardar la posición del cursor
  area.addEventListener('click', (e) => {
      if (isEditMode) return;
      
      // Guardamos la posición exacta del cursor para los teclados virtuales
      const sel = window.getSelection();
      if (sel.rangeCount > 0 && area.contains(sel.anchorNode)) {
          savedRange = sel.getRangeAt(0);
      }

      if (e.target.classList.contains('chord-chip')) {
          selectChord(e.target);
      } else {
          clearChordSelection();
      }
  });

  // 2. Guardar posición también al usar las teclas de movimiento común
  area.addEventListener('keyup', () => {
      const sel = window.getSelection();
      if (sel.rangeCount > 0 && area.contains(sel.anchorNode)) {
          savedRange = sel.getRangeAt(0);
      }
  });

// Mantiene el cursor visible en celulares y abre la barra de acordes automáticamente
  area.addEventListener('focus', (e) => {
      if (window.innerWidth <= 768 && !isEditMode) {
          // Ya no hacemos area.blur() para no perder el puntero parpadeante (|).
          // El inputmode="none" se encarga de frenar el teclado nativo.
          
          // Hacemos que la barra inferior de acordes se abra sola al tocar la letra
          const bar = document.getElementById("mobileChordBar");
          const btn = document.getElementById("toggleAcordesBtn");
          if (bar && bar.style.display !== "block") {
              bar.style.display = "block";
              if (btn) btn.innerText = "Ocultar Teclado";
          }
      }
  });

   // Ocultar la barra móvil de acordes si el usuario toca otro campo (Ritmo, Biografía, etc.)
  document.addEventListener('focusin', (e) => {
      if (window.innerWidth <= 768) {
          const bar = document.getElementById("mobileChordBar");
          const editor = document.getElementById('lyrics-editor');
          
          // Verificamos que la barra esté visible y que el elemento tocado NO sea el editor de letras
          if (bar && bar.style.display === "block" && e.target !== editor) {
              
              // Si tocamos un input (Título, Ritmo), textarea (Biografía) o select (Tono)
              const tag = e.target.tagName;
              if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
                  bar.style.display = "none";
                  
                  // Actualizamos el texto del botón por las dudas
                  const btn = document.getElementById("toggleAcordesBtn");
                  if (btn) btn.innerText = "Mostrar Teclado";
              }
          }
      }
  });

  // Bloquea el teclado nativo del celular para que solo se usen tus botones de acordes
  area.addEventListener('beforeinput', (e) => { 
      if (!isEditMode) {
          e.preventDefault(); // Detiene el teclado flotante del celular
      }
  });

  area.addEventListener('keydown', (e) => {
    if (isEditMode) return; 

    const k = e.key.toLowerCase();
    const rootMap = {"d":"Do","r":"Re","m":"Mi","f":"Fa","s":"Sol","l":"La","i":"Si"};
    const mods = {"#":"#","b":"b","-":"-","7":"7"};

    // 1. NAVEGACIÓN Y BORRADO RÁPIDO CON LA TECLA ALT
    if (e.altKey) {
        if (e.key === "ArrowLeft") { e.preventDefault(); jumpToChord(-1); return; }
        if (e.key === "ArrowRight") { e.preventDefault(); jumpToChord(1); return; }
        if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); delMob(); return; }
    }

    // 2. PERMITIR NAVEGACIÓN NORMAL CON FLECHAS (sin Alt) DESELECCIONA ACORDES
    if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(e.key) && !e.altKey) {
        clearChordSelection(); 
        return;
    }
    
    // 3. PERMITIR ATAJOS DEL SISTEMA (Ctrl+C, Ctrl+V, etc.)
    if (e.ctrlKey || e.metaKey) return;

    // 4. BLOQUEO DE ESCRITURA DE TEXTO + INSERCIÓN DE ACORDES POR TECLADO
    e.preventDefault(); 
    e.stopPropagation(); 
    
    if (rootMap[k]) { 
        insMob(rootMap[k]); 
    } 
    else if (mods[k]) { 
        modMob(mods[k]); 
    } 
    // Borrado directo si hay un acorde naranja activo
    else if ((e.key === "Backspace" || e.key === "Delete") && activeChordNode) { 
        delMob(); 
    }
  });
}

// Muestra u oculta el teclado (Panel lateral en PC / Barra inferior en Celular)
function toggleAcordes() {
  const isMobile = window.innerWidth <= 768;
  const btn = document.getElementById("toggleAcordesBtn");
  
  if (isMobile) {
    const bar = document.getElementById("mobileChordBar");
    if (!bar) return;
    
    const isVisible = bar.style.display === "block";
    bar.style.display = isVisible ? "none" : "block";
    if (btn) btn.innerText = isVisible ? "Mostrar Teclado" : "Ocultar Teclado";
  } else {
    const col = document.getElementById("acordesCol");
    if (!col) return;
    
    const isHidden = col.style.display === "none" || col.style.display === "";
    col.style.display = isHidden ? "block" : "none";
    if (btn) btn.innerText = isHidden ? "Ocultar Teclado" : "Mostrar Teclado";
  }
}

/* ==========================================================
   9. INSERCIÓN, MODIFICACIÓN Y NAVEGACIÓN DE ACORDES
   ========================================================== */
// Inserta un nuevo acorde visual respetando la posición memorizada del cursor sin romper formatos
function insChordVisual(chordText) {
    const area = document.getElementById('lyrics-editor');
    area.focus();

    const sel = window.getSelection();
    let range;

    // Restauramos la posición donde el usuario hizo clic por última vez
    if (savedRange && area.contains(savedRange.commonAncestorContainer)) {
        range = savedRange;
    } else if (sel.rangeCount > 0 && area.contains(sel.anchorNode)) {
        range = sel.getRangeAt(0);
    } else {
        // Si no hay memoria previa, lo ubicamos al final del texto por seguridad
        range = document.createRange();
        range.selectNodeContents(area);
        range.collapse(false);
    }

    sel.removeAllRanges();
    sel.addRange(range);

    // NUEVO MÉTODO: Creamos el nodo limpiamente en el DOM (chau execCommand)
    const id = 'chord-' + Date.now();
    const chip = document.createElement('span');
    chip.id = id;
    chip.className = 'chord-chip';
    chip.contentEditable = "false";
    chip.setAttribute('data-chord', chordText);

    // 🛡️ PROTECCIÓN ANTI-PÉRDIDA DE LETRA:
    // Si el usuario seleccionó o resaltó texto por error, colapsamos la selección al inicio
    // para insertar el acorde ANTES del texto, SIN BORRAR NADA DE LA LETRA.
    if (!range.collapsed) {
        range.collapse(true);
    }
    range.insertNode(chip);

    // Movemos el cursor justo después del acorde
    range.setStartAfter(chip);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    
    // Actualizamos la memoria
    savedRange = range;
    markUnsavedChanges();
    if(navigator.vibrate) navigator.vibrate(10); 
    
    setTimeout(() => {
        const newNode = document.getElementById(id);
        if (newNode) {
            selectChord(newNode); // Pone el acorde en naranja
        }
    }, 10);
}

// Inserta o reemplaza un acorde (si ya hay uno seleccionado en naranja, lo transforma)
function insMob(chordText) {
    if (activeChordNode) {
        activeChordNode.setAttribute('data-chord', chordText);
        markUnsavedChanges();
    } else {
        insChordVisual(chordText);
    }
}

// Inserta un acorde escrito manualmente desde el input secundario con validación estricta
function insManual() {
  const inputEl = document.getElementById('manual-chord-in');
  if (!inputEl) return;
  const v = inputEl.value.trim();
  
  if (!v) return;

  // EXPRESIÓN REGULAR DE VALIDACIÓN MUSICAL
  const chordRegex = /^((?:Do|Re|Mi|Fa|Sol|La|Si)|(?:[A-G]))([#b]?)(m?)(-?)(7?)(sus4|sus2|maj7|6|9)?$/i;

  if (!chordRegex.test(v)) {
      alert("❌ Acorde no válido. Por favor ingresá un formato correcto (Ej: Do, Rem, Sol7, Fa#).");
      inputEl.focus();
      return;
  }

  // Si pasa la validación, lo inserta en el lugar memorizado
  insChordVisual(v); 
  inputEl.value = ""; 
}

// Salta de un acorde a otro hacia adelante (+1) o hacia atrás (-1) de forma inteligente
function jumpToChord(dir) {
    const editor = document.getElementById('lyrics-editor');
    const chords = Array.from(editor.querySelectorAll('.chord-chip'));
    if (chords.length === 0) return;

    let targetChord = null;

    if (activeChordNode) {
        let currentIndex = chords.indexOf(activeChordNode) + dir;
        if (currentIndex >= chords.length) currentIndex = 0;
        if (currentIndex < 0) currentIndex = chords.length - 1;
        targetChord = chords[currentIndex];
    } else {
        const sel = window.getSelection();
        if (!sel.rangeCount) {
            targetChord = chords[dir > 0 ? 0 : chords.length - 1];
        } else {
            const cursorNode = sel.focusNode;
            if (dir > 0) {
                for (let chord of chords) {
                    if (cursorNode.compareDocumentPosition(chord) & Node.DOCUMENT_POSITION_FOLLOWING) {
                        targetChord = chord;
                        break;
                    }
                }
                if (!targetChord) targetChord = chords[0];
            } else {
                for (let i = chords.length - 1; i >= 0; i--) {
                    let chord = chords[i];
                    if (cursorNode.compareDocumentPosition(chord) & Node.DOCUMENT_POSITION_PRECEDING) {
                        targetChord = chord;
                        break;
                    }
                }
                if (!targetChord) targetChord = chords[chords.length - 1];
            }
        }
    }

    if (!targetChord) return;

    selectChord(targetChord);

    const sel = window.getSelection();
    const range = document.createRange();
    range.setStartAfter(targetChord);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
}

// Modifica las alteraciones del acorde activo seleccionado ( Sostenidos #, Bemoles b, Menores m/-, Séptimas 7 )
function modMob(mod) {
    if (activeChordNode) {
        let chord = activeChordNode.getAttribute('data-chord');
        
        // Expresión regular robusta que separa la nota raíz, alteraciones, menores y séptimas
        const m = chord.match(/^((?:Do|Re|Mi|Fa|Sol|La|Si)|(?:[A-G]))([#b]?)(m?)(7?)/i);
        if (!m) return;
        
        let root = m[1];
        let acc = m[2] || "";
        let minor = m[3] || "";
        let sev = m[4] || "";
        
        if (mod === "#") {
            acc = (acc === "#") ? "" : "#";
            if (acc === "#") acc = (acc === "b") ? "" : "#"; // Limpia bemol si ponemos sostenido
        } else if (mod === "b") {
            acc = (acc === "b") ? "" : "b";
        } else if (mod === "m" || mod === "-") { 
            // Alterna la "m" de menor de forma limpia
            minor = (minor.toLowerCase() === "m") ? "" : "m";
        } else if (mod === "7") {
            sev = (sev === "7") ? "" : "7";
        }

        const newChord = root + acc + minor + sev;
        activeChordNode.setAttribute('data-chord', newChord);
        markUnsavedChanges();
    }
}

// Borra el acorde activo seleccionado y reubica la selección en el anterior
function delMob() {
    if (activeChordNode) {
        const nodeToDelete = activeChordNode;
        jumpToChord(-1); 
        if (activeChordNode === nodeToDelete) {
            clearChordSelection();
        }
        nodeToDelete.remove();
        markUnsavedChanges();
    }
}

/* ==========================================================
   10. GESTIÓN DE ARCHIVOS MULTIMEDIA (AUDIO Y YOUTUBE)
   ========================================================== */
async function uploadFile(input, folder, targetInputId) {
  const file = input.files[0];
  if (!file || !currentSong) return;

  const status = document.getElementById("uploadStatus");
  const linkInput = document.getElementById(targetInputId);
  
  if (status) status.textContent = "⏳ Subiendo archivo a Storage...";
  setBusy(true, "Subiendo archivo...");

  try {
    const fileName = `${currentSong.id}_${Date.now()}_${file.name}`;
    const ref = firebase.storage().ref(`canciones/${folder}/${fileName}`);
    await ref.put(file);
    const downloadUrl = await ref.getDownloadURL();
    
    if (linkInput) linkInput.value = downloadUrl;
    if (status) status.textContent = "✅ Archivo subido con éxito.";
    markUnsavedChanges();
    if(folder === 'audios') updateAudioPreview();
  } catch (error) {
    if (status) status.textContent = `❌ Error: ${error.message}`;
  } finally {
    setBusy(false);
  }
}

// Actualiza la vista previa del reproductor multimedia (YouTube, Google Drive o MP3 directo)
function updateAudioPreview() {
  const linkInput = document.getElementById("m-audio-in");
  if (!linkInput) return;
  const link = linkInput.value.trim();
  const container = document.getElementById("audioPreviewContainer");
  const wrapper = document.getElementById("playerWrapper");

  if (!link) { 
    if (container) container.style.display = "none"; 
    if (wrapper) wrapper.innerHTML = ""; 
    return; 
  }

  if (container) container.style.display = "block";
  if (wrapper) wrapper.innerHTML = "";

  // 1. Reproductor para enlaces de YouTube
  if (link.includes("youtube.com") || link.includes("youtu.be")) {
    let videoId = "";
    try {
      if (link.includes("v=")) videoId = link.split("v=")[1].split("&")[0];
      else videoId = link.split("/").pop().split("?")[0];
      if (wrapper) wrapper.innerHTML = `<iframe width="100%" height="180" src="https://www.youtube.com/embed/${videoId}" frameborder="0" allowfullscreen style="border-radius:8px; border:none;"></iframe>`;
    } catch (e) {
      if (wrapper) wrapper.innerHTML = '<p style="color:red; font-size:12px;">Error en link de YouTube</p>';
    }
  } 
  // 2. Botón de acceso directo para Google Drive
  else if (link.includes("drive.google.com")) {
    let fileId = "";
    try {
      const match = link.match(/[-\w]{25,}/);
      fileId = match ? match[0] : "";
      if (fileId && wrapper) {
        wrapper.innerHTML = `
          <div style="background:rgba(255,255,255,0.05); border:1px dashed #4DB6AC; padding:15px; border-radius:8px; text-align:center;">
            <div style="margin-bottom:10px; color:#aaa; font-size:11px;">
              Archivo de Google Drive detectado
            </div>
            <a href="${link}" target="_blank" 
               style="display:inline-block; background:#2196F3; color:white; padding:8px 16px; border-radius:20px; text-decoration:none; font-size:12px; font-weight:bold; box-shadow: 0 4px 10px rgba(0,0,0,0.3);">
               ▶️ REPRODUCIR EN DRIVE
            </a>
            <p style="font-size:9px; color:#666; margin-top:8px; line-height:1.2;">
              Por seguridad de Google, el audio se abre en pestaña nueva.
            </p>
          </div>`;
      }
    } catch (e) { if (wrapper) wrapper.innerHTML = '<p style="color:red; font-size:11px;">Error al procesar Drive</p>'; }
  }
  // 3. Reproductor nativo de audio estándar (MP3 / Firebase Storage)
  else {
    if (wrapper) {
      wrapper.innerHTML = `
        <audio controls style="width:100%; height:35px;">
          <source src="${link}" type="audio/mpeg">
        </audio>
      `;
      const audio = wrapper.querySelector('audio');
      if (audio) audio.load();
    }
  }
}

/* ==========================================================
   11. GUARDADO Y PUBLICACIÓN GLOBAL EN FIREBASE
   ========================================================== */
// Guarda los cambios de la canción activa en la colección de borradores
async function saveBorrador() {
  if (!currentSong) return; 
  setBusy(true, "Guardando...");
  
  const editorArea = document.getElementById('lyrics-editor');
  const rawText = isEditMode ? editorArea.innerText : Render.toRaw(editorArea);

  // Armamos el objeto base
  const upd = { 
    ...currentSong, 
    lyrics: esToUs(rawText), 
    key: document.getElementById('m-key-sel').value, 
    rhythm: document.getElementById('m-rhythm-in').value, 
    artist: document.getElementById('m-artist-in').value, 
    album: document.getElementById('m-album-in').value, 
    copyright: document.getElementById('m-copyright-in').value, 
    biography: document.getElementById('m-biography-in').value, 
    sheetMusicLink: document.getElementById('m-sheet-in').value, 
    link: document.getElementById('m-audio-in').value,
    moments: getSelectedMoments()
  };

  // 🚀 FILTRO DE SEGURIDAD: Eliminamos cualquier propiedad que esté vacía ("") 
  // para no contaminar Firebase
  Object.keys(upd).forEach(key => {
    if (upd[key] === "" || upd[key] === null) {
      delete upd[key];
    }
  });

  // Manejo especial del año (si existe, que sea número, si no, que no exista)
  const yearVal = parseInt(document.getElementById('m-year-in').value);
  if (!isNaN(yearVal)) {
    upd.year = yearVal;
  }
  
  try { 
    await db.ref(`canciones_borrador/${currentSong.id}`).update(upd); 

    // 🚀 ACTUALIZACIÓN INMEDIATA DE MEMORIA LOCAL (Sin requerir F5 ni gasto extra en Firebase)
    if (currentSong && currentSong.id) {
      Object.assign(currentSong, upd);
      const idx = allSongs.findIndex(s => s.id === currentSong.id);
      if (idx !== -1) {
        allSongs[idx] = { ...allSongs[idx], ...upd };
      } else {
        allSongs.push({ ...currentSong });
      }
      populateSongFilters();
      filterSongs();
    }

    hasUnsavedChanges = false;
    logAuditoriaWeb("EDICIÓN CANCIÓN WEB", `Modificados acordes/letra de "${currentSong.title || currentSong.id}"`, "global");
    alert("✅ Cambios guardados en Borrador.");
  } catch (e) { 
    alert("Error al guardar."); 
  } 
  setBusy(false);
}

let pendingNewVersion = ""; // Variable temporal para guardar la versión a publicar

// Abre el modal glaseado y calcula el número de versión
function confirmPublish() {
  // 1. Limpiamos y validamos la versión global actual de forma segura
  let currentVerStr = globalVer && globalVer.trim() !== "" ? globalVer : "3.000";
  let p = currentVerStr.split('.'); 
  
  // Si no tiene el formato de puntos, lo forzamos a una base válida
  if (p.length < 2) {
    p = ["3", "000"];
  }

  // Calculamos el siguiente número incrementando el último segmento
  let lastSegment = parseInt(p[p.length - 1]);
  if (isNaN(lastSegment)) lastSegment = 0;

  pendingNewVersion = p[0] + "." + String(lastSegment + 1).padStart(3, '0');

  // 2. Cargamos los textos en tu diseño visual
  const oldVerEl = document.getElementById("pub-old-ver");
  const newVerEl = document.getElementById("pub-new-ver");
  if (oldVerEl) oldVerEl.innerText = "v" + currentVerStr;
  if (newVerEl) newVerEl.innerText = "v" + pendingNewVersion;

  // 3. Mostramos la pantalla flotante
  const dlg = document.getElementById("publish-dialog");
  if (dlg) dlg.style.display = "flex";
}

// Publica oficialmente todos los borradores (Se ejecuta al tocar "SÍ, PUBLICAR")
async function executePublish() {
  // 1. Guardamos el valor en una constante local por seguridad antes de tocar nada
  const versionToPublish = pendingNewVersion;

  if (!versionToPublish || versionToPublish.trim() === "") {
    alert("❌ Error: No se pudo calcular una versión válida.");
    closePublishDialog();
    setBusy(false);
    return;
  }

  setBusy(true, "Publicando...");
  
  try {
    const snap = await db.ref('canciones_borrador').get();
    
    if (snap.exists()) {
      await db.ref('canciones_base').set(snap.val()); 
      await db.ref('version').set(versionToPublish); 
      logAuditoriaWeb("PUBLICAR CANCIONERO WEB", `Publicado cancionero completo v${versionToPublish} en línea`, "global");

      // Cerramos el modal recién ahora que ya se guardó con éxito
      closePublishDialog(); 
      
      alert("🎉 Publicación Exitosa. Nueva versión oficial: v" + versionToPublish);
    } else {
      alert("❌ No hay canciones en borrador para publicar.");
      closePublishDialog();
    }
  } catch (e) { 
    alert("Error en la publicación: " + e.message);
    closePublishDialog();
  } finally { 
    setBusy(false); 
  }
}

// Cierra el modal glaseado si el usuario cancela o termina de publicar
function closePublishDialog() {
  const dlg = document.getElementById("publish-dialog");
  if (dlg) dlg.style.display = "none";
  pendingNewVersion = ""; 
}

/* ==========================================================
   12. FUNCIONES AUXILIARES DE TRADUCCIÓN Y ESTADOS DE CARGA
   ========================================================== */
// Traduce notación científica americana (C, D, E) a española (Do, Re, Mi) para el editor
function usToEs(t) { 
  return (t||"").replace(/\[([^\]]+)\]/g, (m, c) => { 
    const r = c.match(/^([A-G])([#b]?)(.*)/); 
    if (!r) return m; 
    return `[${{"C":"Do","D":"Re","E":"Mi","F":"Fa","G":"Sol","A":"La","B":"Si"}[r[1]]}${r[2]}${r[3]}]`; 
  }); 
}

// Traduce notación española (Do, Re, Mi) a científica americana (C, D, E) para guardar
function esToUs(t) { 
  return (t||"").replace(/\[([^\]]+)\]/g, (m, c) => { 
    const roots = ["Sol","Do","Re","Mi","Fa","La","Si"]; 
    for (let r of roots) { 
      if (c.startsWith(r)) { 
        let a = "", rest = c.slice(r.length); 
        if (rest.startsWith("#") || rest.startsWith("b")) { 
          a = rest[0]; 
          rest = rest.slice(1); 
        } 
        return `[${{"Do":"C","Re":"D","Mi":"E","Fa":"F","Sol":"G","La":"A","Si":"B"}[r]}${a}${rest}]`; 
      } 
    } 
    return m; 
  }); 
}

// Muestra u oculta la pantalla flotante de carga / procesos pesados
function setBusy(on, t) { 
  const overlay = document.getElementById('busy-overlay');
  const text = document.getElementById('busy-text');
  if (overlay) overlay.style.display = on ? 'flex' : 'none'; 
  if (text) text.innerText = t || "Cargando..."; 
}

// ==========================================================
// AUTO-EXPANSIÓN DEL CUADRO DE BIOGRAFÍA
// ==========================================================
function autoExpandBio() { 
  const el = document.getElementById('m-biography-in'); 
  if (!el) return;
  el.style.height = 'auto'; // Resetea la altura para recalcular
  el.style.height = (el.scrollHeight) + 'px'; // Se adapta al contenido real
}


/* ==========================================================
   13. MÓDULO DE GESTIÓN DE ANUNCIOS PARROQUIALES
   ========================================================== */
let allAnnouncements = {};
let currentAnnKey = null;
let currentAnnouncementsRef = null;
let isViewingArchive = false; // 🚀 NUEVO: Controla si vemos activos o archivados

// 1. CARGA DE ANUNCIOS Y CONTROL DE VISTAS
function loadAnnouncementsModule(communities, role) {
    const selector = document.getElementById('community-selector');
    if (!selector) return;
    
    selector.innerHTML = '';
    
    if (role === 'super_admin') {
        const opt = document.createElement('option');
        opt.value = 'anuncios_globales';
        opt.text = '🌎 Anuncio Global (Todas las comunidades)';
        // 🎨 ARREGLO VISUAL: Fondo oscuro y letra blanca
        opt.style.background = "#1e1e1e"; 
        opt.style.color = "#ffffff";
        selector.appendChild(opt);
    }

    if (communities && communities.length > 0) {
        communities.forEach(com => {
            const opt = document.createElement('option');
            
            opt.value = com.path;
            // 🚀 Usamos el nombre real que buscamos en auth.js
            opt.text = `⛪ ${com.nombre.toUpperCase()}`;
            
            // 🎨 ARREGLO VISUAL: Fondo oscuro y letra blanca
            opt.style.background = "#1e1e1e"; 
            opt.style.color = "#ffffff";
            
            selector.appendChild(opt);
        });
    }

    selector.onchange = () => {
        reloadAnnouncementsList();
        newAnnouncement(); 
    };

    if (selector.options.length > 0) {
        selector.onchange();
    }
}


// 🚀 NUEVO: Botón para alternar entre Activos y Archivados
function toggleArchiveView() {
    isViewingArchive = !isViewingArchive;
    
    const titleLabel = document.getElementById('ann-list-title');
    const toggleBtn = document.getElementById('btn-toggle-archive');
    
    if (isViewingArchive) {
        titleLabel.innerText = "ANUNCIOS ARCHIVADOS";
        titleLabel.style.color = "var(--warning)";
        toggleBtn.innerText = "VER ACTIVOS 📢";
        toggleBtn.style.background = "var(--warning)";
        toggleBtn.style.color = "black";
    } else {
        titleLabel.innerText = "ANUNCIOS ACTIVOS";
        titleLabel.style.color = "var(--primary)";
        toggleBtn.innerText = "ARCHIVO 📦";
        toggleBtn.style.background = "rgba(255,255,255,0.1)";
        toggleBtn.style.color = "white";
    }
    
    reloadAnnouncementsList();
    newAnnouncement();
}

// 🚀 NUEVO: Recarga la lista leyendo la ruta correcta según el modo actual
function reloadAnnouncementsList() {
    const selectedPath = document.getElementById('community-selector').value;
    const isGlobal = (selectedPath === 'anuncios_globales');
    let targetDbPath = '';

    // Cambiamos el nodo dependiendo de qué estemos viendo
    if (isViewingArchive) {
        targetDbPath = isGlobal ? 'anuncios_globales_archivados' : `${selectedPath}/anuncios_archivados`;
    } else {
        targetDbPath = isGlobal ? 'anuncios_globales' : `${selectedPath}/anuncios`;
    }
    
    console.log("🔍 Intentando leer ruta Firebase:", targetDbPath); // DEBUG
    
    if (currentAnnouncementsRef) currentAnnouncementsRef.off('value');
    
    currentAnnouncementsRef = db.ref(targetDbPath);
    currentAnnouncementsRef.on('value', snap => {
        console.log("📦 Datos recibidos:", snap.val()); // DEBUG
        allAnnouncements = snap.val() || {};
        renderAnnouncementList();
    });
}

function renderAnnouncementList() {
    const res = document.getElementById('announcement-list');
    if (!res) return;
    res.innerHTML = "";

    // Filtramos para ignorar nodos basura y ordenamos
    Object.entries(allAnnouncements).forEach(([key, ann]) => {
        
        // 🛡️ ESCUDO ANTI-CRASH: Evita que la lista se rompa si Firebase devuelve un dato vacío
        if (!ann || typeof ann !== 'object') return;

        const div = document.createElement('div');
        div.className = `result-item glass ${currentAnnKey === key ? 'active' : ''}`;
        
        // Si está en archivo, le ponemos un tint naranja para diferenciar visualmente
        const borderStyle = isViewingArchive ? 'border-left: 3px solid var(--warning);' : '';

        div.innerHTML = `
            <div style="display:flex; align-items:center; gap:10px; ${borderStyle} padding-left:5px;">
                ${ann.imagenUrl ? `<img src="${ann.imagenUrl}" width="36" height="36" style="border-radius:6px; object-fit:cover">` : `<span class="material-symbols-outlined" style="font-size:24px; color:${isViewingArchive ? 'var(--warning)' : 'var(--primary)'}">${isViewingArchive ? 'inventory_2' : 'campaign'}</span>`}
                <div style="flex:1; overflow:hidden;">
                    <div style="font-weight:bold; white-space:nowrap; text-overflow:ellipsis; overflow:hidden;">${ann.titulo || 'Sin Título'}</div>
                    <div style="font-size:10px; opacity:0.6">${ann.fecha || 'Sin fecha'}</div>
                </div>
            </div>
        `;
        div.onclick = () => loadSingleAnnouncement(key, ann);
        res.appendChild(div);
    });
}

function isTabActive(tabName) {
  const activeTab = document.querySelector('.tab-btn.active');
  return activeTab && activeTab.id === 'tab-' + tabName;
}

function autoExpandAnnText(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.max(100, el.scrollHeight) + 'px';
}

// 2. GESTIÓN DE LA UI DEL EDITOR Y BOTONES
function loadSingleAnnouncement(key, ann) {
    currentAnnKey = key;
    document.getElementById('ann-title').value = ann.titulo || "";
    const annTextEl = document.getElementById('ann-text');
    if (annTextEl) {
      annTextEl.value = ann.texto || "";
      autoExpandAnnText(annTextEl);
    }
    document.getElementById('ann-date-label').value = ann.fecha || "";
    document.getElementById('ann-expiry').value = ann.fechaVencimiento || "";
    document.getElementById('ann-image-url').value = ann.imagenUrl || "";
    document.getElementById('ann-btn-text').value = ann.linkTexto || "";
    document.getElementById('ann-btn-url').value = ann.link || "";
    
    const prev = document.getElementById('flyer-preview');
    const img = document.getElementById('ann-img-preview');
    if (ann.imagenUrl) { 
        prev.style.display = 'block'; 
        img.src = ann.imagenUrl; 
    } else { 
        prev.style.display = 'none'; 
    }

    // 🚀 LÓGICA DE BOTONES SEGÚN EL MODO EN EL HEADER
    const actionBtn = document.getElementById('ann-top-action-btn');
    const saveBtn = document.getElementById('ann-top-save-btn');
    
    if (actionBtn) actionBtn.style.display = isTabActive('announcements') ? 'inline-flex' : 'none';

    if (isViewingArchive) {
        // Modo Restaurar
        if (actionBtn) {
          actionBtn.innerText = "RESTAURAR ♻️";
          actionBtn.style.color = "var(--primary)";
          actionBtn.style.borderColor = "var(--primary)";
          actionBtn.style.background = "rgba(77,182,172,0.1)";
        }
        if (saveBtn) saveBtn.style.display = 'none'; // No se edita en el archivo
    } else {
        // Modo Archivar
        if (actionBtn) {
          actionBtn.innerText = "ARCHIVAR 📦";
          actionBtn.style.color = "var(--warning)";
          actionBtn.style.borderColor = "var(--warning)";
          actionBtn.style.background = "rgba(245,158,11,0.15)";
        }
        if (saveBtn) saveBtn.style.display = isTabActive('announcements') ? 'inline-flex' : 'none';
    }

    renderAnnouncementList();
}

function newAnnouncement() {
    currentAnnKey = null;
    document.getElementById('ann-title').value = "";
    const annTextEl = document.getElementById('ann-text');
    if (annTextEl) {
      annTextEl.value = "";
      autoExpandAnnText(annTextEl);
    }
    document.getElementById('ann-date-label').value = "";
    document.getElementById('ann-expiry').value = "";
    document.getElementById('ann-image-url').value = "";
    document.getElementById('ann-btn-text').value = "";
    document.getElementById('ann-btn-url').value = "";
    
    document.getElementById('flyer-preview').style.display = 'none';
    const actionBtn = document.getElementById('ann-top-action-btn');
    if (actionBtn) actionBtn.style.display = 'none';

    const saveBtn = document.getElementById('ann-top-save-btn');
    if (saveBtn) saveBtn.style.display = isTabActive('announcements') ? 'inline-flex' : 'none';

    renderAnnouncementList();
}

async function saveAnnouncement() {
    const title = document.getElementById('ann-title').value.trim();
    const text = document.getElementById('ann-text').value.trim();
    if(!title || !text) return alert("❌ Título y Mensaje son obligatorios.");

    setBusy(true, "Guardando anuncio...");

    const selectedPath = document.getElementById('community-selector').value;
    const isGlobal = (selectedPath === 'anuncios_globales');
    const key = currentAnnKey || Date.now().toString();
    
    const targetPath = isGlobal ? `anuncios_globales/${key}` : `${selectedPath}/anuncios/${key}`;

    // 🚀 CONSTRUCCIÓN LIMPIA: Solo agregamos campos si tienen datos reales (Adiós strings vacíos y adiós 'id' interno)
    const data = {
        titulo: title,
        texto: text,
        esGlobal: isGlobal
    };

    const fechaVal = document.getElementById('ann-date-label').value.trim();
    if (fechaVal) data.fecha = fechaVal;

    const fechaVencVal = document.getElementById('ann-expiry').value;
    if (fechaVencVal) data.fechaVencimiento = fechaVencVal;

    const imagenUrlVal = document.getElementById('ann-image-url').value.trim();
    if (imagenUrlVal) data.imagenUrl = imagenUrlVal;

    const linkVal = document.getElementById('ann-btn-url').value.trim();
    if (linkVal) data.link = linkVal;

    const linkTextoVal = document.getElementById('ann-btn-text').value.trim();
    if (linkTextoVal) data.linkTexto = linkTextoVal;

    try {
        await db.ref(targetPath).set(data);
        alert("✅ Anuncio guardado con éxito.");
        newAnnouncement();
    } catch(e) { 
        alert("Error al guardar: " + e.message); 
    } finally { 
        setBusy(false); 
    }
}

// 3. ARCHIVAR Y RESTAURAR LÓGICO
function handleAnnouncementAction() {
    if (isViewingArchive) {
        restoreAnnouncement();
    } else {
        archiveAnnouncement();
    }
}

async function archiveAnnouncement() {
    if(!currentAnnKey || !confirm("⚠️ ¿Mover este anuncio al archivo? Quedará guardado por 180 días en el historial antes de su eliminación definitiva.")) return;
    
    setBusy(true, "Archivando...");
    const selectedPath = document.getElementById('community-selector').value;
    const isGlobal = (selectedPath === 'anuncios_globales');
    
    const activePath = isGlobal ? `anuncios_globales/${currentAnnKey}` : `${selectedPath}/anuncios/${currentAnnKey}`;
    const archivePath = isGlobal ? `anuncios_globales_archivados/${currentAnnKey}` : `${selectedPath}/anuncios_archivados/${currentAnnKey}`;

    try {
        const anuncioToArchive = { ...allAnnouncements[currentAnnKey] };
        anuncioToArchive.fecha_archivado = Date.now(); 

        await db.ref(archivePath).set(anuncioToArchive);
        await db.ref(activePath).remove();
        
        alert("📦 Anuncio archivado correctamente.");
        newAnnouncement();
    } catch(e) { 
        alert("Error al archivar: " + e.message); 
    } finally { 
        setBusy(false); 
    }
}

async function restoreAnnouncement() {
    if(!currentAnnKey || !confirm("♻️ ¿Restaurar este anuncio? Volverá a estar visible inmediatamente en la app.")) return;
    
    setBusy(true, "Restaurando...");
    const selectedPath = document.getElementById('community-selector').value;
    const isGlobal = (selectedPath === 'anuncios_globales');
    
    const activePath = isGlobal ? `anuncios_globales/${currentAnnKey}` : `${selectedPath}/anuncios/${currentAnnKey}`;
    const archivePath = isGlobal ? `anuncios_globales_archivados/${currentAnnKey}` : `${selectedPath}/anuncios_archivados/${currentAnnKey}`;

    try {
        const anuncioToRestore = { ...allAnnouncements[currentAnnKey] };
        delete anuncioToRestore.fecha_archivado; // Le sacamos la marca de muerte
        
        await db.ref(activePath).set(anuncioToRestore);
        await db.ref(archivePath).remove();
        
        alert("📢 Anuncio restaurado. Ya está activo nuevamente.");
        newAnnouncement();
    } catch(e) { 
        alert("Error al restaurar: " + e.message); 
    } finally { 
        setBusy(false); 
    }
}

// 4. SUBIDA DE IMÁGENES A STORAGE (CORREGIDA)
async function uploadFlyer(input) {
    const file = input.files[0];
    if (!file) return;

    if (typeof setBusy === "function") setBusy(true, "Subiendo Flyer...");
    try {
        const fileName = `ann_${Date.now()}_${file.name}`;
        // 🚀 FIX: Usamos firebase.storage() en lugar de la variable global suelta
        const ref = firebase.storage().ref(`anuncios/images/${fileName}`);
        await ref.put(file);
        const url = await ref.getDownloadURL();
        
        document.getElementById('ann-image-url').value = url;
        document.getElementById('flyer-preview').style.display = 'block';
        document.getElementById('ann-img-preview').src = url;
        
        if (typeof markUnsavedChanges === 'function') markUnsavedChanges();
        alert("✅ Flyer subido con éxito.");
    } catch (e) { 
        alert("Error al subir: " + e.message); 
    } finally { 
        if (typeof setBusy === "function") setBusy(false); 
    }
}

/* ==========================================================
   14. MÓDULO DE GESTIÓN DE GUIONES LITÚRGICOS
   ========================================================== */
let allScripts = {};
let currentScriptKey = null;
let currentScriptsRef = null;
let isViewingScriptArchive = false;
let easyMDEInstance = null;

function toggleScriptArchiveView() {
    isViewingScriptArchive = !isViewingScriptArchive;
    const titleLabel = document.getElementById('script-list-title');
    const toggleBtn = document.getElementById('btn-toggle-script-archive');
    
    if (isViewingScriptArchive) {
        titleLabel.innerText = "BAÚL DE GUIONES";
        titleLabel.style.color = "var(--warning)";
        toggleBtn.innerText = "VER ACTIVOS 📜";
        toggleBtn.style.background = "var(--warning)";
        toggleBtn.style.color = "black";
    } else {
        titleLabel.innerText = "GUIONES ACTIVOS";
        titleLabel.style.color = "var(--primary)";
        toggleBtn.innerText = "ARCHIVO 📦";
        toggleBtn.style.background = "rgba(255,255,255,0.1)";
        toggleBtn.style.color = "white";
    }
    reloadScriptsList();
    newScript();
}

function reloadScriptsList() {
    const selectedPath = document.getElementById('script-community-selector').value;
    if (!selectedPath) return;
    
    const isGlobal = (selectedPath === 'anuncios_globales');
    let targetDbPath = isViewingScriptArchive 
        ? (isGlobal ? 'guiones_globales_archivados' : `${selectedPath}/guiones_archivados`)
        : (isGlobal ? 'guiones_globales' : `${selectedPath}/guiones`);
    
    if (currentScriptsRef) currentScriptsRef.off('value');
    
    currentScriptsRef = db.ref(targetDbPath);
    currentScriptsRef.on('value', snap => {
        allScripts = snap.val() || {};
        renderScriptList();
    });
}

function renderScriptList() {
    const res = document.getElementById('script-list');
    if (!res) return;
    res.innerHTML = "";

    // Convertimos a array y ordenamos por fecha descendente
    const sortedScripts = Object.entries(allScripts)
        .filter(([_, g]) => g && typeof g === 'object')
        .sort((a, b) => (b[1].date || "").localeCompare(a[1].date || ""));

    sortedScripts.forEach(([key, g]) => {
        const div = document.createElement('div');
        div.className = `result-item glass ${currentScriptKey === key ? 'active' : ''}`;
        const borderStyle = isViewingScriptArchive ? 'border-left: 3px solid var(--warning);' : '';

        // Formatear fecha a dd/mm/yyyy si es posible
        let fechaLegible = g.date;
        if (g.date && g.date.includes('-')) {
            const parts = g.date.split('-');
            if (parts.length === 3) fechaLegible = `${parts[2]}/${parts[1]}/${parts[0]}`;
        }

        // 🚀 EL FIX: Calculamos el color del ícono dinámicamente
        const iconColor = (currentScriptKey === key) 
            ? '#ffffff' // Blanco puro cuando está seleccionado
            : (isViewingScriptArchive ? 'var(--warning)' : 'var(--primary)'); // Color normal si no está seleccionado

        div.innerHTML = `
            <div style="display:flex; align-items:center; gap:10px; ${borderStyle} padding-left:5px;">
                <span class="material-symbols-outlined" style="font-size:24px; color:${iconColor}; transition: color 0.2s;">description</span>
                <div style="flex:1; overflow:hidden;">
                    <div style="font-weight:bold; white-space:nowrap; text-overflow:ellipsis; overflow:hidden;">${g.title || 'Sin Título'}</div>
                    <div style="font-size:10px; opacity:0.6">${fechaLegible || 'Sin fecha'}</div>
                </div>
            </div>
        `;
        div.onclick = () => {
            if (hasUnsavedChanges && !confirm("⚠️ Tenés cambios sin guardar en este guion. ¿Seguro que querés salir y perderlos? (Atte: El programador sin finde)")) return;
            loadSingleScript(key, g);
        };
        res.appendChild(div);
    });
}

function loadSingleScript(key, g) {
    currentScriptKey = key;
    document.getElementById('script-title').value = g.title || "";
    document.getElementById('script-date').value = g.date || "";
    if (easyMDEInstance) easyMDEInstance.value(g.content || "");
    
    const actionBtn = document.getElementById('script-top-action-btn');
    const saveBtn = document.getElementById('script-top-save-btn');
    if (actionBtn) actionBtn.style.display = 'inline-flex';

    if (isViewingScriptArchive) {
        if (actionBtn) {
          actionBtn.innerText = "RESTAURAR ♻️";
          actionBtn.style.color = "var(--primary)";
          actionBtn.style.borderColor = "var(--primary)";
          actionBtn.style.background = "rgba(77,182,172,0.1)";
        }
        if (saveBtn) saveBtn.style.display = 'none';
    } else {
        if (actionBtn) {
          actionBtn.innerText = "ARCHIVAR 📦";
          actionBtn.style.color = "var(--warning)";
          actionBtn.style.borderColor = "var(--warning)";
          actionBtn.style.background = "rgba(245,158,11,0.15)";
        }
        if (saveBtn) saveBtn.style.display = 'inline-flex';
    }
    renderScriptList();
    hasUnsavedChanges = false;
}

function newScript() {
    currentScriptKey = null;
    document.getElementById('script-title').value = "";
    document.getElementById('script-date').value = new Date().toISOString().split('T')[0];
    if (easyMDEInstance) easyMDEInstance.value("");
    
    const actionBtn = document.getElementById('script-top-action-btn');
    if (actionBtn) actionBtn.style.display = 'none';

    const saveBtn = document.getElementById('script-top-save-btn');
    if (saveBtn) saveBtn.style.display = 'inline-flex';
    renderScriptList();
    hasUnsavedChanges = false;
}

async function saveScript() {
    const title = document.getElementById('script-title').value.trim();
    const date = document.getElementById('script-date').value;
    const content = easyMDEInstance ? easyMDEInstance.value().trim() : "";
    
    if(!title || !content || !date) return alert("❌ Título, Fecha y Contenido son obligatorios.");

    // 🚀 NUEVO: Validación de duplicados
    // Recorremos allScripts para ver si hay coincidencias exactas de título y fecha
    const isDuplicate = Object.entries(allScripts || {}).some(([key, script]) => {
        // Ignoramos el guion actual (si estamos editando) para que nos deje guardar nuestros propios cambios
        if (key === currentScriptKey) return false; 
        
        // Comparamos ignorando mayúsculas/minúsculas para ser más precisos con nulo-guard
        const sTitle = (script && script.title ? script.title : "").toLowerCase();
        const sDate = script && script.date ? script.date : "";
        return sTitle === title.toLowerCase() && sDate === date;
    });

    if (isDuplicate) {
        return alert("⚠️ ¡Alto ahí! Ya existe otro guion con ese mismo título y fecha. Cambiá alguno de los dos para no generar duplicados.");
    }
   
    setBusy(true, "Guardando guion...");
    const selectedPath = document.getElementById('script-community-selector').value;
    const isGlobal = (selectedPath === 'anuncios_globales');
    const key = currentScriptKey || Date.now().toString();
    
    const targetPath = isGlobal ? `guiones_globales/${key}` : `${selectedPath}/guiones/${key}`;

    const data = { id: key, title: title, date: date, content: content };

    try {
        await db.ref(targetPath).set(data);
        alert("✅ Guion guardado con éxito.");
        newScript();
    } catch(e) { 
        alert("Error al guardar: " + e.message); 
    } finally { 
        setBusy(false); 
    }
}

function handleScriptAction() {
    if (isViewingScriptArchive) restoreScript(); else archiveScript();
}

async function archiveScript() {
    if(!currentScriptKey || !confirm("⚠️ ¿Mover este guion al baúl?")) return;
    setBusy(true, "Archivando...");
    
    const selectedPath = document.getElementById('script-community-selector').value;
    const isGlobal = (selectedPath === 'anuncios_globales');
    const activePath = isGlobal ? `guiones_globales/${currentScriptKey}` : `${selectedPath}/guiones/${currentScriptKey}`;
    const archivePath = isGlobal ? `guiones_globales_archivados/${currentScriptKey}` : `${selectedPath}/guiones_archivados/${currentScriptKey}`;

    try {
        const guionToArchive = { ...allScripts[currentScriptKey] };
        guionToArchive.fecha_archivado = Date.now(); 
        await db.ref(archivePath).set(guionToArchive);
        await db.ref(activePath).remove();
        alert("📦 Guion archivado correctamente.");
        newScript();
    } catch(e) { alert("Error al archivar: " + e.message); } 
    finally { setBusy(false); }
}

async function restoreScript() {
    if(!currentScriptKey || !confirm("♻️ ¿Restaurar este guion?")) return;
    setBusy(true, "Restaurando...");
    
    const selectedPath = document.getElementById('script-community-selector').value;
    const isGlobal = (selectedPath === 'anuncios_globales');
    const activePath = isGlobal ? `guiones_globales/${currentScriptKey}` : `${selectedPath}/guiones/${currentScriptKey}`;
    const archivePath = isGlobal ? `guiones_globales_archivados/${currentScriptKey}` : `${selectedPath}/guiones_archivados/${currentScriptKey}`;

    try {
        const guionToRestore = { ...allScripts[currentScriptKey] };
        delete guionToRestore.fecha_archivado;
        await db.ref(activePath).set(guionToRestore);
        await db.ref(archivePath).remove();
        alert("📜 Guion restaurado y activo.");
        newScript();
    } catch(e) { alert("Error al restaurar: " + e.message); } 
    finally { setBusy(false); }
}

// ==========================================================
// 🙏 MÓDULO DE GESTIÓN DE ORACIONES (BLOQUES DINÁMICOS)
// ==========================================================

let allPrayers = {};
let currentPrayerKey = null;

// --- LISTA MAESTRA DE CATEGORÍAS DE ORACIONES ---
const PRAYER_CATEGORIES_LIST = [
  'Oraciones Principales',
  'Santo Rosario',
  'Vía Crucis',
  'Oraciones a María',
  'Espíritu Santo',
  'Novenas y Triduos',
  'Oraciones de la Misa',
  'Oraciones Diarias',
  'Santos y Devociones',
  'Otras Oraciones',
];

let activePrayerRefs = [];

// 1. CARGA DEL MÓDULO CON CONTROL DE PERMISOS JERÁRQUICO MULTI-ACCESO
function loadPrayersModule(communities, role) {
    if (activePrayerRefs && activePrayerRefs.length > 0) {
        activePrayerRefs.forEach(ref => {
            try { ref.off('value'); } catch(_) {}
        });
        activePrayerRefs = [];
    }

    allPrayers = {};
    const localSelector = document.getElementById('prayer-local-destination');
    const containerDestino = document.getElementById('prayer-local-destination-container');

    if (!localSelector || !containerDestino) return;
    localSelector.innerHTML = '';

    const levelContainer = document.getElementById('prayer-level-container');
    if (levelContainer) levelContainer.style.display = 'flex';

    const optionOficial = document.querySelector('#prayer-level option[value="oficial"]');
    if (optionOficial) {
        optionOficial.style.display = (role === 'super_admin') ? 'block' : 'none';
    }

    // 2. LLENAR EL SELECTOR LOCAL CON LAS COMUNIDADES / CAPILLAS AUTORIZADAS
    let comunidadesProcesadas = [];
    
    // Convertimos a Array sin importar en qué formato mande los datos el auth.js
    if (communities) {
        if (Array.isArray(communities)) {
            comunidadesProcesadas = communities;
        } else if (typeof communities === 'object') {
            comunidadesProcesadas = Object.values(communities);
        }
    }

    if (comunidadesProcesadas.length > 0) {
        comunidadesProcesadas.forEach(com => {
            if (!com || !com.path) return; // 🛡️ Si hay un dato corrupto, lo salta sin romper nada

            // Crear la opción visual en el selector
            const opt = document.createElement('option');
            opt.value = `${com.path}/oraciones`;
            opt.text = `⛪ ${(com.nombre || 'Comunidad').toUpperCase()}`;
            opt.style.background = "#1e1e1e";
            opt.style.color = "#ffffff";
            localSelector.appendChild(opt);
            tieneOpcionesLocales = true;

            // Leer las oraciones de esa comunidad limpiando suscripciones anteriores
            const pRef = db.ref(`${com.path}/oraciones`);
            activePrayerRefs.push(pRef);
            pRef.on('value', snap => {
                if (snap.exists()) {
                    procesarNodos(snap.val(), 'local', com.nombre || 'Local', `${com.path}/oraciones`);
                } else {
                    // 🚀 FIX: Si la comunidad existe pero aún no tiene oraciones guardadas,
                    // forzamos el renderizado igual para que la lista muestre "No hay oraciones" 
                    // de forma prolija en lugar de romperse.
                    renderPrayerList(); 
                }
            });
        });
    }

    // Si es super_admin, traemos TODAS las comunidades con blindaje
    if (role === 'super_admin') {
        db.ref('comunidades').once('value', snap => {
            const comps = snap.val() || {};
            Object.keys(comps).forEach(cId => {
                const com = comps[cId];
                if (!com) return; // 🛡️ Blindaje anti-nulos que cortaba la carga

                const comPath = `comunidades/${cId}`;

                // Sede principal
                const exists = Array.from(localSelector.options).some(o => o.value === `${comPath}/oraciones`);
                if (!exists) {
                    const optSede = document.createElement('option');
                    optSede.value = `${comPath}/oraciones`;
                    optSede.text = `⛪ ${(com.nombre || cId).toUpperCase()} (Sede Principal)`;
                    optSede.style.background = "#1e1e1e";
                    optSede.style.color = "#ffffff";
                    localSelector.appendChild(optSede);
                    tieneOpcionesLocales = true;
                }

                // 🚀 FIX HÍBRIDO: Leemos el viejo (sub_nodes) y el nuevo (sub_nodos) para no perder nada histórico
                const subNodos = com.sub_nodos || com.sub_nodes || com.capillas || {};
                Object.keys(subNodos).forEach(subId => {
                    const cap = subNodos[subId];
                    if (!cap) return;

                    // Armamos la ruta obligando a que use sub_nodos para guardar compatible con Flutter
                    const subPath = `${comPath}/sub_nodos/${subId}`;
                    const subExists = Array.from(localSelector.options).some(o => o.value === `${subPath}/oraciones`);
                    if (!subExists) {
                        const optSub = document.createElement('option');
                        optSub.value = `${subPath}/oraciones`;
                        optSub.text = `🏛️ ${(cap.nombre || subId).toUpperCase()}`;
                        optSub.style.background = "#1e1e1e";
                        optSub.style.color = "#ffffff";
                        localSelector.appendChild(optSub);
                        tieneOpcionesLocales = true;
                    }
                });
            });
            toggleLocalDestinationVisibility();
        });

        // Carga bajo demanda de todas las locales del sistema para el super_admin
        db.ref('comunidades').once('value', snap => {
            const comps = snap.val() || {};
            Object.keys(comps).forEach(cId => {
                const com = comps[cId];
                if (!com) return;

                if (com.oraciones) procesarNodos(com.oraciones, 'local', com.nombre || cId, `comunidades/${cId}/oraciones`);

                const subs = com.sub_nodos || com.sub_nodes || com.capillas || {};
                Object.keys(subs).forEach(sId => {
                    const cap = subs[sId];
                    if (cap && cap.oraciones) {
                        procesarNodos(cap.oraciones, 'local', cap.nombre || sId, `comunidades/${cId}/sub_nodos/${sId}/oraciones`);
                    }
                });
            });
        });
    }

    if (tieneOpcionesLocales) {
        containerDestino.style.display = 'block';
    }

    // 3. 🛡️ CARGAS GLOBALES OBLIGATORIAS (Oficiales y Públicas)
    db.ref('oraciones_oficiales').once('value', snap => {
        if (snap.exists()) procesarNodos(snap.val(), 'oficial', 'Sistema', 'oraciones_oficiales');
    });
    
    db.ref('oraciones_publicas').once('value', snap => {
        if (snap.exists()) procesarNodos(snap.val(), 'publica', 'Galería', 'oraciones_publicas');
    });

    // Pequeño delay para asegurar que el select HTML ya tiene las opciones antes de intentar mostrarlo
    setTimeout(() => toggleLocalDestinationVisibility(), 300); 
}

function procesarNodos(data, nivel, origenTag, rutaBase) {
    if (!data) return;
    Object.keys(data).forEach(key => {
        allPrayers[key] = { 
            ...data[key], 
            _nivelGuardado: nivel,
            _origenVisual: origenTag,
            _rutaFirebase: `${rutaBase}/${key}`
        };
    });
    renderPrayerList();
}

// ==========================================
// FUNCIÓN PARA DIBUJAR Y FILTRAR LA LISTA
// ==========================================
function renderPrayerList() {
    const res = document.getElementById('prayer-list');
    if (!res) return;
    res.innerHTML = "";
    
    const filtroSelect = document.getElementById('prayer-view-filter');
    const filtroActivo = filtroSelect ? filtroSelect.value : 'todas';
    
    const oracionesFiltradas = Object.entries(allPrayers).filter(([key, p]) => {
        if (filtroActivo === 'todas') return true;
        return p._nivelGuardado === filtroActivo;
    });

    if (oracionesFiltradas.length === 0) {
        res.innerHTML = '<div style="padding:15px; text-align:center; opacity:0.5; font-size:12px;">No hay oraciones para este filtro.</div>';
        return;
    }

    oracionesFiltradas.forEach(([key, p]) => {
        const div = document.createElement('div');
        div.className = `result-item glass ${currentPrayerKey === key ? 'active' : ''}`;
        div.style.padding = "10px";
        div.style.marginBottom = "8px";
        div.style.cursor = "pointer";
        div.style.borderRadius = "8px";
        div.style.border = "1px solid rgba(255,255,255,0.05)";
        
        let badgeStyle = 'background:rgba(255,255,255,0.1); color:white;';
        let badgeIcon = '📍';
        
        if (p._nivelGuardado === 'oficial') {
            badgeStyle = 'background:rgba(255,193,7,0.2); color:var(--warning);';
            badgeIcon = '🛡️';
        } else if (p._nivelGuardado === 'publica') {
            badgeStyle = 'background:rgba(0,140,186,0.2); color:var(--primary);';
            badgeIcon = '🌍';
        }

        // 🚀 FIX ANTI-CRASH: Evitamos que una categoría mal guardada rompa la lista
        let catText = "Otras Oraciones";
        if (Array.isArray(p.categorias)) {
            catText = p.categorias.join(', ');
        } else if (typeof p.categorias === 'string') {
            catText = p.categorias;
        }

        div.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <b style="font-size:14px;">${p.titulo}</b>
                <span style="font-size:9px; ${badgeStyle} padding:3px 6px; border-radius:10px; white-space:nowrap; margin-left:8px;">
                    ${badgeIcon} ${p._origenVisual}
                </span>
            </div>
            <small style="opacity:0.5; font-size:11px;">${catText}</small>
        `;
        div.onclick = () => loadSinglePrayer(key, p);
        res.appendChild(div);
    });
}

// 3. GUARDADO ESTRUCTURADO Y JERÁRQUICO (CON ADN DE FLUTTER)
async function savePrayer() {
    const title = document.getElementById('prayer-title').value.trim();
    if (!title) return alert("El título es obligatorio.");

    let blocks = [];
    let tipoUIFinal = currentPrayerMode; // Usamos la variable de la pestaña activa

    // Dependiendo de la pestaña activa, recolectamos los datos de un lado o del otro
    if (currentPrayerMode === 'simple') {
        const textoSimple = document.getElementById('prayer-simple-text').value.trim();
        if (!textoSimple) return alert("El contenido de la oración no puede estar vacío.");
        
        // Flutter espera un array de contenido siempre, así que armamos el bloque de párrafo
        blocks = [{ tipo: 'parrafo', texto: textoSimple }];
    } else {
        // Modo estructurado: leemos los bloques como siempre
        document.querySelectorAll('#prayer-blocks-container > div').forEach(div => {
            blocks.push({
                tipo: div.dataset.tipo,
                texto: div.querySelector('textarea').value.trim()
            });
        });
        if (blocks.length === 0) return alert("Agregá al menos un bloque de contenido.");
    }

    if (typeof setBusy === "function") setBusy(true, "Guardando oración...");
    
    const nivel = document.getElementById('prayer-level').value;
    const key = currentPrayerKey || Date.now().toString();
    
    let nuevaRuta = '';
    let origenFinal = 'sistema'; // Por defecto sistema

    // 🚀 LÓGICA DE RUTAS Y ORIGEN EXACTA COMO EN LA APP
    if (nivel === 'oficial') {
        nuevaRuta = `oraciones_oficiales/${key}`;
        origenFinal = 'sistema';
    } else if (nivel === 'publica') {
        nuevaRuta = `oraciones_publicas/${key}`;
        // Si ya existía, conservamos su origen original. Si es nueva, le ponemos la primera local disponible
        if (currentPrayerKey && allPrayers[currentPrayerKey] && allPrayers[currentPrayerKey].origen) {
            origenFinal = allPrayers[currentPrayerKey].origen;
        } else {
            const selectDestino = document.getElementById('prayer-local-destination');
            const rutaLocal = selectDestino && selectDestino.value ? selectDestino.value : '';
            origenFinal = rutaLocal ? rutaLocal.split('/').slice(-2, -1)[0] : 'comunidad';
        }
    } else {
        const selectDestino = document.getElementById('prayer-local-destination');
        const rutaLocalElegida = selectDestino && selectDestino.value ? selectDestino.value : null;
        if (!rutaLocalElegida) {
            if (typeof setBusy === "function") setBusy(false);
            return alert("❌ Seleccioná una comunidad o capilla de destino.");
        }
        nuevaRuta = `${rutaLocalElegida}/${key}`; // ej: comunidades/loreto/oraciones/key
        
        // Extraemos el ID del lugar de la ruta (penúltimo elemento, ej: 'loreto' de '.../loreto/oraciones')
        const pathParts = rutaLocalElegida.split('/');
        origenFinal = pathParts[pathParts.length - 2]; 
    }

const data = {
        titulo: title,
        categorias: currentPrayerCategories, // Usamos directamente el array limpio de los chips
        imageUrl: document.getElementById('prayer-img-url').value.trim() || null,
        contenido: blocks,
        esOficial: nivel === 'oficial',
        origen: origenFinal,
        tipoUI: tipoUIFinal,
        iconName: 'book'
    };
   
    try {
        await db.ref(nuevaRuta).set(data);

        // 🚀 LIMPIEZA CRUZADA: Si la movimos de nivel, borramos la vieja para no duplicar
        if (currentPrayerKey && allPrayers[currentPrayerKey]) {
            const rutaAntigua = allPrayers[currentPrayerKey]._rutaFirebase;
            if (rutaAntigua && rutaAntigua !== nuevaRuta) {
                await db.ref(rutaAntigua).remove();
            }
        }

        alert("✅ Oración guardada correctamente.");
        newPrayer();
    } catch(e) { 
        alert("Error al guardar: " + e.message); 
    } finally { 
        if (typeof setBusy === "function") setBusy(false); 
    }
}

// 4. ELIMINACIÓN
async function deletePrayer() {
    if (!currentPrayerKey || !allPrayers[currentPrayerKey]) return;
    if (!confirm("¿Eliminar esta oración de forma permanente?")) return;
    
    const rutaExacta = allPrayers[currentPrayerKey]._rutaFirebase;

    if (typeof setBusy === "function") setBusy(true, "Eliminando...");
    try {
        await db.ref(rutaExacta).remove();
        newPrayer();
    } catch(e) {
        alert("Error al eliminar.");
    } finally {
        if (typeof setBusy === "function") setBusy(false);
    }
}

// Cancela la edición actual y limpia el panel para dejarlo vacío
function cancelPrayerEdit() {
    if (hasUnsavedChanges && !confirm("⚠️ Tenés cambios sin guardar. ¿Querés descartarlos?")) return;
    newPrayer();
}

// Funciones para mover bloques arriba y abajo
function moveBlockUp(btn) {
    const block = btn.closest('.glass');
    const previousBlock = block.previousElementSibling;
    if (previousBlock) {
        block.parentNode.insertBefore(block, previousBlock);
        if (typeof markUnsavedChanges === 'function') markUnsavedChanges();
    }
}

function abrirCentroProyeccion() {
    const userRole = (typeof currentUserRole !== 'undefined' && currentUserRole) ? currentUserRole : (window.currentUserRole || 'admin');
    const isSuper = (userRole === 'super_admin');
    const authComms = (typeof authorizedCommunities !== 'undefined' && authorizedCommunities) ? authorizedCommunities : (window.authorizedCommunities || []);

    // Si administra 1 sola comunidad y no es Super Admin, abre directamente la consola de esa comunidad
    if (!isSuper && authComms.length === 1) {
        const commPath = authComms[0].path || `comunidades/${authComms[0].id}`;
        window.open('operador.html?comunidad=' + encodeURIComponent(commPath), '_blank');
        return;
    }

    // Si administra múltiples comunidades o es Super Admin, abre el modal selector inteligente
    openProyectorSelectorModal();
}

function openProyectorSelectorModal() {
    const modal = document.getElementById('proyector-selector-modal');
    const select = document.getElementById('proyector-comm-select');
    if (!modal || !select) return;

    const userRole = (typeof currentUserRole !== 'undefined' && currentUserRole) ? currentUserRole : (window.currentUserRole || 'admin');
    const isSuper = (userRole === 'super_admin');
    const authComms = (typeof authorizedCommunities !== 'undefined' && authorizedCommunities) ? authorizedCommunities : (window.authorizedCommunities || []);
    const activePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : 'comunidades/pst_001';

    let optionsHtml = '';

    // Si no es Super Admin, listamos las comunidades autorizadas
    if (!isSuper && authComms.length > 0) {
        authComms.forEach(c => {
            const path = c.path || `comunidades/${c.id}`;
            const selected = (path === activePath) ? 'selected' : '';
            const isSub = c.id && c.id.startsWith('sub_');
            const prefix = isSub ? '↳ ⛪ Capilla:' : '🏛️ Parroquia:';
            optionsHtml += `<option value="${path}" ${selected}>${prefix} ${c.nombre || c.id}</option>`;
        });
        select.innerHTML = optionsHtml;
        modal.style.display = 'flex';
        return;
    }

    // Si es Super Admin, traemos el árbol completo de comunidades de Firebase organizadas en grupos
    db.ref('comunidades').once('value').then(snap => {
        if (snap.exists()) {
            const communities = snap.val();
            Object.keys(communities).forEach(commKey => {
                const commData = communities[commKey];
                const commName = commData.nombre || commKey;
                const path = `comunidades/${commKey}`;
                const selected = (path === activePath) ? 'selected' : '';

                if (commData.sub_nodos) {
                    optionsHtml += `<optgroup label="🏛️ ${commName}">`;
                    optionsHtml += `<option value="${path}" ${selected}>🏛️ Sede Principal: ${commName}</option>`;
                    Object.keys(commData.sub_nodos).forEach(capKey => {
                        const capData = commData.sub_nodos[capKey];
                        const capName = capData.nombre || capKey;
                        const subPath = `comunidades/${commKey}/sub_nodos/${capKey}`;
                        const subSelected = (subPath === activePath) ? 'selected' : '';
                        optionsHtml += `<option value="${subPath}" ${subSelected}>↳ ⛪ Capilla: ${capName}</option>`;
                    });
                    optionsHtml += `</optgroup>`;
                } else {
                    optionsHtml += `<option value="${path}" ${selected}>🏛️ Parroquia: ${commName}</option>`;
                }
            });
        }
        if (optionsHtml === '') {
            optionsHtml = `<option value="${activePath}">🏛️ ${activePath}</option>`;
        }
        select.innerHTML = optionsHtml;
        modal.style.display = 'flex';
    }).catch(() => {
        select.innerHTML = `<option value="${activePath}">🏛️ ${activePath}</option>`;
        modal.style.display = 'flex';
    });
}

function closeProyectorSelectorModal() {
    const modal = document.getElementById('proyector-selector-modal');
    if (modal) modal.style.display = 'none';
}

function confirmAbrirProyeccion() {
    const select = document.getElementById('proyector-comm-select');
    const chosenPath = select?.value || (typeof selectedCommunityPath !== 'undefined' ? selectedCommunityPath : 'comunidades/pst_001');
    closeProyectorSelectorModal();
    window.open('operador.html?comunidad=' + encodeURIComponent(chosenPath), '_blank');
}

function moveBlockDown(btn) {
    const block = btn.closest('.glass');
    const nextBlock = block.nextElementSibling;
    if (nextBlock) {
        block.parentNode.insertBefore(nextBlock, block);
        if (typeof markUnsavedChanges === 'function') markUnsavedChanges();
    }
}

// 2. CONSTRUCTOR DE BLOQUES VISUALES (ACTUALIZADO CON FLECHAS)
function addPrayerBlock(tipo, texto = "") {
    const container = document.getElementById('prayer-blocks-container');
    const id = 'block-' + Date.now() + Math.random().toString(36).substr(2, 9);
    
    const div = document.createElement('div');
    div.id = id;
    div.className = 'glass';
    div.style = 'padding:10px; border-radius:10px; border:1px solid rgba(255,255,255,0.1); position:relative; background:rgba(0,0,0,0.3)';
    div.dataset.tipo = tipo;

    let label = tipo.toUpperCase();
    let color = 'var(--primary)';
    
    if (tipo === 'versiculo') label = 'V.';
    if (tipo === 'respuesta') label = 'R.';
    if (tipo === 'titulo_seccion') { label = 'TÍTULO DE SECCIÓN'; color = 'var(--warning)'; }

    // Agregamos las flechitas de subir y bajar en la cabecera del bloque, junto a la cruz de eliminar
    div.innerHTML = `
        <div style="display:flex; justify-content:space-between; margin-bottom:5px; align-items:center;">
            <small style="color:${color}; font-weight:bold; font-size:9px">${label}</small>
            <div style="display:flex; gap:12px; align-items:center;">
                <span style="cursor:pointer; color:white; font-size:12px; opacity:0.8;" title="Subir bloque" onclick="moveBlockUp(this)">⬆️</span>
                <span style="cursor:pointer; color:white; font-size:12px; opacity:0.8;" title="Bajar bloque" onclick="moveBlockDown(this)">⬇️</span>
                <span style="cursor:pointer; color:var(--danger); font-weight:bold; font-size:14px; margin-left:5px;" title="Eliminar bloque" onclick="document.getElementById('${id}').remove(); if (typeof markUnsavedChanges === 'function') markUnsavedChanges();">×</span>
            </div>
        </div>
        <textarea style="width:100%; background:none; border:none; color:white; font-size:13px; resize:none; outline:none; overflow:hidden;" rows="2" placeholder="Escribí acá...">${texto}</textarea>
    `;
    container.appendChild(div);
    
    const txt = div.querySelector('textarea');
    
    setTimeout(() => {
        txt.style.height = 'auto';
        txt.style.height = txt.scrollHeight + 'px';
    }, 0);

    txt.oninput = function() { 
        this.style.height = 'auto'; 
        this.style.height = this.scrollHeight + 'px'; 
        if (typeof markUnsavedChanges === 'function') markUnsavedChanges();
    };
}

function loadSinglePrayer(key, p) {
    if (hasUnsavedChanges && !confirm("⚠️ Tenés cambios sin guardar en esta oración. ¿Querés salir y perderlos?")) return;

    currentPrayerKey = key;
    document.getElementById('prayer-title').value = p.titulo || "";
    
    // Cargar categorías en forma de chips unificados
    let catVal = ['Otras Oraciones'];
    if (Array.isArray(p.categorias)) {
        catVal = p.categorias;
    } else if (typeof p.categorias === 'string') {
        catVal = [p.categorias];
    }
    renderPrayerCategoriesChips(catVal);
    
    document.getElementById('prayer-img-url').value = p.imageUrl || "";
    
    // 🚀 ACÁ VA: Actualizamos la vista previa de la imagen al cargar la oración
    if (typeof updatePrayerImgPreview === 'function') {
        updatePrayerImgPreview();
    }
    
    // 1. Ajustar el Nivel (Local / Pública / Oficial)
    const levelSelect = document.getElementById('prayer-level');
    if (p._nivelGuardado && levelSelect) {
        levelSelect.value = p._nivelGuardado;
    }

    // 🚀 2. FIX CRÍTICO: Ajustar el Selector de Destino Local
    const localDestSelect = document.getElementById('prayer-local-destination');
    if (p._rutaFirebase && localDestSelect) {
        const basePath = p._rutaFirebase.substring(0, p._rutaFirebase.lastIndexOf('/'));
        const optionExists = Array.from(localDestSelect.options).some(opt => opt.value === basePath);
        if (optionExists) {
            localDestSelect.value = basePath;
        }
    }

    // 🚀 3. LÓGICA INTELIGENTE DE VISTA (CORREGIDA)
    const container = document.getElementById('prayer-blocks-container');
    container.innerHTML = "";
    document.getElementById('prayer-simple-text').value = ""; 
    
    // Evaluamos la realidad del contenido, ignorando si Firebase decía 'estructurada' por error
    let modoVisual = 'estructurada';
    if (p.contenido && p.contenido.length === 1 && p.contenido[0].tipo === 'parrafo') {
        modoVisual = 'simple'; // Si es un solo párrafo, forzamos la vista simple siempre
    } else if (p.tipoUI === 'simple') {
        modoVisual = 'simple';
    }

    // Renderizamos según el modo detectado
    if (modoVisual === 'simple' && p.contenido && p.contenido.length > 0) {
        document.getElementById('prayer-simple-text').value = p.contenido[0].texto;
        switchPrayerMode('simple');
    } else {
        // 🔥 CORRECCIÓN APLICADA: Primero activamos la vista estructurada (display: block)
        switchPrayerMode('estructurada');
        
        // Y RECIÉN AHORA inyectamos los bloques, para que el navegador sepa que están visibles y pueda medir su alto correctamente
        if (p.contenido) {
            p.contenido.forEach(b => addPrayerBlock(b.tipo, b.texto));
        }
    }

    const delBtn = document.getElementById('prayer-top-delete-btn');
    if (delBtn) delBtn.style.display = 'inline-flex';
    const cancelBtn = document.getElementById('prayer-top-cancel-btn');
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';
    const saveBtn = document.getElementById('prayer-top-save-btn');
    if (saveBtn) saveBtn.style.display = 'inline-flex';

    hasUnsavedChanges = false;
    
    toggleLocalDestinationVisibility();
    renderPrayerList(); 
}

// 🚀 FUNCIÓN NUEVA REVISADA Y COMPLETA PARA LIMPIAR TODO AL CREAR O CANCELAR
function newPrayer() {
    if (hasUnsavedChanges && !confirm("⚠️ Tenés cambios sin guardar. ¿Seguro que querés crear una nueva y descartarlos?")) return;

    currentPrayerKey = null;
    
    // 1. Limpiamos los inputs de texto básicos
    document.getElementById('prayer-title').value = "";
    document.getElementById('prayer-img-url').value = "";
    
    // 2. Limpiamos el contenido (Modo Simple y Modo Bloques)
    const simpleText = document.getElementById('prayer-simple-text');
    if (simpleText) simpleText.value = "";
    
    const blocksContainer = document.getElementById('prayer-blocks-container');
    if (blocksContainer) blocksContainer.innerHTML = "";
    
    // 3. Volvemos la interfaz por defecto al Modo Simple
    if (typeof switchPrayerMode === 'function') {
        switchPrayerMode('simple');
    }

    // 4. Limpiamos la vista previa de la imagen de cabecera
    if (typeof updatePrayerImgPreview === 'function') {
        updatePrayerImgPreview();
    }

    // 5. Devolvemos las categorías a su valor inicial por defecto ('Otras Oraciones')
    if (typeof renderPrayerCategoriesChips === 'function') {
        renderPrayerCategoriesChips(['Otras Oraciones']);
    }

    // 6. Ocultamos el botón de eliminar de la barra superior (porque estamos creando una nueva)
    const delBtnTop = document.getElementById('prayer-top-delete-btn');
    if (delBtnTop) delBtnTop.style.display = 'none';

    const cancelBtnTop = document.getElementById('prayer-top-cancel-btn');
    if (cancelBtnTop) cancelBtnTop.style.display = 'inline-flex';

    const saveBtnTop = document.getElementById('prayer-top-save-btn');
    if (saveBtnTop) saveBtnTop.style.display = 'inline-flex';

    document.getElementById('prayer-level').value = "local";
    
    hasUnsavedChanges = false;
    toggleLocalDestinationVisibility();
    renderPrayerList();
}

// Controla si se muestra o se oculta el selector local según la categoría elegida
function toggleLocalDestinationVisibility() {
    const nivelElement = document.getElementById('prayer-level');
    const containerDestino = document.getElementById('prayer-local-destination-container');
    
    if (!nivelElement || !containerDestino) return;

    const nivel = nivelElement.value;

    if (nivel === 'local') {
        const selectDestino = document.getElementById('prayer-local-destination');
        if (selectDestino && selectDestino.options.length > 0) {
            containerDestino.style.display = 'block';
        } else {
            containerDestino.style.display = 'none';
        }
    } else {
        containerDestino.style.display = 'none';
    }
}

// Variable global para saber en qué modo estamos
let currentPrayerMode = 'simple';

function switchPrayerMode(mode) {
    currentPrayerMode = mode;
    
    const btnSimple = document.getElementById('btn-mode-simple');
    const btnEstructurada = document.getElementById('btn-mode-estructurada');
    const containerSimple = document.getElementById('prayer-simple-container');
    const containerStructured = document.getElementById('prayer-structured-container');
    const simpleTextarea = document.getElementById('prayer-simple-text');

    if (mode === 'simple') {
        // Visual
        btnSimple.style.background = 'rgba(77, 182, 172, 0.2)';
        btnSimple.style.color = 'var(--primary)';
        btnSimple.style.border = '1px solid var(--primary)';
        
        btnEstructurada.style.background = 'rgba(255, 255, 255, 0.05)';
        btnEstructurada.style.color = 'white';
        btnEstructurada.style.border = '1px solid rgba(255, 255, 255, 0.1)';
        
        containerSimple.style.display = 'block';
        containerStructured.style.display = 'none';
        
    } else {
        // Visual
        btnEstructurada.style.background = 'rgba(77, 182, 172, 0.2)';
        btnEstructurada.style.color = 'var(--primary)';
        btnEstructurada.style.border = '1px solid var(--primary)';
        
        btnSimple.style.background = 'rgba(255, 255, 255, 0.05)';
        btnSimple.style.color = 'white';
        btnSimple.style.border = '1px solid rgba(255, 255, 255, 0.1)';
        
        containerStructured.style.display = 'block';
        containerSimple.style.display = 'none';

        // CONVERSIÓN: Si pasamos a estructurado y no hay bloques, creamos uno con el texto simple
        const currentBlocks = document.querySelectorAll('#prayer-blocks-container > div');
        if (currentBlocks.length === 0 && simpleTextarea.value.trim() !== '') {
            addPrayerBlock('parrafo', simpleTextarea.value.trim()); 
        }
    }
}

// Función para subir la imagen de la oración a Firebase Storage
function uploadPrayerImg(input) {
    if (!input.files || !input.files[0]) return;
    const file = input.files[0];
    
    if (typeof setBusy === "function") setBusy(true, "Subiendo estampita...");

    // 🚀 Apuntamos exactamente a la carpeta que usa la app
    const storageRef = firebase.storage().ref(`oraciones/estampitas/${Date.now()}_${file.name}`);
    
    storageRef.put(file).then(snapshot => {
        return snapshot.ref.getDownloadURL();
    }).then(downloadURL => {
        document.getElementById('prayer-img-url').value = downloadURL;
        
        if (typeof updatePrayerImgPreview === 'function') {
            updatePrayerImgPreview();
        }
        
        if (typeof setBusy === "function") setBusy(false);
        if (typeof markUnsavedChanges === 'function') markUnsavedChanges();
        alert("✅ Estampita subida con éxito.");
    }).catch(error => {
        if (typeof setBusy === "function") setBusy(false);
        alert("❌ Error al subir la imagen: " + error.message);
    });
}

function updatePrayerImgPreview() {
    const url = document.getElementById('prayer-img-url').value.trim();
    const container = document.getElementById('prayer-img-preview-container');
    const imgTag = document.getElementById('prayer-img-tag');

    if (url) {
        imgTag.src = url;
        container.style.display = 'block';
    } else {
        imgTag.src = '';
        container.style.display = 'none';
    }
}

// Variable temporal para las categorías de la oración que se está editando
let currentPrayerCategories = ['Otras Oraciones'];

// Dibuja los chips seleccionados en el panel de la oración
function renderPrayerCategoriesChips(categoriesArray) {
    const container = document.getElementById("prayer-categories-container");
    if (!container) return;
    container.innerHTML = "";
    
    currentPrayerCategories = (categoriesArray && categoriesArray.length > 0) ? categoriesArray : ['Otras Oraciones'];
    
    currentPrayerCategories.forEach(cat => {
        const chip = document.createElement("div");
        chip.className = "chip-selected";
        // Reutilizamos estilos visuales de los chips o aplicamos un diseño limpio en línea
        chip.style.cssText = "background: rgba(77,182,172,0.2); border: 1px solid var(--primary); color: white; padding: 4px 10px; border-radius: 15px; font-size: 11px; display: flex; align-items: center; gap: 6px;";
        chip.innerHTML = `
            <span>${cat}</span>
            <span style="cursor:pointer; color:var(--danger); font-weight:bold;" onclick="removePrayerCategory('${cat}')">×</span>
        `;
        container.appendChild(chip);
    });
}

// Abre el diálogo modal con la lista maestra
function openPrayerCategoriesDialog() {
    const listEl = document.getElementById("full-prayer-categories-list");
    if (!listEl) return;
    listEl.innerHTML = "";
    
    const activeSet = new Set(currentPrayerCategories);

    PRAYER_CATEGORIES_LIST.forEach(cat => {
        const d = document.createElement("div");
        const isOn = activeSet.has(cat);
        d.className = "chip" + (isOn ? " on" : "");
        d.textContent = cat;
        // Estilo visual para los botones del modal
        d.style.cssText = `padding: 6px 12px; border-radius: 20px; font-size: 11px; cursor: pointer; border: 1px solid ${isOn ? 'var(--primary)' : 'rgba(255,255,255,0.2)'}; background: ${isOn ? 'rgba(77,182,172,0.3)' : 'rgba(0,0,0,0.2)'}; color: white;`;
        
        d.onclick = () => {
            togglePrayerCategory(cat);
            openPrayerCategoriesDialog(); // Recarga el diálogo para reflejar el cambio de color
        };
        listEl.appendChild(d);
    });
    
    document.getElementById("prayer-categories-dialog").style.display = "flex";
}

// Alterna una categoría dentro del array activo
function togglePrayerCategory(cat) {
    const idx = currentPrayerCategories.indexOf(cat);
    if (idx > -1) {
        // Evitamos quedarnos sin ninguna categoría por seguridad
        if (currentPrayerCategories.length > 1) {
            currentPrayerCategories.splice(idx, 1);
        }
    } else {
        currentPrayerCategories.push(cat);
    }
    renderPrayerCategoriesChips(currentPrayerCategories);
    if (typeof markUnsavedChanges === 'function') markUnsavedChanges();
}

function removePrayerCategory(cat) {
    togglePrayerCategory(cat);
}

function closePrayerCategoriesDialog() {
    const dlg = document.getElementById("prayer-categories-dialog");
    if (dlg) dlg.style.display = "none";
}

/* ==========================================================
   15. MÓDULO DE IMPORTACIÓN MASIVA DE CANCIONES (SÚPER ADMIN)
   ========================================================== */
let batchParsedSongs = []; // Lista de canciones extraídas en el análisis
let batchCurrentEditIndex = null; // Índice de la canción que se está editando en el panel lateral

// 1. Abrir y Cerrar Modal
function openBatchImporterModal() {
    if (userRole !== 'super_admin') return alert("❌ Acceso denegado: Función exclusiva para Súper Administrador.");
    const dlg = document.getElementById("batch-importer-modal");
    if (dlg) {
        dlg.style.display = "flex";
        resetBatchImporterStep1();
    }
}

function closeBatchImporterModal() {
    const dlg = document.getElementById("batch-importer-modal");
    if (dlg) dlg.style.display = "none";
}

function resetBatchImporterStep1() {
    document.getElementById("batch-step-1").style.display = "flex";
    document.getElementById("batch-step-2").style.display = "none";
    document.getElementById("batch-raw-text").value = "";
    document.getElementById("batch-file-name").innerText = "O pegá el texto completo del cancionero en el cuadro de abajo:";
    document.getElementById("batch-file-input").value = "";
    batchParsedSongs = [];
    batchCurrentEditIndex = null;
}

// 2. Lectura de Archivos (.pdf, .docx o .txt)
async function handleBatchFileSelect(input) {
    const file = input.files[0];
    if (!file) return;

    document.getElementById("batch-file-name").innerText = `📄 Archivo: ${file.name}`;
    setBusy(true, "Leyendo archivo...");

        // A) SI ES PDF (Extracción inteligente respetando coordenadas Y)
    if (file.name.toLowerCase().endsWith('.pdf')) {
        const pdfLib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
        
        if (!pdfLib) {
            setBusy(false);
            return alert("⚠️ La librería PDF no está lista. Por favor refrescá la página con Ctrl+F5.");
        }

        pdfLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';

        const fileReader = new FileReader();
        fileReader.onload = function() {
            const typedarray = new Uint8Array(this.result);
            pdfLib.getDocument(typedarray).promise.then(async function(pdf) {
                let fullText = "";
                
                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const textContent = await page.getTextContent();
                    
                    let pageText = "";
                    let lastY = null;

                    // 🚀 MAGIA AQUÍ: Ordenamos y agrupamos el texto por su posición vertical (Y) en la hoja
                    for (let item of textContent.items) {
                        if (!item.str || item.str.trim().length === 0) continue;

                        let currentY = Math.round(item.transform[5]); // Coordenada Y en la página PDF

                        // Si la coordenada Y cambió significativamente, es un NUEVO RENGLÓN
                        if (lastY !== null && Math.abs(currentY - lastY) > 4) {
                            pageText += '\n';
                        } else if (pageText.length > 0 && !pageText.endsWith('\n')) {
                            pageText += ' ';
                        }

                        pageText += item.str;
                        lastY = currentY;
                    }

                    fullText += pageText + '\n\n';
                }

                document.getElementById("batch-raw-text").value = fullText.trim();
                setBusy(false);
            }).catch(function(err) {
                alert("Error al leer PDF: " + err.message);
                setBusy(false);
            });
        };
        fileReader.readAsArrayBuffer(file);
    }
    // B) SI ES WORD (.docx)
    else if (file.name.toLowerCase().endsWith('.docx')) {
        const reader = new FileReader();
        reader.onload = function(event) {
            mammoth.extractRawText({ arrayBuffer: event.target.result })
                .then(function(result) {
                    document.getElementById("batch-raw-text").value = result.value;
                    setBusy(false);
                })
                .catch(function(err) {
                    alert("Error al leer archivo Word: " + err.message);
                    setBusy(false);
                });
        };
        reader.readAsArrayBuffer(file);
    } 
    // C) SI ES TXT
    else {
        const reader = new FileReader();
        reader.onload = function(e) {
            document.getElementById("batch-raw-text").value = e.target.result;
            setBusy(false);
        };
        reader.readAsText(file);
    }
}
// 🚀 3. PROCESAR TEXTO (LA FUNCIÓN QUE FALTABA)
function processBatchInputText() {
    const rawText = document.getElementById("batch-raw-text").value;
    if (!rawText || rawText.trim().length === 0) {
        return alert("❌ Por favor subí un archivo o pegá texto en el cuadro.");
    }

    setBusy(true, "Analizando canciones y comparando duplicados...");

    setTimeout(() => {
        batchParsedSongs = parseBatchSongsText(rawText);

        if (batchParsedSongs.length === 0) {
            setBusy(false);
            return alert("⚠️ No se pudieron detectar canciones en el texto ingresado.");
        }

        // Comparar con la base de datos existente (allSongs)
        detectBatchDuplicates();

        // Mostrar paso 2
        document.getElementById("batch-step-1").style.display = "none";
        document.getElementById("batch-step-2").style.display = "flex";

        renderBatchPreviewTable();
        setBusy(false);
    }, 100);
}
// Motor Genérico Universal: Procesa cualquier cancionero (Word, PDF, TXT) sin tocar código
function parseBatchSongsText(text) {
    if (!text || text.trim().length === 0) return [];

    const lines = text.split('\n');
    const songs = [];
    let currentTitle = "";
    let currentAuthor = "Desconocido";
    let currentLines = [];
    let currentDetectedMoment = "Varios";

    // 1. Lista de Acordes Sueltos y Notas (NUNCA pueden ser títulos de canción)
    const isSingleChordRegex = /^\s*(?:[A-G][#b]?(?:m|maj7|7|sus4|sus2|dim)?|(?:Do|Re|Mi|Fa|Sol|La|Si)[#b]?(?:m|7)?|=?\d+[Mmb]?|1\/2|1T)\s*$/i;

    // 2. Lista de Palabras de Estructura e Índices (NUNCA pueden ser títulos de canción)
    const reservedStructureRegex = /^\s*(?:VERSO|CORO|PRE-CORO|PRE CORO|CHORUS|PUENTE|INTRO|INTER|INTERLUDIO|INSTRUMENTAL|OUTRO|TAG|SOLO|ESTRIBILLO|INDICE|ÍNDICE|TABLA|ESCALA|FUNDA|ACORDES|DE MARZO DE \d+|MISTERIO)\b/i;

    // 3. Patrón de Título Numerado (ej: "1 - ...", "1. ...", "1) ...")
    const numberedRegex = /^\s*(?:(ENTRADA|GLORIA|OFERTORIO|COMUNION|COMUNIÓ N|SALIDA|VARIOS|ACTO PENITENCIAL|SALMOS)\s*)?(?:(\d+)[\s\.\-\:\)]*\s*)([A-ZÁÉÍÓÚÑ0-9\s\,\'\¿\?\¡\!\(\)\/\#]+)/i;

    function saveCurrentSong() {
        if (currentTitle && currentLines.length > 0) {
            // Filtramos las líneas de letra reales (ignorando notas sueltas, "Autor:" o tablas)
            const validLyricsLines = currentLines.filter(l => {
                let trimL = l.trim();
                return trimL.length > 0 && 
                       !trimL.startsWith("Autor:") && 
                       !isSingleChordRegex.test(trimL) &&
                       !/^LAbLASIb/i.test(trimL);
            });

            // 🛡️ REGLA OBLIGATORIA: Debe tener al menos 2 líneas de letra real
            if (validLyricsLines.length >= 2) {
                let lyricsText = currentLines.join('\n').trim();
                let processedLyrics = processLyricsFormatAndChords(lyricsText);

                let cleanTitle = currentTitle
                    .replace(/^(?:(ENTRADA|GLORIA|OFERTORIO|COMUNION|COMUNIÓ N|SALIDA|VARIOS)\s*)?/i, '')
                    .replace(/^(?:\d+[\s\.\-\:\)]*\s*)/i, '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .toUpperCase();

                cleanTitle = cleanTitle.replace(/\s*\([A-GDoReMiFaSolLaSi\s\/\#mb]+\)$/i, '').trim();

                // Validamos que el título no sea un acorde ni palabra reservada
                if (cleanTitle.length > 2 && !isSingleChordRegex.test(cleanTitle) && !reservedStructureRegex.test(cleanTitle)) {
                    songs.push({
                        title: cleanTitle,
                        artist: currentAuthor,
                        lyrics: processedLyrics.trim(),
                        moment: currentDetectedMoment,
                        selected: true,
                        status: "nueva",
                        matchDetails: ""
                    });
                }
            }
        }
        currentLines = [];
        currentTitle = "";
        currentAuthor = "Desconocido";
    }

    for (let i = 0; i < lines.length; i++) {
        let rawLine = lines[i];
        let line = rawLine.trim();

        if (line.length === 0) continue;

        // Descartar tablas de acordes, escalas o separadores con barras (|)
        if (line.startsWith('|') || /^LAbLASIb/i.test(line) || /^\d{1,2}\/\d{1,2}/.test(line)) {
            if (currentTitle) currentLines.push(rawLine);
            continue;
        }

        // Detección de Secciones Litúrgicas
        const upperLine = line.toUpperCase();
        if (upperLine.includes("CANTOS DE ALABANZA") || upperLine.includes("ADORACIÓN")) currentDetectedMoment = "Adoración Eucarística";
        else if (upperLine.includes("AMOR DE DIOS")) currentDetectedMoment = "Meditación";
        else if (upperLine.includes("ENTREGA")) currentDetectedMoment = "Ofertorio";
        else if (upperLine.includes("ESPÍRITU SANTO")) currentDetectedMoment = "Espíritu Santo";
        else if (upperLine.includes("EUCARÍSTICOS") || upperLine.includes("EUCARISTICOS")) currentDetectedMoment = "Comunión";
        else if (upperLine.includes("MARÍA") || upperLine.includes("MARIA")) currentDetectedMoment = "Virgen María";
        else if (upperLine.includes("ORACIÓN") || upperLine.includes("ORACION")) currentDetectedMoment = "Meditación";
        else if (upperLine.includes("SANACIÓN") || upperLine.includes("SANACION")) currentDetectedMoment = "Meditación";
        else if (upperLine.includes("ADVIENTO") || upperLine.includes("NAVIDAD")) currentDetectedMoment = "Adviento";
        else if (upperLine.includes("BODAS") || upperLine.includes("MATRIMONIOS")) currentDetectedMoment = "Matrimonios";
        else if (upperLine.includes("ANIMACIÓN") || upperLine.includes("ANIMACION")) currentDetectedMoment = "Animación";
        else if (upperLine.includes("ROSARIO")) currentDetectedMoment = "Santo Rosario";
        else if (upperLine.includes("SALMOS")) currentDetectedMoment = "Salmos";

        // Detección de Autor
        if (line.toLowerCase().startsWith("autor:")) {
            currentAuthor = line.substring(6).trim();
            continue;
        }

        // 🛡️ REGLA A: Título con Número (ej: "1 - ...", "1. ...")
        let numberedMatch = line.match(numberedRegex);

        // 🛡️ REGLA B: Títulos de Salmos o Cánticos
        let isKeywordTitle = /^\s*(?:Salmo|Cántico|Cantico|Antífona|Antifona|Secuencia|Himno|Misa)\b/i.test(line);
        if (isKeywordTitle) currentDetectedMoment = "Salmos";

        // 🛡️ REGLA C: Título en Mayúsculas (Excluyendo acordes o palabras reservadas)
        let isUnnumberedTitle = false;
        let isChord = isSingleChordRegex.test(line);
        let isReserved = reservedStructureRegex.test(line);

        if (!numberedMatch && !isKeywordTitle && !isChord && !isReserved && line.length > 2 && line.length < 60) {
            // Si el renglón está en mayúsculas o empieza con Salmo/Cántico y está seguido por letra o acordes
            let isUpper = (line === line.toUpperCase());
            if (isUpper) {
                let nextLine1 = (i + 1 < lines.length) ? lines[i + 1].trim() : "";
                let nextLine2 = (i + 2 < lines.length) ? lines[i + 2].trim() : "";

                if (nextLine1.toLowerCase().startsWith("autor:") || 
                    nextLine1.toLowerCase().startsWith("para tocar") || 
                    nextLine1.toLowerCase().startsWith("intro") || 
                    nextLine1.toLowerCase().startsWith("verso") ||
                    nextLine2.toLowerCase().startsWith("autor:") ||
                    /^\s*(?:[A-G][#b]?(?:m|7)?\s*|(?:Do|Re|Mi|Fa|Sol|La|Si)[#b]?(?:m|7)?\s*)+$/i.test(nextLine1) ||
                    nextLine1.length > 10) {
                    isUnnumberedTitle = true;
                }
            }
        }

        if (numberedMatch || isKeywordTitle || isUnnumberedTitle) {
            saveCurrentSong();

            if (numberedMatch && numberedMatch[1]) {
                let m = numberedMatch[1].toUpperCase().replace('COMUNIÓ N', 'COMUNIÓN').replace('COMUNION', 'COMUNIÓN');
                currentDetectedMoment = m.charAt(0) + m.slice(1).toLowerCase();
            }

            currentTitle = line;
        } else {
            if (currentTitle) {
                if (/^\d{1,3}$/.test(line) || line.toLowerCase().startsWith("para tocar en la tonalidad")) continue;
                currentLines.push(rawLine);
            }
        }
    }

    saveCurrentSong();
    return songs;
}

// Procesa los acordes de dos líneas Y detecta estribillos en mayúsculas
function processLyricsFormatAndChords(text) {
    let withChords = convertTwoLineChordsToChordPro(text);
    
    // Auto-formatear párrafos que vengan en MAYÚSCULAS como estribillo (**)
    const paragraphs = withChords.split(/\n\s*\n/);
    const formattedParagraphs = paragraphs.map(p => {
        const lines = p.trim().split('\n');
        // Si el párrafo tiene más de 1 línea y todas son mayúsculas (ignorando corchetes de acordes)
        const isAllUpper = lines.length > 1 && lines.every(l => {
            const textOnly = l.replace(/\[.*?\]/g, "").trim();
            return textOnly.length > 0 && textOnly === textOnly.toUpperCase();
        });

        if (isAllUpper && !p.startsWith('**')) {
            return `**${p.trim()}**`; // Lo convierte en estribillo en negrita
        }
        return p;
    });

    return formattedParagraphs.join('\n\n');
}

// APLICA FORMATO (NEGRITA / CURSIVA / ESTRIBILLO) EN EL TEXTAREA PREVIO
function applyBatchFormat(type) {
    const textarea = document.getElementById("batch-edit-lyrics");
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = textarea.value;

    if (start === end) return alert("Seleccioná el texto al que quieras aplicarle el formato.");

    const selectedText = text.substring(start, end);
    let replacement = "";

    if (type === 'bold') replacement = `**${selectedText}**`;
    else if (type === 'italic') replacement = `_${selectedText}_`;
    else if (type === 'chorus') replacement = `{${selectedText}}`;

    textarea.value = text.substring(0, start) + replacement + text.substring(end);
    textarea.focus();
    textarea.setSelectionRange(start + replacement.length, start + replacement.length);
}

// Convierte acordes arriba de la letra a corchetes [Do]Pescador
function convertTwoLineChordsToChordPro(text) {
    const lines = text.split('\n');
    const result = [];
    const chordLineRegex = /^\s*(?:[A-G][#b]?(?:m|maj7|7|sus4|sus2|dim)?\s*|(?:Do|Re|Mi|Fa|Sol|La|Si)[#b]?(?:m|7)?\s*)+$/i;

    for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        let nextLine = lines[i + 1];

        if (chordLineRegex.test(line) && nextLine !== undefined && !chordLineRegex.test(nextLine) && nextLine.trim().length > 0) {
            // Combinar la línea de acordes con la línea de texto
            let merged = "";
            let chordPos = 0;
            // Para simplificar, insertamos los acordes detectados al inicio o posiciones aproximadas
            let chords = line.trim().split(/\s+/);
            let words = nextLine.trim().split(/\s+/);
            
            let combined = "";
            for (let c = 0; c < chords.length; c++) {
                combined += `[${chords[c]}]` + (words[c] ? words[c] + " " : " ");
            }
            if (words.length > chords.length) {
                combined += words.slice(chords.length).join(" ");
            }
            result.push(combined.trim());
            i++; // Salta la línea de texto ya procesada
        } else {
            result.push(line);
        }
    }
    return result.join('\n');
}

// 4. Comparador de Duplicados (Normalización de Texto sin Acordes y Porcentaje)
function detectBatchDuplicates() {
    let countNew = 0, countVar = 0, countDup = 0;

    batchParsedSongs.forEach(pSong => {
        const normTitle = normalizeTextForComparison(pSong.title);
        
        // 🚀 FIX CLAVE: Quitamos los acordes entre corchetes [Do] antes de comparar la letra
        const lyricsWithoutChords = (pSong.lyrics || "").replace(/\[.*?\]/g, "");
        const normLyrics = normalizeTextForComparison(lyricsWithoutChords.substring(0, 150));

        let bestMatch = null;
        let highestScore = 0;
        let sameTitleDifferentLyrics = false;

        allSongs.forEach(existSong => {
            const existTitle = normalizeTextForComparison(existSong.title);
            const existLyricsWithoutChords = (existSong.lyrics || "").replace(/\[.*?\]/g, "");
            const existLyrics = normalizeTextForComparison(existLyricsWithoutChords.substring(0, 150));

            // A) Comparar títulos exactos
            if (normTitle === existTitle) {
                const lyricsScore = calculateTextSimilarity(normLyrics, existLyrics);
                if (lyricsScore > 0.6) { // Umbral adaptado
                    highestScore = 0.95; // Duplicado exacto
                    bestMatch = existSong;
                } else {
                    sameTitleDifferentLyrics = true;
                    bestMatch = existSong;
                }
            } else {
                // B) Comparar si la letra coincide mucho aunque cambie ligeramente el título
                const lyricsScore = calculateTextSimilarity(normLyrics, existLyrics);
                if (lyricsScore > highestScore) {
                    highestScore = lyricsScore;
                    bestMatch = existSong;
                }
            }
        });

        if (highestScore > 0.75) {
            pSong.status = "duplicada";
            pSong.selected = false; // Desmarcar por defecto los duplicados
            pSong.matchDetails = `🔴 Coincide con "${bestMatch.title}"`;
            countDup++;
        } else if (sameTitleDifferentLyrics) {
            pSong.status = "variante";
            pSong.selected = true;
            pSong.matchDetails = `🟡 Mismo título que "${bestMatch.title}", pero letra variante.`;
            countVar++;
        } else {
            pSong.status = "nueva";
            pSong.selected = true;
            pSong.matchDetails = `🟢 Canción Nueva`;
            countNew++;
        }
    });

    const summaryEl = document.getElementById("batch-stats-summary");
    if (summaryEl) {
        summaryEl.innerHTML = `
            <span style="color:var(--primary);">🟢 ${countNew} Nuevas</span> | 
            <span style="color:var(--warning);">🟡 ${countVar} Variantes</span> | 
            <span style="color:var(--danger);">🔴 ${countDup} Duplicados</span>
        `;
    }
}

function normalizeTextForComparison(str) {
    return (str || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") // Saca tildes
        .replace(/[^a-z0-9]/g, ""); // Deja solo letras y números
}

function calculateTextSimilarity(s1, s2) {
    if (!s1 || !s2) return 0;
    if (s1 === s2) return 1;
    let matchCount = 0;
    const words1 = s1.match(/.{1,3}/g) || [];
    words1.forEach(w => { if (s2.includes(w)) matchCount++; });
    return matchCount / words1.length;
}

// 5. Renderizado de la Tabla e Interacción
function renderBatchPreviewTable() {
    const tbody = document.getElementById("batch-preview-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    batchParsedSongs.forEach((song, index) => {
        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid rgba(255,255,255,0.05)";
        if (batchCurrentEditIndex === index) tr.style.background = "rgba(77,182,172,0.15)";

        tr.innerHTML = `
            <td style="padding: 8px; text-align: center;">
                <input type="checkbox" ${song.selected ? 'checked' : ''} onchange="batchParsedSongs[${index}].selected = this.checked">
            </td>
            <td style="padding: 8px;">
                <div style="font-weight: bold; color: white;">${song.title}</div>
                <div style="font-size: 10px; margin-top: 2px;">${song.matchDetails}</div>
            </td>
            <td style="padding: 8px; text-align: center;">
                <button class="btn" style="padding: 3px 8px; font-size: 10px; background: rgba(255,255,255,0.1); color: white;" onclick="editBatchSongPrevia(${index})">✏️ Editar</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function batchSelectOnlyNew() {
    batchParsedSongs.forEach(s => s.selected = (s.status === 'nueva' || s.status === 'variante'));
    renderBatchPreviewTable();
}

function batchSelectAll(val) {
    batchParsedSongs.forEach(s => s.selected = val);
    renderBatchPreviewTable();
}

// 6. Edición Previa en el Panel Lateral
function editBatchSongPrevia(index) {
    batchCurrentEditIndex = index;
    const song = batchParsedSongs[index];

    document.getElementById("batch-editor-empty").style.display = "none";
    const panel = document.getElementById("batch-editor-panel");
    panel.style.display = "flex";

    document.getElementById("batch-edit-title").value = song.title;
    document.getElementById("batch-edit-lyrics").value = song.lyrics;

    // Llenar selector de momentos
    const momSel = document.getElementById("batch-edit-moment");
    momSel.innerHTML = "";
    MOMENTS_LIST.forEach(m => {
        let opt = new Option(m, m);
        opt.style.background = "#1a1a1a";
        opt.style.color = "#ffffff";
        if (m === song.moment) opt.selected = true;
        momSel.appendChild(opt);
    });

    renderBatchPreviewTable();
}

function saveBatchSongEdit() {
    if (batchCurrentEditIndex === null) return;
    const song = batchParsedSongs[batchCurrentEditIndex];

    song.title = document.getElementById("batch-edit-title").value.trim();
    song.moment = document.getElementById("batch-edit-moment").value;
    song.lyrics = document.getElementById("batch-edit-lyrics").value.trim();

    alert("✅ Cambios aplicados a la previa.");
    renderBatchPreviewTable();
}

// 7. Subida Masiva a Firebase (canciones_borrador)
async function saveBatchSelectedToBorrador() {
    const selectedSongs = batchParsedSongs.filter(s => s.selected);
    if (selectedSongs.length === 0) {
        return alert("❌ No hay ninguna canción tildada para importar.");
    }

    if (!confirm(`🚀 ¿Vas a importar ${selectedSongs.length} canciones seleccionadas a Borradores?`)) return;

    setBusy(true, "Importando canciones a Borradores...");

    try {
        const batchData = {};
        selectedSongs.forEach(s => {
            const key = Date.now().toString() + Math.random().toString(36).substr(2, 4);
            batchData[`canciones_borrador/${key}`] = {
                id: key,
                title: s.title,
                lyrics: esToUs(s.lyrics),
                moments: [s.moment],
                artist: "Desconocido",
                key: ""
            };
        });

        // Subida en un solo lote atómico a Firebase
        await db.ref().update(batchData);

        alert(`🎉 ¡Éxito! Se importaron ${selectedSongs.length} canciones a Borradores.`);
        closeBatchImporterModal();
    } catch (e) {
        alert("❌ Error en la importación masiva: " + e.message);
    } finally {
        setBusy(false);
    }
}

/* ==========================================================
   16. MÓDULO DE REPORTES Y AUDITORÍA DEL CANCIONERO
   ========================================================== */
let activeReportFilter = 'all';
let isListeningOtaConfig = false;
let currentPublishedOtaVersion = "3.015";

function listenAppOtaVersionConfig() {
    const card = document.getElementById('web-ota-card');
    const userRole = (typeof currentUserRole !== 'undefined' && currentUserRole) ? currentUserRole : (window.currentUserRole || 'admin');
    const isSuper = (userRole === 'super_admin');

    // 🔒 RESTRICCIÓN DE SEGURIDAD: Solo visible para Súper Admin
    if (card) {
        card.style.display = isSuper ? 'block' : 'none';
    }

    if (!isSuper || isListeningOtaConfig) return;
    isListeningOtaConfig = true;

    db.ref('app_config/version_info').on('value', snap => {
        if (snap.exists()) {
            const data = snap.val();
            currentPublishedOtaVersion = (data.latest_version || '3.015').toString().trim();
            const changelogText = data.changelog || 'Mejoras y correcciones en la aplicación.';

            const verSpan = document.getElementById('web-ota-current-ver');
            const changeInput = document.getElementById('web-ota-changelog-input');
            const pubBtn = document.getElementById('web-ota-publish-btn');

            if (verSpan) verSpan.innerText = `v${currentPublishedOtaVersion}`;
            if (changeInput && document.activeElement !== changeInput) {
                changeInput.value = changelogText;
            }

            // Calcular siguiente versión (+0.001)
            const nextVer = calculateNextVersionNumber(currentPublishedOtaVersion);
            if (pubBtn) {
                pubBtn.innerHTML = `🚀 PUBLICAR SIGUIENTE VERSIÓN (v${nextVer})`;
                pubBtn.setAttribute('data-next-ver', nextVer);
            }
        }
    });
}

function calculateNextVersionNumber(verStr) {
    try {
        const num = parseFloat(verStr);
        if (isNaN(num)) return "3.016";
        const nextNum = (num + 0.001).toFixed(3);
        return nextNum.toString();
    } catch (_) {
        return "3.016";
    }
}

function publishNextAppOtaVersion() {
    const pubBtn = document.getElementById('web-ota-publish-btn');
    const nextVer = pubBtn?.getAttribute('data-next-ver') || calculateNextVersionNumber(currentPublishedOtaVersion);
    const changeVal = document.getElementById('web-ota-changelog-input')?.value.trim();

    if (!confirm(`🚀 ¿Vas a publicar la versión v${nextVer} para todos los celulares de los usuarios?`)) return;

    const updateObj = {
        latest_version: nextVer,
        changelog: changeVal || 'Mejoras y correcciones generales en la aplicación.',
        apk_url: 'https://drive.usercontent.google.com/download?id=1Ueg7P2rlZxYpF8E_CJ3qn0_KLJE3ru9c&export=download&confirm=t',
        force_update: false,
        timestamp: firebase.database.ServerValue.TIMESTAMP
    };

    db.ref('app_config/version_info').update(updateObj).then(() => {
        logAuditoriaWeb("Versión App Publicada", `Publicada versión v${nextVer} OTA`, "global");
        alert(`🚀 ¡Versión v${nextVer} publicada con éxito en la nube!\n\nA partir de este instante, a todos los usuarios que abran la aplicación les aparecerá el cartel automático para actualizar a la v${nextVer} en 1 solo clic.`);
    }).catch(err => {
        console.error("Error publicando versión OTA:", err);
        alert("❌ Error al publicar versión: " + err.message);
    });
}

function exportAllUserEmailsForBroadcast() {
    db.ref('usuarios').once('value').then(snap => {
        if (!snap.exists()) {
            alert('No se encontraron usuarios registrados en la base de datos.');
            return;
        }
        const usersObj = snap.val();
        const emailsSet = new Set();
        Object.keys(usersObj).forEach(key => {
            const u = usersObj[key];
            if (u && u.email && typeof u.email === 'string' && u.email.includes('@')) {
                emailsSet.add(u.email.trim().toLowerCase());
            } else {
                const reconstructed = key.replace(/_/g, '.');
                if (reconstructed.includes('@')) {
                    emailsSet.add(reconstructed.trim().toLowerCase());
                }
            }
        });
        const emailsList = Array.from(emailsSet).sort();
        const commaSeparated = emailsList.join(', ');

        if (!commaSeparated) {
            alert('No se encontraron correos válidos.');
            return;
        }

        navigator.clipboard.writeText(commaSeparated).then(() => {
            alert(`📧 ¡Se copiaron ${emailsList.length} correos electrónicos al portapapeles!\n\n📌 Recomendación:\n1. Abrí Gmail con soportecancioneroparroquial@gmail.com\n2. Poné tu propio correo en "Para:"\n3. Pegá la lista en "CCO" (Copia Oculta).`);
        }).catch(() => {
            prompt(`📧 Se encontraron ${emailsList.length} correos. Copialos a continuación:`, commaSeparated);
        });
    }).catch(err => {
        alert('Error al consultar usuarios: ' + err.message);
    });
}

// 1. Renderiza las métricas y la tabla de reportes
function renderReportsModule() {
    listenAppOtaVersionConfig();
    renderPastoralImpactMetrics();
    renderTransmissionsHistoryCards();
    renderTopSongsRanking();

    if (!allSongs || allSongs.length === 0) return;

    const total = allSongs.length;
    let countAudio = 0, countSheet = 0, countChords = 0, countArtist = 0;

    allSongs.forEach(s => {
        if (s.link && s.link.trim() !== '') countAudio++;
        if (s.sheetMusicLink && s.sheetMusicLink.trim() !== '') countSheet++;
        if (s.lyrics && s.lyrics.includes('[')) countChords++;
        if (s.artist && s.artist.trim() !== '' && s.artist.toLowerCase() !== 'desconocido') countArtist++;
    });

    // Actualizar métricas del Dashboard
    const totalEl = document.getElementById('rep-total-songs');
    if (totalEl) totalEl.innerText = total;

    document.getElementById('rep-count-audio').innerText = countAudio;
    document.getElementById('rep-pct-audio').innerText = `${Math.round((countAudio / total) * 100)}% del catálogo`;

    document.getElementById('rep-count-sheet').innerText = countSheet;
    document.getElementById('rep-pct-sheet').innerText = `${Math.round((countSheet / total) * 100)}% del catálogo`;

    document.getElementById('rep-count-chords').innerText = countChords;
    document.getElementById('rep-pct-chords').innerText = `${Math.round((countChords / total) * 100)}% del catálogo`;

    document.getElementById('rep-count-artist').innerText = countArtist;
    document.getElementById('rep-pct-artist').innerText = `${Math.round((countArtist / total) * 100)}% del catálogo`;
}

const expandedReportAccordions = new Set();

function selectAllReportCommunities(select) {
    const chks = document.querySelectorAll('input[name="rep-comm-filter-chk"]');
    chks.forEach(c => c.checked = select);
    renderPastoralImpactMetrics();
}

function toggleReportCapillaAccordion(commKey, btn) {
    const div = document.getElementById(`rep-accordion-capillas-${commKey}`);
    if (expandedReportAccordions.has(commKey)) {
        expandedReportAccordions.delete(commKey);
        if (div) div.style.display = 'none';
        if (btn) {
            const count = div ? div.querySelectorAll('input[type="checkbox"]').length : '';
            btn.innerText = `▶ ${count} capillas`;
        }
    } else {
        expandedReportAccordions.add(commKey);
        if (div) div.style.display = 'table-row';
        if (btn) {
            const count = div ? div.querySelectorAll('input[type="checkbox"]').length : '';
            btn.innerText = `▼ ${count} capillas`;
        }
    }
}

function handleReportParroquiaChkChange(parroquiaChk, commKey) {
    const isChecked = parroquiaChk.checked;
    const childCapillas = document.querySelectorAll(`input[data-rep-parent="${commKey}"]`);
    childCapillas.forEach(cap => {
        cap.checked = isChecked;
    });
    renderPastoralImpactMetrics();
}

function cleanReportCommunityName(name) {
    if (!name) return '';
    return name
        .replace(/^parroquia:\s*/i, '')
        .replace(/^parroquia\s+/i, '')
        .replace(/^capilla:\s*/i, '')
        .replace(/^capilla\s+/i, '')
        .trim();
}

function renderPastoralImpactMetrics() {
    const leftBox = document.getElementById('rep-left-impact-box');
    const tableBox = document.getElementById('rep-community-table-content');
    if (!leftBox && !tableBox) return;

    const userRole = (typeof currentUserRole !== 'undefined' && currentUserRole) ? currentUserRole : (window.currentUserRole || 'admin');
    const isSuper = (userRole === 'super_admin');
    const safePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : 'comunidades/pst_001';

    const dateRange = document.getElementById('rep-date-range-filter')?.value || 'month';
    const now = Date.now();
    let minTimestamp = 0;
    if (dateRange === 'month') {
        minTimestamp = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    } else if (dateRange === '3months') {
        minTimestamp = now - (90 * 24 * 60 * 60 * 1000);
    }

    db.ref('comunidades').once('value').then(snap => {
        if (!snap.exists()) return;

        const comms = snap.val();
        let totalFielesGlobal = 0;
        let totalMisasGlobal = 0;
        let commRowsHtml = '';

        Object.keys(comms).forEach(commKey => {
            const c = comms[commKey];
            const cName = c.nombre || commKey;
            const cleanParrName = cleanReportCommunityName(cName);

            const parrChk = document.querySelector(`input[name="rep-comm-filter-chk"][value="${commKey}"]`);
            const isParrChecked = parrChk ? parrChk.checked : true;

            const isLive = c.estado_vivo === true || (c.proyeccion_vivo && c.proyeccion_vivo.modo && c.proyeccion_vivo.modo !== 'NEGRA');
            const liveOyentes = (c.oyentes_vivo && typeof c.oyentes_vivo === 'object') ? Object.keys(c.oyentes_vivo).length : 0;

            const allHist = c.historial_transmisiones ? Object.values(c.historial_transmisiones) : [];
            const filteredHist = allHist.filter(h => (h.timestamp || 0) >= minTimestamp);

            let sumPicos = 0;
            filteredHist.forEach(h => sumPicos += (h.audiencia_pico || h.fieles_totales || 0));

            const totalMisasComm = filteredHist.length + (isLive ? 1 : 0);
            const totalFielesComm = sumPicos + (isLive ? liveOyentes : 0);

            if (isParrChecked) {
                totalFielesGlobal += totalFielesComm;
                totalMisasGlobal += totalMisasComm;
            }

            const subNodosKeys = c.sub_nodos ? Object.keys(c.sub_nodos) : [];
            const hasSub = subNodosKeys.length > 0;
            const isExpanded = expandedReportAccordions.has(commKey);

            let capillasRows = '';
            if (hasSub) {
                subNodosKeys.forEach(capKey => {
                    const cap = c.sub_nodos[capKey];
                    const capName = cap.nombre || capKey;
                    const cleanCapName = cleanReportCommunityName(capName);
                    const capChk = document.querySelector(`input[name="rep-comm-filter-chk"][value="sub_${capKey}"]`);
                    const isCapChecked = capChk ? capChk.checked : true;

                    const capLive = cap.estado_vivo === true;
                    const capOyentesVivo = (cap.oyentes_vivo && typeof cap.oyentes_vivo === 'object') ? Object.keys(cap.oyentes_vivo).length : 0;

                    const capHist = cap.historial_transmisiones ? Object.values(cap.historial_transmisiones) : [];
                    const capFilteredHist = capHist.filter(h => (h.timestamp || 0) >= minTimestamp);

                    let capPicos = 0;
                    capFilteredHist.forEach(h => capPicos += (h.audiencia_pico || h.fieles_totales || 0));

                    const capMisasDisplay = capFilteredHist.length + (capLive ? 1 : 0);
                    const capFielesDisplay = capPicos + (capLive ? capOyentesVivo : 0);

                    if (isCapChecked) {
                        totalFielesGlobal += capFielesDisplay;
                        totalMisasGlobal += capMisasDisplay;
                    }

                    capillasRows += `<tr style="border-bottom:1px solid rgba(255,255,255,0.03); background:rgba(0,0,0,0.15);">
                        <td style="padding:6px 10px 6px 24px; font-size:11px; color:#cbd5e1;">
                            <div style="display:flex; align-items:center; gap:8px; white-space:nowrap;">
                                <input type="checkbox" name="rep-comm-filter-chk" value="sub_${capKey}" data-rep-parent="${commKey}" ${isCapChecked ? 'checked' : ''} onchange="renderPastoralImpactMetrics()" style="width:16px !important; height:16px !important; margin:0 !important; cursor:pointer; flex-shrink:0;">
                                <span style="white-space:nowrap; color:#cbd5e1;">↳ ⛪ Capilla: ${cleanCapName}</span>
                            </div>
                        </td>
                        <td style="padding:6px 10px; text-align:center; font-size:11px; color:#aaa; white-space:nowrap;">${capMisasDisplay} Misas</td>
                        <td style="padding:6px 10px; text-align:center; font-size:11px; color:#2dd4bf; white-space:nowrap;">👥 ${capFielesDisplay} fieles ${capLive && capOyentesVivo > 0 ? `<span style="font-size:9px; color:#34d399;">(● ${capOyentesVivo} en vivo)</span>` : ''}</td>
                        <td style="padding:6px 10px; text-align:center; font-size:11px; color:#94a3b8; white-space:nowrap;">${capMisasDisplay > 0 ? Math.round(capFielesDisplay / capMisasDisplay) : 0} promedio</td>
                        <td style="padding:6px 10px; text-align:center; white-space:nowrap;">${capLive ? '<span style="color:#34d399; font-size:10px;">🟢 EN VIVO</span>' : '<span style="color:#64748b; font-size:9px;">⚪</span>'}</td>
                    </tr>`;
                });
            }

            commRowsHtml += `<tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
                <td style="padding:8px 10px;">
                    <div style="display:flex; align-items:center; justify-content:space-between; width:100%; gap:8px;">
                        <div style="display:flex; align-items:center; gap:8px; white-space:nowrap; flex:1;">
                            <input type="checkbox" name="rep-comm-filter-chk" value="${commKey}" ${isParrChecked ? 'checked' : ''} onchange="handleReportParroquiaChkChange(this, '${commKey}')" style="width:16px !important; height:16px !important; margin:0 !important; cursor:pointer; flex-shrink:0;">
                            <span style="color:#fff; font-weight:bold; font-size:12px; white-space:nowrap;">🏛️ Parroquia: ${cleanParrName}</span>
                        </div>
                        ${hasSub ? `<button type="button" onclick="toggleReportCapillaAccordion('${commKey}', this)" style="background:rgba(20,184,166,0.15); border:1px solid rgba(20,184,166,0.3); color:#2dd4bf; border-radius:6px; padding:2px 8px; font-size:9px; cursor:pointer; font-weight:bold; flex-shrink:0; white-space:nowrap;">${isExpanded ? '▼' : '▶'} ${subNodosKeys.length} capillas</button>` : ''}
                    </div>
                </td>
                <td style="padding:8px 10px; text-align:center; color:var(--primary); font-weight:bold; white-space:nowrap;">${filteredHist.length} Misas</td>
                <td style="padding:8px 10px; text-align:center; color:#2dd4bf; font-weight:bold; white-space:nowrap;">👥 ${sumPicos} fieles</td>
                <td style="padding:8px 10px; text-align:center; color:#cbd5e1; white-space:nowrap;">${filteredHist.length > 0 ? Math.round(sumPicos / filteredHist.length) : 0} promedio</td>
                <td style="padding:8px 10px; text-align:center; white-space:nowrap;">${isLive ? '<span style="color:#34d399; font-size:12px;">🟢</span>' : '<span style="color:#64748b; font-size:10px;">⚪</span>'}</td>
            </tr>`;

            if (hasSub) {
                commRowsHtml += `<tr id="rep-accordion-capillas-${commKey}" style="display:${isExpanded ? 'table-row' : 'none'};"><td colspan="5" style="padding:0;"><table style="width:100%; border-collapse:collapse;">${capillasRows}</table></td></tr>`;
            }
        });

        if (leftBox) {
            const promMisa = totalMisasGlobal > 0 ? Math.round(totalFielesGlobal / totalMisasGlobal) : 0;
            leftBox.innerHTML = `<small style="color:#94a3b8; font-size:10px; font-weight:bold;">TOTAL FIELES ACOMPAÑADOS (SELECCIÓN)</small>
            <div style="font-size:24px; font-weight:bold; color:#2dd4bf; margin:4px 0 10px 0; display:flex; align-items:center; gap:6px;">
                <span>👥 ${totalFielesGlobal}</span>
            </div>

            <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:11px; color:#cbd5e1;">
                <span>Total Celebraciones: <b style="color:var(--primary);">${totalMisasGlobal} Misas</b></span>
                <span>Promedio: <b style="color:#f59e0b;">${promMisa} por Misa</b></span>
            </div>

            <div style="display:flex; align-items:flex-end; gap:4px; height:50px; padding-top:10px; border-bottom:1px solid rgba(255,255,255,0.1);">
                <div style="flex:1; height:30%; background:rgba(45,212,191,0.3); border-radius:4px 4px 0 0;"></div>
                <div style="flex:1; height:45%; background:rgba(45,212,191,0.4); border-radius:4px 4px 0 0;"></div>
                <div style="flex:1; height:60%; background:rgba(45,212,191,0.5); border-radius:4px 4px 0 0;"></div>
                <div style="flex:1; height:40%; background:rgba(45,212,191,0.4); border-radius:4px 4px 0 0;"></div>
                <div style="flex:1; height:75%; background:rgba(45,212,191,0.7); border-radius:4px 4px 0 0;"></div>
                <div style="flex:1; height:65%; background:rgba(45,212,191,0.6); border-radius:4px 4px 0 0;"></div>
                <div style="flex:1; height:90%; background:#2dd4bf; border-radius:4px 4px 0 0; box-shadow:0 0 8px #2dd4bf;"></div>
            </div>`;
        }

        if (tableBox) {
            tableBox.innerHTML = `<table style="width:100%; border-collapse:collapse; font-size:11px; color:#fff; table-layout:auto;">
                <thead>
                    <tr style="border-bottom:1px solid var(--glass-border); color:var(--primary); text-align:left;">
                        <th style="padding:6px 10px; width:50%;">Comunidad / Parroquia & Capillas</th>
                        <th style="padding:6px 10px; text-align:center; width:12%;">Misas</th>
                        <th style="padding:6px 10px; text-align:center; width:18%;">Participantes</th>
                        <th style="padding:6px 10px; text-align:center; width:12%;">Promedio</th>
                        <th style="padding:6px 10px; text-align:center; width:8%;">Señal</th>
                    </tr>
                </thead>
                <tbody>${commRowsHtml}</tbody>
            </table>`;
        }
    });
}

function renderTransmissionsHistoryCards() {
    const container = document.getElementById('rep-transmissions-history-list');
    if (!container) return;

    const safePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : 'comunidades/pst_001';

    db.ref(`${safePath}/historial_transmisiones`).limitToLast(12).once('value').then(snap => {
        if (!snap.exists()) {
            container.innerHTML = '<p style="color:#888; font-size:12px; font-style:italic;">No hay historial de transmisiones guardado aún.</p>';
            return;
        }

        let html = '';
        const raw = snap.val();
        const keys = Object.keys(raw).reverse();

        keys.forEach(k => {
            const h = raw[k];
            const des = h.desglose || { android: 0, ios_web: 0, web_qr: 0 };
            const canciones = h.canciones_cantadas || [];

            html += `<div style="background:rgba(15,23,42,0.85); border:1px solid var(--glass-border); padding:14px; border-radius:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                    <strong style="color:#fff; font-size:13px;">📅 ${h.fecha || 'Misa'}</strong>
                    <span style="font-size:11px; background:rgba(45,212,191,0.15); color:#2dd4bf; padding:3px 8px; border-radius:8px; font-weight:bold;">👥 ${h.audiencia_pico || 0} conectados</span>
                </div>
                <div style="font-size:11px; color:#94a3b8; margin-bottom:8px;">
                    ⏱️ Duración: <b>${h.duracion_minutos || 0} min</b> | Operador: <b>${h.operador_email ? h.operador_email.split('@')[0] : 'Admin'}</b>
                </div>
                <div style="display:flex; gap:8px; font-size:10px; margin-bottom:8px; background:rgba(0,0,0,0.3); padding:6px 10px; border-radius:8px;">
                    <span>🤖 Android: <b>${des.android || 0}</b></span>
                    <span>🍏 iOS Web: <b>${des.ios_web || 0}</b></span>
                    <span>🌐 Web QR: <b>${des.web_qr || 0}</b></span>
                </div>
                ${canciones.length > 0 ? `<div style="font-size:10px; color:#cbd5e1; font-style:italic;">🎶 Cantos: ${canciones.slice(0, 3).join(', ')}${canciones.length > 3 ? '...' : ''}</div>` : ''}
            </div>`;
        });

        container.innerHTML = html;
    });
}

function renderTopSongsRanking() {
    const container = document.getElementById('rep-top-songs-list');
    if (!container) return;

    const safePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : 'comunidades/pst_001';

    db.ref(`${safePath}/historial_transmisiones`).once('value').then(snap => {
        if (!snap.exists()) {
            container.innerHTML = '<p style="color:#888; font-size:12px; font-style:italic;">Aún no hay canciones registradas en el historial de Misas.</p>';
            return;
        }

        const songCounts = {};
        const map = snap.val();
        Object.values(map).forEach(h => {
            const songs = h.canciones_cantadas || [];
            songs.forEach(s => {
                if (s && s.trim()) {
                    songCounts[s] = (songCounts[s] || 0) + 1;
                }
            });
        });

        const sorted = Object.entries(songCounts).sort((a, b) => b[1] - a[1]).slice(0, 10);
        if (sorted.length === 0) {
            container.innerHTML = '<p style="color:#888; font-size:12px; font-style:italic;">Aún no se registraron cantos proyectados.</p>';
            return;
        }

        let html = '<div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:10px;">';
        sorted.forEach(([title, count], idx) => {
            html += `<div style="background:rgba(255,255,255,0.03); border:1px solid var(--glass-border); padding:10px; border-radius:10px; display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:12px; font-weight:bold; color:#fff;">#${idx + 1} 🎵 ${title}</span>
                <span style="font-size:10px; background:rgba(20,184,166,0.2); color:#2dd4bf; padding:2px 8px; border-radius:8px; font-weight:bold;">${count} Misas</span>
            </div>`;
        });
        html += '</div>';

        container.innerHTML = html;
    });
}

function exportPastoralReportCSV() {
    const safePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : 'comunidades/pst_001';

    db.ref(`${safePath}/historial_transmisiones`).once('value').then(snap => {
        if (!snap.exists()) return alert("⚠️ No hay historial de celebraciones para exportar.");

        let csv = "Fecha,Pico Audiencia,Android,iOS Web,Web QR,Duracion Minutos,Canciones\n";
        const map = snap.val();
        Object.values(map).forEach(h => {
            const des = h.desglose || {};
            const songs = (h.canciones_cantadas || []).join("; ");
            csv += `"${h.fecha || ''}","${h.audiencia_pico || 0}","${des.android || 0}","${des.ios_web || 0}","${des.web_qr || 0}","${h.duracion_minutos || 0}","${songs}"\n`;
        });

        const encodedUri = encodeURI("data:text/csv;charset=utf-8," + csv);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `Informe_Pastoral_${Date.now()}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    });
}

let reportSortBy = 'title'; // 'title', 'artist', 'moment', 'usage'
let reportSortAsc = true;

function sortReportTableBy(col) {
    if (reportSortBy === col) {
        reportSortAsc = !reportSortAsc; // Alternar dirección A-Z / Z-A
    } else {
        reportSortBy = col;
        reportSortAsc = (col === 'usage') ? false : true; // Por defecto el uso ordena de mayor a menor
    }

    const iconTitle = document.getElementById('sort-icon-title');
    const iconArtist = document.getElementById('sort-icon-artist');
    const iconMoment = document.getElementById('sort-icon-moment');
    const iconUsage = document.getElementById('sort-icon-usage');

    if (iconTitle) iconTitle.innerText = (col === 'title') ? (reportSortAsc ? '▲' : '▼') : '↕️';
    if (iconArtist) iconArtist.innerText = (col === 'artist') ? (reportSortAsc ? '▲' : '▼') : '↕️';
    if (iconMoment) iconMoment.innerText = (col === 'moment') ? (reportSortAsc ? '▲' : '▼') : '↕️';
    if (iconUsage) iconUsage.innerText = (col === 'usage') ? (reportSortAsc ? '▲' : '▼') : '↕️';

    filterReportList(activeReportFilter, false);
}

let reportCurrentPage = 1;
const REPORT_PAGE_SIZE = 20;

// 2. Filtra la lista según el botón presionado
function filterReportList(filterType, resetPage) {
    if (resetPage === true || filterType !== activeReportFilter) {
      reportCurrentPage = 1;
    }
    activeReportFilter = filterType;

    // Actualizar estados visuales de los botones de filtro
    document.querySelectorAll('.rep-filter-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.color = '';
    });

    const activeBtn = document.getElementById(`btn-rep-${filterType}`);
    if (activeBtn) {
        activeBtn.classList.add('active');
    }

    const tbody = document.getElementById('rep-table-body') || document.getElementById('reports-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const filtered = allSongs.filter(s => {
        const hasAudio = s.link && s.link.trim() !== '';
        const hasSheet = s.sheetMusicLink && s.sheetMusicLink.trim() !== '';
        const hasChords = s.lyrics && s.lyrics.includes('[');
        const hasArtist = s.artist && s.artist.trim() !== '' && s.artist.toLowerCase() !== 'desconocido';
        const hasMoment = s.moments && s.moments.length > 0 && !s.moments.includes('Varios');

        if (filterType === 'no-audio') return !hasAudio;
        if (filterType === 'no-sheet') return !hasSheet;
        if (filterType === 'no-chords') return !hasChords;
        if (filterType === 'no-artist') return !hasArtist;
        if (filterType === 'no-moment') return !hasMoment;
        return true; // 'all'
    });

    // Ordenamiento dinámico según columna elegida
    filtered.sort((a, b) => {
        let valA = '', valB = '';
        if (reportSortBy === 'title') {
            valA = (a.title || a.titulo || '').toLowerCase();
            valB = (b.title || b.titulo || '').toLowerCase();
        } else if (reportSortBy === 'artist') {
            valA = (a.artist || a.artista || 'zzz').toLowerCase();
            valB = (b.artist || b.artista || 'zzz').toLowerCase();
        } else if (reportSortBy === 'moment') {
            valA = (a.moments && a.moments.length > 0) ? a.moments[0].toLowerCase() : 'zzz';
            valB = (b.moments && b.moments.length > 0) ? b.moments[0].toLowerCase() : 'zzz';
        } else if (reportSortBy === 'usage') {
            const usageA = (typeof songUsageMap !== 'undefined' && songUsageMap[a.title]) ? songUsageMap[a.title] : 0;
            const usageB = (typeof songUsageMap !== 'undefined' && songUsageMap[b.title]) ? songUsageMap[b.title] : 0;
            return reportSortAsc ? (usageA - usageB) : (usageB - usageA);
        }

        const comp = valA.localeCompare(valB);
        return reportSortAsc ? comp : -comp;
    });

    const totalPages = Math.ceil(filtered.length / REPORT_PAGE_SIZE) || 1;
    if (reportCurrentPage > totalPages) reportCurrentPage = totalPages;
    if (reportCurrentPage < 1) reportCurrentPage = 1;

    const pageInd = document.getElementById('rep-page-indicator');
    if (pageInd) pageInd.innerText = `Pág ${reportCurrentPage} de ${totalPages}`;

    const countEl = document.getElementById('rep-list-count');
    if (countEl) countEl.innerText = `Mostrando ${filtered.length} canciones`;

    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; opacity:0.5;">🎉 ¡Impecable! No hay canciones que necesiten este ajuste.</td></tr>';
        return;
    }

    const startIdx = (reportCurrentPage - 1) * REPORT_PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + REPORT_PAGE_SIZE);

    pageItems.forEach(s => {
        const hasAudio = s.link && s.link.trim() !== '';
        const hasSheet = s.sheetMusicLink && s.sheetMusicLink.trim() !== '';
        const hasChords = s.lyrics && s.lyrics.includes('[');
        const hasArtist = s.artist && s.artist.trim() !== '' && s.artist.toLowerCase() !== 'desconocido';

        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--glass-border)';

        const momentText = (s.moments && s.moments.length > 0) ? s.moments.join(', ') : 'Varios';
        const usageCount = (typeof songUsageMap !== 'undefined' && songUsageMap[s.title]) ? songUsageMap[s.title] : 0;
        const barWidth = Math.min(100, usageCount * 10);

        tr.innerHTML = `
            <td style="padding:10px; max-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${s.title} - ${hasArtist ? s.artist : 'Sin Autor'}">
                <b style="font-size:13px; color:var(--text);">${s.title}</b>
                <div style="font-size:10px; color:var(--text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">👤 ${hasArtist ? s.artist : 'Sin Autor'}</div>
            </td>
            <td style="padding:10px; font-size:11px; color:var(--text-muted); max-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${momentText}">📍 ${momentText}</td>
            <td style="padding:10px; text-align:center; white-space:nowrap;">
                <span style="padding:2px 6px; border-radius:10px; font-size:10px; margin:0 2px; ${hasAudio ? 'background:rgba(16,185,129,0.2); color:#34d399;' : 'background:rgba(239,68,68,0.15); color:#f87171;'}">${hasAudio ? '🎧 Audio' : '🎧 Sin Audio'}</span>
                <span style="padding:2px 6px; border-radius:10px; font-size:10px; margin:0 2px; ${hasSheet ? 'background:rgba(59,130,246,0.2); color:#60a5fa;' : 'background:rgba(239,68,68,0.15); color:#f87171;'}">${hasSheet ? '🎼 Partitura' : '🎼 Sin Partitura'}</span>
                <span style="padding:2px 6px; border-radius:10px; font-size:10px; margin:0 2px; ${hasChords ? 'background:rgba(168,85,247,0.2); color:#c084fc;' : 'background:rgba(239,68,68,0.15); color:#f87171;'}">${hasChords ? '🎸 Acordes' : '🎸 Sin Acordes'}</span>
            </td>
            <td style="padding:10px; text-align:center; width:120px;">
                <div style="font-size:10px; color:#2dd4bf; font-weight:bold; margin-bottom:2px;">⭐ uso ${usageCount}</div>
                <div style="background:rgba(255,255,255,0.1); height:6px; border-radius:3px; overflow:hidden;">
                    <div style="width:${barWidth}%; background:#2dd4bf; height:100%; border-radius:3px;"></div>
                </div>
            </td>
            <td style="padding:10px; text-align:right;">
                <button class="btn btn-save" style="padding:4px 10px; font-size:10px; font-weight:bold; background:rgba(2,132,199,0.2); border:1px solid #0284C7; color:#38bdf8; border-radius:6px;" onclick="jumpToEditSongFromReport('${s.id}')">Ir a Editar</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function prevReportPage() {
    if (reportCurrentPage > 1) {
      reportCurrentPage--;
      filterReportList(activeReportFilter, false);
    }
}

function nextReportPage() {
    reportCurrentPage++;
    filterReportList(activeReportFilter, false);
}

// 3. Salto Mágico: Cambia a la solapa Cancionero y carga la canción para editar
function jumpToEditSongFromReport(songId) {
    const targetSong = allSongs.find(s => s.id === songId);
    if (!targetSong) return;

    // Cambiar a la pestaña de Cancionero
    switchMod('songs');

    // Cargar la canción en el editor en 100ms
    setTimeout(() => {
        loadSong(targetSong);
    }, 100);
}

// 4. Descargar Reporte en Excel (CSV)
function exportReportToCSV() {
    if (!allSongs || allSongs.length === 0) return alert("❌ No hay canciones para exportar.");

    let csvContent = "data:text/csv;charset=utf-8,ID,Titulo,Artista,Momentos,Tiene_Audio,Tiene_Partitura,Tiene_Acordes\n";

    allSongs.forEach(s => {
        const hasAudio = (s.link && s.link.trim() !== '') ? "SI" : "NO";
        const hasSheet = (s.sheetMusicLink && s.sheetMusicLink.trim() !== '') ? "SI" : "NO";
        const hasChords = (s.lyrics && s.lyrics.includes('[')) ? "SI" : "NO";
        const titleClean = (s.title || "").replace(/,/g, " ");
        const artistClean = (s.artist || "Desconocido").replace(/,/g, " ");
        const momentClean = (s.moments || ["Varios"]).join(";").replace(/,/g, " ");

        csvContent += `"${s.id}","${titleClean}","${artistClean}","${momentClean}","${hasAudio}","${hasSheet}","${hasChords}"\n`;
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Reporte_Salud_Cancionero_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

/* ==========================================================
   5. MÓDULO DE AVISOS PUSH INTERACTIVOS WEB
   ========================================================== */
function renderNotificationsModule() {
    renderWebNotifTargets();
    renderWebNotifActionInputs();
    listenWebNotifHistory();
}

function renderWebNotifTargets() {
    const container = document.getElementById('web-target-checklist-container');
    if (!container) return;

    const userRole = (typeof currentUserRole !== 'undefined' && currentUserRole) ? currentUserRole : (window.currentUserRole || 'admin');
    const isSuper = (userRole === 'super_admin');
    const authComms = (typeof authorizedCommunities !== 'undefined' && authorizedCommunities) ? authorizedCommunities : (window.authorizedCommunities || []);

    let html = '';
    if (isSuper) {
        html += `<label style="display:flex !important; align-items:center !important; justify-content:flex-start !important; text-align:left !important; gap:8px !important; margin-bottom:8px; font-weight:bold; cursor:pointer; color:var(--primary); font-size:13px; width:100%;">
            <input type="checkbox" name="web-target-chk" value="global" checked onchange="handleWebTargetGlobalChange(this)" style="margin:0 !important;"> <span>🌐 Todos los Usuarios (Global)</span>
        </label><hr style="border:0; border-top:1px dashed var(--glass-border); margin:8px 0;">`;
    }

    if (!isSuper && authComms.length > 0) {
        authComms.forEach(c => {
            const isSub = c.id && c.id.startsWith('sub_');
            const prefix = isSub ? '↳ ⛪ Capilla:' : '🏛️ Parroquia:';
            const indent = isSub ? 'margin-left:22px; font-size:11px;' : 'font-size:12px; font-weight:bold;';
            html += `<label style="display:flex !important; align-items:center !important; justify-content:flex-start !important; text-align:left !important; gap:8px !important; margin:6px 0; cursor:pointer; width:100%; ${indent}">
                <input type="checkbox" name="web-target-chk" value="${c.id}" checked style="margin:0 !important;"> <span>${prefix} ${c.nombre || c.id}</span>
            </label>`;
        });
        container.innerHTML = html;
        return;
    }

    // Si es Super Admin, traemos el árbol completo en modo Acordeón Acoplable
    db.ref('comunidades').once('value').then(snap => {
        if (snap.exists()) {
            const communities = snap.val();
            Object.keys(communities).forEach(commKey => {
                const commData = communities[commKey];
                const commName = commData.nombre || commKey;
                const subNodos = commData.sub_nodos ? Object.keys(commData.sub_nodos) : [];
                const hasSub = subNodos.length > 0;

                let capillasHtml = '';
                if (hasSub) {
                    subNodos.forEach(capKey => {
                        const capData = commData.sub_nodos[capKey];
                        const capName = capData.nombre || capKey;
                        capillasHtml += `<label style="display:flex !important; align-items:center !important; justify-content:flex-start !important; text-align:left !important; gap:8px !important; margin:4px 0; font-size:11px; cursor:pointer; color:var(--text-muted); width:100%;">
                            <input type="checkbox" name="web-target-chk" value="sub_${capKey}" data-parent="${commKey}" checked onchange="handleWebTargetCapillaChange(this, '${commKey}')" style="margin:0 !important;">
                            <span>↳ ⛪ Capilla: ${capName}</span>
                        </label>`;
                    });
                }

                html += `<div style="margin-bottom:6px; border-bottom:1px solid rgba(255,255,255,0.05); padding-bottom:4px;">
                    <div style="display:flex; align-items:center; justify-content:space-between; width:100%; gap:8px;">
                        <label style="display:flex !important; align-items:center !important; justify-content:flex-start !important; text-align:left !important; gap:8px !important; margin:0 !important; cursor:pointer; font-weight:bold; font-size:12px; flex:1;">
                            <input type="checkbox" name="web-target-chk" value="${commKey}" checked onchange="handleWebTargetParroquiaChange(this, '${commKey}')" style="margin:0 !important;">
                            <span>🏛️ Parroquia: ${commName}</span>
                        </label>
                        ${hasSub ? `<button type="button" onclick="toggleWebCapillaAccordion('${commKey}', this)" style="background:rgba(20,184,166,0.15); border:1px solid rgba(20,184,166,0.3); color:#2dd4bf; border-radius:6px; padding:2px 8px; font-size:10px; cursor:pointer; font-weight:bold; flex-shrink:0;">▶ ${subNodos.length} capillas</button>` : ''}
                    </div>
                    ${hasSub ? `<div id="accordion-capillas-${commKey}" style="display:none; margin-top:6px; margin-left:14px; padding-left:8px; border-left:2px solid var(--primary);">
                        ${capillasHtml}
                    </div>` : ''}
                </div>`;
            });
        }

        if (html === '') {
            html = `<label style="display:flex !important; align-items:center !important; justify-content:flex-start !important; text-align:left !important; gap:8px !important; font-size:12px; cursor:pointer;">
                <input type="checkbox" name="web-target-chk" value="default" checked style="margin:0 !important;"> <span>🏛️ Esta Parroquia / Capilla</span>
            </label>`;
        }

        container.innerHTML = html;
    }).catch(() => {
        container.innerHTML = `<label style="display:flex !important; align-items:center !important; justify-content:flex-start !important; text-align:left !important; gap:8px !important; font-size:12px; cursor:pointer;">
            <input type="checkbox" name="web-target-chk" value="default" checked style="margin:0 !important;"> <span>🏛️ Esta Parroquia / Capilla</span>
        </label>`;
    });
}

function toggleWebCapillaAccordion(commKey, btn) {
    const div = document.getElementById(`accordion-capillas-${commKey}`);
    if (!div) return;
    const isHidden = div.style.display === 'none' || div.style.display === '';
    div.style.display = isHidden ? 'block' : 'none';
    if (btn) {
        const count = div.querySelectorAll('input[type="checkbox"]').length;
        btn.innerText = isHidden ? `▼ ${count} capillas` : `▶ ${count} capillas`;
    }
}

function selectAllWebTargets(select) {
    const checkboxes = document.querySelectorAll('input[name="web-target-chk"]');
    checkboxes.forEach(chk => {
        chk.checked = select;
    });
}

function handleWebTargetGlobalChange(globalChk) {
    const isChecked = globalChk.checked;
    const checkboxes = document.querySelectorAll('input[name="web-target-chk"]');
    checkboxes.forEach(chk => {
        chk.checked = isChecked;
    });
}

function handleWebTargetParroquiaChange(parroquiaChk, commKey) {
    const isChecked = parroquiaChk.checked;
    const childCapillas = document.querySelectorAll(`input[data-parent="${commKey}"]`);
    childCapillas.forEach(cap => {
        cap.checked = isChecked;
    });
    updateGlobalChkStatus();
}

function handleWebTargetCapillaChange(capillaChk, commKey) {
    updateGlobalChkStatus();
}

function updateGlobalChkStatus() {
    const globalChk = document.querySelector('input[name="web-target-chk"][value="global"]');
    if (!globalChk) return;
    const allOtherChks = Array.from(document.querySelectorAll('input[name="web-target-chk"]')).filter(c => c.value !== 'global');
    const allChecked = allOtherChks.length > 0 && allOtherChks.every(c => c.checked);
    globalChk.checked = allChecked;
}

const CATHOLIC_BIBLE_BOOKS = [
    { name: "San Mateo", caps: 28, testament: "NT" },
    { name: "San Marcos", caps: 16, testament: "NT" },
    { name: "San Lucas", caps: 24, testament: "NT" },
    { name: "San Juan", caps: 21, testament: "NT" },
    { name: "Hechos de los Apóstoles", caps: 28, testament: "NT" },
    { name: "Romanos", caps: 16, testament: "NT" },
    { name: "1 Corintios", caps: 16, testament: "NT" },
    { name: "2 Corintios", caps: 13, testament: "NT" },
    { name: "Gálatas", caps: 6, testament: "NT" },
    { name: "Efesios", caps: 6, testament: "NT" },
    { name: "Filipenses", caps: 4, testament: "NT" },
    { name: "Colosenses", caps: 4, testament: "NT" },
    { name: "1 Tesalonicenses", caps: 5, testament: "NT" },
    { name: "2 Tesalonicenses", caps: 3, testament: "NT" },
    { name: "1 Timoteo", caps: 6, testament: "NT" },
    { name: "2 Timoteo", caps: 4, testament: "NT" },
    { name: "Tito", caps: 3, testament: "NT" },
    { name: "Filemón", caps: 1, testament: "NT" },
    { name: "Hebreos", caps: 13, testament: "NT" },
    { name: "Santiago", caps: 5, testament: "NT" },
    { name: "1 San Pedro", caps: 5, testament: "NT" },
    { name: "2 San Pedro", caps: 3, testament: "NT" },
    { name: "1 San Juan", caps: 5, testament: "NT" },
    { name: "2 San Juan", caps: 1, testament: "NT" },
    { name: "3 San Juan", caps: 1, testament: "NT" },
    { name: "San Judas", caps: 1, testament: "NT" },
    { name: "Apocalipsis", caps: 22, testament: "NT" },
    { name: "Génesis", caps: 50, testament: "AT" },
    { name: "Éxodo", caps: 40, testament: "AT" },
    { name: "Levítico", caps: 27, testament: "AT" },
    { name: "Números", caps: 36, testament: "AT" },
    { name: "Deuteronomio", caps: 34, testament: "AT" },
    { name: "Josué", caps: 24, testament: "AT" },
    { name: "Jueces", caps: 21, testament: "AT" },
    { name: "Rut", caps: 4, testament: "AT" },
    { name: "1 Samuel", caps: 31, testament: "AT" },
    { name: "2 Samuel", caps: 24, testament: "AT" },
    { name: "1 Reyes", caps: 22, testament: "AT" },
    { name: "2 Reyes", caps: 25, testament: "AT" },
    { name: "1 Crónicas", caps: 29, testament: "AT" },
    { name: "2 Crónicas", caps: 36, testament: "AT" },
    { name: "Esdras", caps: 10, testament: "AT" },
    { name: "Nehemías", caps: 13, testament: "AT" },
    { name: "Tobías", caps: 14, testament: "AT" },
    { name: "Judit", caps: 16, testament: "AT" },
    { name: "Ester", caps: 10, testament: "AT" },
    { name: "1 Macabeos", caps: 16, testament: "AT" },
    { name: "2 Macabeos", caps: 15, testament: "AT" },
    { name: "Job", caps: 42, testament: "AT" },
    { name: "Salmos", caps: 150, testament: "AT" },
    { name: "Proverbios", caps: 31, testament: "AT" },
    { name: "Eclesiastés", caps: 12, testament: "AT" },
    { name: "Cantar de los Cantares", caps: 8, testament: "AT" },
    { name: "Sabiduría", caps: 19, testament: "AT" },
    { name: "Eclesiástico", caps: 51, testament: "AT" },
    { name: "Isaías", caps: 66, testament: "AT" },
    { name: "Jeremías", caps: 52, testament: "AT" },
    { name: "Lamentaciones", caps: 5, testament: "AT" },
    { name: "Baruc", caps: 6, testament: "AT" },
    { name: "Ezequiel", caps: 48, testament: "AT" },
    { name: "Daniel", caps: 14, testament: "AT" },
    { name: "Oseas", caps: 14, testament: "AT" },
    { name: "Joel", caps: 3, testament: "AT" },
    { name: "Amós", caps: 9, testament: "AT" },
    { name: "Abdías", caps: 1, testament: "AT" },
    { name: "Jonás", caps: 4, testament: "AT" },
    { name: "Miqueas", caps: 7, testament: "AT" },
    { name: "Nahúm", caps: 3, testament: "AT" },
    { name: "Habacuc", caps: 3, testament: "AT" },
    { name: "Sofonías", caps: 3, testament: "AT" },
    { name: "Ageo", caps: 2, testament: "AT" },
    { name: "Zacarías", caps: 14, testament: "AT" },
    { name: "Malaquías", caps: 4, testament: "AT" }
];

function stripChordProWeb(text) {
    if (!text) return '';
    return text
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\{[^\}]*\}/g, '')
        .replace(/\*{2}/g, '')
        .replace(/\n\s*\n/g, '\n')
        .trim();
}

function removeDiacriticsWeb(str) {
    if (!str) return '';
    return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

let catholicBibleData = null;

function loadCatholicBibleJson() {
    if (catholicBibleData) return Promise.resolve(catholicBibleData);

    const possibleUrls = [
        'app/assets/assets/biblia_lpd.json',
        './app/assets/assets/biblia_lpd.json',
        '/cancionero-link/app/assets/assets/biblia_lpd.json',
        'https://raw.githubusercontent.com/javo19hsmi/cancionero-link/main/app/assets/assets/biblia_lpd.json'
    ];

    function tryFetch(index) {
        if (index >= possibleUrls.length) return Promise.resolve(null);
        return fetch(possibleUrls[index])
            .then(res => {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.json();
            })
            .then(data => {
                catholicBibleData = data;
                return data;
            })
            .catch(() => tryFetch(index + 1));
    }

    return tryFetch(0);
}

// Carga preventiva al arrancar
loadCatholicBibleJson();

function updateWebNotifLivePreview() {
    const titleVal = document.getElementById('web-notif-title')?.value.trim() || 'Título del Aviso';
    const msgVal = document.getElementById('web-notif-msg')?.value.trim() || 'Escribí el mensaje para previsualizarlo...';
    const actionType = document.getElementById('web-notif-action-type')?.value || 'lecturas';

    const titleEl = document.getElementById('preview-notif-title-text');
    const msgEl = document.getElementById('preview-notif-msg-text');
    const tagEl = document.getElementById('preview-notif-action-tag');
    const iconEl = document.getElementById('preview-notif-icon');

    if (titleEl) titleEl.innerText = titleVal;
    if (msgEl) msgEl.innerText = msgVal;

    const actionMap = {
        'lecturas': { text: '📖 Abrir Lecturas del Día', icon: '📖' },
        'oracion': { text: '🛡️ Abrir Oración Específica', icon: '🛡️' },
        'cancion': { text: '🎵 Abrir Canción Específica', icon: '🎵' },
        'anuncio': { text: '📢 Abrir Anuncios / Flyers', icon: '📢' },
        'biblia': { text: '📖 Abrir Cita Bíblica', icon: '📖' },
        'link_web': { text: '🌐 Abrir Enlace Web Externo', icon: '🌐' }
    };

    const actionInfo = { ...(actionMap[actionType] || actionMap['lecturas']) };

    if (actionType === 'biblia') {
        const book = document.getElementById('web-notif-bible-book')?.value || 'San Juan';
        const cap = document.getElementById('web-notif-bible-cap')?.value || '3';
        const ver = document.getElementById('web-notif-bible-ver')?.value || '16';
        actionInfo.text = `📖 Cita Bíblica: ${book} ${cap},${ver}`;
    }

    if (tagEl) tagEl.innerText = actionInfo.text;
    if (iconEl) iconEl.innerText = actionInfo.icon;

    renderWebNotifContentVerificationBox(actionType);
}

function extractPrayerTextWeb(p) {
    if (!p) return 'Oración católica seleccionada';
    if (typeof p.contenido === 'string') return p.contenido;
    if (typeof p.texto === 'string') return p.texto;
    if (typeof p === 'string') return p;

    // Si es un objeto o array de bloques (versículos V. y R.)
    if (p.contenido && typeof p.contenido === 'object') {
        const blocks = Array.isArray(p.contenido) ? p.contenido : Object.values(p.contenido);
        return blocks.map(b => (b.texto || b.v || b.r || '')).filter(Boolean).join('\n');
    }
    return p.titulo || p.id || 'Oración católica seleccionada';
}

function normalizeBookName(name) {
    if (!name) return '';
    return removeDiacriticsWeb(name)
        .replace(/^san\s+/i, '')
        .replace(/^santa\s+/i, '')
        .replace(/^santo\s+/i, '')
        .trim();
}

function renderWebNotifContentVerificationBox(actionType) {
    const box = document.getElementById('web-notif-content-verification-box');
    if (!box) return;

    if (actionType === 'cancion') {
        const songInputVal = document.getElementById('web-notif-song-search-input')?.value.trim() || '';
        const songTitle = songInputVal.split(' - ')[0] || songInputVal;

        let foundSong = null;
        if (cachedWebNotifSongs && cachedWebNotifSongs.length > 0) {
            const songTitleNorm = removeDiacriticsWeb(songTitle);
            foundSong = cachedWebNotifSongs.find(s => {
                const t = removeDiacriticsWeb(s.title || s.titulo || '');
                return t === songTitleNorm || t.includes(songTitleNorm);
            });
        }

        if (foundSong) {
            const title = foundSong.title || foundSong.titulo || 'Canción';
            const artist = foundSong.artist || foundSong.artista || 'Tradicional';
            const audioUrl = foundSong.audioUrl || foundSong.audio || foundSong.audio_url;
            const rawLyrics = foundSong.lyrics || foundSong.letra || '';
            const cleanLyrics = stripChordProWeb(rawLyrics);
            const lyricsSnippet = cleanLyrics.split('\n').filter(l => l.trim().length > 0).slice(0, 4).join('<br>');

            box.style.display = 'block';
            box.innerHTML = `<div style="font-size:11px; color:var(--primary); font-weight:bold; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center;">
                <span>🎵 CANCIÓN SELECCIONADA PARA APERTURA</span>
                ${audioUrl ? '<span style="color:#34d399; background:rgba(16,185,129,0.2); padding:2px 6px; border-radius:6px; font-size:9px;">🎧 REPRODUCTOR DE AUDIO LISTO</span>' : ''}
            </div>
            <div style="font-size:13px; font-weight:bold; color:#fff;">${title}</div>
            <div style="font-size:11px; color:#94a3b8; margin-top:2px;">👤 Autor / Artista: ${artist}</div>
            ${audioUrl ? `<audio controls src="${audioUrl}" style="width:100%; height:32px; margin-top:8px; border-radius:6px;"></audio>` : '<div style="font-size:10px; color:#64748b; margin-top:4px; font-style:italic;">(Esta canción no cuenta con archivo de audio grabado)</div>'}
            ${lyricsSnippet ? `<div style="font-size:11px; color:#cbd5e1; margin-top:8px; font-style:italic; background:rgba(0,0,0,0.3); padding:8px; border-radius:6px; border-left:3px solid var(--primary); line-height:1.4;">${lyricsSnippet}...</div>` : ''}`;
        } else {
            box.style.display = 'none';
        }
    } else if (actionType === 'oracion') {
        const prayerSelect = document.getElementById('web-notif-action-prayer');
        const selectedTitle = prayerSelect?.value;
        let foundPrayer = null;

        if (typeof allPrayers !== 'undefined' && allPrayers) {
            const list = Array.isArray(allPrayers) ? allPrayers : Object.values(allPrayers);
            const targetNorm = removeDiacriticsWeb(selectedTitle);
            foundPrayer = list.find(p => {
                const tNorm = removeDiacriticsWeb(p.titulo || p.id || '');
                return tNorm === targetNorm || tNorm.includes(targetNorm);
            });
        }

        if (foundPrayer || selectedTitle) {
            const title = foundPrayer ? (foundPrayer.titulo || foundPrayer.id) : selectedTitle;
            const bodyText = extractPrayerTextWeb(foundPrayer);
            const cleanText = String(bodyText).replace(/<[^>]*>/g, '');
            const snippet = cleanText.split('\n').filter(l => l.trim().length > 0).slice(0, 4).join('<br>');

            box.style.display = 'block';
            box.innerHTML = `<div style="font-size:11px; color:var(--primary); font-weight:bold; margin-bottom:6px;">🛡️ ORACIÓN SELECCIONADA PARA APERTURA</div>
            <div style="font-size:13px; font-weight:bold; color:#fff;">${title}</div>
            <div style="font-size:11px; color:#cbd5e1; margin-top:6px; font-style:italic; background:rgba(0,0,0,0.3); padding:8px; border-radius:6px; border-left:3px solid var(--primary); line-height:1.4;">${snippet}...</div>`;
        } else {
            box.style.display = 'none';
        }
    } else if (actionType === 'biblia') {
        const bookName = document.getElementById('web-notif-bible-book')?.value || 'San Juan';
        const capNum = parseInt(document.getElementById('web-notif-bible-cap')?.value || '3');
        const verNum = parseInt(document.getElementById('web-notif-bible-ver')?.value || '16');

        loadCatholicBibleJson().then(bible => {
            let verseText = '';
            if (bible && Array.isArray(bible)) {
                const bookNorm = normalizeBookName(bookName);
                const bookObj = bible.find(b => b.nombre && normalizeBookName(b.nombre) === bookNorm) || bible.find(b => b.nombre && normalizeBookName(b.nombre).includes(bookNorm));
                if (bookObj && bookObj.capitulos) {
                    const capObj = bookObj.capitulos.find(c => c.c == capNum) || bookObj.capitulos[capNum - 1] || bookObj.capitulos[0];
                    if (capObj && capObj.v) {
                        const verObj = capObj.v.find(v => v.n == verNum) || capObj.v[verNum - 1] || capObj.v[0];
                        if (verObj && verObj.t) {
                            verseText = verObj.t;
                        }
                    }
                }
            }

            box.style.display = 'block';
            box.innerHTML = `<div style="font-size:11px; color:var(--primary); font-weight:bold; margin-bottom:6px;">📖 VERSIÓN EXACTA DEL VERSÍCULO A RESALTAR</div>
            <div style="font-size:13px; font-weight:bold; color:#2dd4bf;">${bookName} ${capNum}, ${verNum}</div>
            <div style="font-size:12px; color:#fff; margin-top:6px; font-style:italic; background:rgba(45,212,191,0.1); padding:10px; border-radius:8px; border-left:3px solid #2dd4bf; line-height:1.4;">${verseText ? `“${verseText}”` : '<span style="color:#94a3b8;">Cargando versículo de la Biblia...</span>'}</div>`;
        });
    } else {
        box.style.display = 'none';
    }
}

function updateWebNotifBibleDropdowns() {
    const bookSelect = document.getElementById('web-notif-bible-book');
    const capSelect = document.getElementById('web-notif-bible-cap');
    const verSelect = document.getElementById('web-notif-bible-ver');
    if (!bookSelect || !capSelect) return;

    const selectedBookName = bookSelect.value || 'San Juan';

    loadCatholicBibleJson().then(bible => {
        let bookObj = null;
        if (bible && Array.isArray(bible)) {
            const bookNorm = normalizeBookName(selectedBookName);
            bookObj = bible.find(b => b.nombre && normalizeBookName(b.nombre) === bookNorm) || bible.find(b => b.nombre && normalizeBookName(b.nombre).includes(bookNorm));
        }

        const totalCaps = bookObj ? bookObj.capitulos.length : parseInt(bookSelect.options[bookSelect.selectedIndex]?.getAttribute('data-caps') || '21');
        const currentCap = parseInt(capSelect.value || '1');
        const targetCap = (currentCap > totalCaps || currentCap < 1) ? 1 : currentCap;

        // 1. Rellenar selector de Capítulos
        let capHtml = '';
        for (let i = 1; i <= totalCaps; i++) {
            const sel = (i === targetCap) ? 'selected' : '';
            capHtml += `<option value="${i}" ${sel}>Capítulo ${i}</option>`;
        }
        capSelect.innerHTML = capHtml;

        // 2. Rellenar selector de Versículos exactos
        let totalVerses = 25; // fallback razonable
        if (bookObj && bookObj.capitulos) {
            const capObj = bookObj.capitulos.find(c => c.c == targetCap) || bookObj.capitulos[targetCap - 1] || bookObj.capitulos[0];
            if (capObj && capObj.v) {
                totalVerses = capObj.v.length;
            }
        }

        if (verSelect) {
            const currentVer = parseInt(verSelect.value || '1');
            const targetVer = (currentVer > totalVerses || currentVer < 1) ? 1 : currentVer;

            let verHtml = '';
            for (let v = 1; v <= totalVerses; v++) {
                const sel = (v === targetVer) ? 'selected' : '';
                verHtml += `<option value="${v}" ${sel}>Versículo ${v}</option>`;
            }
            verSelect.innerHTML = verHtml;
        }

        updateWebNotifLivePreview();
    });
}

function renderWebNotifActionInputs() {
    const actionType = document.getElementById('web-notif-action-type')?.value;
    const container = document.getElementById('web-notif-action-fields');
    if (!container) return;

    let html = '';
    if (actionType === 'lecturas') {
        const todayStr = new Date().toISOString().split('T')[0];
        html = `<label style="font-size:11px; color:var(--text-muted);">Fecha de Lecturas de Misa:</label><input type="date" id="web-notif-action-date" value="${todayStr}" style="width:100%; margin-top:4px; padding:8px; border-radius:8px; border:1px solid var(--glass-border); background:rgba(0,0,0,0.3); color:var(--text); box-sizing:border-box;">`;
        container.innerHTML = html;
        updateWebNotifLivePreview();
    } else if (actionType === 'oracion') {
        html = `<label style="font-size:11px; color:var(--text-muted);">Elegir Oración:</label>
        <select id="web-notif-action-prayer" onchange="updateWebNotifLivePreview();" style="width:100%; margin-top:4px; padding:8px; border-radius:8px; border:1px solid var(--glass-border); background:rgba(0,0,0,0.3); color:var(--text); box-sizing:border-box;">
            <option value="">Cargando oraciones de la base de datos...</option>
        </select>`;
        container.innerHTML = html;
        populatePrayerOptionsDropdown();
        updateWebNotifLivePreview();
    } else if (actionType === 'cancion') {
        html = `<label style="font-size:11px; color:var(--text-muted);">Buscar y Elegir Canción del Cancionero:</label>
        <input type="hidden" id="web-notif-action-song" value="">
        <div style="position:relative; width:100%; margin-top:4px;">
            <input type="text" id="web-notif-song-search-input" oninput="filterWebNotifSongSuggestions()" onfocus="filterWebNotifSongSuggestions()" placeholder="🔍 Buscar por título o autor (ej: Zamba, Zezinho)..." style="width:100%; padding:10px 32px 10px 10px; border-radius:8px; border:1px solid var(--glass-border); background:rgba(0,0,0,0.3); color:var(--text); box-sizing:border-box;">
            <button type="button" onclick="clearWebNotifSongSearch()" title="Borrar búsqueda" style="position:absolute; right:8px; top:50%; transform:translateY(-50%); background:none; border:none; color:#94a3b8; font-size:14px; cursor:pointer; padding:4px;">❌</button>
            <div id="web-notif-song-results" style="display:none; position:absolute; top:100%; left:0; right:0; max-height:220px; overflow-y:auto; background:rgba(15,23,42,0.95); border:1px solid var(--primary); border-radius:8px; z-index:1000; box-shadow:0 8px 25px rgba(0,0,0,0.5); backdrop-filter:blur(10px);">
                <!-- Se llena dinámicamente con las canciones sugeridas -->
            </div>
        </div>`;
        container.innerHTML = html;
        populateSongOptionsDropdown();
        updateWebNotifLivePreview();
    } else if (actionType === 'biblia') {
        let optionsHtml = '<optgroup label="Nuevo Testamento">';
        CATHOLIC_BIBLE_BOOKS.filter(b => b.testament === 'NT').forEach(b => {
            const selected = (b.name === 'San Juan') ? 'selected' : '';
            optionsHtml += `<option value="${b.name}" data-caps="${b.caps}" ${selected}>${b.name}</option>`;
        });
        optionsHtml += '</optgroup><optgroup label="Antiguo Testamento">';
        CATHOLIC_BIBLE_BOOKS.filter(b => b.testament === 'AT').forEach(b => {
            optionsHtml += `<option value="${b.name}" data-caps="${b.caps}">${b.name}</option>`;
        });
        optionsHtml += '</optgroup>';

        html = `<label style="font-size:11px; color:var(--text-muted);">Elegir Cita Bíblica:</label>
        <div style="display:grid; grid-template-columns: 2.2fr 1.2fr 1.5fr; gap:8px; align-items:center; margin-top:4px;">
            <div>
                <small style="font-size:10px; color:var(--primary); display:block;">Libro:</small>
                <select id="web-notif-bible-book" onchange="updateWebNotifBibleDropdowns();" style="width:100%; padding:8px; border-radius:8px; border:1px solid var(--glass-border); background:rgba(0,0,0,0.3); color:var(--text); box-sizing:border-box;">
                    ${optionsHtml}
                </select>
            </div>
            <div>
                <small style="font-size:10px; color:var(--primary); display:block;">Capítulo:</small>
                <select id="web-notif-bible-cap" onchange="updateWebNotifBibleDropdowns();" style="width:100%; padding:8px; border-radius:8px; border:1px solid var(--glass-border); background:rgba(0,0,0,0.3); color:var(--text); box-sizing:border-box;">
                    <option value="1">Capítulo 1</option>
                </select>
            </div>
            <div>
                <small style="font-size:10px; color:var(--primary); display:block;">Versículo:</small>
                <select id="web-notif-bible-ver" onchange="updateWebNotifLivePreview();" style="width:100%; padding:8px; border-radius:8px; border:1px solid var(--glass-border); background:rgba(0,0,0,0.3); color:var(--text); box-sizing:border-box;">
                    <option value="1">Versículo 1</option>
                </select>
            </div>
        </div>`;
        container.innerHTML = html;
        updateWebNotifBibleDropdowns();
    } else if (actionType === 'link_web') {
        container.innerHTML = html;
        updateWebNotifBibleDropdowns();
    } else if (actionType === 'link_web') {
        html = `<input type="url" id="web-notif-action-url" placeholder="URL Web (ej: https://www.vistadelpapa.com.ar)" style="width:100%; padding:8px; border-radius:8px; border:1px solid var(--glass-border); background:rgba(0,0,0,0.3); color:var(--text); box-sizing:border-box;">`;
        container.innerHTML = html;
        updateWebNotifLivePreview();
    } else {
        container.innerHTML = '';
        updateWebNotifLivePreview();
    }
}

function populatePrayerOptionsDropdown() {
    const select = document.getElementById('web-notif-action-prayer');
    if (!select) return;

    const prayerList = [];
    if (typeof allPrayers !== 'undefined' && allPrayers) {
        if (Array.isArray(allPrayers)) {
            prayerList.push(...allPrayers);
        } else if (typeof allPrayers === 'object') {
            Object.values(allPrayers).forEach(p => prayerList.push(p));
        }
    }

    if (prayerList.length > 0) {
        renderPrayerSelectOptions(select, prayerList);
    } else {
        const safePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : 'comunidades/pst_001';
        Promise.all([
            db.ref('oraciones_oficiales').once('value'),
            db.ref('oraciones_publicas').once('value'),
            db.ref(`${safePath}/oraciones`).once('value')
        ]).then(([snapOf, snapPub, snapLoc]) => {
            const fetched = [];
            if (snapOf.exists()) Object.values(snapOf.val()).forEach(p => fetched.push(p));
            if (snapPub.exists()) Object.values(snapPub.val()).forEach(p => fetched.push(p));
            if (snapLoc.exists()) Object.values(snapLoc.val()).forEach(p => fetched.push(p));

            renderPrayerSelectOptions(select, fetched);
        }).catch(err => {
            console.error("Error cargando oraciones de Firebase:", err);
            renderPrayerSelectOptions(select, [{ titulo: 'Padre Nuestro' }, { titulo: 'Ave María' }]);
        });
    }
}

function renderPrayerSelectOptions(select, list) {
    if (!select) return;
    if (!list || list.length === 0) {
        select.innerHTML = `<option value="">No hay oraciones registradas</option>`;
        return;
    }
    const uniqueMap = {};
    list.forEach(p => {
        const title = p.titulo || p.id || 'Oración';
        if (!uniqueMap[title]) uniqueMap[title] = p;
    });

    const sortedTitles = Object.keys(uniqueMap).sort((a, b) => a.localeCompare(b));
    let optionsHtml = '';
    sortedTitles.forEach(t => {
        optionsHtml += `<option value="${t}">${t}</option>`;
    });
    select.innerHTML = optionsHtml;
}

let cachedWebNotifSongs = [];

function populateSongOptionsDropdown() {
    if (typeof allSongs !== 'undefined' && allSongs && allSongs.length > 0) {
        cachedWebNotifSongs = Array.isArray(allSongs) ? allSongs : Object.values(allSongs);
        filterWebNotifSongSuggestions();
        return;
    }

    db.ref('canciones').once('value').then(snap => {
        const fetched = [];
        if (snap.exists()) {
            const map = snap.val();
            Object.keys(map).forEach(k => fetched.push({ id: k, ...map[k] }));
        }
        cachedWebNotifSongs = fetched;
        filterWebNotifSongSuggestions();
    }).catch(err => {
        console.error("Error cargando canciones de Firebase:", err);
    });
}

function filterWebNotifSongSuggestions() {
    const input = document.getElementById('web-notif-song-search-input');
    const resultsDiv = document.getElementById('web-notif-song-results');
    if (!input || !resultsDiv) return;

    const query = input.value.trim().toLowerCase();
    if (!cachedWebNotifSongs || cachedWebNotifSongs.length === 0) {
        resultsDiv.style.display = 'block';
        resultsDiv.innerHTML = '<div style="padding:10px; font-size:11px; color:#888;">Cargando canciones de la base de datos...</div>';
        return;
    }

    const matches = cachedWebNotifSongs.filter(s => {
        const t = (s.title || s.titulo || '').toLowerCase();
        const a = (s.artist || s.artista || '').toLowerCase();
        return !query || t.includes(query) || a.includes(query);
    }).slice(0, 15);

    if (matches.length === 0) {
        resultsDiv.style.display = 'block';
        resultsDiv.innerHTML = '<div style="padding:10px; font-size:11px; color:#888;">No se encontraron canciones para tu búsqueda.</div>';
        return;
    }

    let html = '';
    matches.forEach(s => {
        const rawTitle = s.title || s.titulo || s.id || 'Canción';
        const rawArtist = s.artist || s.artista || 'Tradicional';
        const titleSafe = rawTitle.replace(/'/g, "\\'");
        const artistSafe = rawArtist.replace(/'/g, "\\'");
        const hasAudio = !!(s.audioUrl || s.audio || s.audio_url);

        html += `<div class="song-suggestion-item" onclick="selectWebNotifSong('${titleSafe}', '${artistSafe}')" style="padding:10px 12px; cursor:pointer; border-bottom:1px solid rgba(255,255,255,0.05); display:flex; justify-content:space-between; align-items:center;">
            <div>
                <strong style="color:#fff; font-size:12px; display:block;">🎵 ${rawTitle}</strong>
                <small style="color:#94a3b8; font-size:10px;">👤 Autor: ${rawArtist}</small>
            </div>
            ${hasAudio ? '<span style="font-size:9px; background:rgba(16,185,129,0.2); color:#34d399; border:1px solid rgba(16,185,129,0.3); padding:2px 6px; border-radius:6px; font-weight:bold; flex-shrink:0;">🎧 Con Audio</span>' : ''}
        </div>`;
    });

    resultsDiv.style.display = 'block';
    resultsDiv.innerHTML = html;
}

function selectWebNotifSong(title, artist) {
    const input = document.getElementById('web-notif-song-search-input');
    const hiddenVal = document.getElementById('web-notif-action-song');
    const resultsDiv = document.getElementById('web-notif-song-results');

    const fullText = `${title} - ${artist}`;
    if (input) input.value = fullText;
    if (hiddenVal) hiddenVal.value = title;
    if (resultsDiv) resultsDiv.style.display = 'none';

    updateWebNotifLivePreview();
}

function clearWebNotifSongSearch() {
    const input = document.getElementById('web-notif-song-search-input');
    const hiddenVal = document.getElementById('web-notif-action-song');
    if (input) input.value = '';
    if (hiddenVal) hiddenVal.value = '';
    filterWebNotifSongSuggestions();
    updateWebNotifLivePreview();
}

document.addEventListener('click', function(e) {
    const resultsDiv = document.getElementById('web-notif-song-results');
    const input = document.getElementById('web-notif-song-search-input');
    if (resultsDiv && input && !input.contains(e.target) && !resultsDiv.contains(e.target)) {
        resultsDiv.style.display = 'none';
    }
});

function toggleWebSchedFields(show) {
    const div = document.getElementById('web-notif-sched-inputs');
    if (div) {
        div.style.display = show ? 'flex' : 'none';
        if (show && !document.getElementById('web-notif-date').value) {
            document.getElementById('web-notif-date').value = new Date().toISOString().split('T')[0];
        }
    }
}

function sendWebNotifPush() {
    const title = document.getElementById('web-notif-title')?.value.trim();
    const msg = document.getElementById('web-notif-msg')?.value.trim();
    if (!title || !msg) return alert("⚠️ Por favor ingresá un título y mensaje para el aviso.");

    const chks = document.querySelectorAll('input[name="web-target-chk"]:checked');
    const selectedTargets = Array.from(chks).map(c => c.value);
    if (selectedTargets.length === 0) return alert("⚠️ Seleccioná al menos un destinatario.");

    const actionType = document.getElementById('web-notif-action-type')?.value;
    let actionData = actionType;

    if (actionType === 'lecturas') {
        actionData = document.getElementById('web-notif-action-date')?.value || new Date().toISOString().split('T')[0];
    } else if (actionType === 'oracion') {
        actionData = document.getElementById('web-notif-action-prayer')?.value || 'oracion';
    } else if (actionType === 'cancion') {
        actionData = document.getElementById('web-notif-action-song')?.value || 'cancion';
    } else if (actionType === 'biblia') {
        const book = document.getElementById('web-notif-bible-book')?.value || 'San Juan';
        const cap = document.getElementById('web-notif-bible-cap')?.value || '3';
        const ver = document.getElementById('web-notif-bible-ver')?.value || '16';
        actionData = `${book}|${cap}|${ver}`;
    } else if (actionType === 'link_web') {
        actionData = document.getElementById('web-notif-action-url')?.value || 'https://';
    }

    const isSched = document.querySelector('input[name="web-notif-sched"]:checked')?.value === 'sched';
    let targetTime = Date.now();
    if (isSched) {
        const dateVal = document.getElementById('web-notif-date')?.value;
        const timeVal = document.getElementById('web-notif-time')?.value || '18:00';
        if (dateVal) {
            targetTime = new Date(`${dateVal}T${timeVal}`).getTime();
        }
    }

    const targetStr = selectedTargets.join(',');
    const activeUser = firebase.auth().currentUser;
    const userEmail = (activeUser && activeUser.email) ? activeUser.email : ((typeof currentUserEmail !== 'undefined' && currentUserEmail) ? currentUserEmail : 'admin_web');

    const notifObj = {
        titulo: title,
        mensaje: msg,
        tipo_accion: actionType,
        action_data: actionData,
        comunidad_target: targetStr,
        comunidad_id: targetStr,
        sender_email: userEmail,
        sender_nombre: userEmail.split('@')[0],
        programada: isSched,
        enviada: false,
        vistas: 0,
        timestamp_programado: targetTime,
        timestamp_creacion: firebase.database.ServerValue.TIMESTAMP
    };

    const isGlobal = selectedTargets.includes('global');
    const safePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : 'comunidades/pst_001';
    const nodePath = isGlobal ? 'notificaciones_globales' : `${safePath}/notificaciones`;

    db.ref(nodePath).push(notifObj).then(() => {
        logAuditoriaWeb(
            isSched ? "Aviso Web Programado" : "Aviso Web Enviado",
            `Aviso "${title}" enviado a ${targetStr} (${actionType})`,
            (typeof selectedCommunityId !== 'undefined' ? selectedCommunityId : 'global')
        );
        alert(isSched ? "⏰ Aviso push programado con éxito." : "🚀 Aviso push enviado con éxito.");
        document.getElementById('web-notif-title').value = '';
        document.getElementById('web-notif-msg').value = '';
        updateWebNotifLivePreview();
    }).catch(err => {
        console.error("❌ [GESTION PUSH ERROR]", err);
        alert("❌ Error al enviar notificación: " + err.message);
    });
}

function logAuditoriaWeb(accion, detalle, comunidadId) {
    try {
        const activeUser = firebase.auth().currentUser;
        const userEmail = (activeUser && activeUser.email) ? activeUser.email : ((typeof currentUserEmail !== 'undefined' && currentUserEmail) ? currentUserEmail : 'admin_web');
        const logData = {
            timestamp: firebase.database.ServerValue.TIMESTAMP,
            usuario_email: userEmail,
            usuario_nombre: userEmail.split('@')[0],
            accion: accion,
            detalle: detalle,
            comunidad_id: comunidadId || 'global'
        };
        db.ref('auditoria').push(logData);
    } catch (e) {
        console.warn("Error escribiendo auditoría web:", e);
    }
}

function listenWebNotifHistory() {
    const listDiv = document.getElementById('web-notif-history-list');
    if (!listDiv) return;

    const isGlobal = (typeof currentUserRole !== 'undefined' && currentUserRole === 'super_admin');
    const safePath = (typeof selectedCommunityPath !== 'undefined' && selectedCommunityPath) ? selectedCommunityPath : ((typeof authorizedCommunities !== 'undefined' && authorizedCommunities.length > 0) ? authorizedCommunities[0].path : 'comunidades/pst_001');
    const nodePath = isGlobal ? 'notificaciones_globales' : `${safePath}/notificaciones`;
    const archiveNodePath = isGlobal ? 'notificaciones_globales_archivadas' : `${safePath}/notificaciones_archivadas`;

    // 🧹 Purga automática de 60 días al conectar
    try {
        db.ref(archiveNodePath).once('value', snap => {
            if (snap.exists()) {
                const map = snap.val();
                const limiteMs = Date.now() - (60 * 24 * 60 * 60 * 1000);
                Object.keys(map).forEach(k => {
                    const item = map[k];
                    const ts = (item.timestamp_creacion || item.timestamp_programado || 0);
                    if (ts > 0 && ts < limiteMs) {
                        db.ref(`${archiveNodePath}/${k}`).remove();
                    }
                });
            }
        });
    } catch (e) {}

    // 1. Escuchar Avisos Activos / Enviados Recientemente
    db.ref(nodePath).limitToLast(20).on('value', snap => {
        if (!snap.exists()) {
            listDiv.innerHTML = '<p style="color:#888; font-size:11px;">No hay avisos activos registrados aún.</p>';
        } else {
            let html = '';
            const raw = snap.val();
            const keys = Object.keys(raw).reverse();

            const actionBadges = {
                'lecturas': { text: '📖 Lecturas', bg: 'rgba(20,184,166,0.2)', color: '#2dd4bf' },
                'oracion': { text: '🛡️ Oración', bg: 'rgba(168,85,247,0.2)', color: '#c084fc' },
                'cancion': { text: '🎵 Canción', bg: 'rgba(236,72,153,0.2)', color: '#f472b6' },
                'anuncio': { text: '📢 Anuncio', bg: 'rgba(245,158,11,0.2)', color: '#fbbf24' },
                'biblia': { text: '📖 Biblia', bg: 'rgba(59,130,246,0.2)', color: '#60a5fa' },
                'link_web': { text: '🌐 Web', bg: 'rgba(16,185,129,0.2)', color: '#34d399' }
            };

            keys.forEach(k => {
                const item = raw[k];
                const isProg = item.programada && !item.enviada;
                const dt = new Date(item.timestamp_programado || Date.now());
                const dateStr = dt.toLocaleString();
                const vistasCount = item.vistas || 0;
                const badge = actionBadges[item.tipo_accion] || actionBadges['lecturas'];

                html += `<div style="background:rgba(255,255,255,0.03); border:1px solid var(--glass-border); padding:12px; border-radius:12px; margin-bottom:10px;">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
                        <div style="flex:1;">
                            <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
                                <strong style="color:var(--text); font-size:13px;">${isProg ? '⏰' : '✅'} ${item.titulo || 'Aviso'}</strong>
                                <span style="font-size:9px; background:${badge.bg}; color:${badge.color}; padding:2px 6px; border-radius:8px; font-weight:bold;">${badge.text}</span>
                            </div>
                            <div style="font-size:11px; color:#cbd5e1; margin-top:2px;">${item.mensaje || ''}</div>
                            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px;">
                                <small style="font-size:10px; color:#94a3b8;">📅 ${dateStr} | Por: ${item.sender_email || 'Admin'}</small>
                                <small style="font-size:10px; color:#2dd4bf; font-weight:bold; background:rgba(45,212,191,0.1); padding:2px 6px; border-radius:6px;">👁️ ${vistasCount} lecturas</small>
                            </div>
                        </div>
                    </div>
                    <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:10px; border-top:1px solid rgba(255,255,255,0.05); padding-top:8px;">
                        <button class="btn" style="background:rgba(77,182,172,0.15); color:#4DB6AC; padding:4px 10px; font-size:10px; font-weight:bold; border:1px solid rgba(77,182,172,0.3); border-radius:6px;" onclick="reuseWebNotif('${nodePath}/${k}')">🔄 REENVIAR</button>
                        <button class="btn" style="background:rgba(96,165,250,0.15); color:#60A5FA; padding:4px 10px; font-size:10px; font-weight:bold; border:1px solid rgba(96,165,250,0.3); border-radius:6px;" onclick="archiveWebNotif('${nodePath}/${k}', '${archiveNodePath}/${k}')">📦 ARCHIVAR</button>
                        <button class="btn" style="background:rgba(239,68,68,0.15); color:#f87171; padding:4px 10px; font-size:10px; font-weight:bold; border:1px solid rgba(239,68,68,0.3); border-radius:6px;" onclick="deleteWebNotif('${nodePath}/${k}')">🗑️ ELIMINAR</button>
                    </div>
                </div>`;
            });

            listDiv.innerHTML = html;
        }

        // 2. Renderizar Histórico de Archivados (60 días)
        listenWebNotifArchive(archiveNodePath);
    });
}

function listenWebNotifArchive(archiveNodePath) {
    const archiveContainer = document.getElementById('web-notif-archive-list');
    if (!archiveContainer) return;

    db.ref(archiveNodePath).limitToLast(20).on('value', snap => {
        if (!snap.exists()) {
            archiveContainer.innerHTML = '<p style="color:#888; font-size:11px; font-style:italic;">No hay avisos archivados en los últimos 60 días.</p>';
            return;
        }

        let html = '<h5 style="color:#aaa; font-size:11px; margin-top:18px; margin-bottom:10px; font-weight:bold;">📦 HISTÓRICO DE AVISOS ARCHIVADOS (60 DÍAS)</h5>';
        const raw = snap.val();
        const keys = Object.keys(raw).reverse();

        keys.forEach(k => {
            const item = raw[k];
            const dt = new Date(item.timestamp_programado || Date.now());
            const dateStr = dt.toLocaleString();
            const vistasCount = item.vistas || 0;

            html += `<div style="background:rgba(0,0,0,0.25); border:1px solid rgba(255,255,255,0.05); padding:10px; border-radius:10px; margin-bottom:8px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong style="color:#aaa; font-size:12px;">📦 ${item.titulo || 'Aviso Archivado'}</strong>
                    <small style="font-size:9px; color:#2dd4bf; background:rgba(45,212,191,0.1); padding:2px 6px; border-radius:6px;">👁️ ${vistasCount} lecturas</small>
                </div>
                <div style="font-size:11px; color:#888; margin-top:4px;">${item.mensaje || ''}</div>
                <small style="font-size:9px; color:#666; display:block; margin-top:4px;">📅 Archivado | Enviado: ${dateStr}</small>
                <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:8px;">
                    <button class="btn" style="background:rgba(77,182,172,0.15); color:#4DB6AC; padding:4px 10px; font-size:10px; font-weight:bold; border:1px solid rgba(77,182,172,0.3); border-radius:6px;" onclick="reuseWebNotif('${archiveNodePath}/${k}')">🔄 REENVIAR</button>
                    <button class="btn" style="background:rgba(239,68,68,0.15); color:#f87171; padding:4px 10px; font-size:10px; font-weight:bold; border:1px solid rgba(239,68,68,0.3); border-radius:6px;" onclick="deleteWebNotif('${archiveNodePath}/${k}')">🗑️ ELIMINAR</button>
                </div>
            </div>`;
        });

        archiveContainer.innerHTML = html;
    });
}

function deleteWebNotif(fullPath) {
    if (!confirm("¿Vas a eliminar este aviso del historial?")) return;
    db.ref(fullPath).remove().then(() => {
        alert("🗑️ Aviso eliminado.");
    }).catch(err => {
        alert("❌ Error al eliminar: " + err.message);
    });
}

function reuseWebNotif(fullPath) {
    db.ref(fullPath).once('value', snap => {
        if (snap.exists()) {
            const item = snap.val();
            const titleEl = document.getElementById('web-notif-title');
            const msgEl = document.getElementById('web-notif-msg');
            const typeEl = document.getElementById('web-notif-action-type');

            if (titleEl) titleEl.value = item.titulo || '';
            if (msgEl) msgEl.value = item.mensaje || '';
            if (typeEl) typeEl.value = item.tipo_accion || 'lecturas';

            alert("✍️ Datos cargados en el formulario de arriba. Podés hacer ajustes y enviarlo.");
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    });
}

function archiveWebNotif(fromPath, toPath) {
    db.ref(fromPath).once('value', snap => {
        if (snap.exists()) {
            const item = snap.val();
            db.ref(toPath).set(item).then(() => {
                db.ref(fromPath).remove().then(() => {
                    alert("📦 Aviso movido al Histórico (60 días).");
                });
            });
        }
    });
}
