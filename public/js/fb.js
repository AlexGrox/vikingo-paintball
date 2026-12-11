/* ==========================================================================
   Firebase (proyecto «vikingo-juego-en-linea»): cuentas de jugador y lista de alias.
   - Authentication: entrar con Google (el mismo botón de siempre: su credencial se pasa a Firebase) o con
     correo y contraseña (con correo de confirmación y «olvidé mi contraseña»). La sesión queda guardada en
     el navegador hasta «Usar otra cuenta».
   - Realtime Database, por REST (sin cargar su biblioteca): /alias/{clave} = UID del dueño. Cualquiera puede
     leerla (para saber al instante si un alias está libre); solo el dueño con el correo confirmado puede
     reservarlo o liberarlo (reglas en firebase/database.rules.json).
   La biblioteca de Firebase va copiada en /vendor/firebase (con su huella en el importmap) y se carga recién
   cuando hace falta: no pesa en la portada.
   - Modo de prueba (solo en localhost): con ?emu=1 (queda en ese navegador; ?emu=0 lo saca) la página usa el
     simulador de Firebase (firebase/firebase.json) y el registro de prueba de tools/banco-pruebas.mjs, sin tocar
     la base real ni la planilla. En la página publicada no existe.
   ========================================================================== */
export const FIREBASE = {
  apiKey: 'AIzaSyDT8oDtQ8NuWPX9PvuASXfLOnj2Mu8-SIc', // clave web pública: la protección son las reglas
  authDomain: 'vikingo-juego-en-linea.firebaseapp.com',
  databaseURL: 'https://vikingo-juego-en-linea-default-rtdb.firebaseio.com',
  projectId: 'vikingo-juego-en-linea',
  storageBucket: 'vikingo-juego-en-linea.firebasestorage.app',
  messagingSenderId: '868505648393',
  appId: '1:868505648393:web:1570d9c6332919d12567d8',
};

const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
export const EMU = LOCAL && (() => {
  try {
    if (/[?&]emu=1\b/.test(location.search)) localStorage.setItem('vp_emu', '1');
    if (/[?&]emu=0\b/.test(location.search)) localStorage.removeItem('vp_emu');
    return localStorage.getItem('vp_emu') === '1';
  } catch { return false; }
})();
/** En modo de prueba, la dirección del registro de prueba (si no, '' = la de siempre) */
export const TEST_API = EMU ? 'http://127.0.0.1:8787/exec' : '';

let appP = null;
/** La app de Firebase (una sola) */
function fbApp() {
  if (!appP) appP = import('firebase/app').then(({ initializeApp }) => initializeApp(FIREBASE)).catch((e) => { appP = null; throw e; });
  return appP;
}

let authP = null;
/** { auth, A } con la sesión ya recuperada (A = funciones de firebase/auth) */
export function fbAuth() {
  if (!authP) {
    authP = (async () => {
      const [app, A] = await Promise.all([fbApp(), import('firebase/auth')]);
      // sin ventanas emergentes ni redirecciones de Firebase: el botón de Google es el de siempre
      const auth = A.initializeAuth(app, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence] });
      if (EMU) A.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      auth.languageCode = 'es-419';
      await auth.authStateReady();
      return { auth, A };
    })().catch((e) => { authP = null; throw e; });
  }
  return authP;
}

let dbP = null;
/** { db, D } la base en vivo (D = funciones de firebase/database). Para las salas y las partidas en línea. */
export function fbDb() {
  if (!dbP) {
    dbP = (async () => {
      // primero la cuenta (si no, la base se conecta sin ella y las reglas la rechazan)
      await fbAuth();
      const [app, D] = await Promise.all([fbApp(), import('firebase/database')]);
      const db = D.getDatabase(app);
      if (EMU) D.connectDatabaseEmulator(db, '127.0.0.1', 9000);
      return { db, D };
    })().catch((e) => { dbP = null; throw e; });
  }
  return dbP;
}

/* ---------- alias ---------- */
/** Clave única del alias: minúsculas y sin acentos («Rágnar» y «ragnar» son el mismo) */
export const aliasKey = (a) => String(a || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const BAD = ['puto', 'puta', 'mierda', 'pija', 'concha', 'verga', 'choto', 'forro', 'pelotud', 'boludo', 'trolo', 'maricon', 'mogolic', 'retrasad', 'nazi', 'hitler', 'porno', 'sexo', 'violad', 'hdp', 'ctm', 'fuck', 'shit', 'bitch', 'pussy', 'nigg', 'admin', 'vikingopaintball'];
/** Problema del alias, o '' si está bien (de 3 a 16 letras, números, guion o guion bajo) */
export function aliasProblem(a) {
  const s = String(a || '').trim();
  if (s.length < 3) return 'Tiene que tener al menos 3 letras.';
  if (s.length > 16) return 'Puede tener hasta 16 letras.';
  if (/\s/.test(s)) return 'Sin espacios (podés usar guion o guion bajo).';
  const k = aliasKey(s);
  // tildes, solo las del castellano: las reglas de la base comparan el alias con su clave (sin tildes)
  if (!/^[A-Za-z0-9_\-ÁÉÍÓÚÜÑáéíóúüñ]+$/.test(s) || !/^[a-z0-9_-]+$/.test(k)) return 'Solo letras, números, guion y guion bajo.';
  if (BAD.some((w) => k.replace(/[_-]/g, '').includes(w))) return 'Elegí otro alias.';
  return '';
}

/** Dirección REST de la base (en modo de prueba, la del simulador) */
function dbUrl(path, tok = '') {
  const q = [EMU ? 'ns=vikingo-juego-en-linea-default-rtdb' : '', tok ? 'auth=' + encodeURIComponent(tok) : ''].filter(Boolean).join('&');
  return (EMU ? 'http://127.0.0.1:9000' : FIREBASE.databaseURL) + path + '.json' + (q ? '?' + q : '');
}
/** UID del dueño del alias, o '' si está libre */
export async function aliasOwner(key) {
  const r = await fetch(dbUrl('/alias/' + encodeURIComponent(key)), { cache: 'no-store' });
  if (!r.ok) throw new Error('No se pudo comprobar el alias. Probá de nuevo.');
  return (await r.json()) || '';
}
/** Reserva el alias para este usuario. false si ya es de otro. */
export async function claimAlias(key, user) {
  const tok = await user.getIdToken();
  const r = await fetch(dbUrl('/alias/' + encodeURIComponent(key), tok), { method: 'PUT', body: JSON.stringify(user.uid) });
  if (r.ok) return true;
  if (r.status === 401 || r.status === 403) return false;
  throw new Error('No se pudo reservar el alias. Probá de nuevo.');
}
/** Libera un alias suyo (al cambiarlo por otro). Si no era suyo, no pasa nada. */
export async function releaseAlias(key, user) {
  if ((await aliasOwner(key).catch(() => '')) !== user.uid) return;
  const tok = await user.getIdToken();
  await fetch(dbUrl('/alias/' + encodeURIComponent(key), tok), { method: 'DELETE' }).catch(() => {});
}
