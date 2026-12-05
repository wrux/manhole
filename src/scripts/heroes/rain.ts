/**
 * Rain: the pavement from directly above, under a film of water. Raindrops
 * and the pointer send out rings that refract the covers beneath them.
 */
import {
  FLAT_FRAGMENT,
  FLAT_VERTEX,
  FULLSCREEN_VERTEX,
  HEAD,
  Kit,
  SEIGAIHA,
  STRIDE,
  cellItem,
  staggeredCells,
} from './kit';
import { type Concept, clamp, damp, loop, pointer, setHovering } from './shared';

const DROPS = 24;

const groundFragment = /* glsl */ `${HEAD}${SEIGAIHA}
in vec2 vUv;
uniform vec2 uRes;
uniform vec2 uOffset;
out vec4 outColor;
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes - uOffset;
  float pattern = seigaiha(vec2(px.x, -px.y) / 62.0);
  outColor = vec4(mix(CREAM, SLATE, pattern * mix(0.07, 0.2, smoothstep(0.75, 0.35, vUv.y))), 1.0);
}
`;

const waterFragment = /* glsl */ `${HEAD}
in vec2 vUv;
uniform sampler2D uScene;
uniform vec2 uRes;
uniform float uTime;
uniform vec4 uDrops[${DROPS}];
out vec4 outColor;

void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 slope = vec2(0.0);
  float height = 0.0;
  for (int i = 0; i < ${DROPS}; i++) {
    vec4 drop = uDrops[i];
    float age = uTime - drop.z;
    if (age < 0.0 || age > 5.0) continue;
    vec2 v = px - drop.xy;
    float dist = length(v) + 1e-3;
    float x = dist - age * 170.0;
    float envelope = exp(-x * x / 3600.0) * exp(-age * 0.95) * smoothstep(0.0, 0.12, age) * drop.w;
    slope += v / dist * cos(x * 0.15) * envelope;
    height += sin(x * 0.15) * envelope;
  }

  vec2 uv = vUv + slope * vec2(1.0, -1.0) * 16.0 / uRes;
  vec3 col = texture(uScene, uv).rgb;

  // A low sun glints off the faces of the rings that tilt towards it.
  vec3 n = normalize(vec3(slope * 1.5, 1.0));
  float glint = pow(max(dot(n, normalize(vec3(-0.55, -0.62, 0.56))), 0.0), 22.0);
  col *= 1.0 - 0.1 * height;
  col = mix(col, SLATE, clamp(abs(height), 0.0, 1.0) * 0.1);
  col += glint * 0.6;
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const ground = kit.program(FULLSCREEN_VERTEX, groundFragment);
  const flat = kit.program(FLAT_VERTEX, FLAT_FRAGMENT);
  const water = kit.program(FULLSCREEN_VERTEX, waterFragment);
  const scene = kit.target();
  const inst = kit.instances(400);

  const drops = new Float32Array(DROPS * 4).fill(-100);
  let dropIndex = 0;
  let clock = 0;
  const addDrop = (x: number, y: number, strength: number) => {
    drops.set([x, y, clock, strength], dropIndex * 4);
    dropIndex = (dropIndex + 1) % DROPS;
  };

  const offset = { x: 0, y: 0 };
  const hover = new Map<string, number>();
  let hovered: { key: string; item: number; x: number; y: number; r: number } | null = null;
  let trail = 0;
  let nextRain = 0.4;

  const ptr = pointer(canvas, {
    tap(x, y) {
      if (hovered) ui.open(items[hovered.item]);
      else addDrop(x, y, 1.7);
    },
  });
  let lastX = 0;
  let lastY = 0;

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    clock = time;
    const { width: w, height: h } = kit;
    const s = ptr.state;

    // The pointer drags a finger through the water.
    if (s.inside) {
      trail += Math.hypot(s.x - lastX, s.y - lastY);
      if (trail > 46) {
        addDrop(s.x, s.y, 0.75);
        trail = 0;
      }
    }
    lastX = s.x;
    lastY = s.y;
    nextRain -= dt * (kit.motion || 0.25);
    if (nextRain <= 0) {
      addDrop(Math.random() * w, Math.random() * h, 0.55 + Math.random() * 0.75);
      nextRain = 0.22 + Math.random() * 0.5;
    }

    offset.x += 7 * dt * kit.motion;
    offset.y += 13 * dt * kit.motion;

    const cell = clamp(w / 8.5, 124, 190);
    const radius = cell * 0.4;
    let count = 0;
    let found: typeof hovered = null;
    staggeredCells(w, h, cell, offset.x, offset.y, radius, (col, row, x, y) => {
      if (count >= inst.max) return;
      // Covers thin out towards the headline.
      const t = clamp((y - h * 0.4) / (h * 0.24), 0, 1);
      const mask = t * t * (3 - 2 * t);
      if (mask <= 0.01) return;
      const key = `${col},${row}`;
      const r = radius * (0.3 + 0.7 * mask);
      const item = cellItem(col, row, items.length);
      if (s.inside && !s.down && mask > 0.5 && Math.hypot(s.x - x, s.y - y) < r) found = { key, item, x, y, r };
      const hv = damp(hover.get(key) ?? 0, hovered?.key === key ? 1 : 0, 10, dt);
      if (hv > 0.001) hover.set(key, hv);
      else hover.delete(key);
      const o = count * STRIDE;
      const d = inst.data;
      d[o] = x;
      d[o + 1] = y;
      d[o + 2] = r * (1 + hv * 0.07);
      d[o + 3] = ((col * 37 + row * 91) % 13) * 0.11 - 0.7;
      d[o + 4] = hv;
      d[o + 5] = mask;
      d[o + 6] = 1;
      kit.tile(d, o + 8, item);
      count++;
    });
    hovered = found;
    setHovering(canvas, !!hovered);

    kit.bind(scene);
    ground.use();
    gl.uniform2f(ground.u('uRes'), w, h);
    gl.uniform2f(ground.u('uOffset'), offset.x, offset.y);
    kit.fullscreen();
    flat.use();
    gl.uniform2f(flat.u('uRes'), w, h);
    kit.sampler(flat, 'uAtlas', kit.atlas, 0);
    inst.draw(count);

    kit.bind(null);
    water.use();
    gl.uniform2f(water.u('uRes'), w, h);
    gl.uniform1f(water.u('uTime'), time);
    gl.uniform4fv(water.u('uDrops'), drops);
    kit.sampler(water, 'uScene', scene.texture, 0);
    kit.fullscreen();

    const hv = hovered as { item: number; x: number; y: number; r: number } | null;
    if (hv) ui.hover(items[hv.item], hv.x, hv.y - hv.r);
    else ui.hover(null);
  });

  return () => {
    stop();
    ptr.destroy();
    kit.destroy();
  };
};

export default concept;
