/* Punto de entrada: carga contenido, arranca la escena 3D, enrutado por hash y administración.
   Cada sección es un lugar del escenario: la cámara viaja hasta allí y luego aparece la página
   (con fondo transparente) sobre el entorno 3D. */
import { store, loadContent, checkSession, subscribe } from './store.js';
import { el, icon, toast } from './ui.js';
import { renderSection, renderTabs } from './sections.js';
import { initAdmin, openLogin, renderBar } from './admin.js';
import { isMuted, setMuted, startMusic, endMusic } from './audio.js';
import { mediaUrl } from './media.js';
import { openLinkWidget } from './widgets.js';
import { updatePriceData } from './seo.js';
import { initWalk } from './walk.js';
import { initAnalytics, trackPage, trackEvent } from './analytics.js';
import { initTeam } from './team.js';
import { initLobby } from './lobby.js';
import { floatMessage } from './screen-splats.js';
import { isPageOnly, renderHomeLegal } from './legal.js';
import { getProfile } from './cuenta.js';

const $ = (s) => document.querySelector(s);
const home = $('#home');
const panel = $('#panel');
const hint = $('#hint');
const welcome = $('#welcome');
const loader = $('#loader');
let scene = null;
let walkMode = null; // recorrido a pie: lo activa el juego en equipo
let shots = 0, soldierHits = 0, reportedShots = 0, reportedHits = 0; // disparos de esta visita (Analytics)
let navToken = 0; // invalida navegaciones anteriores si el usuario cambia de destino a mitad de viaje
let shownKey = null; // sección cuya página está visible
let navOrigin = null; // cómo se llegó a la sección (para Analytics): disparo, enlace o entrada directa
let cameraAway = false; // la cámara está en la estación de una sección (no en la portada)

const DEFAULT_LOGO = 'img/logo-vikingo.webp';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function applySite() {
  initAnalytics(store.content.site.gaId); // Google Analytics (ID en Ajustes del sitio)
  updatePriceData(store.content); // precios de las tarjetas → datos para Google
  const { site, order, sections } = store.content;
  hint.textContent = site.hint || '';
  hint.hidden = !site.hint;
  $('meta[name=description]').content = site.description || '';
  const logo = mediaUrl(site.logo);
  $('#fallback-logo').src = logo;
  $('#fallback-logo').alt = site.name;
  // icono de pestaña: los favicons optimizados del logo oficial, o el logo si se cambia desde la web
  if (site.logo !== DEFAULT_LOGO) $('link[rel=icon]').href = logo;
  if ($('#loader img')) $('#loader img').src = logo;
  $('#fallback-links').replaceChildren(...order.map((k) => el('li', {}, el('a', { href: `/${k}/` }, sections[k].label))));
  if (!shownKey) document.title = site.seoTitle || site.name;
  renderWelcome(site);
  renderHomeLegal(); // privacidad, arrepentimiento, reclamos y Data Fiscal en la portada
}

/** Recuadro de bienvenida (texto para buscadores). «RESERVAS» enlaza a la sección. */
function renderWelcome(site) {
  if (site.welcomeTitle) $('#welcome-title').textContent = site.welcomeTitle;
  if (site.welcomeText != null) {
    const paras = String(site.welcomeText).split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
    $('#welcome-text').replaceChildren(...paras.map((t) => {
      const p = el('p');
      t.split(/(RESERVAS)/).forEach((part) => p.append(part === 'RESERVAS' ? el('a', { href: '/reservas/' }, part) : part));
      return p;
    }));
  }
  welcome.hidden = !site.welcomeTitle && !site.welcomeText && site.welcomeText != null;
}
let welcomeGone = false;
function dismissWelcome() {
  if (welcomeGone) return;
  welcomeGone = true;
  welcome.classList.add('gone');
  setTimeout(() => (welcome.style.display = 'none'), 2800); // tras el fundido lento (2,6 s en el CSS)
}

