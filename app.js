// TESPA · Notas de gastos. App personal: registro de gastos con foto del ticket e informe mensual en PDF y Excel.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  createUserWithEmailAndPassword, updatePassword, reauthenticateWithCredential, EmailAuthProvider,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, setDoc, updateDoc, deleteDoc, getDoc, onSnapshot,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import * as ajustes from './firebase-config.js';
const { firebaseConfig } = ajustes;
// URL de la aplicación web de Apps Script para enviar informes por correo (opcional, la misma para todos).
window.SCRIPT_URL = ajustes.scriptUrl || '';

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
let fs;
// Caché local: se pueden registrar gastos sin cobertura y se envían al volver la conexión.
try { fs = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { fs = getFirestore(fbApp); }

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Sin conexión, Firestore guarda la escritura en local pero la promesa no se resuelve hasta llegar al servidor.
const rapido = (p) => { p.catch((e) => console.error(e)); return Promise.race([p, new Promise((r) => setTimeout(r, 2500))]); };

// Almacén con la misma forma que usaba el prototipo: gastos, "_config" (perfil) y "_mes-AAAA-MM" (cierre).
function almacen(uid) {
  const ref = (id) => id === '_config' ? doc(fs, 'usuarios', uid)
    : id.startsWith('_mes-') ? doc(fs, 'usuarios', uid, 'meses', id.slice(5))
    : doc(fs, 'usuarios', uid, 'gastos', id);
  return {
    doc: (id) => ({
      set: (v) => rapido(id === '_config' ? setDoc(ref(id), v, { merge: true }) : setDoc(ref(id), v)),
      update: (v) => rapido(updateDoc(ref(id), v)),
      delete: () => rapido(deleteDoc(ref(id))),
    }),
    onSnapshot(cb, err) {
      let gs = null, ms = null, cf = null;
      const emit = () => {
        if (!gs || !ms || !cf) return;
        cb({ docs: [
          ...gs.docs.map((s) => ({ id: s.id, data: () => s.data() })),
          ...ms.docs.map((s) => ({ id: '_mes-' + s.id, data: () => s.data() })),
          ...(cf.exists() ? [{ id: '_config', data: () => cf.data() }] : []),
        ] });
      };
      const fin = [
        onSnapshot(collection(fs, 'usuarios', uid, 'gastos'), (s) => { gs = s; emit(); }, err),
        onSnapshot(collection(fs, 'usuarios', uid, 'meses'), (s) => { ms = s; emit(); }, err),
        onSnapshot(doc(fs, 'usuarios', uid), (s) => { cf = s; emit(); }, err),
      ];
      return () => fin.forEach((f) => f());
    },
  };
}

// Fotos de tickets: se guardan comprimidas dentro de Firestore (el plan gratuito no incluye Storage).
const cacheTk = new Map();
const MAX_FOTO = 900000; // caracteres del dataURL; el límite de un documento es 1 MiB
async function aDataURL(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
    let lado = 1400, q = 0.75, data = '';
    for (let n = 0; n < 8; n++) {
      const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      data = c.toDataURL('image/jpeg', q);
      if (data.length <= MAX_FOTO) return data;
      lado = Math.round(lado * 0.8); q = Math.max(0.5, q - 0.05);
    }
    throw new Error('foto demasiado grande');
  } finally { URL.revokeObjectURL(url); }
}
function fotos(uid) {
  return {
    async upload(blob) {
      const data = await aDataURL(blob);
      const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await rapido(setDoc(doc(fs, 'usuarios', uid, 'tickets', id), { img: data, creado: Date.now() }));
      cacheTk.set(id, data);
      return { id };
    },
    delete: (id) => { cacheTk.delete(id); return rapido(deleteDoc(doc(fs, 'usuarios', uid, 'tickets', id))); },
  };
}
let uidActual = null;
async function urlTicket(id) {
  if (cacheTk.has(id)) return cacheTk.get(id);
  const s = await getDoc(doc(fs, 'usuarios', uidActual, 'tickets', id));
  if (!s.exists()) throw new Error('sin ticket');
  cacheTk.set(id, s.data().img);
  return s.data().img;
}
function miniaturas() {
  for (const im of document.querySelectorAll('img[data-tk]:not([src])')) {
    urlTicket(im.dataset.tk).then((u) => { im.src = u; }).catch(() => { im.alt = 'Ticket no disponible'; });
  }
}
let logoCache = null;
async function logoPDF() {
  if (logoCache) return logoCache;
  const b = await (await fetch('icons/logo-pdf.png')).blob();
  logoCache = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
  return logoCache;
}

// Descargas: en el móvil abre el menú Compartir (guardar en Archivos, enviar por correo…); en el ordenador descarga.
const descargas = {
  async save({ filename, data }) {
    const tipo = filename.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const file = new File([data], filename, { type: tipo });
    const movil = matchMedia('(pointer:coarse)').matches;
    if (movil && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return { status: 'saved' }; }
      catch (e) { if (e && e.name === 'AbortError') throw { code: 'declined' }; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return { status: 'saved' };
  },
};


// Copia del informe en Google Drive, a través de la aplicación web de Apps Script (copia-seguridad/Codigo.gs).
const aB64 = (blob) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(blob); });
// Envío del informe por correo desde el Gmail del dueño del script (con los archivos adjuntos).
window.enviarScript = async (url, datos) => {
  if (!auth.currentUser) throw new Error('sin sesión');
  const token = await auth.currentUser.getIdToken();
  const archivos = [];
  for (const a of datos.archivos) archivos.push({ nombre: a.nombre, b64: await aB64(a.blob) });
  let res;
  try { res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...datos, archivos, token }) }); }
  catch (e) { throw new Error('sin conexión con Google'); }
  let j = null; try { j = await res.json(); } catch (e) {}
  if (!j) throw new Error('respuesta no válida del script');
  if (!j.ok) throw new Error(j.error === 'usuario no autorizado' ? 'el envío desde Gmail solo está disponible para el dueño del script' : (j.error || 'error'));
  return j;
};
window.subirDrive = async (url, nombre, blob) => {
  if (!auth.currentUser) throw new Error('sin sesión');
  const token = await auth.currentUser.getIdToken();
  const b64 = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(blob); });
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, nombre, b64 }) });
  } catch (e) { throw new Error('sin conexión con Drive'); }
  let j = null; try { j = await res.json(); } catch (e) {}
  if (!j) throw new Error('respuesta no válida (revisa que la aplicación web tenga acceso "Cualquier usuario")');
  if (!j.ok) throw new Error(j.error || 'error');
  return j;
};

// Cuenta de acceso (página Perfil): correo de entrada y cambio de contraseña.
window.cuenta = {
  correo: () => (auth.currentUser && auth.currentUser.email) || '',
  async cambiarPass(actual, nueva) {
    const u = auth.currentUser;
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, actual));
    await updatePassword(u, nueva);
  },
};

const CATS = {Operativo:["Comida","Combustible","Compra material","Otros"], Viaje:["Comida/cena","Taxis","Tiquetes","Otros"]};
const DIVISAS = ["EUR","COP","USD","MXN","PEN","CLP","ARS","BRL","GBP","CHF"];
const PAISES = ["Colombia","España","Panamá","México","Perú","Chile","Ecuador","Argentina","Brasil","Estados Unidos","Costa Rica","República Dominicana","Guatemala","Venezuela","Uruguay","Paraguay","Bolivia","Portugal","Francia","Alemania","Italia","Reino Unido"];
const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const fmt = n => Number(n).toLocaleString("es-ES",{minimumFractionDigits:2,maximumFractionDigits:2});
const fFecha = s => { const [y,m,d] = s.split("-"); return `${d}/${m}/${y}`; };
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("ng-"+k); localStorage.setItem("ng-"+k, v); } catch(e) { return null; } };

