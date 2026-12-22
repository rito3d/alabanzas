// =============================================================
//  Funciones compartidas: acordes, secciones, transposición, API
// =============================================================
// Si la sesión venció o no hay clave, se vuelve a la página de entrada
function irALogin() { location.href = '/login?volver=' + encodeURIComponent(location.pathname); }
async function respuesta(r) {
  if (r.status === 401) { irALogin(); throw new Error('Debes entrar con la clave'); }
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
var API = {
  async get(url) { return respuesta(await fetch(url, { cache: 'no-store' })); },
  async post(url, datos) {
    return respuesta(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) }));
  },
  async borrar(url) { return respuesta(await fetch(url, { method: 'DELETE' })); },
  canciones() { return this.get('/api/canciones'); },
  estado() { return this.get('/api/estado'); },
  cambiarEstado(c) { return this.post('/api/estado', c); },
  guardarCancion(c) { return this.post('/api/canciones', c); },
  borrarCancion(id) { return this.borrar('/api/canciones/' + id); },
  fondos() { return this.get('/api/fondos'); },
  programa() { return this.get('/api/programa'); },
  guardarCulto(c) { return this.post('/api/cultos', c); },
  borrarCulto(id) { return this.borrar('/api/cultos/' + id); },
  guardarTurno(t) { return this.post('/api/turnos', t); },
  borrarTurno(id) { return this.borrar('/api/turnos/' + id); },
  guardarParticipacion(x) { return this.post('/api/participaciones', x); },
  borrarParticipacion(id) { return this.borrar('/api/participaciones/' + id); }
};

// ---------- Hermanos y funciones ----------
const ROLES = ['Dirige la alabanza', 'Canta', 'Coros', 'Guitarra', 'Guitarra eléctrica', 'Bajo', 'Piano / Teclado', 'Batería', 'Percusión', 'Violín', 'Sonido', 'Pantalla LED'];
// todos los nombres que aparecen en la app, sin repetir (sin importar mayúsculas o tildes)
function nombresHermanos(canciones, prog) {
  const m = new Map();
  const k = n => normalizar(n).replace(/[.\s]+/g, ' ').trim();
  const add = n => { n = String(n || '').trim(); if (n && !m.has(k(n))) m.set(k(n), n); };
  (canciones || []).forEach(c => add(c.cantante));
  ((prog && prog.turnos) || []).forEach(t => add(t.cantante));
  ((prog && prog.participaciones) || []).forEach(x => add(x.nombre));
  return [...m.values()].sort((a, b) => a.localeCompare(b, 'es'));
}
// «Hna Rossy» y «Hna. Rossy» son la misma persona
const mismoNombre = (a, b) => !!a && !!b && normalizar(a).replace(/[.\s]+/g, ' ').trim() === normalizar(b).replace(/[.\s]+/g, ' ').trim();
function participacionesDe(prog, cultoId) { return ((prog && prog.participaciones) || []).filter(x => x.cultoId === cultoId); }

// ---------- Tonos ----------
// semitonos para pasar del tono "de" al tono "a" (ej. G → A = +2). null si no se entiende.
function semitonos(de, a) {
  const m1 = RE_ACORDE.exec(String(de || '').trim()), m2 = RE_ACORDE.exec(String(a || '').trim());
  if (!m1 || !m2) return null;
  const v1 = VALOR_NOTA[m1[1] + m1[2]], v2 = VALOR_NOTA[m2[1] + m2[2]];
  if (v1 === undefined || v2 === undefined) return null;
  let d = ((v2 - v1) % 12 + 12) % 12; if (d > 6) d -= 12;
  return d;
}
// el tono que tiene que usar este turno; si no tiene, el último tono que ese hermano usó con esa alabanza, o el original
function tonoSugerido(prog, cancion, cantante) {
  const previos = ((prog && prog.turnos) || []).filter(t => t.cancionId === cancion.id && t.tono && mismoNombre(t.cantante, cantante))
    .sort((a, b) => String(b.actualizada).localeCompare(String(a.actualizada)));
  return previos.length ? previos[0].tono : (cancion.tono || '');
}
const tonoTurno = (t, c) => (t && t.tono) || (c && c.tono) || '';

