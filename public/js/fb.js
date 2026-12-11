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

let authP = null;
/** { auth, A } con la sesión ya recuperada (A = funciones de firebase/auth) */
export function fbAuth() {
  if (!authP) {
    authP = (async () => {
      const [{ initializeApp }, A] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
      const app = initializeApp(FIREBASE);
      // sin ventanas emergentes ni redirecciones de Firebase: el botón de Google es el de siempre
      const auth = A.initializeAuth(app, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence] });
      auth.languageCode = 'es-419';
      await auth.authStateReady();
      return { auth, A };
    })().catch((e) => { authP = null; throw e; });
  }
  return authP;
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
  if (!/^[a-z0-9_-]+$/.test(k)) return 'Solo letras, números, guion y guion bajo.';
  if (BAD.some((w) => k.replace(/[_-]/g, '').includes(w))) return 'Elegí otro alias.';
  return '';
}

const DB = FIREBASE.databaseURL;
/** UID del dueño del alias, o '' si está libre */
export async function aliasOwner(key) {
  const r = await fetch(`${DB}/alias/${encodeURIComponent(key)}.json`, { cache: 'no-store' });
  if (!r.ok) throw new Error('No se pudo comprobar el alias. Probá de nuevo.');
  return (await r.json()) || '';
}
/** Reserva el alias para este usuario. false si ya es de otro. */
export async function claimAlias(key, user) {
  const tok = await user.getIdToken();
  const r = await fetch(`${DB}/alias/${encodeURIComponent(key)}.json?auth=${encodeURIComponent(tok)}`, { method: 'PUT', body: JSON.stringify(user.uid) });
  if (r.ok) return true;
  if (r.status === 401 || r.status === 403) return false;
  throw new Error('No se pudo reservar el alias. Probá de nuevo.');
}
/** Libera un alias suyo (al cambiarlo por otro). Si no era suyo, no pasa nada. */
export async function releaseAlias(key, user) {
  if ((await aliasOwner(key).catch(() => '')) !== user.uid) return;
  const tok = await user.getIdToken();
  await fetch(`${DB}/alias/${encodeURIComponent(key)}.json?auth=${encodeURIComponent(tok)}`, { method: 'DELETE' }).catch(() => {});
}