let pago = "Contado";
let db = null, assets = null, col = null, gastos = [], editId = null, fotoId = null, tipo = "Operativo", cat = null, filtro = "";
let unsub = null, ultimo = null, hechoId = null, meses = {}, config = {}, nombreCuenta = "", downloads = null;
const cerrado = mes => !!(meses[mes] && meses[mes].cerrado);

$("#divisa").innerHTML = DIVISAS.map(d => `<option>${d}</option>`).join("");
$("#paises").innerHTML = PAISES.map(p => `<option value="${esc(p)}">`).join("");

function setTipo(t, keepCat) {
  tipo = t;
  for (const b of $("#tipo").children) b.setAttribute("aria-pressed", b.dataset.v === t);
  $("#pais-box").classList.toggle("oculto", t !== "Viaje");
  $("#cat-lbl").textContent = t === "Viaje" ? "Concepto" : "Categoría";
  if (!keepCat) cat = null;
  $("#cat").innerHTML = CATS[t].map(c => `<button type="button" data-v="${esc(c)}" aria-pressed="${c===cat}">${esc(c)}</button>`).join("");
}
function setPago(v) { pago = v === "Tarjeta de crédito" ? v : "Contado"; for (const b of $("#pago").children) b.setAttribute("aria-pressed", b.dataset.v === pago); }
function verEur() { $("#eur-box").classList.toggle("oculto", $("#divisa").value === "EUR"); }
$("#pago").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setPago(b.dataset.v); });
$("#divisa").addEventListener("change", verEur);
// Cambio del día: 1 EUR = X unidades de la divisa, en la fecha del gasto (o el último día publicado antes).
const CAMBIO_INFO = "Se calcula solo con el cambio del día del gasto. Puedes corregirlo si tu tarjeta cobró otro importe.";
async function cambioDia(fecha, div) {
  const cod = div.toLowerCase(), clave = "cambio:" + fecha + ":" + cod;
  try { const c = JSON.parse(localStorage.getItem(clave) || "null"); if (c) return c; } catch (e) {}
  const pedir = async u => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };
  let d = new Date(fecha + "T12:00:00Z");
  const hoyD = new Date(hoy() + "T12:00:00Z");
  if (d > hoyD) d = hoyD;
  for (let i = 0; i < 6; i++, d.setUTCDate(d.getUTCDate() - 1)) {
    const f = d.toISOString().slice(0, 10);
    for (const u of [`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${f}/v1/currencies/eur.min.json`,
                     `https://${f}.currency-api.pages.dev/v1/currencies/eur.min.json`]) {
      try {
        const j = await pedir(u), t = j.eur && j.eur[cod];
        if (t > 0) { const c = {tasa: t, fecha: j.date || f}; try { localStorage.setItem(clave, JSON.stringify(c)); } catch (e) {} return c; }
      } catch (e) {}
    }
  }
  // Respaldo: Banco Central Europeo (no tiene todas las monedas, por ejemplo COP).
  const j = await pedir(`https://api.frankfurter.dev/v1/${fecha > hoy() ? "latest" : fecha}?base=EUR&symbols=${div}`);
  const t = j.rates && j.rates[div];
  if (!(t > 0)) throw new Error("sin cambio");
  return {tasa: t, fecha: j.date || fecha};
}
let eurManual = false, eurSeq = 0;
async function autoEur() {
  const div = $("#divisa").value, fecha = $("#fecha").value, imp = leerImporte($("#importe").value);
  if (div === "EUR" || eurManual) return;
  if (!fecha || !(imp > 0)) { $("#importe-eur").value = ""; $("#eur-info").textContent = CAMBIO_INFO; return; }
  const n = ++eurSeq;
  $("#eur-info").textContent = "Buscando el cambio del día…";
  try {
    const c = await cambioDia(fecha, div);
    if (n !== eurSeq || eurManual) return;
    $("#importe-eur").value = fmt(Math.round(imp / c.tasa * 100) / 100);
    const [a, m, d] = c.fecha.split("-");
    $("#eur-info").textContent = `Calculado con el cambio del ${d}/${m}/${a}: 1 EUR = ${Number(c.tasa).toLocaleString("es-ES", {maximumFractionDigits: c.tasa < 10 ? 4 : 2})} ${div}. Puedes corregirlo si tu tarjeta cobró otro importe.`;
  } catch (e) {
    if (n !== eurSeq) return;
    $("#eur-info").textContent = "No se pudo obtener el cambio (¿sin conexión?). Escribe el total en euros a mano.";
  }
}
let eurTimer;
const recalcEur = () => { eurManual = false; clearTimeout(eurTimer); eurTimer = setTimeout(autoEur, 400); };
$("#importe").addEventListener("input", recalcEur);
$("#fecha").addEventListener("change", recalcEur);
$("#divisa").addEventListener("change", recalcEur);
$("#importe-eur").addEventListener("input", () => { eurManual = $("#importe-eur").value.trim() !== ""; if (eurManual) { eurSeq++; $("#eur-info").textContent = "Importe en euros escrito a mano."; } });
// Equivalente en euros: el que escribió el usuario; en gastos antiguos, la tasa del mes.
function eurDe(g) {
  if (g.divisa === "EUR") return g.importe;
  if (g.importeEur > 0) return g.importeEur;
  const t = ((meses[g.fecha.slice(0, 7)] || {}).tasas || {})[g.divisa];
  if (t > 0) return Math.round(g.importe * t * 100) / 100;
  return eurAuto[g.id] > 0 ? eurAuto[g.id] : null;
}
const eurAuto = {}, eurPidiendo = new Set();
function completarEur(lista) {
  for (const g of lista) {
    if (g.divisa === "EUR" || g.importeEur > 0 || eurPidiendo.has(g.id)) continue;
    eurPidiendo.add(g.id);
    cambioDia(g.fecha, g.divisa).then(c => {
      const e = Math.round(g.importe / c.tasa * 100) / 100;
      eurAuto[g.id] = e;
      if (col && !cerrado(g.fecha.slice(0, 7))) { try { Promise.resolve(col.doc(g.id).update({importeEur: e})).catch(() => {}); } catch (x) {} }
      render(); try { renderInf(); } catch (x) {}
    }).catch(() => {});
  }
}
function motivo(err) {
  const c = (err && (err.code || err.message)) || "";
  if (String(c).includes("permission-denied")) return "Firebase lo ha rechazado por permisos: publica las reglas nuevas en Firestore > Reglas.";
  if (String(c).includes("unavailable")) return "Sin conexión con Firebase. Inténtalo cuando tengas cobertura.";
  return "Inténtalo de nuevo.";
}
function limpiar() {
  editId = null;
  $("#f-titulo").textContent = "Registrar gasto";
  $("#guardar").textContent = "Guardar y añadir ticket";
  $("#cancelar").classList.add("oculto");
  $("#fecha").value = hoy();
  $("#importe").value = "";
  $("#coment").value = "";
  $("#pais").value = pref("pais") || "";
  $("#divisa").value = "EUR";
  $("#importe-eur").value = "";
  eurManual = false; eurSeq++; $("#eur-info").textContent = CAMBIO_INFO;
  setPago(pref("pago") || "Contado");
  verEur();
  setTipo(pref("tipo") || "Operativo");
  $("#f-msg").innerHTML = "";
}
function msg(el, clase, texto) { $(el).innerHTML = `<div class="aviso ${clase}">${esc(texto)}</div>`; }

