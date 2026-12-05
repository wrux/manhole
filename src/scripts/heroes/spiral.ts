/**
 * Uncovered: an open manhole, and the whole collection pouring out of it in a
 * growing spiral. Covers start as specks at the rim and swell as they wind
 * outwards. Scrolling winds it faster; hovering holds it still.
 */
import { FLAT_FRAGMENT, FLAT_VERTEX, FULLSCREEN_VERTEX, HEAD, Kit, STRIDE, sideMask } from './kit';
import { type Concept, clamp, damp, loop, mod, pointer, setHovering } from './shared';

const ARMS = 7;
const GROWTH = 1.2;
const TWIST = 0.3;
const SIZE = 0.178;
const RHO0 = 10;

const groundFragment = /* glsl */ `${HEAD}
in vec2 vUv;
uniform vec2 uRes;
uniform vec2 uEye;
uniform float uPhase;
uniform float uSpin;
uniform float uTime;
out vec4 outColor;
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 d = px - uEye;
  float rho = length(d);
  float j = log(max(rho, 1.0) / ${RHO0.toFixed(1)}) / log(${GROWTH.toFixed(2)});
  float ang = atan(d.y, d.x);

  // Faint lanes between the arms, drawn in the same log spiral.
  float lane = (ang - j * ${TWIST.toFixed(2)} - uSpin) / (6.2831853 / ${ARMS.toFixed(1)});
  float band = abs(fract(lane) - 0.5);
  vec3 col = mix(CREAM, PAPER, smoothstep(0.1, 0.0, band) * smoothstep(40.0, 160.0, rho) * 0.9);
  // Rings pulse outwards with the flow.
  float ring = abs(fract(j * 0.5 - uPhase * 0.5) - 0.5);
  col = mix(col, SLATE, smoothstep(0.06, 0.0, ring) * 0.13 * smoothstep(30.0, 140.0, rho));

  // The open manhole: iron collar, then the dark.
  float hole = 34.0;
  col = mix(col, INK, 1.0 - smoothstep(0.0, 1.5, rho - hole - 13.0));
  col = mix(col, CREAM, 1.0 - smoothstep(0.0, 1.5, rho - hole - 7.0));
  col = mix(col, RUST, 1.0 - smoothstep(0.0, 1.5, rho - hole - 3.0));
  vec3 dark = mix(vec3(0.03, 0.045, 0.06), INK, smoothstep(0.0, hole, rho + d.y * 0.6));
  col = mix(col, dark, 1.0 - smoothstep(0.0, 1.5, rho - hole));

  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

type Slot = { arm: number; j: number; je: number; wraps: number; x: number; y: number; r: number; hover: number; item: number };

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const ground = kit.program(FULLSCREEN_VERTEX, groundFragment);
  const flat = kit.program(FLAT_VERTEX, FLAT_FRAGMENT);

  const eye = { x: 0, y: 0 };
  let rings = 30;
  let slots: Slot[] = [];
  const inst = kit.instances(ARMS * 48);
  const itemFor = (arm: number, j: number, wraps: number) => mod(arm * 5 + j * 3 - wraps * 11 + arm * wraps, items.length);

  kit.onResize(() => {
    const { width: w, height: h } = kit;
    eye.x = kit.wide ? w * 0.71 : w * 0.5;
    eye.y = kit.wide ? h * 0.52 : h * 0.76;
    const reach = Math.hypot(Math.max(eye.x, w - eye.x), Math.max(eye.y, h - eye.y)) * 1.3;
    rings = clamp(Math.ceil(Math.log(reach / RHO0) / Math.log(GROWTH)), 12, 48);
    slots = [];
    for (let arm = 0; arm < ARMS; arm++) {
      for (let j = 0; j < rings; j++) slots.push({ arm, j, je: 0, wraps: 0, x: 0, y: 0, r: 0, hover: 0, item: 0 });
    }
  });

  let phase = 0;
  let rate = 0.32;
  let boost = 0;
  let hovered: Slot | null = null;
  let lastScroll = window.scrollY;
  const onScroll = () => {
    boost = clamp(boost + Math.abs(window.scrollY - lastScroll) * 0.01, 0, 2.5);
    lastScroll = window.scrollY;
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  const ptr = pointer(canvas, {
    tap() {
      if (hovered) ui.open(items[hovered.item]);
    },
  });

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const s = ptr.state;
    rate = damp(rate, (hovered ? 0.03 : 0.32) * kit.motion + boost, 4, dt);
    boost = damp(boost, 0, 1.6, dt);
    phase += rate * dt;
    const spin = phase * 0.12;

    let found: Slot | null = null;
    for (const slot of slots) {
      const raw = slot.j + phase;
      slot.je = mod(raw, rings);
      slot.wraps = Math.floor(raw / rings);
      slot.item = itemFor(slot.arm, slot.j, slot.wraps);
      const rho = RHO0 * Math.pow(GROWTH, slot.je);
      const theta = (slot.arm * Math.PI * 2) / ARMS + slot.je * TWIST + spin;
      slot.x = eye.x + Math.cos(theta) * rho;
      slot.y = eye.y + Math.sin(theta) * rho;
      slot.r = rho * SIZE;
      if (s.inside && !s.down && slot.r > 16 && Math.hypot(s.x - slot.x, s.y - slot.y) < slot.r) found = slot;
    }
    hovered = found;
    setHovering(canvas, !!hovered);
    slots.sort((a, b) => a.je - b.je);

    let count = 0;
    for (const slot of slots) {
      slot.hover = damp(slot.hover, slot === hovered ? 1 : 0, 10, dt);
      const emerge = clamp((slot.je - 6.5) / 2.5, 0, 1);
      const leave = 1 - clamp((slot.je - (rings - 1.2)) / 1.2, 0, 1);
      const alpha = emerge * leave * sideMask(kit, slot.x, slot.y);
      const off =
        slot.x < -slot.r || slot.x > kit.width + slot.r || slot.y < -slot.r || slot.y > kit.height + slot.r;
      if (alpha <= 0.01 || off) continue;
      const o = count * STRIDE;
      const d = inst.data;
      d[o] = slot.x;
      d[o + 1] = slot.y;
      d[o + 2] = slot.r * (1 + slot.hover * 0.06);
      d[o + 3] = slot.je * 0.45 + slot.arm;
      d[o + 4] = slot.hover;
      d[o + 5] = alpha;
      d[o + 6] = 1;
      kit.tile(d, o + 8, slot.item);
      count++;
    }

    ground.use();
    gl.uniform2f(ground.u('uRes'), kit.width, kit.height);
    gl.uniform2f(ground.u('uEye'), eye.x, eye.y);
    gl.uniform1f(ground.u('uPhase'), phase);
    gl.uniform1f(ground.u('uSpin'), spin);
    gl.uniform1f(ground.u('uTime'), time);
    kit.fullscreen();

    flat.use();
    gl.uniform2f(flat.u('uRes'), kit.width, kit.height);
    kit.sampler(flat, 'uAtlas', kit.atlas, 0);
    inst.draw(count);

    const h = hovered as Slot | null;
    if (h) ui.hover(items[h.item], h.x, h.y - h.r);
    else ui.hover(null);
  });

  return () => {
    stop();
    ptr.destroy();
    window.removeEventListener('scroll', onScroll);
    kit.destroy();
  };
};

export default concept;
