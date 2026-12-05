/**
 * Coin toss: covers tumble slowly down through the air like thick coins, a
 * different cover on each face. Hover one and it steadies to face you;
 * scrolling shakes them down faster.
 */
import { mat4, perspective, transform } from '~/scripts/street/math';
import { Kit, ORIENTED_FRAGMENT, ORIENTED_VERTEX, oriented, sideMask } from './kit';
import { type Concept, type V3, clamp, damp, loop, pointer, rand, setHovering } from './shared';

const COUNT = 48;
const LAYERS = 4;
const FOV = (42 * Math.PI) / 180;
const THICKNESS = 0.09;

type Coin = {
  x: number;
  y: number;
  z: number;
  r: number;
  fall: number;
  sway: number;
  axis: number;
  precess: number;
  theta: number;
  spin: number;
  front: number;
  back: number;
  hover: number;
  sx: number;
  sy: number;
  sr: number;
};

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const program = kit.program(ORIENTED_VERTEX, ORIENTED_FRAGMENT);
  const inst = kit.instances(COUNT * (LAYERS + 1));

  const proj = mat4();
  const tan = Math.tan(FOV / 2);
  let aspect = 1;
  kit.onResize(() => {
    aspect = kit.width / kit.height;
    perspective(proj, FOV, aspect, 0.1, 60);
  });

  let deal = 0;
  const next = () => (deal = (deal + 17) % items.length);
  /** Half-height of the view at depth z, plus room for a coin to clear the edge. */
  const edge = (z: number, r: number) => -z * tan + r * 1.3;
  const coins: Coin[] = Array.from({ length: COUNT }, (_, i) => {
    const z = -(5 + rand(i * 5 + 1) * 11);
    const r = 0.4 + rand(i * 5 + 2) * 0.24;
    return {
      x: (rand(i * 5 + 3) * 2 - 1) * -z * tan * aspect,
      y: (rand(i * 5 + 4) * 2 - 1) * edge(z, r),
      z,
      r,
      fall: 0.5 + rand(i * 5 + 5) * 0.55,
      sway: rand(i + 300) * 6.28,
      axis: rand(i + 100) * 6.28,
      precess: (rand(i + 200) - 0.5) * 0.5,
      theta: rand(i + 400) * 6.28,
      spin: (0.7 + rand(i + 500) * 1.1) * (rand(i + 600) > 0.5 ? 1 : -1),
      front: next(),
      back: next(),
      hover: 0,
      sx: 0,
      sy: 0,
      sr: 0,
    };
  });

  let hovered: Coin | null = null;
  let boost = 0;
  let lastScroll = window.scrollY;
  const onScroll = () => {
    boost = clamp(boost + Math.abs(window.scrollY - lastScroll) * 0.02, 0, 6);
    lastScroll = window.scrollY;
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  const showing = (c: Coin) => (Math.cos(c.theta) >= 0 ? c.front : c.back);
  const ptr = pointer(canvas, {
    tap() {
      if (hovered) ui.open(items[showing(hovered)]);
    },
  });

  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);
    const s = ptr.state;
    boost = damp(boost, 0, 1.5, dt);

    let found: Coin | null = null;
    coins.sort((a, b) => a.z - b.z);
    for (const c of coins) {
      const held = c === hovered;
      const speed = (held ? 0.05 : 1) * kit.motion + boost;
      c.y -= c.fall * speed * dt;
      c.axis += c.precess * speed * dt;
      if (held) {
        // Settle to the nearest face-on angle.
        const target = Math.round(c.theta / Math.PI) * Math.PI;
        c.theta = damp(c.theta, target, 7, dt);
      } else {
        c.theta += c.spin * speed * dt;
      }
      const limit = edge(c.z, c.r);
      if (c.y < -limit) {
        c.y = limit;
        c.x = (Math.random() * 2 - 1) * -c.z * tan * aspect;
        c.front = next();
        c.back = next();
      }
      const x = c.x + Math.sin(time * 0.4 + c.sway) * 0.35;
      const clip = transform(proj, x, c.y, c.z);
      c.sx = ((clip[0] / clip[3]) * 0.5 + 0.5) * kit.width;
      c.sy = (1 - (clip[1] / clip[3]) * 0.5 - 0.5) * kit.height;
      c.sr = ((c.r / tan / clip[3]) * kit.height) / 2;
      if (s.inside && !s.down && sideMask(kit, c.sx, c.sy) > 0.5 && Math.hypot(s.x - c.sx, s.y - c.sy) < c.sr) found = c;
    }
    hovered = found;
    setHovering(canvas, !!hovered);

    let count = 0;
    for (const c of coins) {
      c.hover = damp(c.hover, c === hovered ? 1 : 0, 10, dt);
      const mask = sideMask(kit, c.sx, c.sy);
      if (mask <= 0.01) continue;
      const x = c.x + Math.sin(time * 0.4 + c.sway) * 0.35;
      const ca = Math.cos(c.axis);
      const sa = Math.sin(c.axis);
      const ct = Math.cos(c.theta);
      const st = Math.sin(c.theta);
      // Spin about an axis lying in the screen plane.
      const tangent: V3 = [ca, sa, 0];
      let normal: V3 = [st * sa, -st * ca, ct];
      const back = ct < 0;
      if (back) normal = [-normal[0], -normal[1], -normal[2]];
      const alpha = mask;
      const r = c.r * (1 + c.hover * 0.08);
      // The coin's thickness: ink slabs stacked behind the face.
      for (let k = LAYERS; k >= 1; k--) {
        const d = (k / LAYERS) * THICKNESS * c.r;
        oriented(inst.data, count++, [x - normal[0] * d, c.y - normal[1] * d, c.z - normal[2] * d], r, tangent, 2, normal, alpha);
      }
      const o = oriented(inst.data, count++, [x, c.y, c.z], r, tangent, c.hover, normal, alpha);
      kit.tile(inst.data, o, back ? c.back : c.front);
    }

    kit.clear(0.973, 0.957, 0.914);
    program.use();
    gl.uniformMatrix4fv(program.u('uViewProj'), false, proj);
    gl.uniform2f(program.u('uShift'), 0, 0);
    kit.sampler(program, 'uAtlas', kit.atlas, 0);
    inst.draw(count);

    const h = hovered as Coin | null;
    if (h) ui.hover(items[showing(h)], h.sx, h.sy - h.sr);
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