$("#tipo").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setTipo(b.dataset.v); });
$("#cat").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; cat = b.dataset.v; for (const x of $("#cat").children) x.setAttribute("aria-pressed", x === b); });

function vista(v) {
  $("#tab-nuevo").setAttribute("aria-selected", v === "nuevo");
  $("#tab-lista").setAttribute("aria-selected", v === "lista");
  $("#v-nuevo").classList.toggle("oculto", v !== "nuevo");
  $("#v-lista").classList.toggle("oculto", v !== "lista");
  $("#v-hecho").classList.toggle("oculto", v !== "hecho");
  $("#tab-inf").setAttribute("aria-selected", v === "inf");
  $("#v-inf").classList.toggle("oculto", v !== "inf");
  $("#tab-perfil").setAttribute("aria-selected", v === "perfil");
  $("#v-perfil").classList.toggle("oculto", v !== "perfil");
  $("#tab-ayuda").setAttribute("aria-selected", v === "ayuda");
  $("#v-ayuda").classList.toggle("oculto", v !== "ayuda");
  if (v === "lista") render();
  if (v === "inf") renderInf();
}
$("#tab-inf").onclick = () => vista("inf");
$("#tab-nuevo").onclick = () => { $("#paso-foto").classList.add("oculto"); $("#form").classList.remove("oculto"); vista("nuevo"); };
$("#tab-lista").onclick = () => vista("lista");

function leerImporte(v) {
  v = v.replace(/[\s$€]/g, "");
  if (v.includes(",")) v = v.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, "");
  return parseFloat(v);
}
$("#form").addEventListener("submit", async e => {
  e.preventDefault();
  const importe = leerImporte($("#importe").value);
  const fecha = $("#fecha").value, pais = $("#pais").value.trim(), divisa = $("#divisa").value;
  if (!fecha) return msg("#f-msg","err","Indica la fecha del gasto.");
  if (!cat) return msg("#f-msg","err", tipo === "Viaje" ? "Elige el concepto del gasto." : "Elige la categoría del gasto.");
  if (!(importe > 0)) return msg("#f-msg","err","Escribe un importe mayor que cero.");
  if (tipo === "Viaje" && !pais) return msg("#f-msg","err","Indica el país del gasto de viaje.");
  if (divisa !== "EUR" && !(leerImporte($("#importe-eur").value) > 0)) { clearTimeout(eurTimer); await autoEur(); }
  const importeEur = divisa === "EUR" ? null : leerImporte($("#importe-eur").value);
  if (divisa !== "EUR" && !(importeEur > 0)) return msg("#f-msg","err","Escribe el total en euros del gasto.");
  if (!col) return msg("#f-msg","err","No hay conexión con el almacenamiento. Prueba a recargar la página.");
  if (cerrado(fecha.slice(0, 7))) return msg("#f-msg","err","Ese mes ya está cerrado. Reábrelo en Informes si necesitas cambiarlo.");
  const g = {tipo, fecha, categoria: cat, importe: Math.round(importe*100)/100, divisa, pais: tipo === "Viaje" ? pais : "", comentario: $("#coment").value.trim(), pago, importeEur: importeEur ? Math.round(importeEur*100)/100 : null};
  $("#guardar").disabled = true;
  try {
    let id = editId, previo = gastos.find(x => x.id === editId);
    if (previo) { g.ticket = previo.ticket || null; g.sinTicket = !!previo.sinTicket; g.creado = previo.creado; } else { g.ticket = null; g.sinTicket = false; g.creado = Date.now(); }
    if (!id) id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await col.doc(id).set(g);
    pref("tipo", tipo); pref("pago", pago); if (pais) pref("pais", pais);
    const era = editId; limpiar();
    if (era && (g.ticket || g.sinTicket)) { ultimo = {id, ...g}; fotoId = id; cerrarFoto("Gasto corregido."); return; }
    ultimo = {id, ...g};
    abrirFoto(ultimo);
  } catch (err) { console.error(err); msg("#f-msg","err","No se pudo guardar el gasto. " + motivo(err)); }
  finally { $("#guardar").disabled = false; }
});
$("#cancelar").onclick = () => { limpiar(); vista("lista"); };

function abrirFoto(g) {
  fotoId = g.id;
  vista("nuevo");
  $("#form").classList.add("oculto");
  $("#paso-foto").classList.remove("oculto");
  $("#pf-tit").textContent = `${g.categoria} · ${g.tipo}`;
  $("#pf-sub").textContent = fFecha(g.fecha) + (g.pais ? " · " + g.pais : "");
  $("#pf-imp").textContent = `${fmt(g.importe)} ${g.divisa}`;
  $("#archivo").value = ""; $("#pf-prev").classList.add("oculto"); $("#pf-subir").disabled = true; $("#pf-msg").innerHTML = "";
  window.scrollTo(0, 0);
}
function cerrarFoto(texto) {
  const g = (ultimo && ultimo.id === fotoId) ? ultimo : gastos.find(x => x.id === fotoId);
  hechoId = g ? g.id : null;
  fotoId = null; $("#paso-foto").classList.add("oculto"); $("#form").classList.remove("oculto");
  if (!g || !texto) return vista("lista");
  $("#h-txt").textContent = texto;
  $("#h-tit").textContent = `${g.categoria} · ${g.tipo}`;
  $("#h-sub").textContent = fFecha(g.fecha) + (g.pais ? " · " + g.pais : "") + (g.comentario ? " · " + g.comentario : "");
  $("#h-imp").textContent = `${fmt(g.importe)} ${g.divisa}` + (g.divisa !== "EUR" && g.importeEur ? ` (${fmt(g.importeEur)} EUR)` : "");
  vista("hecho");
}
$("#h-otro").onclick = () => { limpiar(); if (ultimo) { $("#fecha").value = ultimo.fecha; $("#divisa").value = ultimo.divisa; setPago(ultimo.pago); verEur(); } vista("nuevo"); $("#importe").focus(); };
$("#h-lista").onclick = () => vista("lista");
$("#h-corregir").onclick = () => { const g = gastos.find(x => x.id === hechoId) || ultimo; if (g) editar(g); };
$("#pf-luego").onclick = () => cerrarFoto("Gasto guardado. Puedes añadir el ticket más tarde desde Mis gastos.");
$("#pf-nada").onclick = async () => {
  try { await col.doc(fotoId).update({sinTicket: true}); cerrarFoto("Gasto guardado sin comprobante."); }
  catch (e) { msg("#pf-msg","err","No se pudo guardar. Inténtalo de nuevo."); }
};

