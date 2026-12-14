/* ==========================================================================
   Registro de vouchers de Vikingo Paintball (Google Apps Script)
   --------------------------------------------------------------------------
   Va pegado en una hoja de cálculo de Google (Extensiones → Apps Script).
   - Al empezar el juego, la web pide un permiso de partida (queda anotada la hora).
     Se niega si ese dispositivo ganó un voucher en los últimos 7 días.
   - Al ganar y dejar el e-mail, comprueba que el permiso sea válido, que la partida
     haya durado lo razonable, que ni ese e-mail ni ese dispositivo hayan ganado en
     los últimos 7 días y que no se haya superado el máximo diario.
   - Genera un código único (VK-XXXXXX), lo anota en la hoja «Vouchers», envía el voucher
     al jugador y te avisa a vos por e-mail.
   La hoja es tu registro: cuando alguien venga con su código, lo buscás y cambiás
   «Estado» a «Canjeado».
   - Botón de arrepentimiento: cada solicitud queda en la hoja «Arrepentimientos» con
     un código (AR-XXXXXX) que se le envía al cliente; a vos te llega un aviso.
   - Login con Google (si CONFIG.GOOGLE_CLIENT_ID tiene el ID de cliente): para jugar hay que
     entrar con una cuenta de Google; las oportunidades del día se cuentan por cuenta en la
     hoja «Partidas» y el voucher se envía a esa cuenta.
   - Pedidos de la tienda: el total se recalcula con los precios publicados en la web
     (content.json), el pedido queda en la hoja «Pedidos» con un código (PD-XXXXXX), el
     cliente recibe la confirmación y a vos te llega el pedido. La hoja «Productos» copia
     la lista de la tienda (los precios se cambian desde la web).
   - Juego «Jugar en equipo 2 vs 2»: quien entra con Google guarda sus batallas. Al empezar se
     pide un permiso (batalla_inicio) y al terminar (batalla_fin) se comprueba que la partida sea
     creíble, se calculan los puntos y queda una fila en la hoja «Batallas»; la hoja «Jugadores»
     lleva los totales de cada cuenta (batallas, ganadas, bajas, puntos, mejor puntaje).
   - «Mi perfil» (/perfil/): quien entra con Google ve sus totales, elige un apodo y arma su soldado 3D
     (colores de camuflaje, chaleco, máscara, guantes, borceguíes, arma y tolva). Se guardan en las
     columnas «Apodo» y «Personaje» de la hoja «Jugadores» (acciones perfil y perfil_guardar).
   - Cuentas de jugador (Firebase, proyecto «vikingo-juego-en-linea»): el jugador entra con Google o con su
     correo; «login_fb» comprueba con Google que la cuenta sea real (correo confirmado) y da la misma sesión de
     6 horas que el ingreso anterior. Cada uno tiene un alias único: Firebase guarda quién es el dueño de cada
     alias y acá se comprueba antes de anotarlo. En «Jugadores» quedan además la jerarquía (según los puntos),
     cómo se registró, la fecha de registro, el tiempo jugado, si acepta promociones y su número de cuenta (UID).
   - Registro de partidas (con o sin cuenta): al empezar, la web avisa «partida_inicio» y queda una fila
     «En juego» en la hoja «Partidas en solitario» (contra la computadora) o «Partidas con amigos» (en línea);
     al terminar, «partida_fin» completa cómo terminó, la duración, las bajas y el resultado. Las que
     nadie cierra pasan solas a «Sin terminar» en la revisión diaria. La hoja «Resumen de partidas» cuenta
     cuántas hay por día, por mes y en total, con un gráfico (son fórmulas: se actualiza sola).
   - Puntos, jerarquías y ranking: solo suman los jugadores con cuenta y alias. Cada batalla da además 10 puntos
     por minuto jugado (hasta 50); si el jugador sube de jerarquía, la respuesta lo avisa. «ranking» entrega los
     primeros 50 del mes o de siempre (alias, jerarquía, soldado y totales, nunca el correo), guardados 5 minutos.
     «perfil» con partidas: true devuelve además las últimas 20 batallas del jugador («Mis partidas»).
   ========================================================================== */

const CONFIG = {
  HOJA: 'Vouchers',
  PREMIO: 'Voucher por 100 disparos',
  VALIDEZ_DIAS: 30,              // días para usarlo desde que lo gana
  ESPERA_DIAS: 7,                // quien gana no puede volver a ganar hasta pasados estos días
  CONDICIONES: 'Presentá este código el día de tu partida. Válido para una persona y un solo uso.',
  AVISAR_A: '',                  // a quién avisar de cada ganador (vacío = a la cuenta dueña del script)
  WHATSAPP: '+54 9 351 763-0322',
  RESERVAS: 'https://www.vikingo-paintball.com/reservas/',
  MIN_SEGUNDOS: 5,               // una partida ganada más rápido que esto no es creíble
  MAX_POR_DIA: 30,               // tope de vouchers por día (frena abusos)
  ZONA: 'America/Argentina/Cordoba',
  HOJA_ARREPENTIMIENTOS: 'Arrepentimientos',
  MAX_ARREPENTIMIENTOS_POR_DIA: 15, // frena abusos (cada solicitud envía dos e-mails)
  // Login con Google antes de jugar: pegá acá el «ID de cliente» de Google Cloud
  // (termina en .apps.googleusercontent.com). Vacío = se juega sin login, como antes.
  GOOGLE_CLIENT_ID: '1002465928516-op1k286mjvh9h5vfde0n41dcmnpnrod5.apps.googleusercontent.com',
  INTENTOS_POR_DIA: 3,           // oportunidades por cuenta de Google y por día (con login)
  HOJA_PARTIDAS: 'Partidas',     // una fila por partida empezada (se limpia sola: guarda 8 días)
  // Tienda
  SITIO: 'https://www.vikingo-paintball.com', // de acá se leen los productos y precios publicados
  HOJA_PEDIDOS: 'Pedidos',
  HOJA_PRODUCTOS: 'Productos',   // copia de la tienda de la web (se actualiza sola)
  MAX_PEDIDOS_POR_DIA: 30,       // frena abusos (cada pedido envía dos e-mails)
  MAX_UNIDADES: 50,              // por producto en un pedido
  // Juego en equipo 2 vs 2
  HOJA_BATALLAS: 'Batallas',     // una fila por batalla de un jugador con cuenta de Google
  HOJA_JUGADORES: 'Jugadores',   // totales por cuenta (se actualiza sola)
  MAX_BATALLAS_POR_DIA: 60,      // por cuenta (frena abusos)
  BATALLA_SEGUNDOS: 300,         // lo que dura una partida completa en la web
  PUNTOS: { BAJA: 100, GANAR: 300, EMPATE: 100, ELIMINADO: -50, MINUTO: 10, MAX_MINUTOS: 50 }, // la partida nunca da menos de 0
  RANKING_FILAS: 50,             // cuántos jugadores muestra el ranking del juego
  RANKING_CACHE: 300,            // segundos que se guarda el ranking ya calculado
  MAX_CORAZONES: 500,            // corazones del público que cuenta una batalla «Con amigos» (tope creíble)
  QUERIDOS_FILAS: 10,            // cuántos muestra «Los más queridos por el público»
  // Registro de partidas (todas, con o sin cuenta)
  HOJA_SOLITARIO: 'Partidas en solitario', // contra la computadora («Jugar en equipo»)
  HOJA_AMIGOS: 'Partidas con amigos',      // en línea («Jugar con amigos»)
  HOJA_RESUMEN: 'Resumen de partidas',     // totales por día y por mes (fórmulas)
  MAX_PARTIDAS_POR_DIA: 3000,              // tope de filas nuevas por día (frena abusos)
  // Cuentas de jugador (Firebase): la clave web es pública (la protección son las reglas de Firebase)
  FIREBASE_API_KEY: 'AIzaSyDT8oDtQ8NuWPX9PvuASXfLOnj2Mu8-SIc',
  FIREBASE_DB: 'https://vikingo-juego-en-linea-default-rtdb.firebaseio.com',
  // jerarquías según los puntos totales (de menor a mayor)
  // jerarquías del Ejército Argentino (las mismas que RANKS en public/js/cuenta.js)
  JERARQUIAS: [[0, 'Aspirante'], [1000, 'Soldado en comisión'], [3000, 'Soldado de segunda'], [6000, 'Soldado de primera'], [10000, 'Cabo'],
    [16000, 'Cabo primero'], [25000, 'Sargento'], [38000, 'Sargento primero'], [55000, 'Sargento ayudante'], [80000, 'Suboficial principal'], [120000, 'Suboficial mayor']],
};

const COLUMNAS = ['Fecha', 'Código', 'E-mail', 'Premio', 'Vence', 'Aciertos', 'Segundos de juego', 'Dispositivo', 'Estado', 'Inicio de la partida', 'ID del dispositivo'];
// columnas (desde 0): 0 fecha · 1 código · 2 e-mail · 8 estado · 10 ID del dispositivo

function doGet() {
  return out({ ok: true, servicio: 'Vouchers Vikingo Paintball' });
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return out({ ok: false, error: 'Solicitud no válida.' });
  }
  if (data.action === 'hello') return out({ ok: true, clientId: CONFIG.GOOGLE_CLIENT_ID || '', tries: CONFIG.INTENTOS_POR_DIA });
  if (data.action === 'login') return out(login(data));
  if (data.action === 'login_fb') return out(loginFb(data));
  if (data.action === 'start') return out(start(data));
  if (data.action === 'claim') return out(claim(data));
  if (data.action === 'arrepentimiento') return out(arrepentimiento(data));
  if (data.action === 'pedido') return out(pedido(data));
  if (data.action === 'batalla_inicio') return out(batallaInicio(data));
  if (data.action === 'batalla_fin') return out(batallaFin(data));
  if (data.action === 'perfil') return out(perfil(data));
  if (data.action === 'perfil_guardar') return out(perfilGuardar(data));
  if (data.action === 'partida_inicio') return out(partidaInicio(data));
  if (data.action === 'partida_fin') return out(partidaFin(data));
  if (data.action === 'ranking') return out(ranking(data));
  return out({ ok: false, error: 'Acción desconocida.' });
}