// ---------- Cultos por fecha ----------
function hoyISO() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function fechaBonita(f, corta) {
  if (!f) return '';
  const d = new Date(f + 'T12:00:00');
  let t = d.toLocaleDateString('es', corta ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' });
  t = t.charAt(0).toUpperCase() + t.slice(1);
  const hoy = hoyISO();
  const man = new Date(Date.now() + 864e5); const manISO = man.getFullYear() + '-' + String(man.getMonth() + 1).padStart(2, '0') + '-' + String(man.getDate()).padStart(2, '0');
  return f === hoy ? 'Hoy · ' + t : f === manISO ? 'Mañana · ' + t : t;
}
const nombreCulto = c => c ? `${fechaBonita(c.fecha)} — ${c.nombre}` : '';
// próximos (desde hoy) ordenados; los pasados al final, del más reciente al más antiguo
function cultosOrdenados(prog) {
  const hoy = hoyISO(), l = (prog && prog.cultos) || [];
  return { proximos: l.filter(c => c.fecha >= hoy).sort((a, b) => a.fecha.localeCompare(b.fecha)), pasados: l.filter(c => c.fecha < hoy).sort((a, b) => b.fecha.localeCompare(a.fecha)) };
}
// el culto de hoy; si no hay, el próximo; si no, el último que hubo
function cultoDeHoy(prog) { const o = cultosOrdenados(prog); return o.proximos[0] || o.pasados[0] || null; }
// Cada culto se divide en Adoración y Coros. "primero" dice qué parte va antes; las que no tienen parte van al final.
const TIPOS = { adoracion: { nombre: 'Adoración', icono: '🙏' }, coros: { nombre: 'Coros', icono: '🎉' } };
function ordenTipos(cu) { return cu && cu.primero === 'coros' ? ['coros', 'adoracion', ''] : ['adoracion', 'coros', '']; }
// v23: además de Adoración y Coros, el culto puede tener Ofrendas, Especiales o una parte propia (como en MMM LED).
// El "tipo" de lo que va en el culto es 'adoracion', 'coros', '' (al final) o el nombre de la parte; el culto guarda en "partes" su orden.
const PARTES_FIJAS = ['adoracion', 'coros', 'Ofrendas', 'Especiales'];
const PARTE_ICONO = { Ofrendas: '💝', Especiales: '⭐' };
const PARTE_COLOR = { adoracion: '#a78bfa', coros: '#38bdf8', Ofrendas: '#f5b942', Especiales: '#f472b6' };
const PARTE_OTROS = ['#34d399', '#fb7185', '#60a5fa', '#facc15', '#c084fc', '#2dd4bf'];
function colorParte(k) {
  if (PARTE_COLOR[k]) return PARTE_COLOR[k];
  let h = 0; for (const ch of String(k)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return k ? PARTE_OTROS[h % PARTE_OTROS.length] : '#888';
}
function limpiarParte(k) {
  const t = String(k == null ? '' : k).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 30);
  const n = normalizar(t);
  return n === 'adoracion' ? 'adoracion' : n === 'coros' ? 'coros' : t;
}
// orden de las partes de un culto (con las que aparecen en "tipos" al final, y '' siempre presente)
function ordenPartes(cu, tipos) {
  const l = (cu && Array.isArray(cu.partes) && cu.partes.length ? cu.partes : ordenTipos(cu).slice(0, 2))
    .map(x => String(x == null ? '' : x)).filter((x, i, a) => a.indexOf(x) === i);
  for (const t of tipos || []) if (t && !l.includes(t)) l.push(t);
  if (!l.includes('')) l.push('');
  return l;
}
function rangoPartes(cu, lista) { const o = ordenPartes(cu, lista.map(t => t.tipo || '')); return t => o.indexOf(t.tipo || ''); }
function turnosDe(prog, cultoId) {
  const cu = ((prog && prog.cultos) || []).find(c => c.id === cultoId);
  const ts = ((prog && prog.turnos) || []).filter(t => t.cultoId === cultoId), r = rangoPartes(cu, ts);
  return ts.sort((a, b) => r(a) - r(b) || a.orden - b.orden);
}
// mover algo del culto arriba/abajo. En el borde de una parte pasa a la parte de al lado (como en MMM LED).
// Devuelve los elementos con su nuevo "orden" (y "tipo").
function moverTurno(lista, turnoId, dir) {
  const i = lista.findIndex(t => t.id === turnoId), j = i + dir;
  if (i < 0 || j < 0 || j >= lista.length) return [];
  const nueva = lista.slice();
  if ((lista[j].tipo || '') !== (lista[i].tipo || '')) nueva[i] = { ...nueva[i], tipo: lista[j].tipo || '' };
  else [nueva[i], nueva[j]] = [nueva[j], nueva[i]];
  const base = Date.now();
  return nueva.map((t, k) => ({ ...t, orden: base + k }));
}
// agrupa la lista ya ordenada en partes, para pintar encabezados
function partesDe(lista) {
  const partes = [];
  for (const t of lista) { const k = t.tipo || ''; if (!partes.length || partes[partes.length - 1].tipo !== k) partes.push({ tipo: k, turnos: [] }); partes[partes.length - 1].turnos.push(t); }
  return partes;
}
const nombreTipo = k => k && TIPOS[k] ? TIPOS[k].icono + ' ' + TIPOS[k].nombre : k ? (PARTE_ICONO[k] || '🏷️') + ' ' + k : '📌 Al final';
// clase y color para el encabezado de una parte
const claseParte = k => TIPOS[k] ? k : k ? 'otra' : 'sin';

// ---------- Bloques del culto (lo que no es alabanza) ----------
const CLASES = {
  bienvenida: { nombre: 'Bienvenida', icono: '👋' }, oracion: { nombre: 'Oración', icono: '🙏' },
  versiculo: { nombre: 'Versículo', icono: '📖' }, predicacion: { nombre: 'Predicación', icono: '🎙️' },
  ofrenda: { nombre: 'Ofrenda', icono: '💝' }, anuncios: { nombre: 'Anuncios', icono: '📢' },
  santa_cena: { nombre: 'Santa cena', icono: '🍞' }, testimonio: { nombre: 'Testimonio', icono: '💬' },
  otro: { nombre: 'Otro', icono: '•' }
};
const claseDe = b => CLASES[b && b.clase] || CLASES.otro;
// alabanzas y bloques juntos, en el orden del culto. Cada elemento lleva "es": 'turno' o 'bloque'
function itemsDe(prog, cultoId, hayCancion) {
  const cu = ((prog && prog.cultos) || []).find(c => c.id === cultoId);
  const ts = ((prog && prog.turnos) || []).filter(t => t.cultoId === cultoId && (!hayCancion || hayCancion(t.cancionId))).map(t => ({ ...t, es: 'turno' }));
  const bs = ((prog && prog.bloques) || []).filter(b => b.cultoId === cultoId).map(b => ({ ...b, es: 'bloque' }));
  const todo = ts.concat(bs), r = rangoPartes(cu, todo);
  return todo.sort((a, b) => r(a) - r(b) || a.orden - b.orden);
}

// Conexión en vivo con reconexión automática
function escucharEventos(manejadores) {
  let es;
  const conectar = () => {
    es = new EventSource('/eventos');
    for (const [tipo, fn] of Object.entries(manejadores)) if (tipo !== 'conexion')
      es.addEventListener(tipo, e => fn(JSON.parse(e.data)));
    es.onopen = () => manejadores.conexion && manejadores.conexion(true);
    es.onerror = () => {
      manejadores.conexion && manejadores.conexion(false); es.close();
      fetch('/api/info', { cache: 'no-store' }).then(r => { if (r.status === 401) irALogin(); }).catch(() => {});
      setTimeout(conectar, 3000);
    };
  };
  conectar();
}

// ---------- Acordes ----------
const NOTAS_EN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const NOTAS_ES = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
const VALOR_NOTA = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11, 'B#': 0,
  Do: 0, 'Do#': 1, Reb: 1, Re: 2, 'Re#': 3, Mib: 3, Mi: 4, Fa: 5, 'Fa#': 6, Solb: 6, Sol: 7, 'Sol#': 8, Lab: 8, La: 9, 'La#': 10, Sib: 10, Si: 11
};
const RAIZ = '(Do|Re|Mi|Fa|Sol|La|Si|[A-G])([#b]?)';
const RE_ACORDE = new RegExp('^' + RAIZ + '((?:maj|min|dim|aug|sus|add|m|M|°|º|\\+|-)?[0-9]*(?:(?:sus|add|maj|b|#)?[0-9]+)*(?:\\([^)]*\\))?)(?:\\/' + RAIZ + ')?$');