let blobFoto = null;
async function reducir(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
    const k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth*k); c.height = Math.round(img.naturalHeight*k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(ok => c.toBlob(b => ok(b || file), "image/jpeg", 0.82));
  } catch (e) { return file; } finally { URL.revokeObjectURL(url); }
}
$("#archivo").addEventListener("change", async () => {
  const f = $("#archivo").files[0]; if (!f) return;
  $("#pf-msg").innerHTML = "";
  blobFoto = await reducir(f);
  const p = $("#pf-prev"); p.src = URL.createObjectURL(blobFoto); p.classList.remove("oculto");
  $("#pf-subir").disabled = !assets;
});
$("#pf-subir").onclick = async () => {
  if (!blobFoto || !fotoId || !assets) return;
  const g = gastos.find(x => x.id === fotoId);
  $("#pf-subir").disabled = true; $("#pf-subir").textContent = "Subiendo…";
  try {
    const a = await assets.upload(blobFoto);
    await col.doc(fotoId).update({ticket: a.id, sinTicket: false});
    blobFoto = null; cerrarFoto("Gasto guardado con su ticket.");
  } catch (e) { msg("#pf-msg","err","No se pudo subir la foto. Revisa la conexión e inténtalo de nuevo."); $("#pf-subir").disabled = false; }
  finally { $("#pf-subir").textContent = "Asignar como comprobante"; }
};

