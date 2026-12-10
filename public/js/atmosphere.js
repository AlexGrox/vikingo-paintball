/* ==========================================================================
   Atmósfera: nubes que pasan por el cielo con su sombra sobre el escenario, y rayos de sol entre los árboles.
   - Nubes: una capa horizontal a CLOUD.height metros con un dibujo de ruido que avanza con el viento (misma
     dirección que el pasto). Antes era una bruma baja entre los árboles; el usuario la pidió arriba, como nubes.
   - Sombra de las nubes: el mismo dibujo, proyectado según la dirección del sol, baja la luz del sol en todos los
     materiales iluminados (se agrega al cálculo de luz de three.js, ver installCloudShadows): cada sombra coincide
     con su nube y se mueve con ella. Los materiales con onBeforeCompile propio llaman a cloudUniforms(shader).
   - Rayos: haces paralelos a la dirección del sol, con brillo aditivo que ondula; los troncos
     que quedan delante los tapan, así que parecen colarse entre ellos. Solo en las zonas de árboles.
   ========================================================================== */
import * as THREE from 'three';

// altura de la capa (m), radio (m; hacia el borde se apagan y abajo, en el horizonte, se ve la foto del fondo),
// viento (m/s en x y z), tamaño del dibujo (más chico = nubes más grandes), cuánto baja la luz del sol bajo una nube
// (0..1), centro (el del campo), cobertura (densidad de dibujo desde la que hay nube y desde la que es espesa)
export const CLOUD = { height: 55, radius: 170, wind: [2.4, 1.4], scale: 0.03, shade: 0.75, center: [0, -16], cover: [0.4, 0.55] };
const cloudOffset = { value: new THREE.Vector2() }; // cuánto avanzó el viento (m); lo comparten todos los materiales

/** Dibujo de las nubes en GLSL, en un punto del plano de las nubes: cloudBase(xz) es el dibujo grueso (0..1, el que
 *  da la sombra) y cloudDensity(xz) lo que se ve (con detalle en los bordes y apagado hacia el borde de la capa) */
const CLOUD_NOISE = /* glsl */ `
  uniform vec2 uCloudOff;
  float cloudHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float cloudNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(cloudHash(i), cloudHash(i + vec2(1.0, 0.0)), u.x), mix(cloudHash(i + vec2(0.0, 1.0)), cloudHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float cloudBase(vec2 xz) {
    vec2 p = (xz - uCloudOff) * ${CLOUD.scale.toFixed(4)};
    return 0.65 * cloudNoise(p) + 0.35 * cloudNoise(p * 2.13 + vec2(7.1, 3.7));
  }
  float cloudDensity(vec2 xz) {
    // detalle de los bordes (se mueve un poco más rápido: las nubes cambian de forma al avanzar)
    vec2 q = (xz - uCloudOff * 1.25) * ${(CLOUD.scale * 4.7).toFixed(4)};
    float det = cloudNoise(q) * 0.65 + cloudNoise(q * 2.3 + 4.0) * 0.35;
    float dens = smoothstep(${CLOUD.cover[0].toFixed(2)}, ${CLOUD.cover[1].toFixed(2)}, cloudBase(xz) + (det - 0.5) * 0.22);
    float edge = 1.0 - smoothstep(${(CLOUD.radius * 0.65).toFixed(1)}, ${(CLOUD.radius * 0.97).toFixed(1)}, distance(xz, vec2(${CLOUD.center[0].toFixed(1)}, ${CLOUD.center[1].toFixed(1)})));
    return dens * edge;
  }
`;

/** Para materiales con onBeforeCompile propio (el del prototipo queda tapado): les da el avance del viento */
export function cloudUniforms(shader) {
  shader.uniforms.uCloudOff = cloudOffset;
}

let cloudShadowsInstalled = false;
/** Agrega la sombra de las nubes a la luz del sol de todos los materiales de three.js (antes de compilar ninguno).
 *  Solo afecta a la luz que da sombra (el sol), no al relleno ni a la luz del cielo. */
