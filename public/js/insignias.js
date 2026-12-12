/* ==========================================================================
   Insignias de las jerarquías del juego (como las del Ejército Argentino)
   --------------------------------------------------------------------------
   Dibujadas en SVG (sin archivos aparte): la tropa lleva un parche vertical
   con galones en V; los cabos y sargentos, una hombrera con galones o barras;
   los suboficiales, la hombrera con la barra ancha o el «8».
   ========================================================================== */

const OL = '#4d5224'; // verde oliva
const ED = '#1b1d0a'; // borde
const Y = '#f2c230'; // amarillo de los galones

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 24" width="48" height="24">${body}</svg>`;
// hombrera horizontal, con la punta y el botón a la derecha
const board = (marks) => svg(`<path d="M3 3.5h31.2a3 3 0 0 1 1.9.7l8.3 6.4a1.8 1.8 0 0 1 0 2.8l-8.3 6.4a3 3 0 0 1-1.9.7H3a1.5 1.5 0 0 1-1.5-1.5v-14A1.5 1.5 0 0 1 3 3.5z" fill="${OL}" stroke="${ED}" stroke-width="1.4"/><circle cx="38.6" cy="12" r="2.1" fill="${ED}"/>${marks}`);
// parche vertical de la tropa, con la franja de arriba
const patch = (marks, stripe = true) => svg(`<path d="M16 1.5h16v15.5l-8 5.5-8-5.5z" fill="${OL}" stroke="${ED}" stroke-width="1.4" stroke-linejoin="round"/>${stripe ? `<rect x="16.7" y="2.2" width="14.6" height="2.6" fill="${Y}"/>` : ''}${marks}`);
const line = (d, w = 3) => `<path d="${d}" fill="none" stroke="${Y}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const chevronsLeft = (n) => Array.from({ length: n }, (_, k) => line(`M${12 + k * 6.5} 6.5L${6.5 + k * 6.5} 12l${5.5} 5.5`)).join('');
const chevronV = (y) => line(`M19 ${y}l5 4 5-4`, 2.6);
const bars = (n, w = 2.4) => Array.from({ length: n }, (_, k) => `<rect x="${8 + k * 5.5}" y="6" width="${w}" height="12" rx="0.6" fill="${Y}"/>`).join('');

const ART = {
  AP: patch('', false), // Aspirante: el parche liso
  VSEC: patch(chevronV(8.5) + line('M21.5 15.5h5', 2.2)), // Soldado voluntario de segunda «en comisión»
  VS: patch(chevronV(9)), // Soldado voluntario de segunda
  VP: patch(chevronV(7.5) + chevronV(12)), // Soldado voluntario de primera
  CB: board(chevronsLeft(1)), // Cabo
  CI: board(chevronsLeft(2)), // Cabo primero
  SG: board(chevronsLeft(3)), // Sargento
  SI: board(bars(2)), // Sargento primero
  SA: board(bars(3)), // Sargento ayudante
  SP: board(`<rect x="13" y="5.5" width="6" height="13" rx="0.8" fill="${Y}"/>`), // Suboficial principal
  SM: board(`<rect x="8" y="5.5" width="5" height="13" rx="0.8" fill="${Y}"/><circle cx="21" cy="8.6" r="2.9" fill="none" stroke="${Y}" stroke-width="2.2"/><circle cx="21" cy="15.4" r="2.9" fill="none" stroke="${Y}" stroke-width="2.2"/>`), // Suboficial mayor
};

/** El SVG de la insignia (código de la jerarquía: AP, VSEC, VS, VP, CB, CI, SG, SI, SA, SP, SM) */
export function insigniaSvg(code) {
  return ART[code] || ART.AP;
}

/** La insignia como dirección de imagen (para dibujarla en un canvas, por ejemplo el cartel con el alias) */
export function insigniaUrl(code) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(insigniaSvg(code));
}