// Lista del mes
const mesActual = () => $("#mes").value || hoy().slice(0, 7);
$("#mes").value = hoy().slice(0, 7);
function mover(d) { const [y, m] = mesActual().split("-").map(Number); const t = new Date(y, m - 1 + d, 1); $("#mes").value = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}`; render(); }
$("#mes-ant").onclick = () => mover(-1); $("#mes-sig").onclick = () => mover(1); $("#mes").onchange = render;
$("#filtro").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; filtro = b.dataset.v; for (const x of $("#filtro").children) x.setAttribute("aria-pressed", x === b); render(); });

function render() {
  const mes = mesActual(), [y, m] = mes.split("-").map(Number);
  const delMes = gastos.filter(g => g.fecha.startsWith(mes)).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.creado - a.creado);
  const pend = g => !g.ticket && !g.sinTicket;
  const sin = delMes.filter(pend).length;
  $("#resumen").textContent = `${MESES[m-1]} de ${y}${cerrado(mes) ? " (cerrado)" : ""} · ${delMes.length} ${delMes.length === 1 ? "gasto" : "gastos"} · ${sin} pendientes de ticket`;
  let tEur = 0, tCont = 0, tTarj = 0, sinEur = 0;
  for (const g of delMes) { const e = eurDe(g); if (e == null) { sinEur++; continue; } tEur += e; if (g.pago === "Tarjeta de crédito") tTarj += e; else tCont += e; }
  $("#totales").innerHTML = delMes.length ? `<div class="tot"><div class="k">Total gastos (EUR)</div><div class="v">${fmt(tEur)}</div></div>
    <div class="tot"><div class="k">Contado (EUR)</div><div class="v">${fmt(tCont)}</div></div>
    <div class="tot"><div class="k">Tarjeta de crédito (EUR)</div><div class="v">${fmt(tTarj)}</div></div>` + (sinEur ? `<div class="aviso info" style="grid-column:1/-1;margin:0">${sinEur} ${sinEur === 1 ? "gasto no tiene" : "gastos no tienen"} total en euros todavía. Se calcula con el cambio del día en cuanto haya conexión; si no, corrígelos a mano.</div>` : "") : "";
  if (sinEur) completarEur(delMes);
  const vis = delMes.filter(g => !filtro || (filtro === "sin" ? pend(g) : g.tipo === filtro));
  if (!db) { $("#lista").innerHTML = `<div class="vacio">Cargando tus gastos…</div>`; return; }
  if (!vis.length) { $("#lista").innerHTML = `<div class="vacio">${delMes.length ? "Ningún gasto coincide con el filtro." : "No hay gastos registrados en este mes."}</div>`; return; }
  $("#lista").innerHTML = vis.map(g => `
    <div class="card" data-id="${esc(g.id)}">
      <div class="top">
        <div><div class="tit">${esc(g.categoria)}</div>
          <div class="sub">${esc(fFecha(g.fecha))}${g.pais ? " · " + esc(g.pais) : ""}</div>
          ${g.comentario ? `<div class="sub" style="color:var(--ink);margin-top:4px">${esc(g.comentario)}</div>` : ""}</div>
        <div><div class="imp">${fmt(g.importe)} ${esc(g.divisa)}</div>
          ${g.divisa !== "EUR" && eurDe(g) != null ? `<div class="sub" style="text-align:right">${fmt(eurDe(g))} EUR</div>` : ""}
          <div style="text-align:right;margin-top:4px"><span class="pill p-tipo">${esc(g.tipo)}</span>
          <span class="pill p-tipo">${g.pago === "Tarjeta de crédito" ? "Tarjeta" : "Contado"}</span>
          <span class="pill ${g.ticket ? "p-ok" : g.sinTicket ? "p-tipo" : "p-no"}">${g.ticket ? "Con ticket" : g.sinTicket ? "Sin comprobante" : "Pendiente"}</span></div></div>
      </div>
      ${g.ticket ? `<div class="ticket"><img alt="Ticket" data-tk="${esc(g.ticket)}" data-act="ver"><span class="sub">Comprobante asignado</span></div>` : ""}
      ${cerrado(g.fecha.slice(0, 7)) ? "" : `<div class="acc">
        <button class="btn" data-act="foto">${g.ticket ? "Cambiar ticket" : "Añadir ticket"}</button>
        <button class="btn sec" data-act="editar">Corregir</button>
        <button class="btn sec" data-act="borrar">Eliminar</button>
      </div>`}
    </div>`).join("");
  miniaturas();
}
$("#lista").addEventListener("click", e => {
  const t = e.target.closest("[data-act]"); if (!t) return;
  const g = gastos.find(x => x.id === t.closest(".card").dataset.id); if (!g) return;
  const a = t.dataset.act;
  if (a === "ver") { $("#visor img").src = t.src; $("#visor").classList.remove("oculto"); }
  if (a === "foto") abrirFoto(g);
  if (a === "editar") editar(g);
  if (a === "borrar") borrar(g);
});
function editar(g) {
    vista("nuevo"); $("#paso-foto").classList.add("oculto"); $("#form").classList.remove("oculto");
    editId = g.id; cat = g.categoria; setTipo(g.tipo, true);
    $("#fecha").value = g.fecha; $("#importe").value = String(g.importe).replace(".", ","); $("#divisa").value = g.divisa; verEur(); $("#importe-eur").value = g.importeEur ? String(g.importeEur).replace(".", ",") : ""; eurManual = !!g.importeEur; eurSeq++; $("#eur-info").textContent = g.importeEur ? "Total en euros guardado. Si cambias importe, fecha o divisa se vuelve a calcular." : CAMBIO_INFO; setPago(g.pago); $("#pais").value = g.pais || ""; $("#coment").value = g.comentario || "";
    $("#f-titulo").textContent = "Corregir gasto"; $("#guardar").textContent = "Guardar cambios"; $("#cancelar").classList.remove("oculto");
    $("#f-msg").innerHTML = ""; window.scrollTo(0, 0);
}
function borrar(g) {
    $("#dlg-txt").textContent = `¿Eliminar el gasto de ${g.categoria} del ${fFecha(g.fecha)} por ${fmt(g.importe)} ${g.divisa}?`;
    $("#dlg").returnValue = ""; $("#dlg").showModal();
    $("#dlg-si").onclick = async () => {
      $("#dlg").close();
      try { await col.doc(g.id).delete(); if (g.ticket && assets) assets.delete(g.ticket).catch(() => {}); } catch (err) { console.error(err); alert("No se pudo eliminar el gasto. " + (cerrado(g.fecha.slice(0, 7)) ? "El mes está cerrado: reábrelo en Informes." : motivo(err))); }
    };
}
$("#dlg-no").onclick = () => $("#dlg").close();
$("#visor").onclick = () => $("#visor").classList.add("oculto");
function alertar(t) { $("#resumen").textContent = t; }

limpiar();
render();

// ---------------- Informes
$("#im").value = hoy().slice(0, 7);
// por defecto, el mes anterior si estamos en los primeros 10 días
if (new Date().getDate() <= 10) { const d = new Date(); const t = new Date(d.getFullYear(), d.getMonth() - 1, 1); $("#im").value = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}`; }
const imes = () => $("#im").value || hoy().slice(0, 7);
function imover(d) { const [y, m] = imes().split("-").map(Number); const t = new Date(y, m - 1 + d, 1); $("#im").value = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}`; $("#i-msg").innerHTML = ""; renderInf(); }
$("#im-ant").onclick = () => imover(-1); $("#im-sig").onclick = () => imover(1); $("#im").onchange = () => renderInf();
const BASE = "EUR";
function datosMes(mes) { const m = meses[mes] || {}; return {tasas: {...(m.tasas || {})}, fuente: m.fuente || "", anticipo: m.anticipo || 0, cerrado: !!m.cerrado, fechaCierre: m.fechaCierre || ""}; }
let pintando = false;
function renderInf() {
  const mes = imes(), [y, m] = mes.split("-").map(Number), dm = datosMes(mes);
  const delMes = gastos.filter(g => g.fecha.startsWith(mes));
  const pend = delMes.filter(g => !g.ticket && !g.sinTicket).length;
  $("#i-res").textContent = `${MESES[m-1]} de ${y} · ${delMes.length} ${delMes.length === 1 ? "gasto" : "gastos"} · informe NG-${mes}`;
  const est = $("#i-estado");
  est.className = "pill " + (dm.cerrado ? "p-ok" : "p-no");
  est.textContent = dm.cerrado ? `Cerrado el ${fFecha(dm.fechaCierre)}` : "Abierto";
  completarEur(delMes);
  const divsTodas = [...new Set(delMes.filter(g => g.divisa !== BASE).map(g => g.divisa))].sort();
  const divs = [...new Set(delMes.filter(g => g.divisa !== BASE && eurDe(g) == null).map(g => g.divisa))].sort();
  // Cambio medio aplicado (1 divisa = X EUR) y, solo si falta, tasa manual
  const actuales = {};
  for (const i of document.querySelectorAll("#i-tasas input")) actuales[i.dataset.d] = i.value;
  const medio = d => { let si = 0, se = 0; for (const g of delMes) if (g.divisa === d) { const e = eurDe(g); if (e != null) { si += g.importe; se += e; } } return si ? se / si : null; };
  const nDiv = d => delMes.filter(g => g.divisa === d).length;
  $("#i-tasas").innerHTML = (divsTodas.length ? `<label class="l">Cambio medio aplicado</label>` + divsTodas.map(d => { const t = medio(d), n = nDiv(d); return `
    <div style="font-size:15px;margin-top:6px">1 ${esc(d)} = <b>${t == null ? "calculando…" : t.toLocaleString("es-ES", {minimumFractionDigits: 6, maximumFractionDigits: 6}) + " EUR"}</b>
    <span style="font-size:13px;color:var(--mut)">· media de ${n} ${n === 1 ? "gasto" : "gastos"}</span></div>`; }).join("") : "")
    + (divs.length ? `<label class="l">Cambio a euros para los gastos que aún no lo tienen</label>` + divs.map(d => `
    <div class="fila t3" style="align-items:center;margin-top:6px"><div style="font-size:15px">1 ${esc(d)} =</div>
    <div><input data-d="${esc(d)}" inputmode="decimal" placeholder="0,000000" aria-label="Tasa ${esc(d)} a EUR"></div></div>`).join("") : "");
  pintando = true;
  for (const i of document.querySelectorAll("#i-tasas input")) {
    const v = dm.tasas[i.dataset.d];
    i.value = actuales[i.dataset.d] !== undefined && document.activeElement && document.activeElement.dataset && document.activeElement.dataset.d === i.dataset.d ? actuales[i.dataset.d] : (v ? String(v).replace(".", ",") : "");
    i.disabled = dm.cerrado;
  }
  $("#i-drive-box").classList.toggle("oculto", !window.subirDrive);
  if (document.activeElement !== $("#i-drive")) $("#i-drive").value = config.driveUrl || "";
  if (document.activeElement !== $("#i-para")) $("#i-para").value = config.correoInforme || "";
  if (document.activeElement !== $("#i-ant")) $("#i-ant").value = dm.anticipo ? fmt(dm.anticipo) : "";
  $("#i-ant").disabled = dm.cerrado;
  const np = nombreCompleto() || nombreCuenta;
  $("#i-perfil").innerHTML = np ? `Empleado: <b>${esc(np)}</b>${config.departamento ? " · " + esc(config.departamento) : ""} <button class="salir" type="button" data-perfil>Cambiar en Perfil</button>`
    : `<div class="aviso err" style="margin:0">Falta tu nombre para el informe. <button class="salir" type="button" data-perfil>Complétalo en Perfil</button></div>`;
  pintando = false;
  // Totales en EUR
  const faltan = divs.filter(d => !(dm.tasas[d] > 0));
  let tot = 0;
  for (const g of delMes) tot += eurDe(g) || 0;
  $("#i-tot").innerHTML = delMes.length ? `<div class="tot"><div class="k">Total gastos (EUR)</div><div class="v">${faltan.length ? "—" : fmt(tot)}</div></div>
    <div class="tot"><div class="k">Total a reembolsar (EUR)</div><div class="v" style="color:var(--azul-d)">${faltan.length ? "—" : fmt(tot - dm.anticipo)}</div></div>` : "";
  const av = [];
  if (!delMes.length) av.push(["info", "No hay gastos registrados en este mes."]);
  if (faltan.length) av.push(["err", `Falta la tasa de cambio de ${faltan.join(", ")}.`]);
  if (pend) av.push(["err", `${pend} ${pend === 1 ? "gasto está pendiente" : "gastos están pendientes"} de ticket. Añádelo o márcalo como sin comprobante en Mis gastos.`]);
  if (!dm.cerrado && delMes.length && !faltan.length) av.push(["info", "Puedes descargar el informe como borrador antes de cerrar el mes."]);
  $("#i-avisos").innerHTML = av.map(([c, t]) => `<div class="aviso ${c}">${esc(t)}</div>`).join("");
  const listo = delMes.length && !faltan.length && col;
  $("#i-pdf").disabled = $("#i-xls").disabled = $("#i-correo").disabled = !listo || !downloads;
  $("#i-cerrar").textContent = dm.cerrado ? "Reabrir mes" : "Cerrar mes";
  $("#i-cerrar").disabled = !col || (!dm.cerrado && (!listo || pend > 0));
}
async function guardarMes(cambios) {
  const mes = imes(), dm = datosMes(mes);
  const nuevo = {...dm, ...cambios};
  meses[mes] = nuevo;
  try { await col.doc("_mes-" + mes).set(nuevo); } catch (e) { msg("#i-msg", "err", "No se pudo guardar. Revisa la conexión."); }
}
$("#i-tasas").addEventListener("change", e => {
  const i = e.target.closest("input"); if (!i || pintando) return;
  const v = parseFloat(i.value.replace(/\s/g, "").replace(",", "."));
  const t = {...datosMes(imes()).tasas}; if (v > 0) t[i.dataset.d] = v; else delete t[i.dataset.d];
  guardarMes({tasas: t}).then(renderInf);
});
$("#i-drive").addEventListener("change", () => {
  const v = $("#i-drive").value.trim();
  if (v && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(v)) { $("#i-drive-info").textContent = "Esa URL no parece la de la aplicación web: debe empezar por https://script.google.com/macros/s/ y terminar en /exec."; return; }
  if (col) col.doc("_config").set({driveUrl: v}).catch(() => {});
  $("#i-drive-info").textContent = v ? "Guardado. Los próximos informes se copiarán en Drive." : "Copia en Drive desactivada.";
});
$("#i-ant").addEventListener("change", () => { const v = leerImporte($("#i-ant").value || "0"); guardarMes({anticipo: v > 0 ? Math.round(v*100)/100 : 0}).then(renderInf); });
$("#i-perfil").addEventListener("click", e => { if (e.target.closest("[data-perfil]")) { vista("perfil"); pintarPerfil(); } });
// ---------- Perfil ----------
const PCAMPO = {nombre: "#p-nombre", apellidos: "#p-apellidos", documento: "#p-doc", telefono: "#p-tel", correo: "#p-correo",
  empresa: "#p-empresa", departamento: "#p-dep", cargo: "#p-cargo"};
function nombreCompleto() { return [config.nombre, config.apellidos].map(x => (x || "").trim()).filter(Boolean).join(" "); }
function pintarPerfil() {
  for (const k in PCAMPO) {
    const el = $(PCAMPO[k]);
    if (document.activeElement === el || el.dataset.sucio) continue;
    el.value = config[k] || (k === "correo" && window.cuenta ? window.cuenta.correo() : "");
  }
  $("#p-cuenta").classList.toggle("oculto", !window.cuenta);
  if (window.cuenta) $("#p-usuario").value = window.cuenta.correo();
  const n = nombreCompleto(); if (n) $("#nombre").textContent = n;
}
for (const k in PCAMPO) $(PCAMPO[k]).addEventListener("input", e => { e.target.dataset.sucio = "1"; });
$("#p-guardar").onclick = async () => {
  if (!col) return msg("#p-msg", "err", "No hay conexión con el almacenamiento. Prueba a recargar la página.");
  const d = {}; for (const k in PCAMPO) d[k] = $(PCAMPO[k]).value.trim();
  if (!d.nombre) return msg("#p-msg", "err", "Escribe tu nombre.");
  if (d.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.correo)) return msg("#p-msg", "err", "El correo de contacto no parece válido.");
  $("#p-guardar").disabled = true;
  try {
    await col.doc("_config").set({...config, ...d});
    Object.assign(config, d);
    for (const k in PCAMPO) delete $(PCAMPO[k]).dataset.sucio;
    pintarPerfil(); msg("#p-msg", "ok", "Datos guardados.");
  } catch (err) { console.error(err); msg("#p-msg", "err", "No se pudieron guardar los datos. " + motivo(err)); }
  finally { $("#p-guardar").disabled = false; }
};
$("#p-cambiar").onclick = async () => {
  const p0 = $("#p-pass0").value, p1 = $("#p-pass1").value, p2 = $("#p-pass2").value;
  if (!p0) return msg("#p-msg2", "err", "Escribe tu contraseña actual.");
  if (p1.length < 6) return msg("#p-msg2", "err", "La nueva contraseña debe tener al menos 6 caracteres.");
  if (p1 !== p2) return msg("#p-msg2", "err", "Las dos contraseñas nuevas no coinciden.");
  $("#p-cambiar").disabled = true;
  try {
    await window.cuenta.cambiarPass(p0, p1);
    $("#p-pass0").value = $("#p-pass1").value = $("#p-pass2").value = "";
    msg("#p-msg2", "ok", "Contraseña cambiada. La próxima vez entra con la nueva.");
  } catch (err) {
    const c = err && err.code || "";
    msg("#p-msg2", "err", /wrong-password|invalid-credential|invalid-login/.test(c) ? "La contraseña actual no es correcta."
      : /too-many-requests/.test(c) ? "Demasiados intentos. Espera unos minutos." : /network/.test(c) ? "Sin conexión. Inténtalo de nuevo." : "No se pudo cambiar la contraseña.");
  } finally { $("#p-cambiar").disabled = false; }
};
$("#tab-perfil").onclick = () => { vista("perfil"); pintarPerfil(); };
$("#tab-ayuda").onclick = () => { vista("ayuda"); window.scrollTo(0, 0); };
$("#v-ayuda").addEventListener("click", e => { const im = e.target.closest(".caps img"); if (im) { $("#visor img").src = im.src; $("#visor").classList.remove("oculto"); } });


$("#i-cerrar").onclick = async () => {
  const dm = datosMes(imes());
  if (dm.cerrado) { await guardarMes({cerrado: false, fechaCierre: ""}); renderInf(); return; }
  const d = new Date(), f = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  await guardarMes({cerrado: true, fechaCierre: f}); renderInf();
  msg("#i-msg", "ok", "Mes cerrado. Ya no se pueden añadir ni cambiar gastos de este mes. Descarga el PDF y el Excel para enviarlos.");
};

const libs = {}; let fallos = 0;
function cargar(src) {
  return libs[src] || (libs[src] = new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => { delete libs[src]; ko(new Error("lib")); }; document.head.appendChild(s); }));
}
async function imagenTicket(id) {
  const src = await urlTicket(id), url = null;
  const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; });
  if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
  const k = Math.min(1, 1300 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return {img: c.toDataURL("image/jpeg", 0.8), w: c.width, h: c.height};
}
async function datosInforme(conImagenes) {
  const mes = imes(), [y, m] = mes.split("-").map(Number), dm = datosMes(mes);
  const gs = gastos.filter(g => g.fecha.startsWith(mes)).map(g => { const c = {...g}; if (c.divisa !== BASE && !(c.importeEur > 0) && eurAuto[c.id] > 0 && !(dm.tasas[c.divisa] > 0)) c.importeEur = eurAuto[c.id]; return c; });
  if (conImagenes) {
    let n = 0; fallos = 0; const conT = gs.filter(g => g.ticket);
    for (const g of conT) {
      $("#i-msg").innerHTML = `<div class="aviso info">Preparando tickets ${++n} de ${conT.length}…</div>`;
      try { Object.assign(g, await imagenTicket(g.ticket)); } catch (e) { fallos++; }
    }
  }
  const lg = document.querySelector("header img");
  return {empleado: nombreCompleto() || nombreCuenta || "Empleado", empresa: config.empresa || "Tespa", departamento: config.departamento || "",
          documento: config.documento || "", cargo: config.cargo || "", telefono: config.telefono || "",
          numero: `NG-${mes}`, mes: m, anio: y, cierre: dm.cerrado ? dm.fechaCierre : "", generado: hoy(), base: BASE,
          tasas: dm.tasas, fuente: "", anticipo: dm.anticipo, gastos: gs, logo: await logoPDF(), logoW: 600, logoH: 351};
}
async function generar(tipo) {
  let data;
  if (tipo === "pdf") {
    await cargar("vendor/jspdf.umd.min.js"); await cargar("vendor/jspdf.plugin.autotable.min.js");
    data = INF.pdf(await datosInforme(true));
  } else {
    await cargar("vendor/exceljs.min.js");
    data = await INF.excel(await datosInforme(false));
  }
  const borr = datosMes(imes()).cerrado ? "" : "-borrador";
  const nombre = `Nota-gastos-${imes()}${borr}.${tipo === "pdf" ? "pdf" : "xlsx"}`;
  const mime = tipo === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return {data, borr, nombre, mime};
}
async function descargar(tipo) {
  const btn = tipo === "pdf" ? $("#i-pdf") : $("#i-xls"), txt = btn.textContent;
  btn.disabled = true; btn.textContent = "Generando…"; $("#i-msg").innerHTML = "";
  try {
    const {data, borr, nombre, mime} = await generar(tipo);
    const url = URL.createObjectURL(new Blob([data], {type: mime}));
    const aviso = tipo === "pdf" ? (fallos ? `PDF listo, pero ${fallos} ${fallos === 1 ? "ticket no se pudo incluir" : "tickets no se pudieron incluir"} en el anexo.` : "PDF listo.") : "Excel listo.";
    // Botones con su propio toque: en el móvil el menú Compartir necesita que el usuario pulse justo antes.
    $("#i-msg").innerHTML = `<div class="aviso ${fallos ? "err" : "ok"}">${esc(aviso)}${borr ? " Es un borrador: el mes sigue abierto." : ""}</div>
      <div class="fila" style="margin-top:8px">
        <a class="btn" style="margin:0;text-align:center;text-decoration:none;display:flex;align-items:center;justify-content:center" href="${url}" target="_blank" rel="noopener" ${tipo === "pdf" ? "" : `download="${esc(nombre)}"`}>${tipo === "pdf" ? "Abrir para ver o imprimir" : "Abrir Excel"}</a>
        <button class="btn sec" style="margin:0" id="i-guardar">Guardar o compartir</button>
      </div>`;
    $("#i-msg").scrollIntoView({block: "center", behavior: "smooth"});
    if (window.subirDrive && config.driveUrl) {
      $("#i-msg").insertAdjacentHTML("beforeend", `<div class="aviso info" id="i-drive-est" style="margin-top:8px">Guardando copia en Drive…</div>`);
      window.subirDrive(config.driveUrl, nombre, new Blob([data], {type: mime})).then(r => {
        const e = $("#i-drive-est"); if (!e) return;
        e.className = "aviso ok"; e.innerHTML = `Guardado en Drive. <a href="${esc(r.carpeta || r.url)}" target="_blank" rel="noopener">Abrir la carpeta</a>`;
      }).catch(err => {
        const e = $("#i-drive-est"); if (!e) return;
        e.className = "aviso err"; e.textContent = "No se pudo guardar en Drive: " + (err && err.message || "error") + ". El archivo sigue disponible con los botones de arriba.";
      });
    }
    $("#i-guardar").onclick = async () => {
      try { await downloads.save({filename: nombre, data: new Blob([data], {type: mime})}); }
      catch (e) { if (!(e && e.code === "declined")) msg("#i-msg", "err", "No se pudo guardar el archivo. Usa el botón Abrir."); }
    };
  } catch (e) {
    const c = e && e.code;
    if (c === "declined") msg("#i-msg", "info", "Descarga cancelada.");
    else if (c === "host_unavailable") msg("#i-msg", "err", "Esta app no puede guardar archivos aquí. Ábrela en el navegador o en el ordenador para descargarlo.");
    else if (e && e.message === "lib") msg("#i-msg", "err", "No se pudo cargar el generador. Revisa la conexión e inténtalo de nuevo.");
    else msg("#i-msg", "err", "No se pudo generar el archivo. Inténtalo de nuevo.");
  } finally { btn.textContent = txt; const m = $("#i-msg").innerHTML; renderInf(); if (m && !$("#i-msg").innerHTML) $("#i-msg").innerHTML = m; }
}
$("#i-pdf").onclick = () => descargar("pdf");
$("#i-para").addEventListener("change", () => {
  const v = $("#i-para").value.trim();
  if (v && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v)) return msg("#i-msg", "err", "El correo de destino no parece válido.");
  config.correoInforme = v;
  if (col) col.doc("_config").set({...config, correoInforme: v}).catch(() => {});
});
// Enviar el informe por correo: desde tu Gmail con el script de Drive si está configurado; si no, con la app de correo del móvil.
async function enviarCorreo() {
  const para = ($("#i-para").value || config.correoInforme || "").trim();
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(para)) { msg("#i-msg", "err", "Escribe arriba el correo al que quieres enviar el informe."); $("#i-para").focus(); return; }
  const btn = $("#i-correo"), txt = btn.textContent;
  btn.disabled = true; btn.textContent = "Preparando PDF y Excel…"; $("#i-msg").innerHTML = "";
  try {
    const fs2 = [await generar("pdf"), await generar("xlsx")];
    const mes = imes(), [y, m] = mes.split("-").map(Number), dm = datosMes(mes), per = `${MESES[m-1]} de ${y}`;
    const quien = nombreCompleto() || nombreCuenta || "";
    let tot = 0; for (const g of gastos) if (g.fecha.startsWith(mes)) tot += eurDe(g) || 0;
    const asunto = `Nota de gastos ${per}${quien ? " · " + quien : ""}${fs2[0].borr ? " (borrador)" : ""}`;
    const cuerpo = `Hola:\n\nAdjunto la nota de gastos de ${per} en PDF y Excel${fs2[0].borr ? ". Es un borrador: el mes aún no está cerrado" : ""}.\n\nTotal de gastos: ${fmt(tot)} EUR\nAnticipo recibido: ${fmt(dm.anticipo || 0)} EUR\nTotal a reembolsar: ${fmt(tot - (dm.anticipo || 0))} EUR\n\nUn saludo,\n${quien}`;
    const files = fs2.map(f => new File([f.data], f.nombre, {type: f.mime}));
    const url = config.driveUrl || window.SCRIPT_URL || "";
    let fallo = "";
    if (window.enviarScript && url) {
      if (!confirm(`¿Enviar el informe de ${per} (PDF y Excel) a ${para}? Te llegará una copia a tu correo.`)) { $("#i-msg").innerHTML = ""; return; }
      btn.textContent = "Enviando…";
      try {
        const r = await window.enviarScript(url, {accion: "correo", para, remitente: quien, asunto, cuerpo, archivos: fs2.map(f => ({nombre: f.nombre, blob: new Blob([f.data], {type: f.mime})}))});
        $("#i-msg").innerHTML = `<div class="aviso ok">Informe enviado a ${esc(r.enviado || para)}${r.copia ? " (con copia a " + esc(r.copia) + ")" : ""}.${r.carpeta ? ` También está guardado en <a href="${esc(r.carpeta)}" target="_blank" rel="noopener">Drive</a>.` : ""}</div>`;
        $("#i-msg").scrollIntoView({block: "center", behavior: "smooth"});
        return;
      } catch (e) {
        console.error(e);
        fallo = (e && e.message === "destino no permitido" ? `La app solo puede enviar informes a las direcciones de la compañía, y ${para} no está entre ellas.` : "No se pudo enviar automáticamente (" + ((e && e.message) || "error") + ").") + " Envíalo con tu correo: ";
      }
    }
    if (navigator.canShare && navigator.canShare({files})) {
      // El menú Compartir necesita un toque reciente: se abre con un botón.
      $("#i-msg").innerHTML = `<div class="aviso ${fallo ? "err" : "info"}">${esc(fallo)}PDF y Excel listos. Pulsa el botón, elige tu app de correo y escribe como destinatario <b>${esc(para)}</b>.</div>
        <button class="btn" id="i-compartir" style="margin-top:8px">Abrir el correo con los archivos</button>`;
      $("#i-compartir").onclick = async () => {
        try { if (navigator.clipboard) navigator.clipboard.writeText(para).catch(() => {}); await navigator.share({files, title: asunto, text: cuerpo}); }
        catch (e) { if (!(e && e.name === "AbortError")) msg("#i-msg", "err", "No se pudo abrir el correo."); }
      };
    } else {
      for (const f of files) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); }
      location.href = `mailto:${encodeURIComponent(para)}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
      $("#i-msg").innerHTML = `<div class="aviso ${fallo ? "err" : "info"}">${esc(fallo)}Se han descargado el PDF y el Excel y se ha abierto tu correo. Adjunta los dos archivos antes de enviarlo.</div>`;
    }
    $("#i-msg").scrollIntoView({block: "center", behavior: "smooth"});
  } catch (e) {
    console.error(e);
    msg("#i-msg", "err", "No se pudo enviar el informe: " + ((e && e.message) || "error") + ".");
  } finally { btn.textContent = txt; const mm = $("#i-msg").innerHTML; renderInf(); if (mm && !$("#i-msg").innerHTML) $("#i-msg").innerHTML = mm; }
}
$("#i-correo").onclick = enviarCorreo;
$("#i-xls").onclick = () => descargar("xlsx");
renderInf();


