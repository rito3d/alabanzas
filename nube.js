// =============================================================
//  Conexión de la app de los hermanos con la nube (Firebase)
//  Reemplaza la API local por Firestore, en tiempo real.
// =============================================================
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged, signInWithEmailAndPassword, linkWithCredential, EmailAuthProvider, updateProfile, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, setDoc, getDoc, getDocs, getDocsFromServer, query, where, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const local = {
  leer(k) { try { return localStorage.getItem(k); } catch { return null; } },
  poner(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
};

// claves de invitación: 8 letras y números (sin 0, O, 1, I, L)
const aClave = t => { const k = String(t).trim().toUpperCase().replace(/^INV-/, '').replace(/[\s-]/g, ''); return /^[A-HJKMNP-Z2-9]{8}$/.test(k) ? 'inv-' + k : null; };

// ---------- pantalla para escribir el código del grupo ----------
function pedirCodigo(error) {
  return new Promise(ok => {
    const capa = document.createElement('div');
    capa.style.cssText = 'position:fixed;inset:0;z-index:200;background:var(--fondo);display:flex;align-items:center;justify-content:center;padding:20px';
    capa.innerHTML = `<form style="width:100%;max-width:380px;text-align:center">
      <img src="icono.svg" style="width:76px;height:76px;margin-bottom:8px" alt="">
      <h1 style="margin:0 0 6px;font-size:24px">Alabanzas MMM</h1>
      <p class="tenue" style="margin:0 0 20px;line-height:1.45">Abre el enlace que te mandaron por WhatsApp,<br>o pega aquí el enlace, el código o tu clave.</p>
      <input id="cg" placeholder="Enlace, código o clave" autocomplete="off" style="text-align:center;margin-bottom:12px">
      <button class="prim" style="width:100%;padding:14px;font-size:17px">Entrar</button>
      <div style="color:var(--peligro);min-height:22px;margin-top:12px">${error || ''}</div></form>`;
    document.body.appendChild(capa);
    capa.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const v = capa.querySelector('#cg').value.trim();
      const t = v.includes('#') ? v.split('#').pop() : v;
      const c = aClave(t) || t;
      if (!aClave(t) && c.length < 20) { capa.querySelector('div:last-child').textContent = 'Ese código no es válido'; return; }
      capa.remove(); ok(c.trim());
    };
  });
}

function obtenerCodigoDeEnlace() {
  const h = decodeURIComponent(location.hash.slice(1)).trim();
  if (/^inv-/i.test(h) && aClave(h)) { history.replaceState(null, '', location.pathname + location.search); return aClave(h); }
  if (h.length >= 20 && h !== 'salir') {
    local.poner('codigoGrupo', h);
    history.replaceState(null, '', location.pathname + location.search);
  }
  return local.leer('codigoGrupo');
}

// ---------- cuenta de cada hermano: nombre y apellido + contraseña (sin correo) ----------
// Firebase pide un correo: se arma uno interno con el nombre; nadie recibe nada ahí
function datosCuenta(texto) {
  const nombre = String(texto).trim().replace(/^(hn[oa]|herman[oa])s?\b\.?\s*/i, '').replace(/\s+/g, ' ').slice(0, 60);
  const partes = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (partes.length < 2) return null;
  return { nombre: nombre.replace(/(^|[\s-])(\p{Ll})/gu, (t, a, l) => a + l.toUpperCase()), correo: partes.join('.').slice(0, 60).replace(/\.$/, '') + '@hermanos.antioquia-9b5a7.firebaseapp.com' };
}

