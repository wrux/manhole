/**
 * The shaft: you have lifted the lid and are falling through the archive. A
 * brick-lined shaft streams past while covers drift up out of the dark. The
 * pointer steers; scrolling makes you fall faster.
 */
import { mat4, multiply, perspective, transform } from '~/scripts/street/math';
import { COVER, FULLSCREEN_VERTEX, HEAD, INSTANCE_INPUTS, Kit, QUAD_EXTENT, STRIDE } from './kit';
import { type Concept, clamp, damp, loop, pointer, rand, setHovering } from './shared';

const COUNT = 64;
const DEPTH = 48;
const FOV = (64 * Math.PI) / 180;
const RADIUS = 0.46;

const wallFragment = /* glsl */ `${HEAD}
in vec2 vNdc;
uniform vec2 uLens;
uniform vec3 uCam;
uniform float uTime;
out vec4 outColor;

const float R = 3.0;
const float BRICKS = 30.0;
const vec3 DEEP = vec3(0.028, 0.042, 0.056);

void main() {
  vec3 d = normalize(vec3(vNdc * uLens, -1.0));
  vec2 o = uCam.xy;
  float a = dot(d.xy, d.xy);
  float b = dot(o, d.xy);
  float c = dot(o, o) - R * R;
  float t = (-b + sqrt(max(b * b - a * c, 0.0))) / max(a, 1e-5);
  vec3 hit = vec3(o, 0.0) + d * t;
  float z = hit.z - uCam.z;

  // Brick courses in a running bond.
  float v = z / 0.52;
  float row = floor(v);
  float u = atan(hit.y, hit.x) / 6.2831853 * BRICKS + mod(row, 2.0) * 0.5;
  vec2 cell = vec2(mod(floor(u), BRICKS), row);
  vec2 f = vec2(fract(u), fract(v));
  float joint = min(min(f.x, 1.0 - f.x) * (6.2831853 * R / BRICKS), min(f.y, 1.0 - f.y) * 0.52);
  float blur = 0.012 + t * t * 0.0016;
  float mortar = (1.0 - smoothstep(0.028, 0.028 + blur, joint)) * exp(-t * 0.05);

  float tone = hash(cell);
  vec3 brick = mix(vec3(0.125, 0.165, 0.205), vec3(0.185, 0.235, 0.285), tone);
  brick = mix(brick, RUST * 0.5, step(0.93, hash(cell + 7.3)) * 0.7);
  brick *= 0.92 + 0.16 * smoothstep(0.0, 0.25, joint);
  vec3 col = mix(brick, vec3(0.05, 0.068, 0.088), mortar);

  // Daylight from the open lid behind you, lamps every few metres below.
  col *= 0.5 + 1.3 * exp(-t * 0.16);
  float lamp = abs(fract(z / 12.0 + 0.5) - 0.5) * 12.0;
  col += MUSTARD * (exp(-lamp * 1.5) * 0.38 + (1.0 - smoothstep(0.03, 0.09, lamp)) * 0.7) * exp(-t * 0.045);

  col = mix(DEEP, col, exp(-t * 0.062));
  col *= 1.0 - 0.3 * dot(vNdc, vNdc) * 0.5;
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (2.0 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

// iA: x, y, z, radius. iB: rotation, hover, alpha, fog.
const coverVertex = /* glsl */ `${HEAD}${INSTANCE_INPUTS}
uniform mat4 uViewProj;
out vec2 vUv;
out vec4 vTile;
out vec4 vB;
void main() {
  vec2 uv = aCorner * ${QUAD_EXTENT.toFixed(2)};
  gl_Position = uViewProj * vec4(iA.xyz + vec3(uv * iA.w, 0.0), 1.0);
  vUv = uv;
  vTile = iTile;
  vB = iB;
}
`;

const coverFragment = /* glsl */ `${HEAD}${COVER}
in vec2 vUv;
in vec4 vTile;
in vec4 vB;
out vec4 outColor;
void main() {
  vec4 c = cover(vUv, vTile, vB.x, vB.y);
  float a = c.a * vB.z;
  if (a <= 0.002) discard;
  vec3 col = mix(c.rgb, vec3(0.028, 0.042, 0.056), vB.w);
  outColor = vec4(col * a, a);
}
`;

type Disc = { x: number; y: number; z: number; item: number; rot: number; spin: number; hover: number; sx: number; sy: number; sr: number };

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const wall = kit.program(FULLSCREEN_VERTEX, wallFragment);
  const cover = kit.program(coverVertex, coverFragment);
  const inst = kit.instances(COUNT);

  let nextItem = 0;
  const discs: Disc[] = Array.from({ length: COUNT }, (_, i) => {
    const angle = rand(i * 3 + 1) * Math.PI * 2;
    const dist = 1.05 + rand(i * 3 + 2) * 1.3;
    return {
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      z: -((i + rand(i * 3 + 3) * 0.6) / COUNT) * DEPTH,
      item: nextItem++ % items.length,
      rot: rand(i + 40) * 6.28,
      spin: (rand(i + 80) - 0.5) * 0.5,
      hover: 0,
      sx: 0,
      sy: 0,
      sr: 0,
    };
  });

  const proj = mat4();
  const view = mat4();
  const viewProj = mat4();
  const lens: [number, number] = [1, 1];
  kit.onResize(() => {
    perspective(proj, FOV, kit.width / kit.height, 0.05, 80);
    lens[1] = Math.tan(FOV / 2);
    lens[0] = lens[1] * (kit.width / kit.height);
  });

  const cam = { x: 0, y: 0 };
  let travel = 0;
  let speed = 3;
  let boost = 0;
  let hovered: Disc | null = null;
  let lastScroll = window.scrollY;
  const onScroll = () => {
    boost = clamp(boost + Math.abs(window.scrollY - lastScroll) * 0.06, 0, 14);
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
    const tx = s.inside ? (s.x / kit.width - 0.5) * 1.5 : Math.sin(time * 0.21) * 0.35;
    const ty = s.inside ? -(s.y / kit.height - 0.5) * 1.5 : Math.cos(time * 0.17) * 0.3;
    cam.x = damp(cam.x, tx, 2.5, dt);
    cam.y = damp(cam.y, ty, 2.5, dt);
    speed = damp(speed, (hovered ? 0.35 : 3) * kit.motion + boost, 3, dt);
    boost = damp(boost, 0, 2, dt);
    travel += speed * dt;

    view[12] = -cam.x;
    view[13] = -cam.y;
    multiply(viewProj, proj, view);

    hovered = null;
    for (const d of discs) {
      d.z += speed * dt;
      d.rot += d.spin * dt;
      if (d.z > 0.4) {
        d.z -= DEPTH;
        d.item = nextItem++ % items.length;
      }
      const c = transform(viewProj, d.x, d.y, d.z);
      d.sr = 0;
      if (c[3] > 0.3) {
        d.sx = ((c[0] / c[3]) * 0.5 + 0.5) * kit.width;
        d.sy = (1 - (c[1] / c[3]) * 0.5 - 0.5) * kit.height;
        d.sr = ((RADIUS / lens[1] / c[3]) * kit.height) / 2;
      }
    }
    discs.sort((a, b) => a.z - b.z);
    if (s.inside && !s.down) {
      for (const d of discs) {
        if (d.sr > 14 && d.z < -2.6 && Math.hypot(s.x - d.sx, s.y - d.sy) < d.sr) hovered = d;
      }
    }
    setHovering(canvas, !!hovered);

    discs.forEach((d, i) => {
      d.hover = damp(d.hover, d === hovered ? 1 : 0, 10, dt);
      const o = i * STRIDE;
      const data = inst.data;
      data[o] = d.x;
      data[o + 1] = d.y;
      data[o + 2] = d.z;
      data[o + 3] = RADIUS * (1 + d.hover * 0.08);
      data[o + 4] = d.rot;
      data[o + 5] = d.hover;
      const fadeIn = clamp((d.z + DEPTH) / 12, 0, 1);
      const fadeOut = 1 - clamp((d.z + 3.2) / 2.2, 0, 1);
      data[o + 6] = fadeIn * fadeOut;
      data[o + 7] = (1 - Math.exp(d.z * 0.06)) * (1 - d.hover * 0.5);
      kit.tile(data, o + 8, d.item);
    });

    wall.use();
    gl.uniform2f(wall.u('uLens'), lens[0], lens[1]);
    gl.uniform3f(wall.u('uCam'), cam.x, cam.y, travel);
    gl.uniform1f(wall.u('uTime'), time);
    kit.fullscreen();

    cover.use();
    gl.uniformMatrix4fv(cover.u('uViewProj'), false, viewProj);
    kit.sampler(cover, 'uAtlas', kit.atlas, 0);
    inst.draw(COUNT);

    const h = hovered as Disc | null;
    if (h) ui.hover(items[h.item], h.sx, h.sy - h.sr);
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