// ---------------- Sesión
const vistas = (v) => { for (const id of ['vista-login', 'vista-registro', 'vista-app', 'vista-carga']) document.getElementById(id).classList.toggle('oculto', id !== v); };
const msgLogin = (clase, t) => msg('#l-msg', clase, t);
$('#l-ver').onclick = () => { const p = $('#l-pass'); p.type = p.type === 'password' ? 'text' : 'password'; $('#l-ver').textContent = p.type === 'password' ? 'Ver' : 'Ocultar'; };
$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#l-email').value.trim(), pass = $('#l-pass').value;
  if (!email || !pass) return msgLogin('err', 'Escribe tu correo y tu contraseña.');
  $('#l-entrar').disabled = true; $('#l-msg').innerHTML = '';
  try { await signInWithEmailAndPassword(auth, email, pass); }
  catch (err) {
    const c = err && err.code;
    msgLogin('err', c === 'auth/too-many-requests' ? 'Demasiados intentos. Espera unos minutos y vuelve a probar.'
      : c === 'auth/network-request-failed' ? 'Sin conexión. Revisa la cobertura e inténtalo de nuevo.'
      : 'Correo o contraseña incorrectos.');
  } finally { $('#l-entrar').disabled = false; }
});
$('#l-olvido').onclick = async () => {
  const email = $('#l-email').value.trim();
  if (!email) return msgLogin('err', 'Escribe tu correo arriba y vuelve a pulsar.');
  try { await sendPasswordResetEmail(auth, email); msgLogin('ok', 'Te hemos enviado un correo para cambiar la contraseña.'); }
  catch (e) { msgLogin('err', 'No se pudo enviar el correo. Revisa la dirección.'); }
};
$('#salir').onclick = () => signOut(auth);
// Registro de una cuenta nueva: cada persona ve solo sus propios gastos.
$('#l-crear').onclick = () => { $('#r-email').value = $('#l-email').value.trim(); $('#r-msg').innerHTML = ''; vistas('vista-registro'); $('#r-nombre').focus(); };
$('#r-volver').onclick = () => vistas('vista-login');
$('#form-registro').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nombre = $('#r-nombre').value.trim(), apellidos = $('#r-apellidos').value.trim(), email = $('#r-email').value.trim();
  const p1 = $('#r-pass').value, p2 = $('#r-pass2').value;
  const err = (t) => msg('#r-msg', 'err', t);
  if (!nombre || !apellidos) return err('Escribe tu nombre y tus apellidos.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('Escribe un correo válido: será tu usuario.');
  if (p1.length < 6) return err('La contraseña debe tener al menos 6 caracteres.');
  if (p1 !== p2) return err('Las dos contraseñas no coinciden.');
  $('#r-crear').disabled = true;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, p1);
    await rapido(setDoc(doc(fs, 'usuarios', cred.user.uid), { nombre, apellidos, correo: email, empresa: 'Tespa' }, { merge: true }));
  } catch (e2) {
    const c = (e2 && e2.code) || '';
    err(c === 'auth/email-already-in-use' ? 'Ya existe una cuenta con ese correo. Vuelve atrás y entra, o usa "He olvidado mi contraseña".'
      : c === 'auth/weak-password' ? 'La contraseña es demasiado débil.' : c === 'auth/operation-not-allowed' ? 'El registro de cuentas está desactivado.'
      : c === 'auth/network-request-failed' ? 'Sin conexión. Inténtalo de nuevo.' : 'No se pudo crear la cuenta.');
  } finally { $('#r-crear').disabled = false; }
});