function esAcorde(t) { return RE_ACORDE.test(t); }

// Palabras de etiquetas de partes (español, francés e inglés)
const PALABRAS_ETQ = 'intro|verso|estrofa|coro|pre-?coro|precoro|puente|final|outro|interludio|instrumental|tag|solo|vamp|refr[aá]n|couplet|refrain|pont|pr[ée]-?refrain|verse|chorus|bridge|coda|ending';
// separadores que pueden ir en una línea de acordes: | - / x2 (x2) 2x (bis) N.C. % *
const RE_SEPARADOR = /^(\|+:?|:\|+|-+|–|\/|\*+|\.+|:|%|x\s?\d+|\d+x|\(\s*x?\s?\d+\s*x?\s*\)|\(?bis\)?|n\.?c\.?)$/i;
const RE_ETQ_SUELTA = new RegExp('^(' + PALABRAS_ETQ + ')\\d*:?$', 'i');
// "(Gm)" o "|G" también cuentan como acorde
const sinMarcas = t => t.replace(/^[(|]+|[)|]+$/g, '');

// Una línea es de acordes si TODAS sus palabras son acordes (o separadores como | - x2 bis).
// También vale "Intro: G D Em" (etiqueta seguida de acordes).
function esLineaAcordes(linea) {
  let tokens = linea.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  if (tokens.length > 1 && RE_ETQ_SUELTA.test(tokens[0])) tokens = tokens.slice(1);
  let acordes = 0;
  for (const t of tokens) {
    if (RE_SEPARADOR.test(t)) continue;
    const a = sinMarcas(t);
    if (!a) continue;
    if (!esAcorde(a)) return false;
    acordes++;
  }
  return acordes > 0;
}

