/**
 * Reels: a great drum rolls over the horizon, cut into bands like the reels
 * of a slot machine. Every few seconds the bands spin at their own speeds and
 * click back into line, one after another. Drag up or down to roll the drum.
 */
import { invert, mat4, multiply, perspective, transform } from '~/scripts/street/math';
import { FULLSCREEN_VERTEX, HEAD, Kit, ORIENTED_FRAGMENT, ORIENTED_VERTEX, SEIGAIHA, oriented } from './kit';
import { type Concept, clamp, damp, loop, mod, pointer, setHovering } from './shared';

const REELS = 17;
const SLOTS = 24;
const WIDTH = 0.262;
const RADIUS = 0.108;
const CAMERA = 2.2;
const STEP = (Math.PI * 2) / SLOTS;

const drumFragment = /* glsl */ `${HEAD}${SEIGAIHA}
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform float uShift;
uniform float uAngles[${REELS}];
uniform float uTime;
out vec4 outColor;
void main() {
  vec2 ndc = vec2(vNdc.x, vNdc.y - uShift);
  vec4 n = uInvViewProj * vec4(ndc, -1.0, 1.0);
  vec4 f = uInvViewProj * vec4(ndc, 1.0, 1.0);
  n /= n.w;
  f /= f.w;
  vec3 o = n.xyz;
  vec3 dir = normalize(f.xyz - o);

  // A cylinder lying along x.
  float a = dot(dir.yz, dir.yz);
  float b = dot(o.yz, dir.yz);
  float c = dot(o.yz, o.yz) - 1.0;
  float disc = b * b - a * c;
  float miss = sqrt(max(dot(o.yz, o.yz) - b * b / a, 0.0));
  float w = fwidth(miss);
  float inside = 1.0 - smoothstep(1.0 - w, 1.0 + w, miss);
  vec3 hit = o + dir * ((-b - sqrt(max(disc, 0.0))) / a);

  float reel = hit.x / ${WIDTH.toFixed(3)} + ${(REELS / 2).toFixed(1)};
  int index = int(clamp(floor(reel), 0.0, ${(REELS - 1).toFixed(1)}));
  float angle = atan(hit.z, hit.y) - uAngles[index];
  float pattern = seigaiha(vec2(fract(reel) * 2.0, angle * 7.64));
  float seam = abs(fract(reel + 0.5) - 0.5) * ${WIDTH.toFixed(3)};

  float light = clamp(hit.y * 0.6 + hit.z * 0.5, 0.0, 1.0);
  vec3 ground = mix(PAPER * 0.92, CREAM, light);
  ground = mix(ground, SLATE, pattern * 0.24 * smoothstep(0.1, 0.5, hit.z));
  ground = mix(ground, INK, (1.0 - smoothstep(0.004, 0.004 + fwidth(seam) * 1.5, seam)) * 0.8);
  ground = mix(ground, SLATE, pow(1.0 - clamp(hit.z, 0.0, 1.0), 5.0) * 0.5);

  float glow = exp(-max(miss - 1.0, 0.0) * 14.0);
  vec3 col = mix(mix(CREAM, SLATE, glow * 0.2), ground, inside);
  col = mix(col, INK, (1.0 - smoothstep(w * 0.6, w * 2.2, abs(miss - 1.0))) * 0.85);
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

type Reel = { offset: number; from: number; to: number; t: number; duration: number; wait: number };

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const drum = kit.program(FULLSCREEN_VERTEX, drumFragment);
  const coinProgram = kit.program(ORIENTED_VERTEX, ORIENTED_FRAGMENT);
  const inst = kit.instances(REELS * SLOTS);

  const reels: Reel[] = Array.from({ length: REELS }, () => ({ offset: 0, from: 0, to: 0, t: -1, duration: 1, wait: -1 }));
  const angles = new Float32Array(REELS);

  const proj = mat4();
  const view = mat4();
  view[14] = -CAMERA;
  const viewProj = mat4();
  const inv = mat4();
  let shift = 0;
  let rho = 1;
  let focal = 1;
  kit.onResize(() => {
    const { width: w, height: h } = kit;
    const cap = h * 0.4;
    rho = Math.max(h * 0.68, w * 0.4);
    focal = rho / (h / 2) / ((1 / CAMERA) / Math.sqrt(1 - 1 / (CAMERA * CAMERA)));
    perspective(proj, 2 * Math.atan(1 / focal), w / h, 0.1, 10);
    multiply(viewProj, proj, view);
    invert(inv, viewProj);
    shift = 1 - (2 * (h - cap + rho)) / h;
  });

  let base = 0;
  let velocity = 0;
  let nextPull = 2.2;
  let hovered: { reel: number; slot: number; sx: number; sy: number; sr: number } | null = null;
  const itemAt = (reel: number, slot: number) => mod(reel * 7 + slot * 13, items.length);

  const pull = () => {
    reels.forEach((reel, k) => {
      if (reel.t >= 0 || reel.wait >= 0) return;
      reel.wait = k * 0.07;
      reel.from = reel.offset;
      reel.to = reel.offset + (5 + Math.floor(Math.random() * 9)) * STEP;
      reel.duration = 1.5 + k * 0.16;
    });
  };

  const ptr = pointer(canvas, {
    drag(_dx, dy) {
      base += dy / rho;
      velocity = 0;
    },
    release(_vx, vy) {
      velocity = clamp(vy / rho, -4, 4);
    },
    tap() {
      if (hovered) ui.open(items[itemAt(hovered.reel, hovered.slot)]);
      else pull();
    },
  });

  let roll = 1;
  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const s = ptr.state;
    roll = damp(roll, hovered || s.down ? 0 : 1, 4, dt);
    if (!s.down) {
      base += (0.05 * roll * kit.motion + velocity) * dt;
      velocity = damp(velocity, 0, 2.2, dt);
    }
    nextPull -= dt * kit.motion;
    if (nextPull <= 0) {
      pull();
      nextPull = 6.5;
    }

    let count = 0;
    let found: typeof hovered = null;
    reels.forEach((reel, k) => {
      if (reel.wait >= 0) {
        reel.wait -= dt;
        if (reel.wait < 0) reel.t = 0;
      }
      if (reel.t >= 0) {
        reel.t = Math.min(1, reel.t + dt / reel.duration);
        // Spin up, coast, then overshoot the stop and click back.
        const t = reel.t;
        const back = 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
        reel.offset = reel.from + (reel.to - reel.from) * back;
        if (reel.t >= 1) {
          reel.offset = reel.to;
          reel.t = -1;
        }
      }
      const angle = base + reel.offset;
      angles[k] = angle;
      const x = (k - (REELS - 1) / 2) * WIDTH;
      for (let slot = 0; slot < SLOTS; slot++) {
        const a = angle + slot * STEP;
        const y = Math.cos(a);
        const z = Math.sin(a);
        const facing = z * CAMERA - 1;
        if (facing <= 0 || y < 0.2) continue;
        const clip = transform(viewProj, x, y, z);
        const sx = ((clip[0] / clip[3]) * 0.5 + 0.5) * kit.width;
        const sy = (1 - (clip[1] / clip[3] + shift)) * 0.5 * kit.height;
        const sr = ((RADIUS * focal) / clip[3]) * (kit.height / 2);
        if (sx < -sr || sx > kit.width + sr) continue;
        const isHover = hovered?.reel === k && hovered.slot === slot;
        if (s.inside && !s.down && reel.t < 0 && Math.abs(s.x - sx) < sr && Math.abs(s.y - sy) < sr * Math.max(0.25, z)) {
          found = { reel: k, slot, sx, sy, sr };
        }
        const lift = isHover ? 1.03 : 1.003;
        const o = oriented(inst.data, count++, [x, y * lift, z * lift], RADIUS * (isHover ? 1.12 : 1), [1, 0, 0], isHover ? 1 : 0, [0, y, z], clamp(facing * 5, 0, 1));
        kit.tile(inst.data, o, itemAt(k, slot));
      }
    });
    hovered = found;
    setHovering(canvas, !!hovered);

    drum.use();
    gl.uniformMatrix4fv(drum.u('uInvViewProj'), false, inv);
    gl.uniform1f(drum.u('uShift'), shift);
    gl.uniform1fv(drum.u('uAngles'), angles);
    gl.uniform1f(drum.u('uTime'), time);
    kit.fullscreen();

    coinProgram.use();
    gl.uniformMatrix4fv(coinProgram.u('uViewProj'), false, viewProj);
    gl.uniform2f(coinProgram.u('uShift'), 0, shift);
    kit.sampler(coinProgram, 'uAtlas', kit.atlas, 0);
    inst.draw(count);

    const h = hovered as { reel: number; slot: number; sx: number; sy: number; sr: number } | null;
    if (h) ui.hover(items[itemAt(h.reel, h.slot)], h.sx, h.sy - h.sr * 0.8);
    else ui.hover(null);
  });

  return () => {
    stop();
    ptr.destroy();
    kit.destroy();
  };
};

export default concept;