/* ---------- login con Google ---------- */
/** Comprueba con Google que el «credential» del botón sea auténtico y de esta web */
function verifyGoogle(idToken) {
  if (!CONFIG.GOOGLE_CLIENT_ID || !idToken) return null;
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(String(idToken)), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  const t = JSON.parse(res.getContentText());
  const okIss = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
  const verified = t.email_verified === true || t.email_verified === 'true';
  if (t.aud !== CONFIG.GOOGLE_CLIENT_ID || !okIss || !verified || Number(t.exp) * 1000 < Date.now() || !t.email) return null;
  return { email: String(t.email).toLowerCase(), name: String(t.given_name || t.name || '').slice(0, 60) };
}

/** Cuántas partidas empezó hoy esa cuenta */
function triesToday(email) {
  const today = fmt(new Date(), 'yyyy-MM-dd');
  return getPlaysSheet().getDataRange().getValues().slice(1)
    .filter((r) => r[0] instanceof Date && fmt(r[0], 'yyyy-MM-dd') === today && String(r[1]).toLowerCase() === email).length;
}

/** Estado de juego de una cuenta: oportunidades que le quedan hoy y si ganó esta semana */
function playerStatus(email) {
  const last = lastWin(getSheet().getDataRange().getValues().slice(1), (r) => String(r[2]).toLowerCase() === email);
  return {
    left: Math.max(0, CONFIG.INTENTOS_POR_DIA - triesToday(email)),
    nextPlay: last ? fmt(nextPlay(last), 'dd/MM') : '',
  };
}

function login(d) {
  const user = verifyGoogle(d.idToken);
  if (!user) return { ok: false, error: 'No se pudo verificar tu cuenta de Google. Probá de nuevo.' };
  const sid = Utilities.getUuid();
  CacheService.getScriptCache().put('s_' + sid, user.email, 21600); // la sesión vale 6 horas
  CacheService.getScriptCache().put('n_' + sid, user.name || '', 21600); // el nombre, para la hoja «Jugadores»
  const st = playerStatus(user.email);
  return { ok: true, sid: sid, email: user.email, name: user.name, left: st.left, nextPlay: st.nextPlay };
}

/* ---------- cuentas de jugador (Firebase) ---------- */
/** Comprueba con Google que el ingreso de Firebase sea auténtico (y de este proyecto). null si no lo es. */
function verifyFirebase(idToken) {
  if (!idToken) return null;
  const res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + CONFIG.FIREBASE_API_KEY, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: String(idToken) }), muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) return null;
  const u = (JSON.parse(res.getContentText()).users || [])[0];
  if (!u || !u.email || !u.localId) return null;
  const google = (u.providerUserInfo || []).some((p) => p.providerId === 'google.com');
  return {
    uid: String(u.localId),
    email: String(u.email).toLowerCase(),
    name: String(u.displayName || '').slice(0, 60),
    verified: u.emailVerified === true || google,
    forma: google ? 'Google' : 'Correo',
  };
}

/** Entrar con la cuenta de Firebase: da la sesión de 6 horas y anota (o actualiza) al jugador en «Jugadores» */
function loginFb(d) {
  const user = verifyFirebase(d.idToken);
  if (!user) return { ok: false, error: 'No se pudo verificar tu cuenta. Probá de nuevo.' };
  if (!user.verified) return { ok: false, error: 'Primero confirmá tu correo: tocá el enlace que te mandamos.', verify: true };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let alias = '';
  try {
    const sh = getPlayersSheet();
    const p = playerRow(sh, user.email);
    if (p.i >= 0) {
      const r = p.row;
      // el alias cuenta (para sumar puntos) solo si completó el registro: el apodo viejo, sin reservar, no
      alias = r[17] instanceof Date ? String(r[13] || '') : '';
      // número de cuenta y forma de registro (la primera con la que entró); el nombre, si faltaba
      sh.getRange(p.i + 2, 21).setValue(user.uid);
      if (!r[16]) sh.getRange(p.i + 2, 17).setValue(user.forma);
      if (!r[1] && user.name) sh.getRange(p.i + 2, 2).setValue(cell(user.name));
    } else {
      const row = newPlayerRow(user.email, user.name);
      row[16] = user.forma;
      row[20] = user.uid;
      sh.appendRow(row);
    }
  } finally {
    lock.releaseLock();
  }
  const cache = CacheService.getScriptCache();
  const sid = Utilities.getUuid();
  cache.put('s_' + sid, user.email, 21600); // la sesión vale 6 horas
  cache.put('n_' + sid, user.name || '', 21600);
  cache.put('u_' + sid, user.uid, 21600);
  cache.put('a_' + sid, alias, 21600);
  return { ok: true, sid: sid, email: user.email, name: user.name, uid: user.uid, alias: alias };
}

