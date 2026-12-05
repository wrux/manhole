/**
 * Shared plumbing for the hero lab concepts: types, small maths, a pausable
 * loop, pointer tracking and the hover/open hooks the lab page wires to its
 * label. The WebGL side lives in kit.ts.
 */
import type { StreetItem } from '~/scripts/street/street';

export type { StreetItem };

/** Lab items also carry a large photo for concepts that show one cover big. */
export type HeroItem = StreetItem & { big?: string };

export type HeroUI = {
  /** Show the label for an item at CSS pixel x, y (top of the cover), or hide it. */
  hover: (item: StreetItem | null, x?: number, y?: number) => void;
  open: (item: StreetItem) => void;
  reducedMotion: boolean;
  /** Use small thumbnails on touch devices. */
  coarse: boolean;
};

export type Concept = (root: HTMLElement, canvas: HTMLCanvasElement, items: HeroItem[], ui: HeroUI) => () => void;

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const damp = (a: number, b: number, lambda: number, dt: number) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const ease = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Deterministic pseudo-random in [0, 1). */
export function rand(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** requestAnimationFrame loop that sleeps while off screen or in a hidden tab. */
export function loop(target: Element, frame: (dt: number, time: number) => void) {
  let raf = 0;
  let last = 0;
  let visible = true;
  let skew = 0;
  const tick = (now: number) => {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    frame(dt, now / 1000 + skew);
    raf = requestAnimationFrame(tick);
  };
  const start = () => {
    if (!raf && visible && !document.hidden) {
      last = 0;
      raf = requestAnimationFrame(tick);
    }
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visible ? start() : stop();
  });
  io.observe(target);
  const onVis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', onVis);
  start();
  // Dev only: skip the animation ahead by hand (rAF is throttled in background panes).
  if (import.meta.env.DEV) {
    (window as any).__heroStep = (seconds = 1) => {
      for (let i = 0; i < seconds * 60; i++) frame(1 / 60, performance.now() / 1000 + (skew += 1 / 60));
    };
  }
  return () => {
    stop();
    io.disconnect();
    document.removeEventListener('visibilitychange', onVis);
  };
}

/**
 * Pointer tracking for a canvas: position, drag deltas with velocity, and a
 * tap/click that isn't the end of a drag.
 */
export function pointer(
  canvas: HTMLCanvasElement,
  handlers: {
    tap?: (x: number, y: number) => void;
    drag?: (dx: number, dy: number, x: number, y: number) => void;
    release?: (vx: number, vy: number) => void;
    down?: (x: number, y: number) => void;
  } = {},
) {
  const state = { x: -9999, y: -9999, inside: false, down: false, moved: 0, vx: 0, vy: 0 };
  let lastT = 0;
  const local = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top] as const;
  };
  const onMove = (e: PointerEvent) => {
    const [x, y] = local(e);
    if (state.down) {
      const dx = x - state.x;
      const dy = y - state.y;
      state.moved += Math.abs(dx) + Math.abs(dy);
      const now = performance.now();
      const dt = Math.max(1, now - lastT) / 1000;
      lastT = now;
      state.vx = lerp(state.vx, dx / dt, 0.5);
      state.vy = lerp(state.vy, dy / dt, 0.5);
      if (state.moved > 4) {
        canvas.classList.add('is-dragging');
        handlers.drag?.(dx, dy, x, y);
      }
    }
    state.x = x;
    state.y = y;
    state.inside = true;
  };
  const onDown = (e: PointerEvent) => {
    const [x, y] = local(e);
    state.x = x;
    state.y = y;
    state.down = true;
    state.moved = 0;
    state.vx = state.vy = 0;
    lastT = performance.now();
    canvas.setPointerCapture(e.pointerId);
    handlers.down?.(x, y);
  };
  const onUp = (e: PointerEvent) => {
    if (!state.down) return;
    state.down = false;
    canvas.classList.remove('is-dragging');
    if (state.moved <= 6) {
      const [x, y] = local(e);
      handlers.tap?.(x, y);
    } else {
      // Stale velocity if the pointer paused before letting go.
      const idle = performance.now() - lastT > 80;
      handlers.release?.(idle ? 0 : state.vx, idle ? 0 : state.vy);
    }
  };
  const onLeave = () => {
    if (!state.down) state.inside = false;
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  return {
    state,
    destroy() {
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
    },
  };
}

/** Toggle the pointer cursor when something clickable is under it. */
export function setHovering(canvas: HTMLCanvasElement, on: boolean) {
  canvas.classList.toggle('is-hovering', on);
}

export type V3 = [number, number, number];
export const cross = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
/** Ease in and out, cubic. */
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