function pedirCuenta(yaEstaba) {
  return new Promise(ok => {
    let crear = true;
    const capa = document.createElement('div');
    capa.id = 'capaCuenta';
    capa.style.cssText = 'position:fixed;inset:0;z-index:200;background:var(--fondo);display:flex;overflow:auto;padding:20px';
    capa.innerHTML = `<form style="width:100%;max-width:380px;margin:auto;text-align:center;display:flex;flex-direction:column;gap:12px" novalidate>
      <img src="icono.svg" style="width:64px;height:64px;margin:0 auto" alt="">
      <h1 style="margin:0;font-size:23px" id="ctTitulo"></h1>
      <p class="tenue" style="margin:0;line-height:1.45" id="ctTexto"></p>
      <input id="ctNombre" placeholder="Nombre y apellido" aria-label="Nombre y apellido" autocomplete="username" autocapitalize="words">
      <input id="ctClave" type="password" placeholder="Contraseña (mínimo 6)" aria-label="Contraseña" autocomplete="new-password">
      <label class="tenue" style="display:flex;gap:8px;justify-content:center;align-items:center"><input id="ctVer" type="checkbox" style="width:auto"> Ver contraseña</label>
      <button class="prim" id="ctEntrar" style="padding:14px;font-size:17px"></button>
      <button type="button" id="ctCambiar" style="padding:12px"></button>
      <button type="button" id="ctLuego" style="padding:12px" hidden>Seguir por ahora sin cuenta</button>
      <div id="ctAviso" role="status" style="color:var(--peligro);min-height:22px;line-height:1.4"></div>
      <a href="admin.html" class="tenue" style="font-size:13px">Soy el administrador</a></form>`;
    document.body.appendChild(capa);
    const q = id => capa.querySelector('#' + id), avisar = t => q('ctAviso').textContent = t;
    const pintar = () => {
      q('ctTitulo').textContent = crear ? 'Crea tu cuenta' : 'Entra con tu cuenta';
      q('ctTexto').textContent = crear ? 'Escribe tu nombre y apellido y elige una contraseña. Apúntala: la necesitarás en otro celular.' : 'Escribe el mismo nombre y contraseña que creaste.';
      q('ctEntrar').textContent = crear ? 'Crear mi cuenta' : 'Entrar';
      q('ctCambiar').textContent = crear ? 'Ya tengo cuenta' : 'Crear una cuenta nueva';
      q('ctClave').autocomplete = crear ? 'new-password' : 'current-password';
      avisar('');
    };
    pintar();
    q('ctNombre').value = local.leer('miNombre') || '';
    q('ctVer').onchange = () => q('ctClave').type = q('ctVer').checked ? 'text' : 'password';
    q('ctCambiar').onclick = () => { crear = !crear; pintar(); };
    const salir = () => { capa.remove(); ok(); };
    q('ctLuego').onclick = salir;
    capa.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      const d = datosCuenta(q('ctNombre').value), clave = q('ctClave').value;
      if (!d) return avisar('Escribe tu nombre y tu apellido.');
      if (clave.length < 6) return avisar('La contraseña necesita al menos 6 letras o números.');
      q('ctEntrar').disabled = true; avisar('');
      try {
        if (crear) {
          const { user } = await linkWithCredential(auth.currentUser, EmailAuthProvider.credential(d.correo, clave));
          await updateProfile(user, { displayName: d.nombre }).catch(() => {});
        } else await signInWithEmailAndPassword(auth, d.correo, clave);
        local.poner('cuenta', (!crear && auth.currentUser.displayName) || d.nombre);
        if (!local.leer('miNombre')) local.poner('miNombre', local.leer('cuenta'));
        salir();
      } catch (x) {
        q('ctEntrar').disabled = false;
        const c = x.code || '';
        if (c === 'auth/network-request-failed') { avisar('Necesitas internet para esto.'); q('ctLuego').hidden = !yaEstaba; }
        else if (c === 'auth/email-already-in-use' || c === 'auth/credential-already-in-use') avisar('Ese nombre ya tiene cuenta. Toca «Ya tengo cuenta» o añade tu segundo apellido.');
        else if (c === 'auth/too-many-requests') avisar('Demasiados intentos. Espera unos minutos.');
        else if (c === 'auth/weak-password') avisar('Esa contraseña es muy débil.');
        else if (crear) { avisar('No se pudo crear la cuenta (' + (c || 'error') + ').'); q('ctLuego').hidden = !yaEstaba; } // quien ya estaba no se queda fuera
        else avisar('Nombre o contraseña incorrectos.');
      }
    };
  });
}

// ---------- arranque ----------
if (typeof firebaseConfig === 'undefined' || !firebaseConfig.apiKey) {
  document.body.innerHTML = '<div style="padding:30px;text-align:center;font-family:system-ui;color:#eee">Falta configurar <b>config.js</b> con los datos de Firebase (ver LEEME.txt).</div>';
  throw new Error('Falta config.js');
}
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// primero se recupera la sesión guardada; solo si no hay ninguna se entra como anónimo
await new Promise(ok => { let fin; fin = onAuthStateChanged(auth, () => { ok(); setTimeout(() => fin()); }); });
if (!auth.currentUser) await signInAnonymously(auth).catch(e => console.error(e));

const codigoAntes = local.leer('codigoGrupo');
let codigo = obtenerCodigoDeEnlace(), invitacion = null, motivo = '';
for (let intento = 0; ; intento++) {
  if (!codigo) codigo = await pedirCodigo(motivo || (intento ? 'Código incorrecto. Revisa el enlace del grupo.' : ''));
  motivo = '';
  if (codigo.startsWith('inv-')) {
    try {
      const d = (await getDoc(doc(db, 'grupos', codigo, 'datos', 'invitacion'))).data();
      if (!d || d.anulada) motivo = 'Esa clave no es válida';
      else if (d.hasta && d.hasta < Date.now()) motivo = 'Esa clave ya venció';
      else { invitacion = { clave: codigo.slice(4), hasta: d.hasta || null, nombre: d.nombre || '' }; codigo = d.grupo; }
    } catch (e) { motivo = 'Necesitas internet para usar una clave'; }
    if (motivo) { codigo = local.leer('codigoGrupo'); continue; }
  }
  try {
    const info = await getDoc(doc(db, 'grupos', codigo, 'estado', 'info'));
    if (info.exists()) { local.poner('codigoGrupo', codigo); break; }
    local.poner('codigoGrupo', null); codigo = null;
  } catch (e) {
    // sin internet: si ya habíamos entrado antes con este código, seguimos con lo guardado
    if (local.leer('codigoGrupo') === codigo) break;
    codigo = null;
  }
}

