/**
 * Flip board: a wall of covers that turn like coins. Waves roll across the
 * board, each coin showing a different cover on its back; coins also turn as
 * the pointer leaves them.
 */
import { COVER, HEAD, Kit, STRIDE, flatVertex, sideMask } from './kit';
import { type Concept, type HeroItem, type HeroUI, clamp, damp, loop, pointer, setHovering } from './shared';

const EXTENT = 1.45;

// iA: x, y, radius, flip angle. iB: hover, mask. iTile: front. iC: back.
const coinFragment = /* glsl */ `${HEAD}${COVER}
in vec2 vUv;
in vec4 vTile;
in vec4 vA;
in vec4 vB;
in vec4 vC;
out vec4 outColor;

void over(inout vec4 dst, vec3 rgb, float a) {
  dst = vec4(rgb * a + dst.rgb * (1.0 - a), a + dst.a * (1.0 - a));
}

void main() {
  float phi = vA.w;
  float c = cos(phi);
  float s = sin(phi);
  float ac = max(abs(c), 0.03);
  vec2 q = vUv;

  vec4 col = vec4(0.0);

  // Contact shadow: narrows with the coin, sits a little below it.
  float sd = length(vec2(q.x / (ac * 0.85 + 0.15), q.y + 0.13));
  over(col, INK, (1.0 - smoothstep(0.8, 1.32, sd)) * 0.24);

  // The coin's edge, seen as it turns.
  float thick = 0.06 * s;
  float ex = max(abs(q.x) - thick, 0.0) / ac;
  float edge = 1.0 - aa(1.0, length(vec2(ex, q.y)));
  over(col, INK * 1.25, edge * step(0.02, s));

  // The face: front until it is edge-on, then the back.
  float xc = q.x / ac;
  vec2 cu = vec2(xc, q.y * (1.0 - 0.16 * xc * s * sign(c)));
  vec4 tile = c >= 0.0 ? vTile : vC;
  vec4 face = cover(cu, tile, 0.0, vB.x);
  vec3 rgb = face.rgb * (0.55 + 0.45 * abs(c));
  rgb += 0.2 * s * smoothstep(0.9, 0.0, abs(xc + c * 0.6));
  over(col, rgb, face.a);

  col *= vB.y;
  if (col.a <= 0.002) discard;
  outColor = col;
}
`;

type Coin = { x: number; y: number; front: number; back: number; t: number; delay: number; hover: number; mask: number };

export type FlipBoardOptions = {
  /** 0 → 1 presence of a coin centred at x, y (CSS px). Defaults to the lab's side-by-side mask. */
  mask?: (x: number, y: number, radius: number, kit: Kit) => number;
  /** Called before coins are laid out, to measure anything the mask depends on. */
  beforeLayout?: () => void;
  /** Open with a wave from this point (CSS px) rather than waiting for the first one. */
  intro?: () => [number, number];
};

