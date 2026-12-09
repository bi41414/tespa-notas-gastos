/**
 * TESPA · Notas de gastos — Copia de seguridad diaria en Google Drive.
 *
 * Cada madrugada copia todos los gastos a la carpeta "TESPA Notas de gastos" de tu Drive:
 *  - Hoja de cálculo "Copia de seguridad gastos", con una pestaña por mes (se reescribe entera cada noche).
 *  - Las fotos de los tickets como JPG en "Copia de seguridad / Tickets / AAAA-MM".
 * Es una segunda copia: los datos originales siguen en Firebase.
 *
 * Además recibe los informes (PDF y Excel) que genera la app y los guarda en "Informes" dentro de la carpeta.
 * Para eso el script se publica como "Aplicación web" (ver LEEME.md) y su URL se pega en la app, en Informes.
 *
 * Puesta en marcha (una sola vez): ejecuta la función `instalar` y acepta los permisos.
 */
const PROYECTO = 'tespa-notas-gastos';          // ID del proyecto de Firebase
const CARPETA_ID = '1DrtYTLyEazwy3CdtFPGlVBiHlwyWPT1c'; // carpeta "TESPA Notas de gastos" de tu Drive
const BASE = 'https://firestore.googleapis.com/v1/projects/' + PROYECTO + '/databases/(default)/documents';
const ZONA = 'America/Bogota';
const API_KEY = 'AIzaSyDTptjo-ISQvlas_IIAQvg61ViGrxnpVHo'; // clave web pública de Firebase (la misma de firebase-config.js)
// A qué direcciones pueden enviar su informe las demás personas de la app (tú puedes enviarlo a cualquiera).
// Direcciones completas o dominios que empiezan por @, por ejemplo: ['administracion@tespa.com', '@tespa.com']
const DESTINOS_PERMITIDOS = [];

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('copiaDiaria').timeBased().everyDays(1).atHour(3).inTimezone(ZONA).create();
  copiaDiaria();
  Logger.log('Listo. Carpeta: ' + carpeta_().getUrl());
}

function copiaDiaria() {
  const ss = hoja_();
  const porMes = {};
  let fotos = 0;
  // Solo se copian tus datos: si otras personas usan la app con su cuenta, sus gastos no pasan a tu Drive.
  // Tu usuario es el que guardó el primer informe en Drive (UID_APP); si aún no hay ninguno y solo hay un usuario, es ese.
  const todos = listar_('/usuarios', true);
  const dueno = PropertiesService.getScriptProperties().getProperty('UID_APP') || (todos.length === 1 ? todos[0]._id : null);
  if (!dueno) { Logger.log('Hay varios usuarios: genera un informe con la copia en Drive activada para identificar el tuyo.'); return; }
  todos.filter(function (u) { return u._id === dueno; }).forEach(function (u) {
    const uid = u._id;
    const perfil = u;
    perfil.nombre = [u.nombre, u.apellidos].filter(Boolean).join(' ');
    const meses = {};
    listar_('/usuarios/' + uid + '/meses').forEach(function (m) { meses[m._id] = m; });
    const gastos = listar_('/usuarios/' + uid + '/gastos').filter(function (g) { return g.fecha && g.tipo; });
    gastos.sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (a.creado || 0) - (b.creado || 0); });
    const cuenta = {};
    gastos.forEach(function (g) {
      const mes = g.fecha.slice(0, 7);
      const pre = g.tipo === 'Viaje' ? 'VI' : 'OP';
      cuenta[mes + pre] = (cuenta[mes + pre] || 0) + 1;
      const ref = pre + '-' + ('0' + cuenta[mes + pre]).slice(-2);
      const m = meses[mes] || {};
      let tasa = g.divisa === 'EUR' ? 1 : ((m.tasas || {})[g.divisa] || '');
      let eq = tasa === '' ? '' : Math.round(g.importe * tasa * 100) / 100;
      if (g.divisa !== 'EUR' && g.importeEur) { eq = g.importeEur; tasa = Math.round(g.importeEur / g.importe * 1e6) / 1e6; }
      (porMes[mes] = porMes[mes] || []).push([
        ref, "'" + g.fecha, perfil.nombre || uid, g.tipo, g.categoria, g.pais || '', g.comentario || '',
        g.pago === 'Tarjeta de crédito' ? 'Tarjeta de crédito' : 'Contado', g.divisa, g.importe, tasa, eq,
        g.ticket ? 'Sí' : g.sinTicket ? 'Sin comprobante' : 'Pendiente', m.cerrado ? 'Cerrado ' + (m.fechaCierre || '') : 'Abierto',
      ]);
      if (g.ticket && guardarFoto_(uid, g, mes, ref)) fotos++;
    });
  });
  const cab = ['Ref.', 'Fecha', 'Persona', 'Tipo', 'Categoría / concepto', 'País', 'Comentarios', 'Forma de pago', 'Divisa', 'Importe', 'Tasa a EUR', 'Equiv. EUR', 'Ticket', 'Mes'];
  Object.keys(porMes).sort().forEach(function (mes) {
    let h = ss.getSheetByName(mes) || ss.insertSheet(mes);
    h.clear();
    h.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#4DC0E8').setFontColor('#FFFFFF');
    h.getRange(2, 1, porMes[mes].length, cab.length).setValues(porMes[mes]);
    h.getRange(2, 10, porMes[mes].length, 1).setNumberFormat('#,##0.00');
    h.getRange(2, 12, porMes[mes].length, 1).setNumberFormat('#,##0.00');
    h.setFrozenRows(1);
  });
  const leeme = ss.getSheetByName('Léeme');
  leeme.getRange('A3').setValue('Última copia: ' + Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH:mm') + ' · fotos nuevas: ' + fotos);
}