function transponerNota(raiz, alt, pasos, latino) {
  const v = VALOR_NOTA[raiz + alt];
  if (v === undefined) return raiz + alt;
  const n = ((v + pasos) % 12 + 12) % 12;
  return (latino ? NOTAS_ES : NOTAS_EN)[n];
}
function transponerAcorde(acorde, pasos, aLatino) {
  if (!pasos && aLatino === undefined) return acorde;
  const m = RE_ACORDE.exec(acorde);
  if (!m) return acorde;
  const latino = aLatino !== undefined ? aLatino : /^(Do|Re|Mi|Fa|Sol|La|Si)/.test(m[1]);
  let r = transponerNota(m[1], m[2], pasos, latino) + m[3];
  if (m[4]) r += '/' + transponerNota(m[4], m[5], pasos, latino);
  return r;
}
// Transpone una línea de acordes manteniendo las columnas
function transponerLineaAcordes(linea, pasos, aLatino) {
  let salida = '';
  const re = /\S+/g; let m;
  while ((m = re.exec(linea))) {
    const t = m[0], a = sinMarcas(t), i = t.indexOf(a);
    const nuevo = a && esAcorde(a) ? t.slice(0, i) + transponerAcorde(a, pasos, aLatino) + t.slice(i + a.length) : t;
    let col = m.index;
    if (salida.length > col) col = salida.length + (salida.length ? 1 : 0);
    salida = salida.padEnd(col, ' ') + nuevo;
  }
  return salida;
}

// ---------- Secciones ----------
// Etiquetas: "Coro:", "[Coro]", "Verso 1:", "Puente:", "Intro:", "Refrain :", "Couplet 2", etc.
const RE_ETIQUETA = new RegExp('^\\s*(?:\\[([^\\]]+)\\]|((?:' + PALABRAS_ETQ + ')[^:]{0,20}?)\\s*:' +
  '|((?:intro|verso|estrofa|coro|pre-?coro|precoro|puente|interludio|instrumental|couplet|refrain|pont|pr[ée]-?refrain|verse|chorus|bridge|outro)\\s*\\d{0,2}))\\s*$', 'i');

function etiquetaDe(linea) {
  const m = RE_ETIQUETA.exec(linea);
  if (!m) return null;
  const t = (m[1] || m[2] || m[3]).trim();
  if (m[1] && esLineaAcordes(t.replace(/\]\s*\[/g, ' '))) return null; // "[G]" es acorde, no etiqueta
  return t;
}

// Convierte "[G]Cristo [D]vive" en {acordes:'G     D', letra:'Cristo vive'}
function separarEnLinea(linea) {
  if (!/\[[^\]]+\]/.test(linea)) return null;
  let letra = '', acordes = '';
  const partes = linea.split(/(\[[^\]]+\])/);
  for (const p of partes) {
    const m = /^\[([^\]]+)\]$/.exec(p);
    if (m && esAcorde(m[1].trim())) {
      let col = letra.length;
      if (acordes.length > col) col = acordes.length + 1;
      acordes = acordes.padEnd(col, ' ') + m[1].trim();
      if (letra.length < col) letra = letra.padEnd(col, ' ');
    } else letra += p;
  }
  return { acordes, letra };
}