/** Alias → clave única: minúsculas y sin acentos («Rágnar» y «ragnar» son el mismo) */
function aliasKey(a) {
  return String(a || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
const MALAS_PALABRAS = ['puto', 'puta', 'mierda', 'pija', 'concha', 'verga', 'choto', 'forro', 'pelotud', 'boludo', 'trolo', 'maricon', 'mogolic', 'retrasad', 'nazi', 'hitler', 'porno', 'sexo', 'violad', 'hdp', 'ctm', 'fuck', 'shit', 'bitch', 'pussy', 'nigg', 'admin', 'vikingopaintball'];
/** ¿Alias válido? De 3 a 16 letras, números, guion o guion bajo, sin palabras ofensivas */
function aliasOk(a) {
  const k = aliasKey(a);
  // letras con tilde solo las del castellano (las reglas de Firebase comparan el alias con su clave sin tildes)
  return /^[A-Za-z0-9_\-ÁÉÍÓÚÜÑáéíóúüñ]{3,16}$/.test(String(a || '')) && /^[a-z0-9_-]{3,16}$/.test(k) && !MALAS_PALABRAS.some((w) => k.replace(/[_-]/g, '').indexOf(w) >= 0);
}
/** Dueño del alias en Firebase (su UID) o '' si está libre */
function aliasOwner(key) {
  const res = UrlFetchApp.fetch(CONFIG.FIREBASE_DB + '/alias/' + encodeURIComponent(key) + '.json', { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('No se pudo comprobar el alias. Probá de nuevo.');
  return String(JSON.parse(res.getContentText()) || '');
}
/** Jerarquía según los puntos totales */
function rankFor(points) {
  let name = CONFIG.JERARQUIAS[0][1];
  CONFIG.JERARQUIAS.forEach((j) => { if (Number(points) >= j[0]) name = j[1]; });
  return name;
}
/** La jerarquía que sigue y cuántos puntos faltan: { nombre, faltan } o null si ya es la última */
function nextRank(points) {
  const j = CONFIG.JERARQUIAS.find((x) => x[0] > (Number(points) || 0));
  return j ? { nombre: j[1], faltan: j[0] - (Number(points) || 0) } : null;
}
/** Fila nueva de «Jugadores» (todo en cero) */
function newPlayerRow(email, name) {
  const row = COLUMNAS_JUGADORES.map(() => '');
  row[0] = email;
  row[1] = cell(name || '');
  for (let k = 2; k <= 10; k++) row[k] = 0;
  row[15] = rankFor(0);
  row[18] = 0;
  row[22] = 0;
  return row;
}

/* ---------- permiso de partida ---------- */
function start(d) {
  const cache = CacheService.getScriptCache();
  let email = '';
  if (CONFIG.GOOGLE_CLIENT_ID) {
    // con login: la cuenta manda (el modo incógnito o borrar datos no da más oportunidades)
    email = cache.get('s_' + d.sid) || '';
    if (!email) return { ok: false, error: 'Tu sesión venció. Volvé a entrar con Google.', relogin: true };
    const lock = LockService.getScriptLock();
    lock.waitLock(15000);
    try {
      const st = playerStatus(email);
      if (email === ownerEmail()) st.nextPlay = '', st.left = Math.max(st.left, 1); // vos podés probar sin límites
      if (st.nextPlay) return { ok: false, error: 'Ya ganaste un voucher esta semana. Podés volver a jugar desde el ' + st.nextPlay + '.' };
      if (st.left <= 0) return { ok: false, error: 'Ya usaste tus ' + CONFIG.INTENTOS_POR_DIA + ' oportunidades de hoy. Volvé mañana.', left: 0 };
      getPlaysSheet().appendRow([new Date(), cell(email), cell(String(d.deviceId || '').slice(0, 20))]);
      const token = Utilities.getUuid();
      cache.put('t_' + token, JSON.stringify({ at: Date.now(), email: email }), 21600); // vale 6 horas
      return { ok: true, token: token, left: st.left - 1 };
    } finally {
      lock.releaseLock();
    }
  }
  const deviceId = String(d.deviceId || '').slice(0, 20);
  const last = deviceId && lastWin(getSheet().getDataRange().getValues().slice(1), (r) => r[10] === deviceId);
  if (last) return { ok: false, error: 'Ya ganaste un voucher esta semana. Podés volver a jugar desde el ' + fmt(nextPlay(last), 'dd/MM') + '.' };
  const token = Utilities.getUuid();
  cache.put('t_' + token, JSON.stringify({ at: Date.now(), email: '' }), 21600); // vale 6 horas
  return { ok: true, token: token };
}

function getPlaysSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CONFIG.HOJA_PARTIDAS);
  if (!sh) sh = ss.insertSheet(CONFIG.HOJA_PARTIDAS);
  if (sh.getLastRow() === 0) {
    sh.appendRow(['Fecha', 'E-mail', 'ID del dispositivo']);
    sh.getRange(1, 1, 1, 3).setFontWeight('bold').setBackground('#e8b13a');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
  }
  return sh;
}

/** Borra las partidas de hace más de 8 días (solo sirven para contar las oportunidades del día) */
function limpiarPartidas() {
  const sh = getPlaysSheet();
  const last = sh.getLastRow();
  if (last < 2) return;
  const limite = Date.now() - 8 * 86400000;
  const fechas = sh.getRange(2, 1, last - 1, 1).getValues();
  let viejas = 0;
  while (viejas < fechas.length && fechas[viejas][0] instanceof Date && fechas[viejas][0].getTime() < limite) viejas++;
  if (viejas) sh.deleteRows(2, viejas);
}

/* ---------- reclamar el voucher ---------- */
function claim(d) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const cache = CacheService.getScriptCache();
    let t = null;
    try { t = JSON.parse(cache.get('t_' + d.token) || 'null'); } catch (err) { t = null; }
    if (typeof t === 'number') t = { at: t, email: '' }; // permisos emitidos antes del login
    const started = t && Number(t.at);
    if (!started) return { ok: false, error: 'La partida venció o no es válida. Volvé a intentarlo desde la web.' };
    // con login, el voucher va a la cuenta de Google con la que se jugó (no a un e-mail escrito a mano)
    const email = t.email || String(d.email || '').trim().toLowerCase();
    if (CONFIG.GOOGLE_CLIENT_ID && !t.email) return { ok: false, error: 'La partida no es válida. Volvé a intentarlo desde la web.' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, error: 'Revisá el e-mail: parece que le falta algo.' };
    if (Date.now() - started < CONFIG.MIN_SEGUNDOS * 1000) return { ok: false, error: 'Partida no válida.' };

    // las pruebas (sin límites) solo valen con el e-mail de la cuenta dueña: así nadie puede saltarse las reglas
    const test = d.test === true;
    if (test && email !== ownerEmail()) return { ok: false, error: 'Para probar, usá el e-mail de la cuenta dueña del registro.' };

    const sheet = getSheet();
    const rows = sheet.getDataRange().getValues().slice(1);
    if (!test) {
      const deviceId = String(d.deviceId || '').slice(0, 20);
      const last = lastWin(rows, (r) => String(r[2]).toLowerCase() === email || (deviceId && r[10] === deviceId));
      if (last) {
        return { ok: false, error: 'Ese e-mail ya ganó un voucher esta semana. Podés volver a ganar desde el ' + fmt(nextPlay(last), 'dd/MM') + '.' };
      }
      const today = fmt(new Date(), 'yyyy-MM-dd');
      const todayCount = rows.filter((r) => r[0] instanceof Date && fmt(r[0], 'yyyy-MM-dd') === today && r[8] !== 'PRUEBA').length;
      if (todayCount >= CONFIG.MAX_POR_DIA) return { ok: false, error: 'Por hoy se agotaron los vouchers. Probá mañana.' };
    }

    const used = new Set(rows.map((r) => r[1]));
    let code;
    do code = 'VK-' + randomCode(6); while (used.has(code));

    const now = new Date();
    const vence = new Date(now.getTime() + CONFIG.VALIDEZ_DIAS * 86400000);
    sheet.appendRow([
      now, code, cell(email), CONFIG.PREMIO, vence,
      Number(d.hits) || '', Number(d.seconds) || '', cell(String(d.device || '').slice(0, 20)),
      test ? 'PRUEBA' : 'Pendiente', new Date(started), cell(String(d.deviceId || '').slice(0, 20)),
    ]);
    cache.remove('t_' + d.token); // cada partida da un solo voucher

    sendVoucher(email, code, vence, test);
    notifyOwner(email, code, d, test);
    return { ok: true, code: code };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- botón de arrepentimiento ---------- */
const NL = String.fromCharCode(10); // salto de línea en los e-mails
const COLUMNAS_ARR = ['Fecha', 'Código', 'Nombre', 'E-mail', 'Teléfono', 'Fecha de la reserva o compra', 'Detalle', 'Estado'];

function arrepentimiento(d) {
  const clip = (v, n) => String(v || '').trim().slice(0, n);
  const nombre = clip(d.nombre, 120), email = clip(d.email, 160).toLowerCase(), detalle = clip(d.detalle, 1500);
  if (!nombre || !detalle) return { ok: false, error: 'Completá tu nombre y qué querés cancelar.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, error: 'Revisá el e-mail: parece que le falta algo.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = getRegretSheet();
    const rows = sheet.getDataRange().getValues().slice(1);
    const today = fmt(new Date(), 'yyyy-MM-dd');
    const todayCount = rows.filter((r) => r[0] instanceof Date && fmt(r[0], 'yyyy-MM-dd') === today).length;
    if (todayCount >= CONFIG.MAX_ARREPENTIMIENTOS_POR_DIA) return { ok: false, error: 'No se pudo registrar. Escribinos por WhatsApp.' };

    const used = new Set(rows.map((r) => r[1]));
    let code;
    do code = 'AR-' + randomCode(6); while (used.has(code));
    const now = new Date();
    sheet.appendRow([now, code, cell(nombre), cell(email), cell(clip(d.telefono, 40)), cell(clip(d.fecha, 20)), cell(detalle), 'Pendiente']);

    const resumen = ['Nombre: ' + nombre, 'E-mail: ' + email,
      d.telefono ? 'Teléfono: ' + clip(d.telefono, 40) : '',
      d.fecha ? 'Fecha de la reserva o compra: ' + clip(d.fecha, 20) : '',
      'Detalle: ' + detalle].filter(String).join(NL);
    // al cliente no se le repite lo que escribió: así nadie puede usar el formulario para mandar
    // mensajes propios (enlaces, estafas) a otras personas desde tu cuenta
    MailApp.sendEmail({
      to: email,
      subject: 'Recibimos tu solicitud de arrepentimiento: ' + code,
      body: ['Hola:', '',
        'Recibimos tu solicitud de arrepentimiento (revocación) en Vikingo Paintball Córdoba.', '',
        'Código de identificación: ' + code, 'Fecha: ' + fmt(now, 'dd/MM/yyyy HH:mm'), '',
        'Si no hiciste esta solicitud, ignorá este mensaje.', '',
        'Te vamos a contactar para completar la cancelación. Si tenés dudas, escribinos por WhatsApp al ' + CONFIG.WHATSAPP + '.', '',
        'Vikingo Paintball Córdoba'].join(NL),
      name: 'Vikingo Paintball',
    });
    const to = CONFIG.AVISAR_A || Session.getEffectiveUser().getEmail();
    if (to) {
      MailApp.sendEmail({
        to: to,
        subject: 'Botón de arrepentimiento: ' + code,
        body: ['Nueva solicitud de arrepentimiento.', '', 'Código: ' + code, resumen, '',
          'Queda anotada en la hoja «' + CONFIG.HOJA_ARREPENTIMIENTOS + '». Respondé al cliente y, cuando esté resuelta, cambiá «Estado» a «Resuelto».'].join(NL),
        replyTo: email,
      });
    }
    return { ok: true, code: code };
  } finally {
    lock.releaseLock();
  }
}

function getRegretSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CONFIG.HOJA_ARREPENTIMIENTOS);
  if (!sh) sh = ss.insertSheet(CONFIG.HOJA_ARREPENTIMIENTOS);
  if (sh.getLastRow() === 0) {
    sh.appendRow(COLUMNAS_ARR);
    sh.getRange(1, 1, 1, COLUMNAS_ARR.length).setFontWeight('bold').setBackground('#e8b13a');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
    const estados = SpreadsheetApp.newDataValidation().requireValueInList(['Pendiente', 'Resuelto', 'Rechazado'], true).build();
    sh.getRange('H2:H').setDataValidation(estados);
  }
  return sh;
}

/* ---------- tienda: pedidos ---------- */
const COLUMNAS_PED = ['Fecha', 'Código', 'Nombre', 'E-mail', 'Teléfono', 'Productos', 'Unidades', 'Total', 'Comentario', 'Estado'];
const COLUMNAS_PROD = ['Producto', 'Precio', 'Stock', 'Descripción', 'Sección', 'ID', 'Actualizado'];

