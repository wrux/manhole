/**
 * Tide: the street, alive. Covers lie in the pavement until a wave reaches
 * them, then stand on edge and fall over to show another cover on the back.
 * Waves roll in from the horizon, and the pointer leaves a wake.
 */
import { invert, lookAt, mat4, multiply, perspective, transform } from '~/scripts/street/math';
import { FULLSCREEN_VERTEX, HEAD, Kit, ORIENTED_FRAGMENT, ORIENTED_VERTEX, SEIGAIHA, oriented } from './kit';
import { type Concept, type V3, clamp, damp, easeInOut, loop, pointer, setHovering } from './shared';

const COLS = 17;
const ROWS = 17;
const SPACING = 2.55;
const ROW_SPACING = SPACING * 0.88;
const DEPTH = ROWS * ROW_SPACING;
const NEAR = 9;
const FOV = (40 * Math.PI) / 180;
const PITCH = (34 * Math.PI) / 180;
const DISTANCE = 15;
const SHIFT = -0.52;
const RADIUS = 1;

const groundFragment = /* glsl */ `${HEAD}${SEIGAIHA}
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform float uShift;
uniform float uScroll;
uniform float uTime;
out vec4 outColor;
void main() {
  vec2 ndc = vec2(vNdc.x, vNdc.y - uShift);
  vec4 n = uInvViewProj * vec4(ndc, -1.0, 1.0);
  vec4 f = uInvViewProj * vec4(ndc, 1.0, 1.0);
  n /= n.w;
  f /= f.w;
  vec3 dir = normalize(f.xyz - n.xyz);
  float ground = step(dir.y, -1e-4);
  vec3 w = n.xyz + dir * (-n.y / min(dir.y, -1e-4));
  float fog = smoothstep(14.0, 27.0, distance(w, uCamPos));
  float pattern = seigaiha(vec2(w.x, -(w.z - uScroll)) / 1.35);
  vec3 col = mix(CREAM, SLATE, pattern * 0.2 * (1.0 - fog) * ground);
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

type Coin = { x: number; z: number; front: number; back: number; flip: number; delay: number; hover: number };

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const ground = kit.program(FULLSCREEN_VERTEX, groundFragment);
  const coinProgram = kit.program(ORIENTED_VERTEX, ORIENTED_FRAGMENT);
  const shadows = kit.instances(COLS * ROWS);
  const inst = kit.instances(COLS * ROWS);

  let deal = 0;
  const next = () => (deal = (deal + 17) % items.length);
  const coins: Coin[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      coins.push({
        x: (col - (COLS - 1) / 2 + (row % 2) * 0.5) * SPACING,
        z: NEAR - row * ROW_SPACING,
        front: next(),
        back: next(),
        flip: -1,
        delay: -1,
        hover: 0,
      });
    }
  }

  const eye: V3 = [0, Math.sin(PITCH) * DISTANCE, Math.cos(PITCH) * DISTANCE];
  const proj = mat4();
  const view = lookAt(mat4(), eye, [0, 0, 0]);
  const viewProj = mat4();
  const inv = mat4();
  kit.onResize(() => {
    perspective(proj, FOV, kit.width / kit.height, 0.1, 120);
    multiply(viewProj, proj, view);
    invert(inv, viewProj);
  });

  const project = (x: number, y: number, z: number) => {
    const c = transform(viewProj, x, y, z);
    return [((c[0] / c[3]) * 0.5 + 0.5) * kit.width, (1 - (c[1] / c[3] + SHIFT)) * 0.5 * kit.height] as const;
  };
  /** Where the pointer's ray meets the pavement. */
  const groundAt = (px: number, py: number) => {
    const nx = (2 * px) / kit.width - 1;
    const ny = 1 - (2 * py) / kit.height - SHIFT;
    const a = transform(inv, nx, ny, -1);
    const b = transform(inv, nx, ny, 1);
    const o = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
    const d = [b[0] / b[3] - o[0], b[1] / b[3] - o[1], b[2] / b[3] - o[2]];
    if (d[1] >= -1e-5) return null;
    const t = -o[1] / d[1];
    return [o[0] + d[0] * t, o[2] + d[2] * t] as const;
  };

  let scroll = 0;
  let hovered: Coin | null = null;
  let nextWave = 0.8;
  const trigger = (test: (c: Coin) => number) => {
    for (const c of coins) {
      if (c.flip < 0 && c.delay < 0) {
        const d = test(c);
        if (d >= 0) c.delay = d;
      }
    }
  };

  const ptr = pointer(canvas, {
    tap(x, y) {
      if (hovered) return ui.open(items[hovered.flip > 0.5 ? hovered.back : hovered.front]);
      const g = groundAt(x, y);
      if (g) trigger((c) => Math.hypot(c.x - g[0], c.z - g[1]) / 11);
    },
  });

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const s = ptr.state;
    const drift = 0.32 * kit.motion * dt;
    scroll += drift;

    nextWave -= dt * kit.motion;
    if (nextWave <= 0) {
      // A straight front rolling in from the horizon, at a slight angle.
      const slant = (Math.random() - 0.5) * 0.5;
      trigger((c) => (c.z - NEAR + DEPTH + c.x * slant + 6) / 13);
      nextWave = 5.2;
    }

    const g = s.inside && !s.down ? groundAt(s.x, s.y) : null;
    let found: Coin | null = null;
    for (const c of coins) {
      c.z += drift;
      if (c.z > NEAR + ROW_SPACING * 0.5) {
        c.z -= DEPTH;
        c.front = next();
        c.back = next();
        c.flip = -1;
        c.delay = -1;
      }
      if (g && Math.hypot(c.x - g[0], c.z - g[1]) < RADIUS) found = c;
    }
    // The pointer's wake: a cover turns over as you leave it.
    if (hovered && hovered !== found && hovered.flip < 0) hovered.delay = 0.04;
    hovered = found;
    setHovering(canvas, !!hovered);
    coins.sort((a, b) => a.z - b.z);

    coins.forEach((c, i) => {
      if (c.delay >= 0 && c !== hovered) {
        c.delay -= dt;
        if (c.delay < 0) c.flip = 0;
      }
      if (c.flip >= 0) {
        c.flip += dt / 0.95;
        if (c.flip >= 1) {
          c.front = c.back;
          c.back = next();
          c.flip = -1;
        }
      }
      c.hover = damp(c.hover, c === hovered ? 1 : 0, 10, dt);
      const phi = easeInOut(Math.max(c.flip, 0)) * Math.PI;
      const cs = Math.cos(phi);
      const sn = Math.sin(phi);
      const far = Math.hypot(c.x - eye[0], c.z - eye[2]);
      const alpha = (1 - clamp((far - 15) / 10, 0, 1)) * clamp((c.z + DEPTH - NEAR) / 3, 0, 1);
      const r = RADIUS * (1 + c.hover * 0.06);
      const showBack = cs < 0;
      // Stands up about its east-west axis, rim on the ground, then falls flat again.
      const normal: V3 = showBack ? [0, -cs, -sn] : [0, cs, sn];
      const y = 0.02 + sn * r + c.hover * 0.12;
      const o = oriented(inst.data, i, [c.x, y, c.z], r, [1, 0, 0], c.hover, normal, alpha);
      kit.tile(inst.data, o, showBack ? c.back : c.front);
      // Shadow: stretches away from the light as the cover rises.
      oriented(shadows.data, i, [c.x + sn * 0.25, 0.005, c.z - sn * 0.55], r * (1.12 + sn * 0.2), [1, 0, 0], 3, [0, 1, 0], alpha * 0.3);
    });

    ground.use();
    gl.uniformMatrix4fv(ground.u('uInvViewProj'), false, inv);
    gl.uniform3f(ground.u('uCamPos'), eye[0], eye[1], eye[2]);
    gl.uniform1f(ground.u('uShift'), SHIFT);
    gl.uniform1f(ground.u('uScroll'), scroll);
    gl.uniform1f(ground.u('uTime'), time);
    kit.fullscreen();

    coinProgram.use();
    gl.uniformMatrix4fv(coinProgram.u('uViewProj'), false, viewProj);
    gl.uniform2f(coinProgram.u('uShift'), 0, SHIFT);
    kit.sampler(coinProgram, 'uAtlas', kit.atlas, 0);
    shadows.draw(coins.length);
    inst.draw(coins.length);

    const h = hovered as Coin | null;
    if (h) {
      const [sx, sy] = project(h.x, 0.3, h.z - RADIUS);
      ui.hover(items[h.flip > 0.5 ? h.back : h.front], sx, sy);
    } else ui.hover(null);
  });

  return () => {
    stop();
    ptr.destroy();
    kit.destroy();
  };
};

export default concept;