/**
 * Analiza la letra completa y devuelve secciones:
 * [{ etiqueta, lineas:[{acordes, letra}] }]
 * Cada bloque separado por una línea en blanco = una diapositiva.
 */
function analizarLetra(texto) {
  const secciones = [];
  let actual = null;
  const nueva = (etq) => { actual = { etiqueta: etq || '', lineas: [] }; secciones.push(actual); };
  const lineas = String(texto || '').replace(/\r\n/g, '\n').split('\n');
  let acordesPendientes = null;
  for (const linea of lineas) {
    if (!linea.trim()) {
      if (acordesPendientes !== null && actual) actual.lineas.push({ acordes: acordesPendientes, letra: '' });
      acordesPendientes = null;
      if (actual && actual.lineas.length) actual = null;
      continue;
    }
    const etq = etiquetaDe(linea);
    if (etq) {
      if (acordesPendientes !== null && actual) actual.lineas.push({ acordes: acordesPendientes, letra: '' });
      acordesPendientes = null;
      nueva(etq); continue;
    }
    if (!actual) nueva('');
    if (esLineaAcordes(linea)) {
      if (acordesPendientes !== null) actual.lineas.push({ acordes: acordesPendientes, letra: '' });
      acordesPendientes = linea.replace(/\s+$/, '');
      continue;
    }
    const enLinea = separarEnLinea(linea);
    if (enLinea) { actual.lineas.push(enLinea); acordesPendientes = null; continue; }
    actual.lineas.push({ acordes: acordesPendientes || '', letra: linea.replace(/\s+$/, '') });
    acordesPendientes = null;
  }
  if (acordesPendientes !== null && actual) actual.lineas.push({ acordes: acordesPendientes, letra: '' });
  return secciones.filter(s => s.lineas.length);
}

// Diapositivas para la LED: solo letra, sin acordes
function diapositivas(cancion) {
  return analizarLetra(cancion && cancion.letra)
    .map(s => ({ etiqueta: s.etiqueta, texto: s.lineas.map(l => l.letra.trim()).filter(Boolean) }))
    .filter(d => d.texto.length);
}

// ---------- Letra y acordes por separado ----------
// La letra (campo "letra") es la que sale en la pantalla LED: sin acordes.
// Los acordes de los músicos van aparte (campo "acordes"), con la letra debajo de cada línea de acordes.
// inst = instrumento ('' = General). Si ese instrumento no tiene acordes propios, se usan los generales.
const textoMusicos = (c, inst) => (c && ((inst && c.acordesInst && c.acordesInst[inst]) || c.acordes || c.letra)) || '';
// Instrumentos: cada uno puede tener su propia partitura (fotos y acordes)
const INSTRUMENTOS_BASE = ['Piano', 'Guitarra', 'Trompeta'];
const ICONOS_INST = { piano: '🎹', teclado: '🎹', guitarra: '🎸', bajo: '🎸', 'guitarra electrica': '🎸', trompeta: '🎺', trombon: '🎺', saxofon: '🎷', saxo: '🎷', violin: '🎻', bateria: '🥁', percusion: '🥁', flauta: '🪈', voz: '🎤', coros: '🎤', acordeon: '🪗' };
const iconoInst = n => n ? (ICONOS_INST[normalizar(n).trim()] || '🎼') : '📄';
const nombreInst = n => n || 'General';
const soloSignos = t => !/[\p{L}\p{N}]/u.test(t);
function tieneAcordes(texto) { return analizarLetra(texto).some(s => s.lineas.some(l => l.acordes)); }

