/**
 * Flip globe: planet meets flip board. A whole globe studded with covers that
 * turn over like coins as waves travel round it, each showing another cover
 * on its back. Drag to spin it.
 */
import { mat4, multiply, perspective, transform } from '~/scripts/street/math';
import { FULLSCREEN_VERTEX, HEAD, Kit, ORIENTED_FRAGMENT, ORIENTED_VERTEX, oriented } from './kit';
import { type Concept, type V3, clamp, cross, damp, easeInOut, loop, pointer, rand, setHovering } from './shared';

const COUNT = 170;
const RADIUS = 0.102;
const CAMERA = 3.4;

const ballFragment = /* glsl */ `${HEAD}
in vec2 vUv;
uniform vec2 uRes;
uniform vec2 uCentre;
uniform float uRho;
uniform float uTime;
out vec4 outColor;
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 d = (px - uCentre) / uRho;
  float r = length(d);
  vec3 col = CREAM;
  // The globe's shadow on the floor.
  vec2 s = (d - vec2(0.0, 1.13)) / vec2(0.95, 0.1);
  col = mix(col, INK, (1.0 - smoothstep(0.2, 1.0, length(s))) * 0.2);
  // An ink core, so a turning cover opens onto the dark.
  vec3 n = vec3(d.x, -d.y, sqrt(max(1.0 - r * r, 0.0)));
  float light = dot(n, normalize(vec3(-0.45, 0.6, 0.66))) * 0.5 + 0.5;
  vec3 ball = mix(INK * 0.7, INK * 1.55, light * light);
  ball = mix(ball, SLATE, pow(r, 6.0) * 0.35);
  float w = 1.5 / uRho;
  col = mix(col, ball, 1.0 - smoothstep(0.985 - w, 0.985 + w, r));
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

type Coin = { p: V3; t: V3; front: number; back: number; flip: number; delay: number; hover: number; z: number; sx: number; sy: number; sr: number };

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const ball = kit.program(FULLSCREEN_VERTEX, ballFragment);
  const coinProgram = kit.program(ORIENTED_VERTEX, ORIENTED_FRAGMENT);
  const inst = kit.instances(COUNT);

  let deal = 0;
  const next = () => (deal = (deal + 17) % items.length);
  const coins: Coin[] = Array.from({ length: COUNT }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / COUNT;
    const r = Math.sqrt(1 - y * y);
    const phi = i * 2.399963;
    const p: V3 = [Math.cos(phi) * r, y, Math.sin(phi) * r];
    // Tangent pointing east, so every cover sits upright on the globe.
    const el = Math.hypot(p[0], p[2]) || 1;
    const t: V3 = [p[2] / el, 0, -p[0] / el];
    return { p, t, front: next(), back: next(), flip: -1, delay: -1 - rand(i), hover: 0, z: 0, sx: 0, sy: 0, sr: 0 };
  });

  let rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mul3 = (a: number[], b: number[]) => {
    const o = new Array(9);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    return o;
  };
  const rotate = (ax: number, ay: number) => {
    const cx = Math.cos(ax);
    const sx = Math.sin(ax);
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    rot = mul3([1, 0, 0, 0, cx, -sx, 0, sx, cx], mul3([cy, 0, sy, 0, 1, 0, -sy, 0, cy], rot));
  };
  const apply = (v: ArrayLike<number>): V3 => [
    rot[0] * v[0] + rot[1] * v[1] + rot[2] * v[2],
    rot[3] * v[0] + rot[4] * v[1] + rot[5] * v[2],
    rot[6] * v[0] + rot[7] * v[1] + rot[8] * v[2],
  ];
  rotate(0.28, 0);

  const proj = mat4();
  const view = mat4();
  view[14] = -CAMERA;
  const viewProj = mat4();
  const centre = { x: 0, y: 0 };
  const shift: [number, number] = [0, 0];
  let rho = 300;
  let focal = 1;
  kit.onResize(() => {
    const { width: w, height: h } = kit;
    rho = kit.wide ? Math.min(h * 0.4, w * 0.27) : Math.min(w * 0.42, h * 0.25);
    centre.x = kit.wide ? w * 0.71 : w * 0.5;
    centre.y = kit.wide ? h * 0.52 : h * 0.73;
    focal = rho / (h / 2) / ((1 / CAMERA) / Math.sqrt(1 - 1 / (CAMERA * CAMERA)));
    perspective(proj, 2 * Math.atan(1 / focal), w / h, 0.1, 10);
    multiply(viewProj, proj, view);
    shift[0] = (2 * centre.x) / w - 1;
    shift[1] = 1 - (2 * centre.y) / h;
  });

  const vel = { x: 0, y: 0 };
  let hovered: Coin | null = null;
  let nextWave = 1;
  const wave = (from: V3) => {
    for (const c of coins) {
      if (c.flip >= 0 || c.delay >= 0) continue;
      const dot = clamp(c.p[0] * from[0] + c.p[1] * from[1] + c.p[2] * from[2], -1, 1);
      c.delay = Math.acos(dot) * 0.55;
    }
  };

  const ptr = pointer(canvas, {
    drag(dx, dy) {
      rotate(dy / rho, dx / rho);
      vel.x = vel.y = 0;
    },
    release(vx, vy) {
      vel.x = clamp(vy / rho, -4, 4);
      vel.y = clamp(vx / rho, -4, 4);
    },
    tap() {
      if (hovered) ui.open(items[hovered.flip > 0.5 ? hovered.back : hovered.front]);
    },
  });

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const s = ptr.state;
    if (!s.down) {
      rotate(vel.x * dt, (hovered ? 0.02 : 0.11) * kit.motion * dt + vel.y * dt);
      vel.x = damp(vel.x, 0, 2, dt);
      vel.y = damp(vel.y, 0, 2, dt);
    }

    nextWave -= dt * kit.motion;
    if (nextWave <= 0) {
      const a = Math.random() * 6.283;
      const y = Math.random() * 1.6 - 0.8;
      const r = Math.sqrt(1 - y * y);
      wave([Math.cos(a) * r, y, Math.sin(a) * r]);
      nextWave = 3.6;
    }

    let found: Coin | null = null;
    for (const c of coins) {
      const p = apply(c.p);
      c.z = p[2];
      c.sr = 0;
      if (p[2] * CAMERA > 1) {
        const clip = transform(viewProj, p[0], p[1], p[2]);
        c.sx = ((clip[0] / clip[3] + shift[0]) * 0.5 + 0.5) * kit.width;
        c.sy = (1 - (clip[1] / clip[3] + shift[1])) * 0.5 * kit.height;
        c.sr = ((RADIUS * focal) / clip[3]) * (kit.height / 2);
        if (s.inside && !s.down && p[2] > 0.55 && Math.hypot(s.x - c.sx, s.y - c.sy) < c.sr * 0.9) {
          if (!found || c.z > found.z) found = c;
        }
      }
    }
    if (hovered && hovered !== found && hovered.flip < 0) hovered.delay = 0.05;
    hovered = found;
    setHovering(canvas, !!hovered);
    coins.sort((a, b) => a.z - b.z);

    let count = 0;
    for (const c of coins) {
      if (c.delay >= 0 && c !== hovered) {
        c.delay -= dt;
        if (c.delay < 0) c.flip = 0;
      }
      if (c.flip >= 0) {
        c.flip += dt / 0.9;
        if (c.flip >= 1) {
          c.front = c.back;
          c.back = next();
          c.flip = -1;
        }
      }
      c.hover = damp(c.hover, c === hovered ? 1 : 0, 10, dt);
      const facing = c.z * CAMERA - 1;
      if (facing <= 0) continue;

      const n = apply(c.p);
      const t = apply(c.t);
      const phi = easeInOut(Math.max(c.flip, 0)) * Math.PI;
      const cs = Math.cos(phi);
      const sn = Math.sin(phi);
      // Turn the cover about its own east-west axis, lifting it clear of the ball.
      const side = cross(t, n);
      let normal: V3 = [n[0] * cs + side[0] * sn, n[1] * cs + side[1] * sn, n[2] * cs + side[2] * sn];
      const showBack = cs < 0;
      if (showBack) normal = [-normal[0], -normal[1], -normal[2]];
      const lift = 1.004 + sn * RADIUS * 0.95 + c.hover * 0.03;
      const o = oriented(
        inst.data,
        count++,
        [n[0] * lift, n[1] * lift, n[2] * lift],
        RADIUS * (1 + c.hover * 0.1),
        t,
        c.hover,
        normal,
        clamp(facing * 2.2, 0, 1),
      );
      kit.tile(inst.data, o, showBack ? c.back : c.front);
    }

    ball.use();
    gl.uniform2f(ball.u('uRes'), kit.width, kit.height);
    gl.uniform2f(ball.u('uCentre'), centre.x, centre.y);
    gl.uniform1f(ball.u('uRho'), rho);
    gl.uniform1f(ball.u('uTime'), time);
    kit.fullscreen();

    coinProgram.use();
    gl.uniformMatrix4fv(coinProgram.u('uViewProj'), false, viewProj);
    gl.uniform2f(coinProgram.u('uShift'), shift[0], shift[1]);
    kit.sampler(coinProgram, 'uAtlas', kit.atlas, 0);
    inst.draw(count);

    const h = hovered as Coin | null;
    if (h) ui.hover(items[h.flip > 0.5 ? h.back : h.front], h.sx, h.sy - h.sr * 1.15);
    else ui.hover(null);
  });

  return () => {
    stop();
    ptr.destroy();
    kit.destroy();
  };
};

export default concept;