onAuthStateChanged(auth, (user) => {
  if (unsub) { unsub(); unsub = null; }
  if (!user) {
    col = null; db = null; assets = null; uidActual = null; gastos = []; meses = {}; config = {}; cacheTk.clear();
    for (const k in PCAMPO) { $(PCAMPO[k]).value = ''; delete $(PCAMPO[k]).dataset.sucio; }
    vistas('vista-login');
    return;
  }
  uidActual = user.uid;
  vistas('vista-app');
  $('#nombre').textContent = user.email; nombreCuenta = '';
  $('#estado').textContent = 'Conectando…';
  assets = fotos(user.uid); downloads = descargas;
  col = almacen(user.uid);
  limpiar(); vista('nuevo'); render(); renderInf();
  unsub = col.onSnapshot((snap) => {
    db = true;
    gastos = snap.docs.map((s) => ({ id: s.id, ...s.data() })).filter((g) => g.fecha && g.tipo);
    meses = {}; config = {};
    for (const s of snap.docs) { if (s.id === '_config') config = s.data(); else if (s.id.startsWith('_mes-')) meses[s.id.slice(5)] = s.data(); }
    pintarPerfil();
    $('#estado').textContent = navigator.onLine ? 'Gastos guardados en la nube' : 'Sin conexión: se enviarán al volver';
    if (!$('#v-inf').classList.contains('oculto')) renderInf();
    render();
  }, (e) => { console.error(e); $('#estado').textContent = 'Error al leer los gastos'; });
});
addEventListener('online', () => { if (col) $('#estado').textContent = 'Gastos guardados en la nube'; });
addEventListener('offline', () => { if (col) $('#estado').textContent = 'Sin conexión: se enviarán al volver'; });