export function createFlipBoard(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  items: HeroItem[],
  ui: HeroUI,
  options: FlipBoardOptions = {},
) {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const maskAt = options.mask ?? ((x, y, _r, k) => sideMask(k, x, y));
  const gl = kit.gl;
  const program = kit.program(flatVertex(EXTENT), coinFragment);
  const inst = kit.instances(400);

  let coins: Coin[] = [];
  let radius = 60;
  let deal = 0;
  const next = () => (deal = (deal + 17) % items.length);

  kit.onResize(() => {
    const { width: w, height: h } = kit;
    const cell = clamp(w / 9.5, 104, 168);
    radius = cell * 0.4;
    const rowH = cell * 0.9;
    coins = [];
    options.beforeLayout?.();
    // Centred on the canvas, so the wall is symmetrical about the middle.
    const rows = Math.ceil(h / 2 / rowH) + 1;
    const cols = Math.ceil(w / 2 / cell) + 1;
    for (let row = -rows; row <= rows; row++) {
      for (let col = -cols; col <= cols; col++) {
        const x = w / 2 + (col + (((row % 2) + 2) % 2) * 0.5) * cell;
        const y = h / 2 + row * rowH;
        if (x < -radius || x > w + radius || y < -radius || y > h + radius) continue;
        const mask = maskAt(x, y, radius, kit);
        if (mask <= 0.02 || coins.length >= inst.max) continue;
        coins.push({ x, y, front: next(), back: next(), t: -1, delay: -1, hover: 0, mask });
      }
    }
  });

  let hovered: Coin | null = null;
  let nextWave = 1.2;
  let intro = options.intro ? 0.35 : -1;
  const wave = (x: number, y: number) => {
    for (const coin of coins) {
      if (coin.t < 0 && coin.delay < 0) coin.delay = Math.hypot(coin.x - x, coin.y - y) / 620;
    }
  };

  const ptr = pointer(canvas, {
    tap(x, y) {
      if (hovered) ui.open(items[hovered.t > 0.5 ? hovered.back : hovered.front]);
      else wave(x, y);
    },
  });

  const stop = loop(canvas, (dt) => {
    kit.frame(dt);
    const s = ptr.state;

    if (intro >= 0) {
      intro -= dt;
      if (intro < 0) {
        const [x, y] = options.intro!();
        wave(x, y);
        nextWave = 5;
      }
    }
    nextWave -= dt * kit.motion;
    if (nextWave <= 0) {
      // From a random point just outside the wall.
      const side = Math.floor(Math.random() * 4);
      const along = Math.random();
      const { width: w, height: h } = kit;
      if (side === 0) wave(along * w, -60);
      else if (side === 1) wave(w + 60, along * h);
      else if (side === 2) wave(along * w, h + 60);
      else wave(options.mask ? -60 : w + 60, along * h);
      nextWave = 4.2;
    }

    let found: Coin | null = null;
    if (s.inside && !s.down) {
      for (const coin of coins) {
        if (coin.mask > 0.6 && Math.hypot(s.x - coin.x, s.y - coin.y) < radius) found = coin;
      }
    }
    // A coin turns over as the pointer leaves it.
    if (hovered && hovered !== found && hovered.t < 0) hovered.delay = 0.05;
    hovered = found;
    setHovering(canvas, !!hovered);

    coins.forEach((coin, i) => {
      if (coin.delay >= 0 && coin !== hovered) {
        coin.delay -= dt;
        if (coin.delay < 0) coin.t = 0;
      }
      if (coin.t >= 0) {
        coin.t += dt / 0.8;
        if (coin.t >= 1) {
          coin.front = coin.back;
          coin.back = next();
          coin.t = -1;
        }
      }
      coin.hover = damp(coin.hover, coin === hovered ? 1 : 0, 10, dt);
      const t = Math.max(coin.t, 0);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const o = i * STRIDE;
      const d = inst.data;
      d[o] = coin.x;
      d[o + 1] = coin.y;
      // A turning coin lifts off the wall a touch.
      d[o + 2] = radius * (0.4 + 0.6 * coin.mask) * (1 + coin.hover * 0.07 + Math.sin(eased * Math.PI) * 0.08);
      d[o + 3] = eased * Math.PI;
      d[o + 4] = coin.hover;
      d[o + 5] = coin.mask;
      kit.tile(d, o + 8, coin.front);
      kit.tile(d, o + 12, coin.back);
    });

    kit.clear(0.973, 0.957, 0.914);
    program.use();
    gl.uniform2f(program.u('uRes'), kit.width, kit.height);
    kit.sampler(program, 'uAtlas', kit.atlas, 0);
    inst.draw(coins.length);

    const h = hovered as Coin | null;
    if (h) ui.hover(items[h.t > 0.5 ? h.back : h.front], h.x, h.y - radius);
    else ui.hover(null);
  });

  return {
    destroy() {
      stop();
      ptr.destroy();
      kit.destroy();
    },
    /** Stop the ambient waves; covers still turn for the pointer. */
    setPaused(paused: boolean) {
      kit.motion = paused ? 0 : 1;
    },
  };
}

const concept: Concept = (root, canvas, items, ui) => createFlipBoard(root, canvas, items, ui).destroy;

export default concept;
