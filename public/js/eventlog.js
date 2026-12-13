/* ==========================================================================
   Historial de eventos (como el de los juegos de disparos): abajo a la izquierda en la PC y arriba a la derecha en el
   celular (abajo están los círculos para moverse y apuntar). Cada aviso queda unos segundos y se desvanece; se ven
   los últimos MAX. Reemplaza a los cartelitos que subían desde el centro de la pantalla («¡Baja!», etc.).
   ========================================================================== */
import { el } from './ui.js';

// renglones a la vista (en el celular, 3: arriba a la derecha no tapan el termómetro de bolitas)
const MAX = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 3 : 6;
const LIFE = 9000; // ms que queda cada renglón (el último segundo se desvanece)

let box = null;
function root() {
  if (!box) {
    box = el('div#event-log', { role: 'log', 'aria-live': 'polite', 'aria-label': 'Historial de eventos' });
    document.body.append(box);
  }
  return box;
}

/** Agrega un renglón. parts: texto o lista de textos y nodos (p. ej. nombres con who()); kind: 'good' (lo tuyo),
 *  'bad' (te eliminaron) o 'note' (avisos) */
export function logEvent(parts, kind = 'note') {
  const line = el('div.ev-line.' + kind, {}, parts);
  const b = root();
  b.append(line);
  while (b.children.length > MAX) b.firstElementChild.remove();
  setTimeout(() => line.classList.add('gone'), LIFE - 1000);
  setTimeout(() => line.remove(), LIFE);
}

/** Nombre de un jugador con el color de su equipo ('red' o 'blue') */
export const who = (name, team) => el('b.ev-name.' + (team === 'blue' ? 'blue' : 'red'), {}, name);

/** Borra el historial (al empezar otra partida) */
export function clearEvents() {
  box?.replaceChildren();
}