function pedido(d) {
  const clip = (v, n) => String(v || '').trim().slice(0, n);
  const nombre = clip(d.nombre, 120), email = clip(d.email, 160).toLowerCase();
  const telefono = clip(d.telefono, 40), nota = clip(d.nota, 500);
  if (!nombre) return { ok: false, error: 'Completá tu nombre y apellido.' };
  if (!telefono) return { ok: false, error: 'Dejanos un teléfono para coordinar.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, error: 'Revisá el e-mail: parece que le falta algo.' };

  // cantidades pedidas (se juntan si un producto viene repetido)
  const qty = {};
  (Array.isArray(d.items) ? d.items : []).slice(0, 40).forEach((it) => {
    const id = String((it && it.id) || '').slice(0, 40), q = Math.floor(Number(it && it.qty));
    if (id && q > 0) qty[id] = (qty[id] || 0) + q;
  });
  const ids = Object.keys(qty);
  if (!ids.length) return { ok: false, error: 'Elegí al menos un producto.' };
  if (ids.some((id) => qty[id] > CONFIG.MAX_UNIDADES)) return { ok: false, error: 'Para más de ' + CONFIG.MAX_UNIDADES + ' unidades de un producto, escribinos por WhatsApp.' };

  // precios publicados en la web: el total nunca sale de lo que manda el navegador
  let products;
  try { products = shopProducts(); } catch (err) { products = null; }
  if (!products) return { ok: false, error: 'No se pudo cargar la lista de productos. Probá de nuevo en un rato o escribinos por WhatsApp.' };
  const byId = {};
  products.forEach((p) => (byId[p.id] = p));
  if (ids.some((id) => !byId[id])) return { ok: false, error: 'Algún producto cambió o ya no está. Recargá la página y armá el pedido de nuevo.' };
  const short = ids.find((id) => byId[id].stock !== null && qty[id] > byId[id].stock);
  if (short) {
    const p = byId[short];
    return { ok: false, error: p.stock === 0 ? '«' + p.title + '» está sin stock. Sacalo del pedido.'
      : 'De «' + p.title + '» ' + (p.stock === 1 ? 'queda 1' : 'quedan ' + p.stock) + '. Ajustá la cantidad.' };
  }
  const lines = ids.map((id) => ({ title: byId[id].title, price: byId[id].price, qty: qty[id], subtotal: byId[id].price * qty[id] }));
  const total = lines.reduce((s, l) => s + l.subtotal, 0);
  const units = lines.reduce((s, l) => s + l.qty, 0);
  const detalle = lines.map((l) => l.qty + ' × ' + l.title + ' (' + money(l.price) + ' c/u) = ' + money(l.subtotal)).join(NL);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let code;
  const now = new Date();
  try {
    const sheet = getOrdersSheet();
    const rows = sheet.getDataRange().getValues().slice(1);
    const today = fmt(now, 'yyyy-MM-dd');
    const todayCount = rows.filter((r) => r[0] instanceof Date && fmt(r[0], 'yyyy-MM-dd') === today).length;
    if (todayCount >= CONFIG.MAX_PEDIDOS_POR_DIA) return { ok: false, error: 'No se pudo registrar el pedido. Escribinos por WhatsApp.' };
    const used = new Set(rows.map((r) => r[1]));
    do code = 'PD-' + randomCode(6); while (used.has(code));
    sheet.appendRow([now, code, cell(nombre), cell(email), cell(telefono), cell(detalle), units, total, cell(nota), 'Pendiente']);
  } finally {
    lock.releaseLock();
  }
  try { syncProducts(products); } catch (err) { /* la copia de productos no frena el pedido */ }

  sendOrderToClient(email, code, lines, total, now);
  const to = CONFIG.AVISAR_A || Session.getEffectiveUser().getEmail();
  if (to) {
    MailApp.sendEmail({
      to: to,
      subject: 'Nuevo pedido de la tienda: ' + code + ' · ' + money(total),
      body: ['Nuevo pedido en la tienda de la web.', '',
        'Código: ' + code, 'Fecha: ' + fmt(now, 'dd/MM/yyyy HH:mm'), '',
        'Nombre: ' + nombre, 'E-mail: ' + email, 'Teléfono: ' + telefono, '',
        detalle, '', 'Unidades: ' + units, 'TOTAL: ' + money(total),
        nota ? NL + 'Comentario: ' + nota : '', '',
        'Queda anotado en la hoja «' + CONFIG.HOJA_PEDIDOS + '». Respondé al cliente (podés contestar este e-mail) y cambiá «Estado» cuando lo confirmes o entregues.'].join(NL),
      replyTo: email,
    });
  }
  return { ok: true, code: code, total: total, units: units };
}

/** Productos con precio de los bloques de tarjetas con «Pedidos online» activado */
function shopProducts() {
  const res = UrlFetchApp.fetch(CONFIG.SITIO + '/content.json?t=' + Date.now(), { muteHttpExceptions: true, followRedirects: true });
  if (res.getResponseCode() !== 200) return null;
  const content = JSON.parse(res.getContentText());
  const list = [];
  const sections = content.sections || {};
  (content.order || Object.keys(sections)).forEach((key) => {
    const sec = sections[key];
    ((sec && sec.blocks) || []).forEach((b) => {
      if (b.type !== 'cards' || !b.shop) return;
      (b.items || []).forEach((it) => {
        const price = parsePrice(it.tag);
        // stock: número (0 = sin stock) o null si no tiene límite
        const n = it.stock === '' || it.stock == null ? NaN : Math.floor(Number(it.stock));
        const stock = isFinite(n) && n >= 0 ? n : null;
        if (it.id && it.title && price) list.push({ id: String(it.id), title: String(it.title).slice(0, 120), price: price, stock: stock, text: String(it.text || '').slice(0, 300), section: String(sec.label || key) });
      });
    });
  });
  return list;
}

/** «$10.000» → 10000 (acepta 10.000 / 10,000 / 1.500,50), igual que la web */
function parsePrice(tag) {
  const m = String(tag || '').match(/\$\s*([\d.,]+)/);
  if (!m) return 0;
  let n = m[1].replace(/[.,]$/, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(n)) n = n.replace(/[.,]/g, '');
  else n = n.replace(/\./g, '').replace(',', '.');
  const price = Number(n);
  return isFinite(price) && price > 0 ? price : 0;
}

function money(n) {
  return '$' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Copia la lista de la tienda a la hoja «Productos» */
function syncProducts(products) {
  const sh = getProductsSheet();
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, Math.max(COLUMNAS_PROD.length, sh.getLastColumn())).clearContent();
  if (!products.length) return;
  const now = new Date();
  sh.getRange(2, 1, products.length, COLUMNAS_PROD.length)
    .setValues(products.map((p) => [cell(p.title), p.price, p.stock === null ? 'Sin límite' : p.stock, cell(p.text), cell(p.section), p.id, now]));
}

/** Ejecutalo a mano (botón ▶) si querés ver ya mismo los precios nuevos en la hoja «Productos» */
function actualizarProductos() {
  const products = shopProducts();
  if (!products) throw new Error('No se pudo leer la web (' + CONFIG.SITIO + ').');
  syncProducts(products);
  Logger.log('Productos actualizados: ' + products.length);
}

function getOrdersSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CONFIG.HOJA_PEDIDOS);
  if (!sh) sh = ss.insertSheet(CONFIG.HOJA_PEDIDOS);
  if (sh.getLastRow() === 0) {
    sh.appendRow(COLUMNAS_PED);
    sh.getRange(1, 1, 1, COLUMNAS_PED.length).setFontWeight('bold').setBackground('#e8b13a');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
    sh.getRange('H:H').setNumberFormat('"$"#,##0');
    sh.getRange('F:F').setWrap(true);
    sh.setColumnWidth(6, 320);
    const estados = SpreadsheetApp.newDataValidation().requireValueInList(['Pendiente', 'Confirmado', 'Entregado', 'Cancelado'], true).build();
    sh.getRange('J2:J').setDataValidation(estados);
  }
  return sh;
}

function getProductsSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CONFIG.HOJA_PRODUCTOS);
  if (!sh) sh = ss.insertSheet(CONFIG.HOJA_PRODUCTOS);
  // hoja nueva, o creada antes de agregar la columna «Stock»: se rearma el encabezado
  const head = sh.getLastRow() === 0 ? [] : sh.getRange(1, 1, 1, COLUMNAS_PROD.length).getValues()[0];
  if (head.join('|') !== COLUMNAS_PROD.join('|')) {
    sh.getRange(1, 1, 1, COLUMNAS_PROD.length).setValues([COLUMNAS_PROD]).setFontWeight('bold').setBackground('#e8b13a');
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('"$"#,##0');
    sh.getRange('C:C').setNumberFormat('0');
    sh.getRange('D:F').setNumberFormat('@');
    sh.getRange('G:G').setNumberFormat('dd/MM/yyyy HH:mm');
    sh.getRange('A1').setNote('Esta hoja se actualiza sola con la tienda de la web. Para cambiar productos, precios o stock, editalos desde la web: los cambios hechos acá se pisan.');
  }
  return sh;
}

function sendOrderToClient(email, code, lines, total, now) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // al cliente no se le repite lo que escribió (nombre, comentario): así nadie puede usar
  // el formulario para mandar mensajes propios a otras personas desde tu cuenta
  const rowsHtml = lines.map((l) =>
    '<tr><td style="padding:6px 4px;border-bottom:1px solid #4a3a28">' + l.qty + ' × ' + esc(l.title) + '</td>' +
    '<td style="padding:6px 4px;border-bottom:1px solid #4a3a28;text-align:right;white-space:nowrap">' + money(l.subtotal) + '</td></tr>').join('');
  const html =
    '<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;background:#1a120b;color:#f3e6c8;border-radius:14px;padding:28px;border:2px solid #e8b13a">' +
    '<h1 style="margin:0 0 6px;color:#ffd34d;font-size:26px">Recibimos tu pedido</h1>' +
    '<p style="font-size:16px;margin:0 0 16px">Gracias por tu pedido en Vikingo Paintball Córdoba. Código: <b style="color:#ffd34d">' + code + '</b></p>' +
    '<table style="width:100%;border-collapse:collapse;font-size:15px;color:#f3e6c8">' + rowsHtml +
    '<tr><td style="padding:10px 4px;font-weight:bold;color:#ffd34d">Total</td><td style="padding:10px 4px;text-align:right;font-weight:bold;color:#ffd34d">' + money(total) + '</td></tr></table>' +
    '<p style="font-size:15px;margin:16px 0 8px">Pronto te vamos a responder para confirmar tu pedido y coordinar la entrega. Los productos se retiran en el campo.</p>' +
    '<p style="font-size:14px;color:#bba98a;margin:0">WhatsApp: ' + CONFIG.WHATSAPP + ' · Si no hiciste este pedido, ignorá este mensaje.</p>' +
    '</div>';
  MailApp.sendEmail({
    to: email,
    subject: 'Recibimos tu pedido: ' + code,
    htmlBody: html,
    body: ['Hola:', '', 'Recibimos tu pedido en Vikingo Paintball Córdoba.', '',
      'Código: ' + code, 'Fecha: ' + fmt(now, 'dd/MM/yyyy HH:mm'), '',
      lines.map((l) => l.qty + ' × ' + l.title + ' = ' + money(l.subtotal)).join(NL), '',
      'Total: ' + money(total), '',
      'Pronto te vamos a responder para confirmar tu pedido y coordinar la entrega. Los productos se retiran en el campo.',
      'Si no hiciste este pedido, ignorá este mensaje.', '',
      'WhatsApp: ' + CONFIG.WHATSAPP, 'Vikingo Paintball Córdoba'].join(NL),
    name: 'Vikingo Paintball',
  });
}