export function installCloudShadows(toSun) {
  if (cloudShadowsInstalled) return;
  cloudShadowsInstalled = true;
  const t = toSun.clone().normalize();
  const k = (v) => v.toFixed(5);
  THREE.ShaderChunk.lights_pars_begin = CLOUD_NOISE + /* glsl */ `
  // densidad de nube entre un punto (en coordenadas del mundo) y el sol
  float cloudShadow(vec3 w) {
    vec2 xz = w.xz + vec2(${k(t.x / t.y)}, ${k(t.z / t.y)}) * (${CLOUD.height.toFixed(1)} - w.y);
    return smoothstep(${(CLOUD.cover[0] + 0.02).toFixed(2)}, ${CLOUD.cover[1].toFixed(2)}, cloudBase(xz));
  }
` + THREE.ShaderChunk.lights_pars_begin;
  // (la línea de la sombra del sol; la de los reflectores es parecida pero usa spotShadowMap)
  const shadowLine = /(directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \][^;]*;)/;
  if (!shadowLine.test(THREE.ShaderChunk.lights_fragment_begin)) { console.warn('Sombra de nubes: no se encontró la luz del sol'); return; }
  THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(shadowLine,
    // posición en el mundo: cámara + la posición de la vista girada al revés (la vista no tiene escala)
    `$1\n\t\tdirectLight.color *= 1.0 - ${CLOUD.shade.toFixed(2)} * cloudShadow( cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz );`);
  const plain = THREE.Material.prototype.onBeforeCompile;
  THREE.Material.prototype.onBeforeCompile = function (shader, renderer) {
    plain.call(this, shader, renderer);
    cloudUniforms(shader);
  };
}

/** El sol (sprites del disco, resplandor y rayos) se apaga cuando una nube pasa delante: en el vertex shader se mira
 *  la densidad de nube en la dirección de su centro, con el mismo dibujo que las nubes que se ven.
 *  strength: cuánto se apaga con una nube espesa (0..1). */
export function cloudOccludes(spriteMaterial, strength) {
  spriteMaterial.onBeforeCompile = (shader) => {
    cloudUniforms(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + CLOUD_NOISE + '\nvarying float vOcc;')
      .replace('void main() {', `void main() {
        vec3 sunC = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        vec3 dirC = normalize( sunC - cameraPosition );
        vec2 hitC = cameraPosition.xz + dirC.xz * ( ( ${CLOUD.height.toFixed(1)} - cameraPosition.y ) / max( dirC.y, 0.05 ) );
        vOcc = cloudDensity( hitC );`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vOcc;')
      .replace('#include <opaque_fragment>', `diffuseColor.a *= 1.0 - vOcc * ${strength.toFixed(2)};\n#include <opaque_fragment>`);
  };
  spriteMaterial.customProgramCacheKey = () => 'sol-' + strength.toFixed(2);
}

const NOISE_GLSL = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int k = 0; k < 4; k++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
    return v;
  }