// Quita los acordes de un texto y deja solo la letra (con sus partes y líneas en blanco)
function letraSinAcordes(texto) {
  const l = [];
  for (const linea of String(texto || '').replace(/\r\n/g, '\n').split('\n')) {
    if (!linea.trim()) { l.push(''); continue; }
    if (etiquetaDe(linea)) { l.push(linea.trim()); continue; }
    if (esLineaAcordes(linea)) continue;
    const en = separarEnLinea(linea);
    const t = (en ? en.letra : linea).replace(/\s+$/, '');
    // un "?" o "!" suelto (quedó solo por un acorde) se pega a la línea de arriba
    if (soloSignos(t)) { const k = l.length - 1; if (k >= 0 && l[k] && !etiquetaDe(l[k])) l[k] += ' ' + t.trim(); continue; }
    l.push(t);
  }
  const r = [];
  l.forEach((t, i) => {
    if (t && etiquetaDe(t) && (i + 1 >= l.length || !l[i + 1] || etiquetaDe(l[i + 1]))) return; // parte sin letra (ej. "Intro:" solo con acordes)
    if (!t && (!r.length || !r[r.length - 1])) return;
    r.push(t);
  });
  while (r.length && !r[r.length - 1]) r.pop();
  return r.join('\n');
}

// "G     D" → [[0,'G'],[6,'D']]
function posicionesAcordes(linea) { const r = [], re = /\S+/g; let m; while ((m = re.exec(linea || ''))) r.push([m.index, m[0]]); return r; }
function lineaDeAcordes(ac) {
  let s = '';
  for (const [col, tok] of (ac || []).slice().sort((a, b) => a[0] - b[0])) { const c = s.length && col <= s.length ? s.length + 1 : col; s = s.padEnd(c, ' ') + tok; }
  return s;
}
// Lee un texto con acordes: cada línea de letra con sus acordes (ac) y lo que va antes (intro, líneas de acordes sueltas)
function leerAcordes(texto) {
  const items = []; let antes = [], etq = null, sueltas = [], pend = null, conLetra = false, previo = null;
  const cerrar = () => {
    if (pend !== null) { sueltas.push(pend); pend = null; }
    if (sueltas.length) { if (etq && !conLetra) antes.push(etq); antes.push(...sueltas); }
    sueltas = []; etq = null; conLetra = false; previo = null;
  };
  for (const linea of String(texto || '').replace(/\r\n/g, '\n').split('\n')) {
    if (!linea.trim()) { cerrar(); continue; }
    if (etiquetaDe(linea)) { cerrar(); etq = linea.trim(); continue; }
    if (esLineaAcordes(linea)) { if (pend !== null) sueltas.push(pend); pend = linea.replace(/\s+$/, ''); continue; }
    const en = separarEnLinea(linea);
    const letra = (en ? en.letra : linea).replace(/\s+$/, '');
    const ac = posicionesAcordes(en ? en.acordes : pend || ''); pend = null;
    if (soloSignos(letra) && previo) {
      const base = previo.letra.length + 1, sangria = letra.length - letra.trimStart().length;
      previo.ac.push(...ac.map(([c, t]) => [Math.max(base, c - sangria + base), t]));
      previo.letra += ' ' + letra.trim();
      continue;
    }
    previo = { letra, ac, antes: antes.concat(sueltas) };
    items.push(previo); antes = []; sueltas = []; conLetra = true;
  }
  cerrar();
  return { items, final: antes };
}
// Modelo para el editor de acordes: las líneas de la letra (la de la LED) con los acordes que ya tenían
function modeloPartitura(letra, acordes) {
  const fuente = leerAcordes(acordes || '');
  const clave = s => normalizar(s).replace(/[^\p{L}\p{N}]/gu, '');
  let cursor = 0;
  const lineas = letraSinAcordes(letra).split('\n').map(t => {
    if (!t.trim()) return { tipo: 'blanco' };
    if (etiquetaDe(t)) return { tipo: 'etq', texto: t };
    const k = clave(t), l = { tipo: 'letra', texto: t, ac: [], antes: [] };
    if (k) for (let i = cursor; i < fuente.items.length; i++) if (clave(fuente.items[i].letra) === k) {
      for (let j = cursor; j <= i; j++) l.antes.push(...fuente.items[j].antes);
      l.ac = fuente.items[i].ac.map(x => x.slice()); cursor = i + 1; break;
    }
    return l;
  });
  return { lineas, final: fuente.final.slice() };
}
// Del modelo al texto con acordes (el que leen los músicos)
function textoPartitura(m) {
  const out = []; let ini = 0, primera = true;
  for (const l of m.lineas) {
    if (l.tipo === 'blanco') { out.push(''); ini = out.length; primera = true; continue; }
    if (l.tipo === 'etq') { out.push(l.texto); continue; }
    if (l.antes && l.antes.length) { if (primera) out.splice(ini, 0, ...l.antes, ''); else out.push(...l.antes); }
    primera = false;
    const la = lineaDeAcordes(l.ac); if (la) out.push(la);
    out.push(l.texto);
  }
  if (m.final && m.final.length) out.push('', ...m.final);
  const t = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return tieneAcordes(t) ? t : '';
}
// Al guardar una alabanza: si la letra trae acordes, se separan solos (letra limpia para la LED, acordes para los músicos).
// Si solo cambió la letra, los acordes que ya había se acomodan a la letra nueva.
function separarLetraYAcordes(letra, acordesAntes) {
  if (tieneAcordes(letra)) return { letra: letraSinAcordes(letra), acordes: String(letra).replace(/\r\n/g, '\n').trim() };
  const limpia = letraSinAcordes(letra);
  return { letra: limpia, acordes: acordesAntes ? textoPartitura(modeloPartitura(limpia, acordesAntes)) : '' };
}
// Acordes del tono, para el teclado de acordes: [I ii iii IV V vi V7 bVII] o en menor [i III iv v V VI VII]
function acordesDelTono(tono) {
  const m = RE_ACORDE.exec(String(tono || '').trim());
  if (!m) return [];
  const latino = /^(Do|Re|Mi|Fa|Sol|La|Si)/.test(m[1]), v = VALOR_NOTA[m[1] + m[2]];
  if (v === undefined) return [];
  const menor = /^m(?!aj)|^min/.test(m[3]);
  const conBemoles = m[2] === 'b' || (menor ? [0, 2, 5, 7].includes(v) : [5].includes(v));
  const SOST = latino ? ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'] : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const BEM = latino ? ['Do', 'Reb', 'Re', 'Mib', 'Mi', 'Fa', 'Solb', 'Sol', 'Lab', 'La', 'Sib', 'Si'] : ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const nota = n => (conBemoles || n === 10 || (menor && [3, 8].includes(n) && v !== 4 && v !== 11 && v !== 6) ? BEM : SOST)[((v + n) % 12 + 12) % 12];
  const g = menor ? [[0, 'm'], [3, ''], [5, 'm'], [7, 'm'], [7, ''], [8, ''], [10, ''], [7, '7']]
                  : [[0, ''], [2, 'm'], [4, 'm'], [5, ''], [7, ''], [9, 'm'], [7, '7'], [10, '']];
  return g.map(([n, q]) => nota(n) + q);
}