/* ---------- e-mails ---------- */
function sendVoucher(email, code, vence, test) {
  const html =
    '<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;background:#1a120b;color:#f3e6c8;border-radius:14px;padding:28px;border:2px solid #e8b13a">' +
    '<h1 style="margin:0 0 6px;color:#ffd34d;font-size:28px">¡Felicidades!</h1>' +
    '<p style="font-size:17px;margin:0 0 18px">Ganaste un <b>' + CONFIG.PREMIO.toLowerCase() + '</b> en Vikingo Paintball Córdoba.</p>' +
    '<div style="background:#2d2218;border:2px dashed #e8b13a;border-radius:10px;padding:18px;text-align:center;margin:0 0 18px">' +
    '<div style="font-size:13px;letter-spacing:2px;color:#bba98a">TU CÓDIGO</div>' +
    '<div style="font-size:34px;font-weight:bold;letter-spacing:4px;color:#ffd34d">' + code + '</div>' +
    '<div style="font-size:14px;color:#bba98a">Válido hasta el ' + fmt(vence, 'dd/MM/yyyy') + '</div></div>' +
    '<p style="font-size:15px;margin:0 0 14px">' + CONFIG.CONDICIONES + '</p>' +
    '<p style="margin:0 0 6px"><a href="' + CONFIG.RESERVAS + '" style="display:inline-block;background:#e8b13a;color:#1a120b;padding:12px 22px;border-radius:999px;font-weight:bold;text-decoration:none">Reservar mi partida</a></p>' +
    '<p style="font-size:14px;color:#bba98a;margin:14px 0 0">WhatsApp: ' + CONFIG.WHATSAPP + '</p>' +
    '</div>';
  MailApp.sendEmail({
    to: email,
    subject: (test ? '[PRUEBA] ' : '') + 'Tu voucher de Vikingo Paintball: ' + code,
    htmlBody: html,
    body: '¡Felicidades! Ganaste un ' + CONFIG.PREMIO.toLowerCase() + ' en Vikingo Paintball. Código: ' + code +
      '. Válido hasta el ' + fmt(vence, 'dd/MM/yyyy') + '. ' + CONFIG.CONDICIONES + ' Reservas: ' + CONFIG.RESERVAS,
    name: 'Vikingo Paintball',
  });
}

function notifyOwner(email, code, d, test) {
  const to = CONFIG.AVISAR_A || Session.getEffectiveUser().getEmail();
  if (!to) return;
  MailApp.sendEmail({
    to: to,
    subject: (test ? '[PRUEBA] ' : '') + 'Nuevo voucher ganado: ' + code,
    body: 'Código: ' + code + '\nE-mail: ' + email + '\nAciertos: ' + d.hits + '\nSegundos de juego: ' + d.seconds +
      '\nDispositivo: ' + d.device + '\n\nQueda anotado en la hoja «' + CONFIG.HOJA + '».',
  });
}

/* ---------- juego en equipo: batallas y puntajes ---------- */
const COLUMNAS_BATALLAS = ['Fecha', 'E-mail', 'Nombre', 'Resultado', 'Bajas propias', 'Bajas de su equipo', 'Bajas del equipo azul', 'Veces eliminado', 'Duración (s)', 'Puntos',
  'Modo', 'Alias', 'Corazones'];
// columnas (desde 0): 0 fecha · 1 e-mail · 2 nombre · 3 resultado · 4 propias · 5 de su equipo · 6 del otro · 7 eliminado · 8 segundos · 9 puntos
// · 10 modo («Solitario» o «Con amigos»; vacío en las viejas = Solitario) · 11 alias · 12 corazones que le mandaron los espectadores
const COLUMNAS_JUGADORES = ['E-mail', 'Nombre', 'Batallas', 'Ganadas', 'Perdidas', 'Empates', 'Abandonadas', 'Bajas propias', 'Veces eliminado', 'Puntos', 'Mejor puntaje', 'Primera batalla', 'Última batalla', 'Alias', 'Personaje',
  'Jerarquía', 'Forma de registro', 'Fecha de registro', 'Tiempo jugado', 'Promociones', 'UID', 'Inventario', 'Corazones'];
// columnas (desde 0): 0 e-mail · 1 nombre · 2 batallas … 10 mejor puntaje · 11 primera · 12 última · 13 alias · 14 personaje (JSON)
// · 15 jerarquía · 16 forma de registro · 17 fecha de registro · 18 tiempo jugado (en días: formato horas) · 19 promociones · 20 UID · 21 inventario · 22 corazones (total)

/** Permiso de batalla: solo con sesión de Google (sin sesión se juega igual, pero no se guarda) */
function batallaInicio(d) {
  const cache = CacheService.getScriptCache();
  const email = cache.get('s_' + d.sid) || '';
  if (!email) return { ok: false, error: 'Tu sesión venció. Volvé a entrar con Google.', relogin: true };
  const alias = cache.get('a_' + d.sid) || '';
  if (!alias) return { ok: false, error: 'Elegí tu alias en «Mi perfil» para sumar puntos.', registro: true };
  const dayKey = 'bc_' + email + '_' + fmt(new Date(), 'yyyyMMdd');
  const count = Number(cache.get(dayKey) || 0);
  if (count >= CONFIG.MAX_BATALLAS_POR_DIA && email !== ownerEmail()) return { ok: false, error: 'Llegaste al máximo de batallas guardadas por hoy.' };
  cache.put(dayKey, String(count + 1), 21600);
  const token = Utilities.getUuid();
  cache.put('b_' + token, JSON.stringify({ at: Date.now(), email: email, name: cache.get('n_' + d.sid) || '', alias: alias,
    modo: d.modo === 'amigos' ? 'Con amigos' : 'Solitario' }), 21600);
  return { ok: true, token: token };
}

/** Fin de la batalla: comprueba que sea creíble, calcula los puntos y la anota */
function batallaFin(d) {
  const cache = CacheService.getScriptCache();
  const raw = cache.get('b_' + d.token);
  if (!raw) return { ok: false, error: 'No se pudo guardar la batalla (el permiso venció).' };
  cache.remove('b_' + d.token); // cada permiso sirve para una sola batalla
  const b = JSON.parse(raw);
  const real = (Date.now() - b.at) / 1000; // segundos que pasaron de verdad (incluye las pausas)
  const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  const abandoned = !!d.abandonada;
  if (!abandoned && real < CONFIG.BATALLA_SEGUNDOS - 25) return { ok: false, error: 'La batalla duró menos de lo normal: no se guardó.' };
  const secs = int(d.segundos, Math.min(CONFIG.BATALLA_SEGUNDOS, Math.ceil(real) + 5));
  // topes creíbles: el eliminado vuelve caminando a su bandera antes de poder caer de nuevo. Con la IA en
  // «Difícil» un equipo llega a ~70 bajas en 5 minutos y un buen jugador a ~35 (pruebas del 12/12/2026)
  const teamMax = Math.ceil(secs / 3) + 2;  // 102 en una partida completa
  const ownMax = Math.ceil(secs / 5) + 2;   // 62 en una partida completa
  const red = int(d.rojo, teamMax);
  const blue = int(d.azul, teamMax);
  const own = Math.min(int(d.propias, ownMax), red); // las propias son parte de las del equipo
  const deaths = Math.min(int(d.eliminado, ownMax), blue);
  // corazones del público: solo existen en las partidas «Con amigos» (los mandan los espectadores)
  const hearts = b.modo === 'Con amigos' ? int(d.corazones, CONFIG.MAX_CORAZONES) : 0;
  const result = abandoned ? 'Abandonada' : red > blue ? 'Ganada' : red < blue ? 'Perdida' : 'Empate';
  const P = CONFIG.PUNTOS;
  const minutes = Math.min(P.MAX_MINUTOS, Math.floor(secs / 60) * P.MINUTO); // 10 por minuto jugado, hasta 50
  const points = abandoned ? 0 : Math.max(0, own * P.BAJA + deaths * P.ELIMINADO + (result === 'Ganada' ? P.GANAR : result === 'Empate' ? P.EMPATE : 0) + minutes);
  const now = new Date();
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    getBattlesSheet().appendRow([now, cell(b.email), cell(b.name), result, own, red, blue, deaths, secs, points, b.modo || 'Solitario', cell(b.alias || ''), hearts]);
    const total = addToPlayer(b.email, b.name, result, own, deaths, points, now, secs, hearts);
    return { ok: true, puntos: points, porMinutos: abandoned ? 0 : minutes, resultado: result, corazones: hearts, total: total };
  } finally {
    lock.releaseLock();
  }
}

