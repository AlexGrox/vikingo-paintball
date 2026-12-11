/* ==========================================================================
   Qué tipo de aparato es: lo usan la escena 3D (calidad) y el juego en equipo (cuántos juegan).
   Va aparte, sin Three.js, para que los textos del botón lo sepan antes de que cargue el escenario.
   ========================================================================== */
export const IS_MOBILE = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)
  || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
/** Jugadores por equipo en el juego en equipo (vos incluido): 6 contra 6 en la computadora y 3 contra 3 en el celular */
export const TEAM_SIZE = IS_MOBILE ? 3 : 6;
