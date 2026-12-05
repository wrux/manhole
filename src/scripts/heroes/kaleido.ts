/**
 * Kaleidoscope: one cover at a time, folded into a slowly turning rose window
 * around a cream plate that carries the headline. Each new cover blooms out
 * from the plate. The pointer shifts the cut; a click opens the cover.
 */
import { FULLSCREEN_VERTEX, HEAD, Kit } from './kit';
import { type Concept, damp, loop, pointer, setHovering } from './shared';

const fragment = /* glsl */ `${HEAD}
in vec2 vUv;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec2 uRes;
uniform vec2 uCentre;
uniform vec2 uPointer;
uniform float uPlate;
uniform float uBloom;
uniform float uTime;
uniform float uHover;
out vec4 outColor;

const float SEGMENTS = 12.0;
const float TAU = 6.2831853;

vec3 fold(sampler2D tex, vec2 p, float seed) {
  float r = length(p);
  float seg = TAU / SEGMENTS;
  float a = atan(p.y, p.x) + uTime * 0.035;
  a = abs(mod(a, seg) - seg * 0.5);
  vec2 q = r * vec2(cos(a), sin(a));
  float turn = uTime * 0.06 + seed;
  mat2 m = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
  vec2 uv = 0.5 + m * (q * 0.62) + uPointer * 0.16 + 0.1 * vec2(cos(uTime * 0.09 + seed), sin(uTime * 0.11));
  // Explicit gradients: the fold lines would otherwise pick the wrong mip.
  vec2 g = vec2(0.62 / min(uRes.x, uRes.y));
  return textureGrad(tex, uv, vec2(g.x, 0.0), vec2(0.0, g.y)).rgb;
}

void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 d = px - uCentre;
  float dist = length(d);
  vec2 p = d / min(uRes.x, uRes.y);
  float r = length(p);

  vec3 a = fold(uA, p, 0.0);
  vec3 b = fold(uB, p, 2.4);
  // The next cover blooms outwards from the plate.
  float front = uBloom * 1.9;
  float bloom = 1.0 - smoothstep(front - 0.22, front, r);
  vec3 col = mix(a, b, bloom);
  col = mix(col, CREAM, (1.0 - smoothstep(0.0, 0.05, abs(r - front + 0.03))) * step(0.001, uBloom) * 0.5);

  // Leading: ink lines along the folds and a few concentric rings.
  float seg = TAU / SEGMENTS;
  float ang = atan(p.y, p.x) + uTime * 0.035;
  float spoke = abs(mod(ang, seg * 0.5) - seg * 0.25) - seg * 0.25;
  float lead = 1.0 - smoothstep(0.0, 1.6, abs(spoke) * dist);
  float ringPos = dist / uPlate;
  float ring = abs(fract(ringPos * 1.5) - 0.5) * uPlate / 1.5;
  lead = max(lead, (1.0 - smoothstep(0.6, 2.0, ring)) * step(1.2, ringPos));
  col = mix(col, INK, lead * 0.55);
  col *= 1.0 - 0.28 * smoothstep(0.35, 1.1, r);
  col *= 1.0 + uHover * 0.06;

  // The plate: cream, with the bezel and rim of a cover.
  float edge = dist - uPlate;
  col = mix(col, RUST, 1.0 - smoothstep(0.0, 1.5, abs(edge - 30.0) - 1.5));
  col = mix(col, INK, 1.0 - smoothstep(0.0, 1.5, edge - 20.0));
  col = mix(col, CREAM, 1.0 - smoothstep(0.0, 1.5, edge - 8.0));
  col = mix(col, INK, (1.0 - smoothstep(0.0, 1.5, abs(edge + 14.0) - 1.0)) * 0.9);

  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

const HOLD = 5.5;
const BLOOM = 1.8;

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const program = kit.program(FULLSCREEN_VERTEX, fragment);

  const photos = new Map<number, ReturnType<Kit['photo']>>();
  const photo = (i: number) => {
    if (!photos.has(i)) photos.set(i, kit.photo(items[i].big ?? items[i].thumb.l));
    return photos.get(i)!;
  };
  const step = (i: number) => (i + 7) % items.length;
  let current = 0;
  let upcoming = step(current);
  photo(current);
  photo(upcoming);

  const centre = { x: 0, y: 0 };
  let plate = 300;
  kit.onResize(() => {
    centre.x = kit.width / 2;
    centre.y = kit.height / 2 + 24;
    plate = Math.min(kit.height * 0.41, kit.width * 0.46);
  });

  const look = { x: 0, y: 0 };
  let hold = HOLD;
  let bloom = 0;
  let hover = 0;
  const outside = (x: number, y: number) => Math.hypot(x - centre.x, y - centre.y) > plate + 22;
  const ptr = pointer(canvas, {
    tap(x, y) {
      if (outside(x, y)) ui.open(items[current]);
    },
  });

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const s = ptr.state;
    look.x = damp(look.x, s.inside ? s.x / kit.width - 0.5 : 0, 3, dt);
    look.y = damp(look.y, s.inside ? s.y / kit.height - 0.5 : 0, 3, dt);
    const over = s.inside && outside(s.x, s.y);
    hover = damp(hover, over ? 1 : 0, 8, dt);
    setHovering(canvas, over);

    if (bloom > 0) {
      bloom += dt / BLOOM;
      if (bloom >= 1) {
        current = upcoming;
        upcoming = step(current);
        photo(upcoming);
        bloom = 0;
        hold = HOLD;
      }
    } else if (photo(current).ready) {
      hold -= dt * kit.motion;
      if (hold <= 0 && photo(upcoming).ready) bloom = 0.0001;
    }

    program.use();
    gl.uniform2f(program.u('uRes'), kit.width, kit.height);
    gl.uniform2f(program.u('uCentre'), centre.x, centre.y);
    gl.uniform2f(program.u('uPointer'), look.x, look.y);
    gl.uniform1f(program.u('uPlate'), plate);
    gl.uniform1f(program.u('uBloom'), bloom);
    gl.uniform1f(program.u('uTime'), time * (kit.motion || 0.15));
    gl.uniform1f(program.u('uHover'), hover);
    kit.sampler(program, 'uA', photo(current).texture, 0);
    kit.sampler(program, 'uB', photo(upcoming).texture, 1);
    kit.fullscreen();

    if (over) ui.hover(items[bloom > 0.5 ? upcoming : current], s.x, s.y - 18);
    else ui.hover(null);
  });

  return () => {
    stop();
    ptr.destroy();
    kit.destroy();
  };
};

export default concept;