/** Suma la batalla a la fila de la cuenta en «Jugadores» (la crea la primera vez) */
function addToPlayer(email, name, result, own, deaths, points, now, secs, hearts) {
  const sh = getPlayersSheet();
  const n = COLUMNAS_JUGADORES.length;
  const last = sh.getLastRow();
  const emails = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map((r) => String(r[0]).toLowerCase()) : [];
  const i = emails.indexOf(email);
  const row = i >= 0 ? sh.getRange(i + 2, 1, 1, n).getValues()[0] : newPlayerRow(email, name);
  if (i >= 0) row[18] = playedDays(sh, i + 2);
  const num = (k) => Number(row[k]) || 0;
  const prevBest = num(10), prevBattles = num(2);
  row[1] = cell(name || row[1]);
  row[2] = num(2) + 1;
  row[3] = num(3) + (result === 'Ganada' ? 1 : 0);
  row[4] = num(4) + (result === 'Perdida' ? 1 : 0);
  row[5] = num(5) + (result === 'Empate' ? 1 : 0);
  row[6] = num(6) + (result === 'Abandonada' ? 1 : 0);
  row[7] = num(7) + own;
  row[8] = num(8) + deaths;
  row[9] = num(9) + points;
  row[10] = Math.max(prevBest, points);
  if (!(row[11] instanceof Date)) row[11] = now; // la fila pudo nacer en «Mi perfil», antes de la primera batalla
  row[12] = now;
  row[15] = rankFor(row[9]);
  row[18] = (Number(row[18]) || 0) + (Number(secs) || 0) / 86400;
  row[22] = num(22) + (Number(hearts) || 0);
  if (i >= 0) sh.getRange(i + 2, 1, 1, n).setValues([row]);
  else sh.appendRow(row);
  const before = rankFor(row[9] - points);
  return { batallas: row[2], ganadas: row[3], puntos: row[9], mejor: row[10], record: prevBattles > 0 && points > prevBest,
    jerarquia: row[15], ascenso: row[15] !== before ? row[15] : '', siguiente: nextRank(row[9]), corazones: row[22] };
}

function getBattlesSheet() {
  const sh = headedSheet(CONFIG.HOJA_BATALLAS, COLUMNAS_BATALLAS, { A: 'dd/MM/yyyy HH:mm' });
  // la hoja se creó antes de las columnas «Modo», «Alias» y «Corazones»: se agregan los encabezados (una sola vez)
  const n = COLUMNAS_BATALLAS.length;
  if (sh.getLastColumn() < n || sh.getRange(1, n).getValue() !== COLUMNAS_BATALLAS[n - 1]) {
    sh.getRange(1, 1, 1, n).setValues([COLUMNAS_BATALLAS]).setFontWeight('bold').setBackground('#e8b13a');
  }
  return sh;
}
function getPlayersSheet() {
  const formats = { L: 'dd/MM/yyyy HH:mm', M: 'dd/MM/yyyy HH:mm', R: 'dd/MM/yyyy HH:mm', S: '[h]:mm:ss' };
  const sh = headedSheet(CONFIG.HOJA_JUGADORES, COLUMNAS_JUGADORES, formats);
  // la hoja se creó antes de que existieran las últimas columnas: se agregan los encabezados que falten
  // (una sola vez; a las filas viejas se les calcula la jerarquía)
  const n = COLUMNAS_JUGADORES.length;
  if (sh.getLastColumn() < n || sh.getRange(1, n).getValue() !== COLUMNAS_JUGADORES[n - 1]) {
    sh.getRange(1, 1, 1, n).setValues([COLUMNAS_JUGADORES]).setFontWeight('bold').setBackground('#e8b13a');
    Object.keys(formats).forEach((col) => sh.getRange(col + ':' + col).setNumberFormat(formats[col]));
    const last = sh.getLastRow();
    if (last > 1) {
      const pts = sh.getRange(2, 10, last - 1, 1).getValues();
      sh.getRange(2, 16, last - 1, 1).setValues(pts.map((r) => [rankFor(r[0])]));
    }
  }
  return sh;
}

/* ---------- registro de partidas (en solitario y con amigos) ---------- */
const COLUMNAS_SOLITARIO = ['Fecha', 'ID', 'Jugador', 'Modo', 'Dispositivo', 'Cómo terminó', 'Duración', 'Bajas rojo', 'Bajas azul', 'Bajas propias', 'Veces eliminado', 'Resultado'];
const COLUMNAS_AMIGOS = ['Fecha', 'ID', 'Sala', 'Admin', 'Pública / Privada', 'Modo', 'Jugadores rojo', 'Jugadores azul', 'IA rojo', 'IA azul', 'Celulares', 'Compus', 'Cómo terminó', 'Duración', 'Bajas rojo', 'Bajas azul', 'Ganador'];
// columna «Cómo terminó» (desde 1): 6 en solitario, 13 con amigos
const FINALES = { completa: 'Completa', salio: 'Salió antes', cerro: 'Cerró la página', vacia: 'Se fueron todos' };

/** Empieza una partida: agrega su fila «En juego» y devuelve su ID (para completarla al terminar) */
function partidaInicio(d) {
  const amigos = d.tipo === 'amigos';
  const cache = CacheService.getScriptCache();
  const dayKey = 'pj_' + fmt(new Date(), 'yyyyMMdd');
  const count = Number(cache.get(dayKey) || 0);
  if (count >= CONFIG.MAX_PARTIDAS_POR_DIA) return { ok: false, error: 'Por hoy no se anotan más partidas.' };
  cache.put(dayKey, String(count + 1), 21600);
  const size = Number(d.tamano) === 6 ? 6 : 3;
  const modo = size + ' vs ' + size;
  const int = (v) => Math.max(0, Math.min(size * 2, Math.floor(Number(v) || 0)));
  const id = 'PJ-' + randomCode(7);
  const now = new Date();
  const row = amigos
    ? [now, id, text(d.sala, 30) || 'Sin nombre', text(d.admin, 20), d.privada ? 'Privada' : 'Pública', modo,
       int(d.rojo), int(d.azul), int(d.iaRojo), int(d.iaAzul), int(d.celulares), int(d.compus), 'En juego', '', '', '', '']
    : [now, id, text(d.sid ? cache.get('a_' + d.sid) || cache.get('n_' + d.sid) : '', 40) || 'Sin cuenta', modo, d.celular ? 'Celular' : 'Compu',
       'En juego', '', '', '', '', '', ''];
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    (amigos ? getFriendsSheet() : getSoloSheet()).appendRow(row);
  } finally {
    lock.releaseLock();
  }
  return { ok: true, id: id };
}

/** Termina una partida: completa su fila (una sola vez: solo si sigue «En juego») */
function partidaFin(d) {
  const id = String(d.id || '');
  if (!/^PJ-[A-Z0-9]{7}$/.test(id)) return { ok: false, error: 'Partida desconocida.' };
  const amigos = d.tipo === 'amigos';
  const int = (v) => Math.max(0, Math.min(999, Math.floor(Number(v) || 0)));
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = amigos ? getFriendsSheet() : getSoloSheet();
    const found = sh.getRange('B:B').createTextFinder(id).matchEntireCell(true).findNext();
    if (!found) return { ok: false, error: 'Partida desconocida.' };
    const r = found.getRow();
    const col = amigos ? 13 : 6;
    const [date] = sh.getRange(r, 1).getValues()[0];
    if (sh.getRange(r, col).getValue() !== 'En juego') return { ok: false, error: 'La partida ya estaba anotada.' };
    // la duración nunca supera el tiempo que pasó de verdad desde que empezó
    const real = date instanceof Date ? Math.round((Date.now() - date.getTime()) / 1000) : 0;
    const secs = Math.min(real + 5, int(d.segundos) || real, 3600);
    const fin = FINALES[d.fin] || FINALES.cerro;
    const red = int(d.rojo), blue = int(d.azul);
    const done = fin === FINALES.completa;
    if (amigos) {
      const winner = !done ? '—' : red > blue ? 'Rojo' : red < blue ? 'Azul' : 'Empate';
      sh.getRange(r, col, 1, 5).setValues([[fin, secs / 86400, red, blue, winner]]);
    } else {
      const result = !done ? '—' : red > blue ? 'Ganó' : red < blue ? 'Perdió' : 'Empate'; // el jugador va en el rojo
      sh.getRange(r, col, 1, 7).setValues([[fin, secs / 86400, red, blue, int(d.propias), int(d.eliminado), result]]);
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** Revisión diaria: las que siguen «En juego» después de 3 horas pasan a «Sin terminar» */
function cerrarPartidasViejas() {
  const limit = Date.now() - 3 * 3600000;
  [[getSoloSheet(), 6], [getFriendsSheet(), 13]].forEach(([sh, col]) => {
    const last = sh.getLastRow();
    if (last < 2) return;
    const from = Math.max(2, last - 2000); // alcanza con las últimas (las viejas ya se revisaron)
    const dates = sh.getRange(from, 1, last - from + 1, 1).getValues();
    const states = sh.getRange(from, col, last - from + 1, 1).getValues();
    states.forEach((st, i) => {
      if (st[0] === 'En juego' && dates[i][0] instanceof Date && dates[i][0].getTime() < limit) sh.getRange(from + i, col).setValue('Sin terminar');
    });
  });
}

function getSoloSheet() {
  return headedSheet(CONFIG.HOJA_SOLITARIO, COLUMNAS_SOLITARIO, { A: 'dd/MM/yyyy HH:mm', G: '[m]:ss' });
}
function getFriendsSheet() {
  return headedSheet(CONFIG.HOJA_AMIGOS, COLUMNAS_AMIGOS, { A: 'dd/MM/yyyy HH:mm', N: '[m]:ss' });
}

/** Hoja «Resumen de partidas»: fórmulas que cuentan las filas de las otras dos (se arma una sola vez) */
function getSummarySheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CONFIG.HOJA_RESUMEN);
  if (sh) return sh;
  getSoloSheet();
  getFriendsSheet();
  sh = ss.insertSheet(CONFIG.HOJA_RESUMEN);
  const S = "'" + CONFIG.HOJA_SOLITARIO + "'!", A = "'" + CONFIG.HOJA_AMIGOS + "'!";
  const both = (f) => [f(S + 'A:A'), f(A + 'A:A')];
  const gold = (range) => range.setFontWeight('bold').setBackground('#e8b13a');
  sh.getRange('A1').setValue('Resumen de partidas').setFontWeight('bold').setFontSize(14);
  sh.getRange('A2').setValue('Se actualiza solo. «Completas» = jugadas hasta el final del reloj.').setFontColor('#777777');
  gold(sh.getRange('A4:D4').setValues([['', 'En solitario', 'Con amigos', 'Total']]));
  const rows = [
    ['Hoy', ...both((c) => '=COUNTIFS(' + c + ',">="&TODAY())')],
    ['Últimos 7 días', ...both((c) => '=COUNTIFS(' + c + ',">="&TODAY()-6)')],
    ['Este mes', ...both((c) => '=COUNTIFS(' + c + ',">="&EOMONTH(TODAY(),-1)+1)')],
    ['Desde el principio', ...both((c) => '=MAX(0,COUNTA(' + c + ')-1)')],
    ['Completas (desde el principio)', '=COUNTIF(' + S + 'F:F,"Completa")', '=COUNTIF(' + A + 'M:M,"Completa")'],
  ];
  rows.forEach((r, i) => {
    sh.getRange(5 + i, 1, 1, 3).setValues([r]);
    sh.getRange(5 + i, 4).setFormula('=B' + (5 + i) + '+C' + (5 + i));
  });
  sh.getRange('A5:A9').setFontWeight('bold');
  // por día (últimos 30) y por mes (últimos 12)
  gold(sh.getRange('A11:C11').setValues([['Día', 'En solitario', 'Con amigos']]));
  gold(sh.getRange('E11:G11').setValues([['Mes', 'En solitario', 'Con amigos']]));
  const days = [], months = [];
  for (let i = 0; i < 30; i++) {
    const r = 12 + i;
    days.push(['=TODAY()-' + i, ...both((c) => '=COUNTIFS(' + c + ',">="&A' + r + ',' + c + ',"<"&A' + r + '+1)')]);
    if (i < 12) months.push(['=EDATE(EOMONTH(TODAY(),-1)+1,-' + i + ')', ...both((c) => '=COUNTIFS(' + c + ',">="&E' + r + ',' + c + ',"<"&EDATE(E' + r + ',1))')]);
  }
  sh.getRange(12, 1, 30, 3).setFormulas(days);
  sh.getRange(12, 5, 12, 3).setFormulas(months);
  sh.getRange('A12:A41').setNumberFormat('ddd dd/MM');
  sh.getRange('E12:E23').setNumberFormat('mmmm yyyy');
  sh.setColumnWidth(1, 210);
  sh.setColumnWidths(2, 3, 110);
  sh.setColumnWidth(5, 130);
  sh.setColumnWidths(6, 2, 110);
  sh.setFrozenRows(0);
  const chart = sh.newChart()
    .setChartType(Charts.ChartType.COLUMN)
    .addRange(sh.getRange('A11:C41'))
    .setNumHeaders(1)
    .setPosition(4, 9, 0, 0)
    .setOption('title', 'Partidas por día (últimos 30)')
    .setOption('isStacked', true)
    .setOption('hAxis.direction', -1) // de izquierda a derecha: del más viejo a hoy
    .setOption('colors', ['#e8b13a', '#2e7d32'])
    .setOption('width', 720)
    .setOption('height', 360)
    .build();
  sh.insertChart(chart);
  return sh;
}