if (!codigoAntes && !invitacion) local.poner('ingresoNuevo', '1');
if (invitacion) local.poner('invitacion', JSON.stringify(invitacion));

// obligatorio tener cuenta (sin internet, quien ya estaba dentro sigue y se le pide la próxima vez)
const uidAnonimo = auth.currentUser && auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
const yaEstaba = !!codigoAntes && !local.leer('ingresoNuevo');
if (uidAnonimo && !local.leer('esAdmin') && (navigator.onLine || !yaEstaba)) await pedirCuenta(yaEstaba);

// ---------- lista de hermanos: cada celular se anota y el administrador puede pausarlo ----------
if (auth.currentUser) {
  const uid = auth.currentUser.uid, docYo = doc(db, 'grupos', codigo, 'miembros', uid);
  local.poner('miUid', uid);
  // al cambiar a una cuenta que ya existía, la anotación anónima de este celular sobra
  if (uidAnonimo && uidAnonimo !== uid) {
    const viejo = doc(db, 'grupos', codigo, 'miembros', uidAnonimo);
    getDoc(viejo).then(s => { const d = s.data(); if (d && !d.bloqueado) return setDoc(viejo, { oculto: true }, { merge: true }); }).catch(e => console.error(e));
  }
  let inscrito = false;
  async function inscribir() {
    let inv = null; try { inv = JSON.parse(local.leer('invitacion')); } catch {}
    const nuevo = !!local.leer('ingresoNuevo');
    if (inv || nuevo) {
      try {
        const m = (await getDoc(docYo)).data(), conocido = !!(m && m.visto), cambios = {};
        if (inv) {
          // una clave aprueba a quien espera, y nunca acorta el acceso de quien ya lo tiene
          const aplicar = conocido ? m.pendiente || (!!m.hasta && (!inv.hasta || inv.hasta > m.hasta)) : nuevo || !codigoAntes;
          if (aplicar) Object.assign(cambios, { hasta: inv.hasta, invitacion: inv.clave, pendiente: false });
          if (!local.leer('miNombre') && inv.nombre) local.poner('miNombre', inv.nombre);
        } else if (!conocido) cambios.pendiente = true; // entró con el enlace general: espera permiso
        if (Object.keys(cambios).length) setDoc(docYo, { ...cambios, visto: serverTimestamp() }, { merge: true }).catch(e => console.error(e));
        local.poner('invitacion', null); local.poner('ingresoNuevo', null);
      } catch (e) { console.error(e); return; } // sin internet: se intenta otra vez
    }
    inscrito = true;
  }
  await inscribir();
  const ua = navigator.userAgent;
  const aparato = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : 'Computadora';
  let enviado = null, cuando = 0;
  const anotar = () => {
    if (!inscrito) return inscribir().then(() => { if (inscrito) anotar(); });
    const nombre = String(local.leer('miNombre') || '').trim().slice(0, 80);
    if (nombre === enviado && Date.now() - cuando < 600000) return;
    enviado = nombre; cuando = Date.now();
    const cuenta = (auth.currentUser && auth.currentUser.displayName) || local.leer('cuenta') || '';
    setDoc(docYo, { nombre, cuenta, aparato, visto: serverTimestamp() }, { merge: true }).catch(e => console.error(e));
  };
  anotar();
  setInterval(() => { if (!document.hidden) anotar(); }, 5000);
  // estado: '' = con acceso · '1' = en pausa · 'espera' = falta aprobarlo · 'vencido' = se acabó el tiempo
  const pausar = estadoAcceso => {
    if (local.leer('esAdmin')) estadoAcceso = ''; // el administrador nunca se bloquea a sí mismo
    local.poner('bloqueado', estadoAcceso || null);
    let capa = document.getElementById('capaBloqueo');
    if (capa && capa.dataset.estado !== estadoAcceso) { capa.remove(); capa = null; }
    if (!estadoAcceso || capa) return;
    const [icono, titulo, texto, conClave] = estadoAcceso === 'vencido' ? ['⏳', 'Tu acceso terminó', 'Pide más tiempo o una clave nueva al administrador.', 'Tengo una clave nueva']
      : estadoAcceso === 'espera' ? ['🙋', 'Esperando permiso', 'Avisa al administrador. Cuando te apruebe, esta pantalla se quita sola.', 'Tengo una clave']
      : ['🔒', 'Tu acceso está en pausa', 'Habla con el administrador del grupo.', ''];
    capa = document.createElement('div'); capa.id = 'capaBloqueo'; capa.dataset.estado = estadoAcceso;
    capa.style.cssText = 'position:fixed;inset:0;z-index:1000;background:#12152b;color:#eef1fb;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:30px;text-align:center;font:16px system-ui,sans-serif';
    capa.innerHTML = `<div style="font-size:54px">${icono}</div><h1 style="margin:0;font-size:22px">${titulo}</h1><p style="margin:0;line-height:1.5;color:#aab3d8">${texto}</p>${conClave ? `<button type="button" class="prim" id="otraClave" style="padding:14px 22px;font-size:16px">${conClave}</button>` : ''}<a href="admin.html" style="color:#aab3d8;font-size:13px;margin-top:20px">Soy el administrador</a>`;
    document.body.appendChild(capa);
    if (conClave) capa.querySelector('#otraClave').onclick = () => { local.poner('codigoGrupo', null); location.reload(); };
  };
  let yo = null;
  const revisar = () => { if (yo) pausar(yo.bloqueado ? '1' : yo.pendiente ? 'espera' : yo.hasta && yo.hasta < Date.now() ? 'vencido' : ''); };
  if (local.leer('bloqueado')) pausar(local.leer('bloqueado'));
  onSnapshot(docYo, s => { yo = s.data() || {}; revisar(); }, e => console.error(e));
  setInterval(revisar, 5000); // el tiempo puede acabarse con la app abierta
}