/* ---------- Enrutado ---------- */
/** Sección según la dirección: /juegos/ (actual) o #/juegos (enlaces antiguos) */
function keyFromUrl() {
  const h = (location.hash.match(/^#\/([\w-]*)/) || [])[1];
  if (h !== undefined) return h || null;
  return location.pathname.replace(/^\/+|\/+$/g, '') || null;
}
const urlFor = (key) => (key ? `/${key}/` : '/');

/** Navegar sin recargar: actualiza la barra del navegador y viaja con la cámara.
 *  frag: una parte de la sección («#juego» abre la pestaña «En el juego» del Ranking) */
function navigate(key, frag = '') {
  const target = urlFor(key) + frag;
  if (location.pathname + location.hash !== target) history.pushState(null, '', target);
  route();
}
/** «#juego» y parecidos (no los enlaces antiguos «#/seccion») se conservan en la dirección */
const keptFrag = () => (/^#[\w-]+$/.test(location.hash) ? location.hash : '');

function route() {
  const key = keyFromUrl();
  if (key === 'admin') {
    history.replaceState(null, '', '/');
    goHome();
    openLogin();
    return;
  }
  const valid = key && store.content.sections[key];
  // enlaces antiguos (#/juegos) o direcciones desconocidas → dirección limpia
  const clean = urlFor(valid ? key : null) + (valid ? keptFrag() : '');
  if (location.pathname + location.hash !== clean) history.replaceState(null, '', clean);
  if (valid) goToSection(key);
  else goHome();
}

async function hidePanel() {
  if (panel.hidden) return;
  panel.classList.remove('enter');
  panel.classList.add('leaving');
  await wait(260);
  panel.hidden = true;
  panel.classList.remove('leaving');
}

function showPanel(key) {
  renderSection(key);
  panel.hidden = false;
  panel.classList.remove('enter');
  void panel.offsetWidth;
  panel.classList.add('enter');
  shownKey = key;
  const sec = store.content.sections[key];
  const shortTitle = `${sec.label} · ${store.content.site.name}`;
  // el título para buscadores de la sección (Google lee la página ya cargada); en Analytics se sigue usando el corto
  document.title = sec.seoTitle || shortTitle;
  trackPage('/' + key, shortTitle);
  trackEvent('abrir_seccion', { seccion: key, origen: navOrigin || 'navegador' });
  navOrigin = null;
  panel.focus({ preventScroll: true });
}

async function goToSection(key) {
  dismissWelcome();
  if (shownKey === key && !panel.hidden) return;
  const my = ++navToken;
  document.body.classList.add('in-section');
  home.inert = true;
  if (scene) {
    shownKey = null;
    await hidePanel();
    if (my !== navToken) return;
    // páginas sin cartel (privacidad, bases…): se abren donde esté la cámara
    if (!isPageOnly(key)) {
      cameraAway = true;
      const arrived = await scene.goTo(key);
      if (!arrived || my !== navToken) return;
    }
  }
  showPanel(key);
}

async function goHome() {
  const my = ++navToken;
  const wasInSection = document.body.classList.contains('in-section');
  shownKey = null;
  document.title = store.content.site.seoTitle || store.content.site.name;
  await hidePanel();
  if (my !== navToken) return;
  if (scene && wasInSection && cameraAway) {
    const arrived = await scene.goHome();
    if (!arrived || my !== navToken) return;
    cameraAway = false;
  }
  document.body.classList.remove('in-section');
  home.inert = false;
  if (!scene && loader.isConnected) loader.classList.remove('done'); // entró directo a una sección y el campo todavía carga
  if (wasInSection) trackPage('/', document.title);
}

/* ---------- Sonido ---------- */
function setupSound() {
  const b = $('#btn-sound');
  const draw = () => {
    b.replaceChildren(icon(isMuted() ? 'mute' : 'sound', 20));
    b.setAttribute('aria-pressed', String(!isMuted()));
  };
  b.addEventListener('click', () => { setMuted(!isMuted()); draw(); });
  draw();
}

/* ---------- Arranque ---------- */
async function start() {
  // la escena 3D (y Three.js) se descarga mientras se carga el contenido
  const sceneModule = import('./scene.js');
  sceneModule.catch(() => {});
  try {
    await loadContent();
  } catch (e) {
    loader.querySelector('span').textContent = 'No se pudo cargar el contenido. Recarga la página.';
    console.error(e);
    return;
  }
  // sesión antes de pintar: en la web publicada el administrador carga la última versión del repositorio
  await checkSession();
  applySite();
  setupSound();
  panel.tabIndex = -1;

  initAdmin({
    onAuth: (on) => {
      if (!on) store.editing = false;
      if (shownKey) renderSection(shownKey, { keepScroll: true });
    },
    onEditing: (on) => {
      if (shownKey) renderSection(shownKey, { keepScroll: true });
      else if (on) toast('Dispara a un cartel (o usa las pestañas) para editar esa sección. Logo y carteles: «Ajustes del sitio».', 'ok', 5000);
    },
  });

  subscribe((type) => {
    if (type === 'dirty' || type === 'auth') renderBar();
    if (type === 'content' || type === 'labels') {
      applySite();
      scene && scene.refresh(store.content);
      if (shownKey) {
        if (type === 'content') renderSection(shownKey, { keepScroll: true });
        else renderTabs(shownKey);
      }
    }
  });

  // Escape vuelve al campo (si no hay un modal abierto ni se está escribiendo)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !document.body.classList.contains('in-section')) return;
    if (document.querySelector('.modal-backdrop, .lightbox')) return;
    if (e.target.closest && e.target.closest('[contenteditable="true"], .ql-editor, input, textarea, select')) return;
    navigate(null);
  });

  // enlaces internos (/juegos/, #/juegos, /) sin recargar la página
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target === '_blank' || a.closest('.ql-editor')) return;
    const href = a.getAttribute('href');
    if (href === '#') { e.preventDefault(); return; }
    const m = href.match(/^\/?#\/([\w-]*)$/) || href.match(/^\/([\w-]*)\/?(#[\w-]+)?$/);
    if (!m) return;
    const key = m[1] || null;
    if (key && !store.content.sections[key] && key !== 'admin') return; // otra página real del sitio
    e.preventDefault();
    navOrigin = 'enlace';
    navigate(key, (key && m[2]) || '');
  });

  // Entrada directa a una sección (/ranking/, /reservas/… desde Google, un enlace o escribiendo la dirección):
  // la sección se muestra ya, sin esperar el campo 3D, que termina de cargar detrás y después se coloca en su estación
  const initialKey = keyFromUrl();
  const directEntry = !!(initialKey && store.content.sections[initialKey]);
  if (directEntry) {
    history.replaceState(null, '', urlFor(initialKey) + keptFrag());
    document.body.classList.add('in-section');
    home.inert = true;
    navOrigin = 'entrada_directa';
    showPanel(initialKey);
    loader.classList.add('done');
  }

  // Escena 3D
  try {
    scene = await sceneModule.then((m) =>
      m.createScene({
        canvas: $('#scene'),
        crosshair: $('#crosshair'),
        content: store.content,
        onSectionHit: (key) => {
          navOrigin = 'disparo';
          navigate(key);
        },
        onLinkHit: (kind) => {
          trackEvent('click_' + kind, { origen: 'escenario_3d' }); // mapa, whatsapp, instagram…
          openLinkWidget(kind);
        },
        onShot: () => shots++,
        onRunnerHit: () => {
          soldierHits++;
          trackEvent('impacto_soldado');
          floatMessage('¡Baja!');
        },
        onFirstShot: () => {
          trackEvent('primer_disparo');
          dismissWelcome();
          setTimeout(() => hint.classList.add('gone'), 400);
        },
      })
    );
    home.classList.add('has-scene');
    // el arma, la tolva y los guantes con los colores del perfil del jugador (Mi perfil), y al día si los cambia
    const dressGun = () => {
      const p = getProfile();
      scene.setAvatar(p && p.avatar);
    };
    dressGun();
    window.addEventListener('vp-perfil', dressGun);
    walkMode = initWalk({ scene, home, button: $('#btn-walk'), onStart: dismissWelcome }); // recorrer el campo a pie (solo durante el juego en equipo)
  } catch (e) {
    console.error('Escena 3D no disponible:', e);
    home.classList.add('no-webgl');
  }

  if (directEntry) {
    // con el campo ya listo, la cámara a la estación de la sección abierta (sin viaje), si sigue en una
    if (scene && shownKey && !panel.hidden && !isPageOnly(shownKey)) {
      cameraAway = true;
      await scene.goTo(shownKey, { instant: true });
    }
  } else {
    route();
  }
  window.addEventListener('popstate', route); // atrás / adelante del navegador
  window.addEventListener('hashchange', route); // enlaces antiguos escritos a mano
  if (!shownKey) trackPage('/', document.title); // visita a la portada

  // juego «Jugar en equipo» (6 contra 6 o 3 contra 3); reemplaza al botón del voucher (voucher.js queda sin usar)
  const teamGame = initTeam({
    getScene: () => scene,
    navigate,
    onStart: () => {
      dismissWelcome();
      hint.classList.add('gone');
      walkMode?.setExitHandler(() => teamGame.requestExit()); // «Salir» y Esc preguntan si querés dejar el juego
      walkMode?.begin(); // durante la partida se camina por el campo
      startMusic(); // y suena el tema de Vikingo (no antes: la página abre en silencio)
    },
    onEnd: () => { walkMode?.setExitHandler(null); walkMode?.end(); endMusic(); }, // termina el recorrido y la música
    onResume: () => walkMode?.relock(), // seguir jugando después del cartel de salir
  });

  // «Jugar online» (en línea): el botón para todos; un link de invitación (?sala=…) abre la sala
  initLobby({
    startGame: (session, room, done) => import('./netgame.js').then((m) => m.startNetGame({ session, room, done, getScene: () => scene, walkMode, startMusic, endMusic, dismissWelcome }))
      .catch((e) => { console.warn('Partida en línea no disponible', e); done(); }),
    // mirar una partida pública sin jugar (si no se puede, el error se muestra en el vestíbulo)
    spectate: (roomId, done) => import('./netgame.js').then((m) => m.startSpectate({ roomId, done, getScene: () => scene, dismissWelcome, startMusic, endMusic })),
  });

  // resumen de disparos de la visita: un solo evento al salir o cambiar de pestaña (no uno por disparo)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden' || shots === reportedShots) return;
    trackEvent('resumen_disparos', { disparos: shots - reportedShots, aciertos_soldado: soldierHits - reportedHits, transport_type: 'beacon' });
    reportedShots = shots;
    reportedHits = soldierHits;
  });

  loader.classList.add('done');
  setTimeout(() => loader.remove(), 700);
  prefetchPhotos();
}

/* En PC, con la escena ya andando, las fotos de las secciones se bajan de a una en segundo plano
   (sin competir con el juego): al abrir Reservas, Tienda… ya están en la caché del navegador.
   No se hace en celulares, con «ahorro de datos» ni con conexiones lentas. */
function prefetchPhotos() {
  const conn = navigator.connection;
  if (matchMedia('(pointer: coarse)').matches || conn?.saveData || /(^|slow-)2g|3g/.test(conn?.effectiveType || '')) return;
  const urls = [...new Set(JSON.stringify(store.content).match(/uploads\/[^"\\]+\.(?:webp|jpe?g|png|gif|jfif)/gi) || [])];
  let i = 0;
  const next = () => {
    if (i >= urls.length || document.visibilityState === 'hidden') return;
    const img = new Image();
    img.decoding = 'async';
    img.onload = img.onerror = () => setTimeout(next, 300);
    img.src = mediaUrl(urls[i++]);
  };
  const go = () => ('requestIdleCallback' in window ? requestIdleCallback(next, { timeout: 5000 }) : next());
  setTimeout(go, 3000);
}

start();