/** Texto del visitante: sin espacios de más, recortado y sin fórmulas */
function text(v, max) {
  return cell(String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max));
}

/** Ejecutalo una vez a mano (botón ▶) para crear las hojas del registro de partidas y su resumen. */
function prepararRegistroPartidas() {
  getSoloSheet();
  getFriendsSheet();
  getSummarySheet();
  Logger.log('Listo: hojas «' + CONFIG.HOJA_SOLITARIO + '», «' + CONFIG.HOJA_AMIGOS + '» y «' + CONFIG.HOJA_RESUMEN + '».');
}

/* ---------- Mi perfil: apodo y soldado 3D ---------- */
/** Fila de la cuenta en «Jugadores» (índice desde 0 entre los datos, o -1) y sus valores */
function playerRow(sh, email) {
  const n = COLUMNAS_JUGADORES.length;
  const last = sh.getLastRow();
  const emails = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map((r) => String(r[0]).toLowerCase()) : [];
  const i = emails.indexOf(email);
  const row = i >= 0 ? sh.getRange(i + 2, 1, 1, n).getValues()[0] : null;
  if (row) row[18] = playedDays(sh, i + 2);
  return { i: i, row: row };
}

/** «Tiempo jugado» en días. La celda tiene formato de duración y getValues la devuelve como fecha
 *  (el 0 llega como «30/12/1899»): se lee lo que muestra la celda, «h:mm:ss». */
function playedDays(sh, r) {
  const m = String(sh.getRange(r, 19).getDisplayValue()).match(/^(\d+):(\d{2}):(\d{2})$/);
  return m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) / 86400 : 0;
}

/** Lo que muestra «Mi perfil»: nombre, alias, soldado, jerarquía y totales */
function perfil(d) {
  const cache = CacheService.getScriptCache();
  const email = cache.get('s_' + d.sid) || '';
  if (!email) return { ok: false, error: 'Tu sesión venció. Volvé a entrar.', relogin: true };
  const r = playerRow(getPlayersSheet(), email).row;
  const num = (k) => (r ? Number(r[k]) || 0 : 0);
  let avatar = null;
  try { avatar = r && r[14] ? JSON.parse(String(r[14])) : null; } catch (e) { avatar = null; }
  return {
    ok: true,
    email: email,
    name: cache.get('n_' + d.sid) || (r ? String(r[1]) : ''),
    apodo: r ? String(r[13] || '') : '',
    avatar: avatar,
    registrado: !!(r && r[17]), // completó el registro (eligió su alias y aceptó la política de privacidad)
    jerarquia: rankFor(num(9)),
    totales: { batallas: num(2), ganadas: num(3), perdidas: num(4), empates: num(5), bajas: num(7), eliminado: num(8), puntos: num(9), mejor: num(10),
      segundos: Math.round(num(18) * 86400), corazones: num(22) },
    siguiente: nextRank(num(9)),
    partidas: d.partidas ? lastBattles(email, 20) : undefined,
  };
}

/** Las últimas batallas de una cuenta, de la más nueva a la más vieja («Mis partidas») */
function lastBattles(email, max) {
  const sh = getBattlesSheet();
  const last = sh.getLastRow();
  if (last < 2) return [];
  const emails = sh.getRange(2, 2, last - 1, 1).getValues();
  const rows = [];
  for (let i = emails.length - 1; i >= 0 && rows.length < max; i--) {
    if (String(emails[i][0]).toLowerCase() === email) rows.push(i + 2);
  }
  return rows.map((r) => {
    const v = sh.getRange(r, 1, 1, COLUMNAS_BATALLAS.length).getValues()[0];
    return { fecha: v[0] instanceof Date ? v[0].getTime() : 0, modo: String(v[10] || 'Solitario'), resultado: String(v[3]),
      bajas: Number(v[4]) || 0, eliminado: Number(v[7]) || 0, segundos: Number(v[8]) || 0, puntos: Number(v[9]) || 0, corazones: Number(v[12]) || 0 };
  });
}

/** Ranking del juego: vista 'mes' (este mes, sale de «Batallas») o 'historico' (de «Jugadores»).
 *  Solo jugadores registrados (con alias). Orden: puntos, después ganadas, después tiempo jugado.
 *  Nunca sale el correo. Queda guardado unos minutos para no leer la planilla en cada visita. */