// ---------- Fotos de tickets ----------
function guardarFoto_(uid, g, mes, ref) {
  const dir = subcarpeta_(subcarpeta_(subcarpeta_(carpeta_(), 'Copia de seguridad'), 'Tickets'), mes);
  const nombre = ref + ' ' + g.fecha + ' ' + g.categoria.replace(/[\/\\]/g, '-') + ' ' + g._id + '.jpg';
  if (dir.getFilesByName(nombre).hasNext()) return false; // ya copiada
  let t;
  try { t = api_('/usuarios/' + uid + '/tickets/' + g.ticket); } catch (e) { return false; }
  const img = convertir_({ mapValue: { fields: t.fields || {} } }).img || '';
  const b64 = img.split(',')[1];
  if (!b64) return false;
  dir.createFile(Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', nombre));
  return true;
}

// ---------- Firestore (con tu propia cuenta de Google, propietaria del proyecto) ----------
function api_(ruta) {
  const r = UrlFetchApp.fetch(BASE + ruta, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error('Firestore ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText() || '{}');
}

// Lista los documentos de una colección. showMissing incluye usuarios sin ficha (solo con subcolecciones).
function listar_(ruta, showMissing) {
  const res = [];
  let token = '';
  do {
    const r = api_(ruta + '?pageSize=300' + (showMissing ? '&showMissing=true' : '') + (token ? '&pageToken=' + token : ''));
    (r.documents || []).forEach(function (d) {
      const o = convertir_({ mapValue: { fields: d.fields || {} } });
      o._id = d.name.split('/').pop();
      res.push(o);
    });
    token = r.nextPageToken || '';
  } while (token);
  return res;
}

function convertir_(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(convertir_);
  if ('mapValue' in v) {
    const o = {};
    Object.keys(v.mapValue.fields || {}).forEach(function (k) { o[k] = convertir_(v.mapValue.fields[k]); });
    return o;
  }
  return null;
}

// ---------- Drive ----------
function carpeta_() { return DriveApp.getFolderById(CARPETA_ID); }
function subcarpeta_(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}
function hoja_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('HOJA_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* se creará otra */ } }
  const ss = SpreadsheetApp.create('Copia de seguridad gastos');
  ss.setSpreadsheetTimeZone(ZONA);
  DriveApp.getFileById(ss.getId()).moveTo(subcarpeta_(carpeta_(), 'Copia de seguridad'));
  props.setProperty('HOJA_ID', ss.getId());
  const primera = ss.getSheets()[0];
  primera.setName('Léeme');
  primera.getRange('A1').setValue('Copia de seguridad automática de TESPA Notas de gastos. No edites estas pestañas: se rellenan solas cada noche.');
  return ss;
}

// ---------- Informes desde la app (Aplicación web) ----------
// La app envía {token, nombre, b64}. El token es el de la sesión de Firebase y se comprueba con Google.
function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    const u = verificar_(d.token, d.accion !== 'correo');
    if (d.accion === 'correo') return json_(enviarCorreo_(d, u));
    if (!u.dueno) throw new Error('usuario no autorizado');
    const uid = u.uid;
    const r = guardarInforme_(d.nombre, d.b64);
    return json_({ ok: true, url: r.file.getUrl(), carpeta: r.dir.getUrl(), uid: uid });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}
// Guarda un informe en "Informes/AAAA". Sustituye la versión anterior; si el mes ya está cerrado, quita el borrador.
function guardarInforme_(nombreIn, b64) {
  const nombre = String(nombreIn || '').replace(/[^\w.\- ]/g, '_').slice(0, 80);
  if (!/^Nota-gastos-\d{4}-\d{2}(-borrador)?\.(pdf|xlsx)$/.test(nombre)) throw new Error('nombre no válido');
  const mime = nombre.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const dir = subcarpeta_(subcarpeta_(carpeta_(), 'Informes'), nombre.slice(12, 16));
  [nombre, nombre.replace('.', '-borrador.')].forEach(function (n) {
    if (n === nombre || !/-borrador/.test(nombre)) {
      const it = dir.getFilesByName(n);
      while (it.hasNext()) it.next().setTrashed(true);
    }
  });
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, nombre);
  return { file: dir.createFile(blob), dir: dir, blob: blob };
}
// Envía el informe por correo desde tu Gmail, con el PDF y el Excel adjuntos (y los guarda en Drive).
// Tus informes se guardan también en tu Drive; los de otras personas solo se envían (con copia a su correo y
// "responder a" su correo), y únicamente a las direcciones de DESTINOS_PERMITIDOS.
function enviarCorreo_(d, u) {
  const valido = function (x) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x); };
  const para = String(d.para || '').split(/[,;]/).map(function (x) { return x.trim().toLowerCase(); }).filter(String);
  if (!para.length || para.length > 5 || !para.every(valido)) throw new Error('correo de destino no válido');
  if (!u.dueno) {
    const ok = para.every(function (x) {
      return DESTINOS_PERMITIDOS.some(function (p) { p = p.toLowerCase(); return p.charAt(0) === '@' ? x.slice(-p.length) === p : x === p; });
    });
    if (!ok) throw new Error('destino no permitido');
  }
  const archivos = (d.archivos || []).slice(0, 2).map(function (a) {
    if (u.dueno) return guardarInforme_(a.nombre, a.b64);
    const nombre = String(a.nombre || '');
    if (!/^Nota-gastos-\d{4}-\d{2}(-borrador)?\.(pdf|xlsx)$/.test(nombre)) throw new Error('nombre no válido');
    return { blob: Utilities.newBlob(Utilities.base64Decode(a.b64), nombre.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', nombre) };
  });
  if (!archivos.length) throw new Error('sin archivos');
  const opciones = { name: (String(d.remitente || '').slice(0, 60) + ' · Notas de gastos').replace(/^ · /, ''), attachments: archivos.map(function (a) { return a.blob; }) };
  if (u.email && valido(u.email)) { opciones.cc = u.email; opciones.replyTo = u.email; }
  MailApp.sendEmail(para.join(','), String(d.asunto || 'Nota de gastos').slice(0, 200), String(d.cuerpo || '').slice(0, 5000), opciones);
  return { ok: true, enviado: para.join(', '), copia: opciones.cc || '', carpeta: u.dueno ? archivos[0].dir.getUrl() : '' };
}
function doGet() { return json_({ ok: true, app: 'TESPA Notas de gastos' }); }
function verificar_(token, registrar) {
  if (!token) throw new Error('sin sesión');
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('sesión no válida');
  const usr = (JSON.parse(r.getContentText()).users || [{}])[0];
  const uid = usr.localId;
  if (!uid) throw new Error('sesión no válida');
  // Tú (el dueño) eres el usuario de la app que guarda el primer informe en Drive desde Informes > "Copia de los
  // informes en Google Drive". Queda en las propiedades del script (UID_APP); para cambiarlo, borra UID_APP.
  const props = PropertiesService.getScriptProperties();
  let dueno = props.getProperty('UID_APP');
  if (!dueno && registrar) { props.setProperty('UID_APP', uid); dueno = uid; }
  return { uid: uid, email: usr.email || '', dueno: !!dueno && dueno === uid };
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