// HTML de una sección con acordes encima (vista de músicos)
function htmlSeccionAcordes(sec, pasos, aLatino) {
  const esc = escaparHTML;
  let h = '';
  if (sec.etiqueta) h += `<div class="etq">${esc(sec.etiqueta)}</div>`;
  for (const l of sec.lineas) {
    if (l.acordes) h += `<div class="acordes">${esc(transponerLineaAcordes(l.acordes, pasos, aLatino))}</div>`;
    if (l.letra) h += `<div class="letra">${esc(l.letra)}</div>`;
  }
  return h;
}

function escaparHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function normalizar(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

// iPhone: a veces Firestore queda cerrado y nada funciona hasta recargar la página.
let recargando = false;
function conexionCerrada(x) {
  if (!/client has already been terminated/i.test(String((x && x.message) || x))) return false;
  if (recargando) return true;
  let recargar = false;
  try {
    if (Date.now() - (+sessionStorage.getItem('recargaCierre') || 0) >= 30000) { sessionStorage.setItem('recargaCierre', Date.now()); recargar = true; }
  } catch {} // sin poder anotarlo no se recarga (evita un bucle)
  recargando = recargar;
  aviso(recargar ? 'Se cerró la conexión. Recargando… vuelve a tocar el botón.' : 'Cierra la app del todo y vuelve a abrirla.', true);
  if (recargar) setTimeout(() => location.reload(), 2000);
  return true;
}
window.addEventListener('unhandledrejection', e => { if (conexionCerrada(e.reason)) e.preventDefault(); });

function aviso(msg, error) {
  if (conexionCerrada(msg)) return;
  let t = document.getElementById('aviso');
  if (!t) { t = document.createElement('div'); t.id = 'aviso'; document.body.appendChild(t); }
  t.textContent = msg; t.className = 'visible' + (error ? ' error' : '');
  clearTimeout(t._t); t._t = setTimeout(() => t.className = '', 2600);
}