function ranking(d) {
  const vista = d.vista === 'historico' ? 'historico' : 'mes';
  const mes = fmt(new Date(), 'yyyyMM');
  const cache = CacheService.getScriptCache();
  const key = 'rk_' + vista + '_' + mes;
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const players = getPlayersSheet();
  const last = players.getLastRow();
  const n = COLUMNAS_JUGADORES.length;
  const rows = last > 1 ? players.getRange(2, 1, last - 1, n).getValues() : [];
  const times = last > 1 ? players.getRange(2, 19, last - 1, 1).getDisplayValues() : [];
  const bySecs = (t) => { const m = String(t).match(/^(\d+):(\d{2}):(\d{2})$/); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0; };
  const people = {}; // e-mail → jugador registrado
  rows.forEach((r, i) => {
    if (!(r[17] instanceof Date) || !String(r[13] || '').trim()) return;
    let avatar = null;
    try { avatar = r[14] ? JSON.parse(String(r[14])) : null; } catch (e) { avatar = null; }
    people[String(r[0]).toLowerCase()] = { alias: String(r[13]).replace(/^'/, ''), jerarquia: rankFor(r[9]), avatar: avatar,
      puntos: Number(r[9]) || 0, ganadas: Number(r[3]) || 0, batallas: Number(r[2]) || 0, segundos: bySecs(times[i][0]), corazones: Number(r[22]) || 0 };
  });
  let list;
  if (vista === 'historico') {
    list = Object.keys(people).map((e) => people[e]).filter((p) => p.batallas > 0);
  } else {
    const sh = getBattlesSheet();
    const lb = sh.getLastRow();
    const data = lb > 1 ? sh.getRange(2, 1, lb - 1, COLUMNAS_BATALLAS.length).getValues() : [];
    const sum = {};
    data.forEach((r) => {
      if (!(r[0] instanceof Date) || fmt(r[0], 'yyyyMM') !== mes) return;
      const e = String(r[1]).toLowerCase();
      if (!people[e]) return;
      const s = sum[e] || (sum[e] = { alias: people[e].alias, jerarquia: people[e].jerarquia, avatar: people[e].avatar, puntos: 0, ganadas: 0, batallas: 0, segundos: 0, corazones: 0 });
      s.puntos += Number(r[9]) || 0;
      s.ganadas += r[3] === 'Ganada' ? 1 : 0;
      s.batallas += 1;
      s.segundos += Number(r[8]) || 0;
      s.corazones += Number(r[12]) || 0;
    });
    list = Object.keys(sum).map((e) => sum[e]);
  }
  list.sort((a, b) => b.puntos - a.puntos || b.ganadas - a.ganadas || b.segundos - a.segundos || a.alias.localeCompare(b.alias));
  // puesto compartido si empatan en todo
  let pos = 0;
  list.forEach((p, i) => {
    const prev = list[i - 1];
    if (!prev || prev.puntos !== p.puntos || prev.ganadas !== p.ganadas || prev.segundos !== p.segundos) pos = i + 1;
    p.pos = pos;
  });
  // «Los más queridos por el público»: los que más corazones recibieron de los espectadores
  const queridos = list.filter((p) => p.corazones > 0)
    .sort((a, b) => b.corazones - a.corazones || b.puntos - a.puntos || a.alias.localeCompare(b.alias))
    .slice(0, CONFIG.QUERIDOS_FILAS)
    .map((p) => ({ alias: p.alias, jerarquia: p.jerarquia, corazones: p.corazones }));
  const res = { ok: true, vista: vista, mes: mes, total: list.length, filas: list.slice(0, CONFIG.RANKING_FILAS),
    queridos: queridos, puestos: {}, actualizado: Date.now() };
  // puesto de cada alias (para «Tu puesto» aunque no esté entre los primeros)
  list.forEach((p) => { res.puestos[aliasKey(p.alias)] = [p.pos, p.puntos]; });
  let txt = JSON.stringify(res);
  if (txt.length > 95000) { res.puestos = {}; txt = JSON.stringify(res); }
  try { cache.put(key, txt, CONFIG.RANKING_CACHE); } catch (e) { /* muy grande para la caché: se calcula cada vez */ }
  return res;
}

/** Guarda el alias, el soldado y (al completar el registro) si acepta promociones.
 *  El alias tiene que estar reservado a su nombre en Firebase. Nada de fórmulas ni textos largos. */
function perfilGuardar(d) {
  const cache = CacheService.getScriptCache();
  const email = cache.get('s_' + d.sid) || '';
  if (!email) return { ok: false, error: 'Tu sesión venció. Volvé a entrar.', relogin: true };
  const dayKey = 'pg_' + email + '_' + fmt(new Date(), 'yyyyMMdd');
  const count = Number(cache.get(dayKey) || 0);
  if (count >= 100) return { ok: false, error: 'Guardaste muchas veces hoy. Probá mañana.' };
  cache.put(dayKey, String(count + 1), 21600);
  const apodo = String(d.apodo || '').trim().slice(0, 16);
  const hasAvatar = d.avatar && typeof d.avatar === 'object';
  const avatar = {};
  if (hasAvatar) {
    Object.keys(d.avatar).slice(0, 16).forEach((k) => {
      if (/^[a-z]{1,12}$/.test(k) && /^[a-z0-9-]{1,16}$/.test(String(d.avatar[k]))) avatar[k] = String(d.avatar[k]);
    });
  }
  const name = cache.get('n_' + d.sid) || '';
  const uid = cache.get('u_' + d.sid) || '';
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = getPlayersSheet();
    const p = playerRow(sh, email);
    const prev = p.row ? String(p.row[13] || '') : '';
    // alias nuevo (o distinto): válido y reservado a su nombre en Firebase
    if (aliasKey(apodo) !== aliasKey(prev) || d.registro) {
      if (!aliasOk(apodo)) return { ok: false, error: 'Elegí un alias de 3 a 16 letras o números (sin espacios ni palabras ofensivas).' };
      if (!uid) return { ok: false, error: 'Tu sesión venció. Volvé a entrar.', relogin: true };
      if (aliasOwner(aliasKey(apodo)) !== uid) return { ok: false, error: 'Ese alias ya lo tiene otro jugador.' };
    }
    const row = p.row || newPlayerRow(email, name);
    row[13] = cell(apodo);
    if (hasAvatar) row[14] = JSON.stringify(avatar);
    if (name && !row[1]) row[1] = cell(name);
    if (uid) row[20] = uid;
    if (d.registro) {
      if (!(row[17] instanceof Date)) row[17] = new Date();
      row[19] = d.promos === true ? 'Sí' : 'No';
    }
    const n = COLUMNAS_JUGADORES.length;
    while (row.length < n) row.push('');
    if (p.i >= 0) sh.getRange(p.i + 2, 1, 1, n).setValues([row.slice(0, n)]);
    else sh.appendRow(row.slice(0, n));
    if (row[17] instanceof Date) cache.put('a_' + d.sid, apodo, 21600);
    let saved = null;
    try { saved = row[14] ? JSON.parse(String(row[14])) : null; } catch (e) { saved = null; }
    return { ok: true, apodo: apodo, avatar: saved, registrado: row[17] instanceof Date };
  } finally {
    lock.releaseLock();
  }
}
/** Hoja con encabezado en negrita y dorado (la crea si no existe) */
function headedSheet(name, columns, formats) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(columns);
    sh.getRange(1, 1, 1, columns.length).setFontWeight('bold').setBackground('#e8b13a');
    sh.setFrozenRows(1);
    Object.keys(formats).forEach((col) => sh.getRange(col + ':' + col).setNumberFormat(formats[col]));
  }
  return sh;
}

/* ---------- utilidades ---------- */
/** Fecha del último voucher (no de prueba) de los últimos ESPERA_DIAS que cumpla la condición */
function lastWin(rows, match) {
  const since = Date.now() - CONFIG.ESPERA_DIAS * 86400000;
  let last = null;
  rows.forEach((r) => {
    if (r[8] === 'PRUEBA' || !(r[0] instanceof Date) || r[0].getTime() < since || !match(r)) return;
    if (!last || r[0] > last) last = r[0];
  });
  return last;
}
function nextPlay(lastDate) {
  return new Date(lastDate.getTime() + CONFIG.ESPERA_DIAS * 86400000);
}

function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CONFIG.HOJA);
  if (!sh) sh = ss.insertSheet(CONFIG.HOJA);
  if (sh.getLastRow() === 0) {
    sh.appendRow(COLUMNAS);
    sh.getRange(1, 1, 1, COLUMNAS.length).setFontWeight('bold').setBackground('#e8b13a');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
    sh.getRange('E:E').setNumberFormat('dd/MM/yyyy');
    sh.getRange('J:J').setNumberFormat('dd/MM/yyyy HH:mm:ss');
    const estados = SpreadsheetApp.newDataValidation().requireValueInList(['Pendiente', 'Canjeado', 'Vencido', 'PRUEBA'], true).build();
    sh.getRange('I2:I').setDataValidation(estados);
  }
  return sh;
}

function randomCode(n) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I para que no se confundan
  let s = '';
  for (let i = 0; i < n; i++) s += abc.charAt(Math.floor(Math.random() * abc.length));
  return s;
}

/** Texto escrito por el visitante → celda de texto (un «=» al principio no se ejecuta como fórmula) */
function cell(v) {
  const s = String(v == null ? '' : v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function ownerEmail() {
  return String(CONFIG.AVISAR_A || Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
}

function fmt(d, pattern) {
  return Utilities.formatDate(d, CONFIG.ZONA, pattern);
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Pasa a «Vencido» los vouchers «Pendiente» cuya fecha de «Vence» ya pasó (no toca Canjeado ni PRUEBA). */
function marcarVencidos() {
  const sh = getSheet();
  const last = sh.getLastRow();
  if (last < 2) return;
  const rango = sh.getRange(2, 5, last - 1, 5); // columnas E (Vence) a I (Estado)
  const filas = rango.getValues();
  const ahora = new Date();
  let cambios = 0;
  filas.forEach((r, i) => {
    if (r[4] === 'Pendiente' && r[0] instanceof Date && r[0] < ahora) {
      sh.getRange(i + 2, 9).setValue('Vencido');
      cambios++;
    }
  });
  Logger.log('Vouchers marcados como vencidos: ' + cambios);
  limpiarPartidas(); // la revisión diaria también borra las partidas viejas
  try { cerrarPartidasViejas(); } catch (err) { Logger.log(err.message); } // y cierra las del registro que nadie terminó
  try { actualizarProductos(); } catch (err) { Logger.log(err.message); } // y copia los precios de la tienda
}

/** Ejecutalo una vez a mano (botón ▶): revisa los vencimientos todos los días a la madrugada. */
function activarRevisionDiaria() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'marcarVencidos')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('marcarVencidos').timeBased().everyDays(1).atHour(3).inTimezone(CONFIG.ZONA).create();
  marcarVencidos();
  Logger.log('Listo: se revisa todos los días a las 3 de la mañana.');
}

/** Ejecutalo una vez a mano (botón ▶) para crear la hoja y autorizar el envío de e-mails. */
function prepararHoja() {
  getSheet();
  getRegretSheet();
  getPlaysSheet();
  getOrdersSheet();
  getBattlesSheet();
  getPlayersSheet();
  getSummarySheet(); // y las del registro de partidas
  try { actualizarProductos(); } catch (err) { getProductsSheet(); Logger.log(err.message); }
  if (CONFIG.GOOGLE_CLIENT_ID) UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=x', { muteHttpExceptions: true }); // pide el permiso para consultar a Google
  Logger.log('Hoja lista. Avisos a: ' + (CONFIG.AVISAR_A || Session.getEffectiveUser().getEmail()));
}
