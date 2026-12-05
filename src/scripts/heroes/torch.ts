/**
 * Night walk: a dark street seen from above. A torch beam follows the pointer
 * (and wanders by itself when left alone), finding covers in the paving.
 */
import { FLAT_FRAGMENT, FLAT_VERTEX, FULLSCREEN_VERTEX, HEAD, Kit, STRIDE, cellItem, staggeredCells } from './kit';
import { type Concept, clamp, damp, loop, pointer, setHovering } from './shared';

const groundFragment = /* glsl */ `${HEAD}
in vec2 vUv;
uniform vec2 uRes;
uniform vec2 uOffset;
out vec4 outColor;
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes - uOffset;
  // Flagstones in a running bond.
  vec2 size = vec2(118.0, 59.0);
  float row = floor(px.y / size.y);
  vec2 p = vec2(px.x + mod(row, 2.0) * size.x * 0.5, px.y);
  vec2 cell = floor(p / size);
  vec2 f = fract(p / size) * size;
  float joint = min(min(f.x, size.x - f.x), min(f.y, size.y - f.y));
  float tone = hash(cell);
  vec3 stone = mix(vec3(0.52, 0.55, 0.57), vec3(0.68, 0.69, 0.68), tone);
  stone *= 0.94 + 0.06 * hash(floor(px / 3.0));
  vec3 col = mix(vec3(0.2, 0.22, 0.24), stone, smoothstep(1.0, 3.0, joint));
  outColor = vec4(col, 1.0);
}
`;

const lightFragment = /* glsl */ `${HEAD}
in vec2 vUv;
uniform sampler2D uScene;
uniform vec2 uRes;
uniform vec2 uTorch;
uniform float uRadius;
uniform float uTime;
out vec4 outColor;
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec3 scene = texture(uScene, vUv).rgb;
  float d = length(px - uTorch) / uRadius;

  // Moonlight: cold, flat, barely there.
  float lum = dot(scene, vec3(0.3, 0.59, 0.11));
  vec3 col = mix(vec3(lum), scene, 0.3) * vec3(0.5, 0.68, 1.0) * 0.085;

  // The beam: a hot core with the faint rings a real reflector throws.
  float core = exp(-d * d * 1.7);
  core *= 0.93 + 0.07 * cos(d * 16.0);
  float spill = 0.16 / (1.0 + d * d * 2.5);
  float flicker = 0.97 + 0.03 * sin(uTime * 13.0) * sin(uTime * 7.3);
  col += scene * vec3(1.0, 0.94, 0.8) * (core * 1.12 + spill) * flicker;

  col *= 1.0 - 0.35 * smoothstep(0.4, 1.3, length(vUv - 0.5) * 1.5);
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (2.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const ground = kit.program(FULLSCREEN_VERTEX, groundFragment);
  const flat = kit.program(FLAT_VERTEX, FLAT_FRAGMENT);
  const light = kit.program(FULLSCREEN_VERTEX, lightFragment);
  const scene = kit.target();
  const inst = kit.instances(500);

  const offset = { x: 0, y: 0 };
  const torch = { x: kit.width * 0.5, y: kit.height * 0.6 };
  const hover = new Map<string, number>();
  let hovered: { key: string; item: number; x: number; y: number; r: number } | null = null;
  let idle = 10;
  let lastX = -1;
  let lastY = -1;

  const ptr = pointer(canvas, {
    tap() {
      if (hovered) ui.open(items[hovered.item]);
    },
  });

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const { width: w, height: h } = kit;
    const s = ptr.state;
    if (s.inside && (s.x !== lastX || s.y !== lastY)) idle = 0;
    else idle += dt;
    lastX = s.x;
    lastY = s.y;

    // Follow the pointer; after a pause, sweep the street in a slow figure.
    const wander = !s.inside || idle > 3;
    const tx = wander ? w * (0.5 + 0.36 * Math.sin(time * 0.33)) : s.x;
    const ty = wander ? h * (0.56 + 0.3 * Math.sin(time * 0.52 + 1.3)) : s.y;
    torch.x = damp(torch.x, tx, wander ? 1.6 : 9, dt);
    torch.y = damp(torch.y, ty, wander ? 1.6 : 9, dt);
    const beam = clamp(Math.max(w, h) * 0.2, 190, 330);

    offset.x += 4 * dt * kit.motion;
    offset.y += 11 * dt * kit.motion;

    const cell = clamp(w / 9, 112, 170);
    const radius = cell * 0.39;
    let count = 0;
    let found: typeof hovered = null;
    staggeredCells(w, h, cell, offset.x, offset.y, radius * 1.2, (col, row, x, y) => {
      if (count >= inst.max) return;
      const key = `${col},${row}`;
      const item = cellItem(col, row, items.length);
      const lit = Math.exp(-(((x - torch.x) ** 2 + (y - torch.y) ** 2) / (beam * beam)) * 1.7);
      if (s.inside && !s.down && !wander && Math.hypot(s.x - x, s.y - y) < radius) found = { key, item, x, y, r: radius };
      const hv = damp(hover.get(key) ?? 0, hovered?.key === key ? 1 : 0, 10, dt);
      if (hv > 0.001) hover.set(key, hv);
      else hover.delete(key);
      const o = count * STRIDE;
      const d = inst.data;
      d[o] = x;
      d[o + 1] = y;
      // Covers swell a little as the beam crosses them.
      d[o + 2] = radius * (1 + lit * 0.09 + hv * 0.06);
      d[o + 3] = ((col * 37 + row * 91) % 13) * 0.11 - 0.7;
      d[o + 4] = hv;
      d[o + 5] = 1;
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
    light.use();
    gl.uniform2f(light.u('uRes'), w, h);
    gl.uniform2f(light.u('uTorch'), torch.x, torch.y);
    gl.uniform1f(light.u('uRadius'), beam);
    gl.uniform1f(light.u('uTime'), time);
    kit.sampler(light, 'uScene', scene.texture, 0);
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