const colCanciones = collection(db, 'grupos', codigo, 'canciones');
const colEstado = collection(db, 'grupos', codigo, 'estado'); // aquí viven: envivo, info, cultos (c_…) y turnos (t_…)
const docCulto = doc(db, 'grupos', codigo, 'estado', 'culto');
// fotos de partituras: cada foto es un documento aparte (para no hacer pesada la lista de alabanzas)
const colFotos = collection(db, 'grupos', codigo, 'partituras');

let porSubir = new Set(); // alabanzas guardadas en este celular que la nube todavía no confirmó
let canciones = [], todas = new Map(), estado = { listaCulto: [], cancionId: null, seccion: 0, cantante: '' };
let instrumentos = null; // lista del grupo (estado/instrumentos); null = la de siempre
let progDocs = new Map();
let categorias = []; // pestañas de Alabanzas agregadas y colores (estado/categorias)
const oyentes = [];
const disparar = (tipo, datos) => { for (const m of oyentes) if (m[tipo]) { try { m[tipo](datos); } catch (e) { console.error(e); } } };
const fallo = e => { console.error(e); if (window.conexionCerrada && conexionCerrada(e)) return; window.aviso && aviso('No se pudo guardar en la nube: ' + (e.code || e.message), true); };

let listoCanciones;
const primeraCarga = new Promise(ok => listoCanciones = ok);
onSnapshot(colCanciones, { includeMetadataChanges: true }, snap => {
  todas = new Map(snap.docs.map(d => [d.id, { id: d.id, ...d.data() }]));
  canciones = [...todas.values()].filter(c => !c.borrada).map(({ sello, borrada, ...c }) => c);
  porSubir = new Set(snap.docs.filter(d => d.metadata && d.metadata.hasPendingWrites).map(d => d.id));
  listoCanciones();
  disparar('canciones', {});
  disparar('conexion', !snap.metadata.fromCache);
}, e => { console.error(e); listoCanciones(); disparar('conexion', false); });

