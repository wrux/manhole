/**
 * Cast iron: one giant cover, its photograph turned back into relief. The
 * pointer is the light, raking across the casting. Every few seconds the
 * cover rolls aside to show the next one seated beneath; drag to roll it.
 */
import { FULLSCREEN_VERTEX, HEAD, Kit, SEIGAIHA } from './kit';
import { type Concept, clamp, damp, loop, pointer, setHovering } from './shared';

const fragment = /* glsl */ `${HEAD}${SEIGAIHA}
in vec2 vUv;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec2 uRes;
uniform vec2 uSeat;
uniform vec2 uLight;
uniform float uRadius;
uniform float uRoll;
uniform float uHover;
uniform float uTime;
out vec4 outColor;

float lum(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

vec2 photoUv(vec2 q, float rot) {
  float c = cos(rot);
  float s = sin(rot);
  vec2 p = mat2(c, -s, s, c) * q;
  return p / 0.86 * 0.47 + 0.5;
}

// q: position on the disc in radii, y down. Returns straight colour + alpha.
vec4 casting(sampler2D tex, vec2 q, float rot, vec2 px, float hover) {
  float r = length(q);
  float e = 1.5 / uRadius;
  vec2 uv = photoUv(q, rot);
  vec3 base = texture(tex, uv).rgb;

  // Relief from brightness: bright metal stands proud.
  float bias = 1.2;
  float hl = lum(texture(tex, photoUv(q - vec2(e, 0.0), rot), bias).rgb);
  float hr = lum(texture(tex, photoUv(q + vec2(e, 0.0), rot), bias).rgb);
  float hu = lum(texture(tex, photoUv(q - vec2(0.0, e), rot), bias).rgb);
  float hd = lum(texture(tex, photoUv(q + vec2(0.0, e), rot), bias).rgb);
  vec3 n = normalize(vec3((hl - hr) * 5.5, (hu - hd) * 5.5, 1.0));

  vec3 toLight = normalize(vec3((uLight - px) / uRadius, 0.7));
  float diffuse = max(dot(n, toLight), 0.0);
  vec3 halfway = normalize(toLight + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, halfway), 0.0), 34.0);
  float reach = 1.0 / (1.0 + dot((uLight - px) / uRadius, (uLight - px) / uRadius) * 0.35);

  vec3 col = base * (0.42 + 1.05 * diffuse * (0.55 + 0.45 * reach));
  col += vec3(1.0, 0.95, 0.86) * spec * 0.42 * reach * (0.35 + lum(base));
  col *= mix(1.0, 0.72, smoothstep(0.55, 0.86, r));

  float w = 1.5 / uRadius;
  col = mix(col, CREAM, smoothstep(0.86 - w, 0.86 + w, r));
  col = mix(col, mix(INK, RUST, hover), smoothstep(0.905 - w, 0.905 + w, r));
  return vec4(col, 1.0 - smoothstep(1.0 - w, 1.0 + w, r));
}

void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  float pattern = seigaiha(vec2(px.x, -px.y) / 62.0);
  vec3 col = mix(CREAM, SLATE, pattern * 0.13);

  vec2 top = uSeat + vec2(uRoll, 0.0);
  float rolled = smoothstep(0.0, uRadius * 1.6, uRoll);

  // The next cover, seated; it comes into the light as the top one leaves.
  vec2 qb = (px - uSeat) / uRadius;
  col = mix(col, INK, (1.0 - smoothstep(0.98, 1.1, length(qb))) * 0.3);
  vec4 below = casting(uB, qb, 0.0, px, 0.0);
  below.rgb *= mix(0.62, 1.0, rolled);
  col = mix(col, below.rgb, below.a);

  // The top cover's shadow, then the cover itself, turning as it rolls.
  vec2 qs = (px - top - vec2(uRadius * 0.035, uRadius * 0.06)) / uRadius;
  col = mix(col, INK * 0.6, (1.0 - smoothstep(0.86, 1.14, length(qs))) * 0.42);
  vec4 above = casting(uA, (px - top) / uRadius, uRoll / uRadius, px, uHover);
  col = mix(col, above.rgb, above.a);

  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

const HOLD = 5;

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const program = kit.program(FULLSCREEN_VERTEX, fragment);

  const photos = new Map<number, ReturnType<Kit['photo']>>();
  const photo = (i: number) => {
    if (!photos.has(i)) photos.set(i, kit.photo(items[i].big ?? items[i].thumb.l));
    return photos.get(i)!;
  };
  const step = (i: number) => (i + 5) % items.length;
  let current = 0;
  let upcoming = step(current);
  photo(current);
  photo(upcoming);

  const seat = { x: 0, y: 0 };
  let radius = 300;
  let exit = 1000;
  kit.onResize(() => {
    const { width: w, height: h } = kit;
    if (kit.wide) {
      radius = Math.min(h * 0.41, w * 0.27);
      seat.x = w * 0.72;
      seat.y = h * 0.53;
    } else {
      radius = Math.min(w * 0.44, h * 0.24);
      seat.x = w * 0.5;
      seat.y = h * 0.76;
    }
    exit = w - seat.x + radius * 1.25;
  });

  let roll = 0;
  let velocity = 0;
  let rolling = false;
  let hold = HOLD;
  let hover = 0;
  const light = { x: kit.width * 0.4, y: kit.height * 0.2 };
  const onDisc = (x: number, y: number) => Math.hypot(x - seat.x - roll, y - seat.y) < radius;
  let grabbed = false;

  const ptr = pointer(canvas, {
    down(x, y) {
      grabbed = !rolling && onDisc(x, y);
    },
    drag(dx) {
      if (grabbed) roll = Math.max(0, roll + dx);
    },
    release(vx) {
      if (!grabbed) return;
      grabbed = false;
      if (roll > radius * 0.3 || vx > 500) {
        rolling = true;
        velocity = Math.max(vx, 300);
      }
    },
    tap(x, y) {
      grabbed = false;
      if (onDisc(x, y)) ui.open(items[current]);
    },
  });

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const s = ptr.state;

    // Light: the pointer, or a slow orbit when there isn't one.
    const lx = s.inside ? s.x : seat.x + Math.cos(time * 0.5) * radius * 1.3;
    const ly = s.inside ? s.y : seat.y + Math.sin(time * 0.5) * radius * 1.1 - radius * 0.3;
    light.x = damp(light.x, lx, 6, dt);
    light.y = damp(light.y, ly, 6, dt);

    if (rolling) {
      // Gathers speed like something heavy.
      velocity += radius * 5 * dt;
      roll += velocity * dt;
      if (roll >= exit) {
        current = upcoming;
        upcoming = step(current);
        photo(upcoming);
        roll = 0;
        velocity = 0;
        rolling = false;
        hold = HOLD;
      }
    } else if (!s.down) {
      roll = damp(roll, 0, 9, dt);
      const over = s.inside && onDisc(s.x, s.y);
      if (!over && photo(current).ready) hold -= dt * kit.motion;
      if (hold <= 0 && photo(upcoming).ready) {
        rolling = true;
        velocity = 0;
      }
    }

    const over = s.inside && !rolling && onDisc(s.x, s.y);
    hover = damp(hover, over ? 1 : 0, 10, dt);
    setHovering(canvas, over && !s.down);

    program.use();
    gl.uniform2f(program.u('uRes'), kit.width, kit.height);
    gl.uniform2f(program.u('uSeat'), seat.x, seat.y);
    gl.uniform2f(program.u('uLight'), light.x, light.y);
    gl.uniform1f(program.u('uRadius'), radius);
    gl.uniform1f(program.u('uRoll'), roll);
    gl.uniform1f(program.u('uHover'), hover);
    gl.uniform1f(program.u('uTime'), time);
    kit.sampler(program, 'uA', photo(current).texture, 0);
    kit.sampler(program, 'uB', photo(upcoming).texture, 1);
    kit.fullscreen();

    if (over && !s.down) ui.hover(items[current], clamp(seat.x + roll, 140, kit.width - 140), Math.max(120, seat.y - radius));
    else ui.hover(null);
  });

  return () => {
    stop();
    ptr.destroy();
    kit.destroy();
  };
};

export default concept;