`;

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.Vector3} o.toSun   dirección normalizada hacia el sol
 * @param {(x:number,z:number)=>boolean} o.isClear  true si el punto está en el campo o en una estación
 * @param {()=>number} o.rand        aleatorio reproducible 0..1
 */
export function createAtmosphere({ scene, toSun, isClear, rand, groundHeight = () => 0, rayCount = 42 }) {
  const R = (a, b) => a + (b - a) * rand();
  const uniforms = {
    uTime: { value: 0 },
    uToSun: { value: toSun.clone().normalize() },
  };

  /** Punto aleatorio en las zonas de árboles (banda del fondo y bandas laterales) */
  function forestPoint(pad) {
    for (let k = 0; k < 40; k++) {
      let x, z;
      if (rand() < 0.55) { x = R(-62, 62); z = R(-92, -36); }
      else { x = (rand() < 0.5 ? -1 : 1) * R(23, 52); z = R(-40, 4); }
      if (!isClear(x, z, pad)) return [x, z];
    }
    return [R(-60, 60), R(-90, -60)];
  }

  /* ------------------------------------------------------------------ nubes */
  // (la bruma baja que había antes sacaba estos números al azar: se siguen sacando para que los rayos de sol y el
  // resto del escenario queden donde estaban)
  for (let i = 0; i < 80; i++) { forestPoint(5); R(13, 24); R(6, 11); }
  const sunDir = toSun.clone().normalize();
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: {
      uCloudOff: cloudOffset,
      uToSun: { value: sunDir },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uToSun;
      varying vec3 vWorld;
      ${CLOUD_NOISE}
      void main() {
        float dens = cloudDensity(vWorld.xz);
        // blancas, con la panza gris donde son más espesas, y con el borde iluminado del lado del sol
        vec3 V = normalize(vWorld - cameraPosition);
        float sunSide = pow(max(dot(V, uToSun), 0.0), 4.0);
        float thick = smoothstep(${(CLOUD.cover[1] - 0.02).toFixed(2)}, ${(CLOUD.cover[1] + 0.25).toFixed(2)}, cloudBase(vWorld.xz));
        vec3 col = mix(vec3(1.0), vec3(0.7, 0.73, 0.79), thick * 0.85);
        col = mix(col, vec3(1.0, 0.99, 0.95), sunSide * (1.0 - thick * 0.6) * 0.7);
        gl_FragColor = vec4(col * 1.05, dens);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const clouds = new THREE.Mesh(new THREE.CircleGeometry(CLOUD.radius, 72).rotateX(Math.PI / 2), cloudMat);
  clouds.position.set(CLOUD.center[0], CLOUD.height, CLOUD.center[1]);
  clouds.frustumCulled = false;
  clouds.renderOrder = 1; // después de la foto del fondo
  scene.add(clouds);

  /* ------------------------------------------------------------------ rayos de sol */
  const RAYS = 42;
  const down = toSun.clone().normalize().negate(); // del sol hacia el suelo
  const rayMat = new THREE.ShaderMaterial({
    uniforms: {
      ...uniforms,
      uAxis: { value: down },
      uColor: { value: new THREE.Color(0xfff2cf) },
      uOpacity: { value: 0.7 },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uAxis;
      varying vec2 vUv;
      varying float vSeed;
      varying vec3 vCenter;
      void main() {
        vUv = uv;
        vec3 center = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float w = length(instanceMatrix[0].xyz);
        float len = length(instanceMatrix[1].xyz);
        vSeed = fract(sin(dot(center.xz, vec2(39.3468, 11.135))) * 24634.6345);
        vCenter = center;
        // el haz gira sobre su eje para mostrar siempre su cara a la cámara
        vec3 toCam = normalize(cameraPosition - center);
        vec3 side = normalize(cross(uAxis, toCam));
        vec3 world = center - uAxis * position.y * len + side * position.x * w;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uToSun;
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vSeed;
      varying vec3 vCenter;
      ${NOISE_GLSL}
      void main() {
        float s = 1.0 - vUv.y;                                   // 0 = extremo del sol, 1 = suelo
        float x = vUv.x - 0.5;
        float across = exp(-x * x * 20.0);                       // borde suave del haz
        float along = smoothstep(0.0, 0.35, s) * (1.0 - smoothstep(0.78, 1.0, s));
        // la bruma que cruza el haz lo hace ondular
        float n = noise(vec2(vUv.x * 3.0 + vSeed * 7.0, s * 3.5 - uTime * 0.12));
        float pulse = 0.55 + 0.45 * sin(uTime * 0.23 + vSeed * 6.283);
        // más visibles al mirar hacia el sol
        vec3 V = normalize(vCenter - cameraPosition);
        float scatter = 0.3 + 0.7 * pow(max(dot(V, uToSun), 0.0), 1.5);
        float d = distance(vCenter, cameraPosition);
        float fade = smoothstep(6.0, 18.0, d) * (1.0 - smoothstep(95.0, 130.0, d));
        float a = across * along * (0.45 + 0.55 * n) * pulse * scatter * fade * uOpacity;
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const rays = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), rayMat, RAYS);
  const m = new THREE.Matrix4();
  const up = toSun.clone().normalize();
  for (let i = 0; i < RAYS; i++) {
    const [gx, gz] = forestPoint(3);
    const len = R(34, 55), w = R(2.2, 6.5);
    // el haz termina en el suelo (gx, 0, gz) y sube hacia el sol
    const c = new THREE.Vector3(gx, groundHeight(gx, gz), gz).addScaledVector(up, len * 0.5);
    m.makeScale(w, len, 1).setPosition(c);
    rays.setMatrixAt(i, m);
  }
  rays.count = Math.min(RAYS, rayCount);
  rays.frustumCulled = false;
  rays.renderOrder = 2;
  scene.add(rays);

  return {
    update(t) {
      uniforms.uTime.value = t;
      cloudOffset.value.set(t * CLOUD.wind[0], t * CLOUD.wind[1]); // las nubes (y sus sombras) avanzan con el viento
    },
  };
}