function programaVisible() {
  const cultos = [], turnos = [], participaciones = [], bloques = [], plantillas = [];
  for (const [id, d] of progDocs) {
    if (d.borrada) continue;
    if (id.startsWith('c_')) cultos.push({ id, fecha: d.fecha || '', nombre: d.nombre || 'Culto', primero: d.primero === 'coros' ? 'coros' : 'adoracion', partes: Array.isArray(d.partes) ? d.partes.map(x => String(x == null ? '' : x)) : null, actualizada: d.actualizada || '' });
    else if (id.startsWith('t_')) turnos.push({ id, cultoId: d.cultoId, cancionId: d.cancionId, cantante: d.cantante || '', tono: d.tono || '', tipo: d.tipo || '', orden: Number(d.orden) || 0, actualizada: d.actualizada || '' });
    // bloques del culto que no son alabanzas: oración, ofrenda, predicación, versículo…
    else if (id.startsWith('b_')) bloques.push({ id, cultoId: d.cultoId, clase: d.clase || 'otro', titulo: d.titulo || '', responsable: d.responsable || '', nota: d.nota || '', ref: d.ref || '', texto: d.texto || '', tipo: d.tipo || '', orden: Number(d.orden) || 0, actualizada: d.actualizada || '' });
    // plantillas para crear cultos con un toque
    else if (id.startsWith('pl_')) plantillas.push({ id, nombre: d.nombre || 'Plantilla', cultoNombre: d.cultoNombre || '', primero: d.primero === 'coros' ? 'coros' : 'adoracion', bloques: Array.isArray(d.bloques) ? d.bloques : [], equipo: Array.isArray(d.equipo) ? d.equipo : [], actualizada: d.actualizada || '' });
    else participaciones.push({ id, cultoId: d.cultoId, nombre: d.nombre || '', rol: d.rol || '', actualizada: d.actualizada || '' });
  }
  const ids = new Set(cultos.map(c => c.id));
  return { cultos: cultos.sort((a, b) => a.fecha.localeCompare(b.fecha)), turnos: turnos.filter(t => ids.has(t.cultoId) && canciones.some(c => c.id === t.cancionId)), participaciones: participaciones.filter(x => ids.has(x.cultoId)),
    bloques: bloques.filter(b => ids.has(b.cultoId)), plantillas: plantillas.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
}
onSnapshot(colEstado, snap => {
  let cambioProg = false, cambioEstado = false;
  for (const ch of snap.docChanges()) {
    const id = ch.doc.id, d = ch.doc.data() || {};
    if (/^(c_|t_|p_|b_|pl_)/.test(id)) { if (ch.type === 'removed') progDocs.delete(id); else progDocs.set(id, d); cambioProg = true; }
    else if (id === 'categorias') { categorias = Array.isArray(d.lista) ? d.lista : []; cambioProg = true; }
    else if (id === 'instrumentos') { instrumentos = Array.isArray(d.lista) ? d.lista : null; cambioProg = true; }
    else if (id === 'envivo') { estado.cancionId = d.cancionId || null; estado.seccion = +d.seccion || 0; estado.cantante = d.cantante || ''; estado.tono = d.tono || ''; cambioEstado = true; }
  }
  if (cambioProg) disparar('programa', {});
  if (cambioEstado) disparar('estado', { ...estado });
});
window.addEventListener('online', () => disparar('conexion', true));
window.addEventListener('offline', () => disparar('conexion', false));

// ---------- misma API que la versión de la PC ----------
const limpiar = c => ({
  titulo: String(c.titulo || '').trim().slice(0, 150),
  // parte del culto a la que pertenece la alabanza: 'adoracion' o 'coros' ('' = sin clasificar)
  tipo: /^(adoracion|coros|x_[a-z0-9]{1,20})$/.test(c.tipo || '') ? c.tipo : '', // x_… = pestaña agregada
  cantante: String(c.cantante || '').trim().slice(0, 80),
  tono: String(c.tono || '').trim().slice(0, 12), autor: String(c.autor || '').trim().slice(0, 100),
  letra: String(c.letra || '').replace(/\r\n/g, '\n').slice(0, 30000), notas: String(c.notas || '').trim().slice(0, 500),
  // acordes para los músicos (aparte de la letra de la LED) y cuántas fotos de partitura tiene
  acordes: String(c.acordes || '').replace(/\r\n/g, '\n').slice(0, 40000), fotos: Math.max(0, Math.round(+c.fotos || 0)),
  // acordes propios de cada instrumento: { Piano: '...', Trompeta: '...' }
  acordesInst: Object.fromEntries(Object.entries(c.acordesInst && typeof c.acordesInst === 'object' ? c.acordesInst : {})
    .map(([k, v]) => [String(k).replace(/[.\/\[\]*`~]/g, '').trim().slice(0, 30), String(v || '').replace(/\r\n/g, '\n').slice(0, 40000)])
    .filter(([k, v]) => k && v).slice(0, 20))
});
function guardarCulto(lista) {
  estado.listaCulto = lista;
  // no se espera a la nube: si no hay internet, se guarda en el celular y se sube después
  setDoc(docCulto, { lista, actualizada: new Date().toISOString(), sello: serverTimestamp() }).catch(fallo);
  disparar('estado', { ...estado });
  return { ...estado };
}

// parte del culto: 'adoracion', 'coros', '' o el nombre de otra parte (Ofrendas, Especiales, Santa Cena…)
function parteLimpia(k) {
  const t = String(k == null ? '' : k).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 30);
  const n = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return n === 'adoracion' ? 'adoracion' : n === 'coros' ? 'coros' : t;
}
const nuevoId = pref => pref + doc(colEstado).id.slice(0, 12);
function guardarProg(id, datos) {
  const d = { ...datos, actualizada: new Date().toISOString() };
  setDoc(doc(colEstado, id), { ...d, sello: serverTimestamp() }).catch(fallo);
  progDocs.set(id, d);            // se ve al instante
  disparar('programa', {});
  return { id, ...d };
}

window.API = {
  async programa() { await primeraCarga; return programaVisible(); },
  async guardarCulto(c) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(c.fecha || ''))) throw new Error('Elige la fecha del culto');
    const antes = c.id && progDocs.get(c.id);
    let primero = c.primero === 'coros' ? 'coros' : 'adoracion';
    // v23: orden de las partes del culto (Adoración, Coros, Ofrendas…), igual que en MMM LED
    let partes = Array.isArray(c.partes) ? c.partes : antes && Array.isArray(antes.partes) ? antes.partes.slice() : null;
    if (partes) {
      partes = partes.map(parteLimpia).filter((x, i, a) => a.indexOf(x) === i).slice(0, 20);
      const ia = partes.indexOf('adoracion'), ic = partes.indexOf('coros');
      if (Array.isArray(c.partes)) { if (ia >= 0 || ic >= 0) primero = ic >= 0 && (ia < 0 || ic < ia) ? 'coros' : 'adoracion'; }
      else if (ia >= 0 && ic >= 0 && (primero === 'coros') !== (ic < ia)) { partes[ia] = 'coros'; partes[ic] = 'adoracion'; } // cambiaron «qué va primero»
    }
    return guardarProg(c.id || nuevoId('c_'), { fecha: c.fecha, nombre: String(c.nombre || 'Culto de alabanza').trim().slice(0, 80) || 'Culto de alabanza', primero, ...(partes ? { partes } : {}), borrada: false });
  },
  async borrarCulto(id) { const d = progDocs.get(id); if (d) guardarProg(id, { fecha: d.fecha, nombre: d.nombre, primero: d.primero || 'adoracion', ...(Array.isArray(d.partes) ? { partes: d.partes } : {}), borrada: true }); return { ok: true }; },
  async guardarTurno(t) {
    const antes = t.id && progDocs.get(t.id);
    const orden = t.orden !== undefined && t.orden !== null && t.orden !== '' ? Math.round(+t.orden) : (antes ? antes.orden : Date.now());
    return guardarProg(t.id || nuevoId('t_'), { cultoId: t.cultoId, cancionId: t.cancionId, cantante: String(t.cantante || '').trim().slice(0, 80), tono: String(t.tono || '').trim().slice(0, 12), tipo: t.tipo !== undefined && t.tipo !== null ? parteLimpia(t.tipo) : (antes ? antes.tipo || '' : ''), orden, borrada: false });
  },
  async borrarTurno(id) { const d = progDocs.get(id); if (d) guardarProg(id, { cultoId: d.cultoId, cancionId: d.cancionId, cantante: d.cantante || '', tono: d.tono || '', tipo: d.tipo || '', orden: d.orden || 0, borrada: true }); return { ok: true }; },
  async guardarParticipacion(x) {
    const nombre = String(x.nombre || '').trim().slice(0, 80);
    if (!nombre) throw new Error('Escribe el nombre del hermano');
    return guardarProg(x.id || nuevoId('p_'), { cultoId: x.cultoId, nombre, rol: String(x.rol || '').trim().slice(0, 40), borrada: false });
  },
  async borrarParticipacion(id) { const d = progDocs.get(id); if (d) guardarProg(id, { cultoId: d.cultoId, nombre: d.nombre || '', rol: d.rol || '', borrada: true }); return { ok: true }; },
  async guardarBloque(b) {
    const antes = b.id && progDocs.get(b.id);
    const orden = b.orden !== undefined && b.orden !== null && b.orden !== '' ? Math.round(+b.orden) : (antes ? antes.orden : Date.now());
    const titulo = String(b.titulo || '').trim().slice(0, 120);
    if (!titulo) throw new Error('Escribe el nombre del bloque');
    return guardarProg(b.id || nuevoId('b_'), { cultoId: b.cultoId, clase: String(b.clase || 'otro').slice(0, 20), titulo, responsable: String(b.responsable || '').trim().slice(0, 80),
      nota: String(b.nota || '').trim().slice(0, 300), ref: String(b.ref || '').trim().slice(0, 80), texto: String(b.texto || '').slice(0, 6000),
      tipo: parteLimpia(b.tipo), orden, borrada: false });
  },
  async borrarBloque(id) { const d = progDocs.get(id); if (d) guardarProg(id, { ...d, borrada: true }); return { ok: true }; },
  async guardarPlantilla(p) {
    const nombre = String(p.nombre || '').trim().slice(0, 60);
    if (!nombre) throw new Error('Ponle un nombre a la plantilla');
    const bloques = (p.bloques || []).slice(0, 30).map(b => ({ clase: String(b.clase || 'otro').slice(0, 20), titulo: String(b.titulo || '').slice(0, 120), responsable: String(b.responsable || '').slice(0, 80), nota: String(b.nota || '').slice(0, 300), tipo: parteLimpia(b.tipo) }));
    const equipo = (p.equipo || []).slice(0, 40).map(x => ({ nombre: String(x.nombre || '').slice(0, 80), rol: String(x.rol || '').slice(0, 40) }));
    return guardarProg(p.id || nuevoId('pl_'), { nombre, cultoNombre: String(p.cultoNombre || '').trim().slice(0, 80), primero: p.primero === 'coros' ? 'coros' : 'adoracion', bloques, equipo, borrada: false });
  },
  async borrarPlantilla(id) { const d = progDocs.get(id); if (d) guardarProg(id, { ...d, borrada: true }); return { ok: true }; },
  async canciones() { await primeraCarga; return canciones.slice(); },
  porSubir() { return [...porSubir]; },
  async estado() { return { ...estado }; },
  async cambiarEstado(c) {
    if (!('listaCulto' in c)) throw new Error('Solo se puede cambiar desde la PC de la iglesia');
    const lista = (c.listaCulto || []).filter((id, i, a) => a.indexOf(id) === i && canciones.some(x => x.id === id));
    return guardarCulto(lista);
  },
  async guardarCancion(c) {
    const ref = c.id ? doc(colCanciones, c.id) : doc(colCanciones);
    const antes = todas.get(ref.id);
    // lo que no se manda (ej. los acordes al editar la letra) se conserva
    const datos = limpiar({ ...(antes || {}), ...c });
    datos.fotos = antes ? Math.max(0, Math.round(+antes.fotos || 0)) : 0; // el número de fotos solo lo cambian agregarFoto / borrarFoto
    if (!datos.titulo) throw new Error('Falta el título');
    const ahora = new Date().toISOString();
    const completo = { ...datos, creada: (antes && antes.creada) || ahora, actualizada: ahora, borrada: false };
    setDoc(ref, { ...completo, sello: serverTimestamp() }).catch(fallo);
    // se muestra al instante, aunque la nube todavía no haya respondido
    todas.set(ref.id, { id: ref.id, ...completo });
    canciones = [...todas.values()].filter(x => !x.borrada).map(({ sello, borrada, ...x }) => x);
    return { id: ref.id, ...completo };
  },
  async borrarCancion(id) {
    const antes = todas.get(id);
    if (!antes) return { ok: false };
    const { sello, id: _id, ...resto } = antes;
    setDoc(doc(colCanciones, id), { ...resto, borrada: true, actualizada: new Date().toISOString(), sello: serverTimestamp() }).catch(fallo);
    // desaparece al instante, igual que al guardar
    todas.set(id, { ...antes, borrada: true });
    canciones = [...todas.values()].filter(x => !x.borrada).map(({ sello, borrada, ...x }) => x);
    if (estado.listaCulto.includes(id)) guardarCulto(estado.listaCulto.filter(x => x !== id));
    return { ok: true };
  },
  // ---- pestañas de Alabanzas ----
  async categorias() { await primeraCarga; return categorias.slice(); },
  async guardarCategorias(lista) {
    categorias = lista.slice(0, 20).map(x => ({ id: String(x.id).slice(0, 24), nombre: String(x.nombre || '').trim().slice(0, 24), icono: String(x.icono || '').slice(0, 4), color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '' }));
    setDoc(doc(colEstado, 'categorias'), { lista: categorias, actualizada: new Date().toISOString(), sello: serverTimestamp() }).catch(fallo);
    disparar('programa', {});
    return categorias.slice();
  },
  // ---- instrumentos del grupo (pestañas de partituras) ----
  async instrumentos() { await primeraCarga; return (instrumentos || INSTRUMENTOS_BASE).slice(); },
  async guardarInstrumentos(lista) {
    lista = [...new Set((lista || []).map(x => String(x).replace(/[.\/\[\]*`~]/g, '').trim().slice(0, 30)).filter(Boolean))].slice(0, 20);
    instrumentos = lista;
    setDoc(doc(colEstado, 'instrumentos'), { lista, actualizada: new Date().toISOString(), sello: serverTimestamp() }).catch(fallo);
    disparar('programa', {});
    return lista;
  },
  // ---- fotos de partituras ----
  async fotos(cancionId) {
    const snap = await getDocs(query(colFotos, where('cancionId', '==', cancionId)));
    return snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(f => !f.borrada && f.img).sort((a, b) => a.orden - b.orden).map(({ id, img, instrumento }) => ({ id, img, instrumento: instrumento || '' }));
  },
  async agregarFoto(cancionId, img, instrumento) {
    if (!/^data:image\//.test(img) || img.length > 950000) throw new Error('La foto es muy grande');
    const ref = doc(colFotos), c = todas.get(cancionId);
    const contar = n => { if (!c) return; const t = todas.get(cancionId); t.fotos = Math.max(0, (+t.fotos || 0) + n);
      setDoc(doc(colCanciones, cancionId), { fotos: t.fotos, sello: serverTimestamp() }, { merge: true }).catch(fallo);
      canciones = [...todas.values()].filter(x => !x.borrada).map(({ sello, borrada, ...x }) => x); disparar('canciones', {}); };
    setDoc(ref, { cancionId, img, instrumento: String(instrumento || '').slice(0, 30), orden: Date.now(), borrada: false, sello: serverTimestamp() }).catch(e => {
      contar(-1);
      if (e.code === 'permission-denied') { console.error(e); window.aviso && aviso('Firebase no deja guardar fotos: falta permitir «partituras» en las reglas (ver LEEME)', true); }
      else fallo(e);
    });
    contar(1);
    return { id: ref.id, img, instrumento: String(instrumento || '') };
  },
  async borrarFoto(cancionId, id) {
    setDoc(doc(colFotos, id), { cancionId, img: '', borrada: true, sello: serverTimestamp() }).catch(fallo);
    const t = todas.get(cancionId);
    if (t) { t.fotos = Math.max(0, (+t.fotos || 0) - 1); setDoc(doc(colCanciones, cancionId), { fotos: t.fotos, sello: serverTimestamp() }, { merge: true }).catch(fallo);
      canciones = [...todas.values()].filter(x => !x.borrada).map(({ sello, borrada, ...x }) => x); disparar('canciones', {}); }
    return { ok: true };
  },
  // ---- v24: unir alabanzas repetidas ----
  // incluye también los turnos de cultos borrados, que programa() no muestra
  turnosDeCanciones(ids) {
    return [...progDocs].filter(([id, d]) => id.startsWith('t_') && !d.borrada && ids.includes(d.cancionId))
      .map(([id, d]) => ({ id, cultoId: d.cultoId, cancionId: d.cancionId, cantante: d.cantante || '', tono: d.tono || '', tipo: d.tipo || '', orden: Number(d.orden) || 0, actualizada: d.actualizada || '' }));
  },
  // cambia o restaura un turno sin tocar su fecha de edición (de ella depende el tono sugerido)
  async reescribirTurno({ id, ...t }) {
    const d = { ...(progDocs.get(id) || {}), ...t, borrada: false };
    setDoc(doc(colEstado, id), { ...d, sello: serverTimestamp() }).catch(fallo);
    progDocs.set(id, d);
    disparar('programa', {});
  },
  async listaCulto() {
    try { const d = (await getDoc(docCulto)).data(); return d && Array.isArray(d.lista) ? d.lista.slice() : []; }
    catch { return estado.listaCulto.slice(); }
  },
  // del servidor: sin internet falla, en vez de dar una lista incompleta
  async idsFotos(cancionId) {
    const snap = await getDocsFromServer(query(colFotos, where('cancionId', '==', cancionId)));
    return snap.docs.filter(d => !d.data().borrada && d.data().img).map(d => d.id);
  },
  async moverFotos(ids, de, a) {
    for (const id of ids) setDoc(doc(colFotos, id), { cancionId: a, sello: serverTimestamp() }, { merge: true }).catch(fallo);
    for (const [cancionId, n] of [[de, -ids.length], [a, ids.length]]) {
      const t = todas.get(cancionId); if (!t || !n) continue;
      t.fotos = Math.max(0, (+t.fotos || 0) + n);
      setDoc(doc(colCanciones, cancionId), { fotos: t.fotos, sello: serverTimestamp() }, { merge: true }).catch(fallo);
    }
    canciones = [...todas.values()].filter(x => !x.borrada).map(({ sello, borrada, ...x }) => x);
  },
  async get() { return {}; }
};

window.escucharEventos = m => { oyentes.push(m); m.conexion && m.conexion(navigator.onLine); m.estado && m.estado({ ...estado }); };
window.irALogin = () => {};

// "Cerrar sesión" = olvidar el código del grupo en este celular
document.addEventListener('click', e => {
  const a = e.target.closest('a[href="#salir"]');
  if (!a) return;
  e.preventDefault();
  if (confirm('¿Salir del grupo en este celular? Tendrás que volver a abrir el enlace y entrar con tu nombre y contraseña.')) {
    for (const k of ['codigoGrupo', 'cuenta', 'miNombre', 'bloqueado']) local.poner(k, null);
    signOut(auth).catch(() => {}).then(() => location.reload());
  }
});
