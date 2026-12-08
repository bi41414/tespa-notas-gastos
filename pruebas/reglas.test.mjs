// Pruebas de las reglas de seguridad con el emulador de Firestore:
//   npm i firebase-tools @firebase/rules-unit-testing firebase
//   npx firebase emulators:exec --only firestore --project demo-gastos "node pruebas/reglas.test.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';

const env = await initializeTestEnvironment({ projectId: 'demo-gastos', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 } });
const db = (u) => env.authenticatedContext(u).firestore();
const anon = env.unauthenticatedContext().firestore();
const g = (extra = {}) => ({ tipo: 'Operativo', fecha: '2026-11-05', categoria: 'Comida', importe: 62500, divisa: 'COP', pais: '', comentario: 'Almuerzo', ticket: null, sinTicket: false, creado: 1, ...extra });
let ok = 0, ko = 0;
async function t(nombre, p) { try { await p; ok++; console.log('ok  ', nombre); } catch (e) { ko++; console.log('FAIL', nombre, e.message?.slice(0, 140)); } }

await t('crear gasto propio', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a/gastos/g1'), g())));
await t('gasto de viaje con decimales', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a/gastos/g2'), g({ tipo: 'Viaje', pais: 'Panamá', categoria: 'Taxis', divisa: 'USD', importe: 28.5 }))));
await t('leer gastos propios', assertSucceeds(getDocs(collection(db('a'), 'usuarios/a/gastos'))));
await t('otro usuario no lee', assertFails(getDocs(collection(db('b'), 'usuarios/a/gastos'))));
await t('otro usuario no escribe', assertFails(setDoc(doc(db('b'), 'usuarios/a/gastos/g9'), g())));
await t('sin sesión no lee', assertFails(getDoc(doc(anon, 'usuarios/a/gastos/g1'))));
await t('gasto con tarjeta y total en euros', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a/gastos/g7'), g({ fecha: '2026-10-01', divisa: 'USD', importe: 28.5, pago: 'Tarjeta de crédito', importeEur: 24.65 }))));
await t('forma de pago inventada se rechaza', assertFails(setDoc(doc(db('a'), 'usuarios/a/gastos/g8'), g({ fecha: '2026-10-01', pago: 'Bizum' }))));
await t('total en euros negativo se rechaza', assertFails(setDoc(doc(db('a'), 'usuarios/a/gastos/g8'), g({ fecha: '2026-10-01', importeEur: -3 }))));
await t('importe cero se rechaza', assertFails(setDoc(doc(db('a'), 'usuarios/a/gastos/g3'), g({ importe: 0 }))));
await t('tipo inventado se rechaza', assertFails(setDoc(doc(db('a'), 'usuarios/a/gastos/g3'), g({ tipo: 'Otro' }))));
await t('campo extra se rechaza', assertFails(setDoc(doc(db('a'), 'usuarios/a/gastos/g3'), g({ hack: 1 }))));
await t('marcar sin ticket', assertSucceeds(updateDoc(doc(db('a'), 'usuarios/a/gastos/g1'), { sinTicket: true })));
await t('asignar ticket', assertSucceeds(updateDoc(doc(db('a'), 'usuarios/a/gastos/g1'), { ticket: 't1', sinTicket: false })));
await t('subir foto', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a/tickets/t1'), { img: 'data:image/jpeg;base64,AAAA', creado: 1 })));
await t('foto que no es jpeg se rechaza', assertFails(setDoc(doc(db('a'), 'usuarios/a/tickets/t2'), { img: 'hola', creado: 1 })));
await t('otro usuario no ve la foto', assertFails(getDoc(doc(db('b'), 'usuarios/a/tickets/t1'))));
await t('perfil propio', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a'), { nombre: 'Agustín', departamento: '' }, { merge: true })));
await t('tasas del mes', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a/meses/2026-11'), { tasas: { COP: 0.00023 }, anticipo: 0, cerrado: false })));
await t('listar meses propios', assertSucceeds(getDocs(collection(db('a'), 'usuarios/a/meses'))));
await t('listar tickets propios', assertSucceeds(getDocs(collection(db('a'), 'usuarios/a/tickets'))));
await t('otro usuario no lista meses', assertFails(getDocs(collection(db('b'), 'usuarios/a/meses'))));
await t('id de mes inválido', assertFails(setDoc(doc(db('a'), 'usuarios/a/meses/noviembre'), { cerrado: false })));
await t('cerrar mes', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a/meses/2026-11'), { tasas: { COP: 0.00023 }, anticipo: 0, cerrado: true, fechaCierre: '2026-12-01' })));
await t('mes cerrado: no se crea gasto', assertFails(setDoc(doc(db('a'), 'usuarios/a/gastos/g4'), g())));
await t('mes cerrado: no se cambia', assertFails(updateDoc(doc(db('a'), 'usuarios/a/gastos/g1'), { importe: 1 })));
await t('mes cerrado: no se borra', assertFails(deleteDoc(doc(db('a'), 'usuarios/a/gastos/g1'))));
await t('mes cerrado: no se mueve un gasto abierto a él', assertFails(setDoc(doc(db('a'), 'usuarios/a/gastos/g5'), g({ fecha: '2026-12-02' })).then(() => updateDoc(doc(db('a'), 'usuarios/a/gastos/g5'), { fecha: '2026-11-20' }))));
await t('mes abierto: sí se crea', assertSucceeds(setDoc(doc(db('a'), 'usuarios/a/gastos/g6'), g({ fecha: '2026-12-03' }))));
await t('reabrir mes', assertSucceeds(updateDoc(doc(db('a'), 'usuarios/a/meses/2026-11'), { cerrado: false, fechaCierre: '' })));
await t('mes reabierto: se borra', assertSucceeds(deleteDoc(doc(db('a'), 'usuarios/a/gastos/g1'))));

console.log(`\n${ok} correctas, ${ko} fallidas`);
await env.cleanup();
process.exit(ko ? 1 : 0);
