/**
 * The street: an endless pavement of manhole covers, rendered with raw WebGL2.
 *
 * Every published cover is laid out on a staggered grid that wraps around the
 * camera, drifting slowly towards the viewer. Covers lift to face the camera
 * on hover, the pavement can be dragged with inertia, and a click opens the
 * cover's page. Photos stream into a single texture atlas, so the whole street
 * is three draw calls.
 */
import {
  clamp,
  damp,
  invert,
  lookAt,
  mat4,
  mod,
  multiply,
  perspective,
  smoothstep,
  transform,
  type Vec3,
} from './math';
import {
  coverFragment,
  coverVertex,
  groundFragment,
  groundVertex,
  shadowFragment,
  shadowVertex,
} from './shaders';

export type StreetItem = {
  slug: string;
  title: string;
  number: string;
  place: string;
  /** Square thumbnail URLs: small for touch devices, large otherwise. */
  thumb: { s: string; l: string };
};

export type StreetCallbacks = {
  /** A cover was hovered (or left). `x`, `y` are CSS pixels of the cover's top edge. */
  onHover?: (item: StreetItem | null, x: number, y: number) => void;
  /** A cover was chosen; resolve once the zoom has played. */
  onOpen?: (item: StreetItem) => void;
  /** Rendering failed or the context was lost: show the static fallback. */
  onFail?: () => void;
};

type Instance = {
  baseX: number;
  baseZ: number;
  item: number;
  rotation: number;
  /** Current world position after wrapping. */
  x: number;
  z: number;
  lift: number;
  scale: number;
  hover: number;
  dim: number;
  appearAt: number;
  appear: number;
  /** Peek: a cover lifts a little now and then, like someone is underneath. */
  peekUntil: number;
};

const COLORS = {
  cream: [0xf8, 0xf4, 0xe9],
  paper: [0xf1, 0xea, 0xd8],
  ink: [0x1f, 0x29, 0x33],
  rust: [0xd5, 0x54, 0x3c],
  slate: [0x7f, 0xa7, 0xbc],
} as const;
const rgb = (c: readonly number[]) => c.map((v) => v / 255) as Vec3;

const COLS = 20;
const ROWS = 24;
const SPACING = 2.55;
const ROW_SPACING = SPACING * 0.88;
const TILE_W = COLS * SPACING;
const TILE_D = ROWS * ROW_SPACING;

const FOV = (40 * Math.PI) / 180;
const BASE_PITCH = (34 * Math.PI) / 180;
const BASE_DISTANCE = 15;
/** Lens shift in NDC: pushes the street down, leaving cream sky for the headline. */
const SHIFT = -0.52;

const DRIFT: [number, number] = [0.16, 0.38];
const FLOATS_PER_INSTANCE = 12;
const DRAG_THRESHOLD = 6;

const easeOutBack = (t: number) => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** A deterministic shuffle so the street looks the same on every visit. */
function seededShuffle<T>(list: T[], seed = 1047): T[] {
  const out = [...list];
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Link failed: ${gl.getProgramInfoLog(p)}`);
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  return {
    program: p,
    u(name: string) {
      if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(p, name));
      return uniforms.get(name)!;
    },
  };
}

export class Street {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private items: StreetItem[];
  private callbacks: StreetCallbacks;

  private ground!: ReturnType<typeof program>;
  private cover!: ReturnType<typeof program>;
  private shadow!: ReturnType<typeof program>;
  private groundVao!: WebGLVertexArrayObject;
  private instanceVao!: WebGLVertexArrayObject;
  private instanceBuffer!: WebGLBuffer;
  private instanceData!: Float32Array;
  private atlas!: WebGLTexture;
  private atlasCols = 1;
  private tileSize = 256;
  private atlasSize = 256;
  private loaded: number[] = [];
  private mipmapsDirty = false;
  private lastMipmap = 0;

  private instances: Instance[] = [];
  private order: Instance[] = [];

  private view = mat4();
  private proj = mat4();
  private viewProj = mat4();
  private invViewProj = mat4();
  private eye: Vec3 = [0, 0, 0];
  private pitch = BASE_PITCH;
  private distance = BASE_DISTANCE;
  private fog: [number, number] = [0, 1];

  private offset: [number, number] = [0, 0];
  private velocity: [number, number] = [...DRIFT];
  private width = 1;
  private height = 1;
  private dpr = 1;

  private pointer = { x: 0, y: 0, inside: false, type: 'mouse' };
  private parallax = { x: 0, y: 0 };
  private drag: {
    id: number;
    startX: number;
    startY: number;
    lastGround: [number, number] | null;
    moved: boolean;
    samples: { t: number; dx: number; dz: number }[];
  } | null = null;

  private hovered: Instance | null = null;
  private opening: Instance | null = null;
  private openStarted = 0;
  private paused: boolean;
  private scroll = 0;
  private running = false;
  private visible = true;
  private raf = 0;
  private start = performance.now();
  private last = performance.now();
  private nextPeek = 2.5;
  private disposed = false;
  private cleanup: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement, items: StreetItem[], callbacks: StreetCallbacks, options: { paused?: boolean } = {}) {
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.canvas = canvas;
    this.items = items;
    this.callbacks = callbacks;
    this.paused = !!options.paused;
    if (this.paused) this.velocity = [0, 0];

    this.initGl();
    this.layout();
    this.bindEvents();
    this.resize();
    this.loadPhotos();
  }

  // ─── Setup ────────────────────────────────────────────────────────────────

  private initGl() {
    const gl = this.gl;
    this.ground = program(gl, groundVertex, groundFragment);
    this.cover = program(gl, coverVertex, coverFragment);
    this.shadow = program(gl, shadowVertex, shadowFragment);

    // Ground: one oversized triangle that covers the screen.
    this.groundVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.groundVao);
    const tri = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, tri);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Covers and shadows: an instanced quad.
    this.instanceVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.instanceVao);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.instanceData = new Float32Array(COLS * ROWS * FLOATS_PER_INSTANCE);
    this.instanceBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);
    const stride = FLOATS_PER_INSTANCE * 4;
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, stride, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindVertexArray(null);

    // Atlas: every photo in one texture, laid out on a square grid.
    const coarse = matchMedia('(pointer: coarse)').matches;
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.tileSize = coarse ? 256 : 384;
    this.atlasCols = Math.max(1, Math.ceil(Math.sqrt(this.items.length)));
    while (this.atlasCols * this.tileSize > Math.min(maxSize, 4096) && this.tileSize > 128) this.tileSize /= 2;
    this.atlasSize = this.atlasCols * this.tileSize;
    this.loaded = this.items.map(() => 0);

    this.atlas = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    const levels = Math.floor(Math.log2(this.atlasSize)) + 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, this.atlasSize, this.atlasSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) {
      const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, max));
    }

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private layout() {
    const order = seededShuffle(this.items.map((_, i) => i));
    const n = order.length;
    let s = 7;
    const rand = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        // Steps of 7 across and 13 down keep repeats away from their neighbours.
        const item = order[(col * 7 + row * 13) % n];
        const baseX = (col + (row % 2) * 0.5) * SPACING - TILE_W / 2;
        const baseZ = row * ROW_SPACING - TILE_D / 2;
        this.instances.push({
          baseX,
          baseZ,
          item,
          rotation: (rand() - 0.5) * 0.5,
          x: baseX,
          z: baseZ,
          lift: 0,
          scale: 1,
          hover: 0,
          dim: 0,
          appearAt: 0,
          appear: 0,
          peekUntil: 0,
        });
      }
    }
    this.order = [...this.instances];
  }

  // ─── Photos ───────────────────────────────────────────────────────────────

  private async loadPhotos() {
    const gl = this.gl;
    const large = this.tileSize > 256;
    const tile = document.createElement('canvas');
    tile.width = tile.height = this.tileSize;
    const ctx = tile.getContext('2d')!;

    const queue = this.items.map((item, index) => ({ item, index }));
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        if (this.disposed) return;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.src = large ? next.item.thumb.l : next.item.thumb.s;
        try {
          await img.decode();
        } catch {
          continue;
        }
        if (this.disposed) return;
        // Cover-fit into the tile.
        const size = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(
          img,
          (img.naturalWidth - size) / 2,
          (img.naturalHeight - size) / 2,
          size,
          size,
          0,
          0,
          this.tileSize,
          this.tileSize,
        );
        const col = next.index % this.atlasCols;
        const row = Math.floor(next.index / this.atlasCols);
        gl.bindTexture(gl.TEXTURE_2D, this.atlas);
        try {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, col * this.tileSize, row * this.tileSize, gl.RGBA, gl.UNSIGNED_BYTE, tile);
        } catch {
          // A cross-origin photo without CORS headers: keep the placeholder.
          continue;
        }
        this.mipmapsDirty = true;
        this.loaded[next.index] = 0.0001;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }

  // ─── Events ───────────────────────────────────────────────────────────────

  private bindEvents() {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window | Document,
      type: K | string,
      handler: (e: any) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, handler, opts);
      this.cleanup.push(() => target.removeEventListener(type, handler, opts));
    };

    on(c, 'pointermove', (e: PointerEvent) => this.onPointerMove(e));
    on(c, 'pointerdown', (e: PointerEvent) => this.onPointerDown(e));
    on(c, 'pointerup', (e: PointerEvent) => this.onPointerUp(e));
    on(c, 'pointercancel', () => this.endDrag(false));
    on(c, 'pointerleave', () => {
      this.pointer.inside = false;
    });
    on(c, 'webglcontextlost', (e: Event) => {
      e.preventDefault();
      this.stop();
      this.callbacks.onFail?.();
    });
    on(document, 'visibilitychange', () => this.updateRunning());

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(c);
    this.cleanup.push(() => ro.disconnect());

    const io = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.updateRunning();
    });
    io.observe(c);
    this.cleanup.push(() => io.disconnect());
  }

  private local(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onPointerMove(e: PointerEvent) {
    const { x, y } = this.local(e);
    this.pointer = { x, y, inside: true, type: e.pointerType };

    if (this.drag && this.drag.id === e.pointerId) {
      if (!this.drag.moved && Math.hypot(x - this.drag.startX, y - this.drag.startY) > DRAG_THRESHOLD) {
        this.drag.moved = true;
        this.canvas.classList.add('is-dragging');
        this.setHovered(null);
      }
      if (this.drag.moved) {
        const g = this.groundAt(x, y);
        if (g && this.drag.lastGround) {
          const dx = g[0] - this.drag.lastGround[0];
          const dz = g[1] - this.drag.lastGround[1];
          this.offset[0] += dx;
          this.offset[1] += dz;
          this.drag.samples.push({ t: performance.now(), dx, dz });
          if (this.drag.samples.length > 8) this.drag.samples.shift();
        }
        this.drag.lastGround = g;
      }
    }
  }

  private onPointerDown(e: PointerEvent) {
    if (this.opening || e.button !== 0) return;
    const { x, y } = this.local(e);
    this.pointer = { x, y, inside: true, type: e.pointerType };
    this.drag = { id: e.pointerId, startX: x, startY: y, lastGround: this.groundAt(x, y), moved: false, samples: [] };
    this.velocity = [0, 0];
    // Touch keeps vertical page scrolling (touch-action: pan-y), so only capture mice and pens.
    if (e.pointerType !== 'touch') this.canvas.setPointerCapture(e.pointerId);
  }

  private onPointerUp(e: PointerEvent) {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    const wasDrag = this.drag.moved;
    this.endDrag(true);
    if (!wasDrag) {
      const { x, y } = this.local(e);
      const hit = this.pick(x, y);
      if (hit) this.open(hit);
    }
  }

  private endDrag(withInertia: boolean) {
    if (!this.drag) return;
    const now = performance.now();
    const recent = this.drag.samples.filter((s) => now - s.t < 100);
    if (withInertia && this.drag.moved && recent.length > 1) {
      const span = Math.max(16, now - recent[0].t) / 1000;
      const sx = recent.reduce((a, s) => a + s.dx, 0);
      const sz = recent.reduce((a, s) => a + s.dz, 0);
      this.velocity = [clamp(sx / span, -30, 30), clamp(sz / span, -30, 30)];
    } else if (!this.paused) {
      this.velocity = [...DRIFT];
    }
    this.canvas.classList.remove('is-dragging');
    this.drag = null;
  }

  // ─── Public controls ──────────────────────────────────────────────────────

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.velocity = [0, 0];
  }

  /** 0 at the top of the page → 1 once the hero has scrolled away. */
  setScroll(progress: number) {
    this.scroll = clamp(progress, 0, 1);
  }

  /** Nudge the street with the keyboard or buttons. */
  nudge(dx: number, dz: number) {
    this.velocity[0] += dx;
    this.velocity[1] += dz;
  }

  startLoop() {
    this.updateRunning();
  }

  destroy() {
    this.disposed = true;
    this.stop();
    this.cleanup.forEach((fn) => fn());
    this.cleanup = [];
    const lose = this.gl.getExtension('WEBGL_lose_context');
    lose?.loseContext();
  }

  // ─── Loop ─────────────────────────────────────────────────────────────────

  private updateRunning() {
    const shouldRun = this.visible && document.visibilityState === 'visible' && !this.disposed;
    if (shouldRun && !this.running) {
      this.running = true;
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else if (!shouldRun) {
      this.stop();
    }
  }

  private stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private frame = (now: number) => {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const time = (now - this.start) / 1000;
    try {
      this.update(dt, time);
      this.render(time);
    } catch (error) {
      console.error(error);
      this.stop();
      this.callbacks.onFail?.();
      return;
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    const coarse = matchMedia('(pointer: coarse)').matches;
    this.dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.75 : 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
  }

  private updateCamera() {
    const aspect = this.width / this.height;
    // Pull back on narrow screens so a few covers still fit across.
    this.distance = BASE_DISTANCE * clamp(1.45 / aspect, 1, 2.1);
    this.pitch = BASE_PITCH + this.scroll * 0.42 + this.parallax.y * 0.035;
    const yaw = this.parallax.x * 0.07;
    const target: Vec3 = [0, 0, 0];
    this.eye = [
      Math.sin(yaw) * Math.cos(this.pitch) * this.distance,
      Math.sin(this.pitch) * this.distance,
      Math.cos(yaw) * Math.cos(this.pitch) * this.distance,
    ];
    this.fog = [this.distance * 0.92, this.distance * 1.42];
    perspective(this.proj, FOV, aspect, 0.5, 400);
    lookAt(this.view, this.eye, target);
    multiply(this.viewProj, this.proj, this.view);
    invert(this.invViewProj, this.viewProj);
  }

  private update(dt: number, time: number) {
    // Parallax follows the mouse gently.
    const px = this.pointer.inside && this.pointer.type === 'mouse' ? (this.pointer.x / this.width) * 2 - 1 : 0;
    const py = this.pointer.inside && this.pointer.type === 'mouse' ? (this.pointer.y / this.height) * 2 - 1 : 0;
    this.parallax.x = damp(this.parallax.x, px, 2.5, dt);
    this.parallax.y = damp(this.parallax.y, py, 2.5, dt);
    this.updateCamera();

    // Drift, or glide to a stop after a fling.
    if (!this.drag) {
      // Slow almost to a stop while a cover is lifted, so it's easy to read.
      const pace = this.hovered ? 0.12 : 1;
      const target: [number, number] = this.paused || this.opening ? [0, 0] : [DRIFT[0] * pace, DRIFT[1] * pace];
      const settle = this.opening ? 8 : 1.6;
      this.velocity[0] = damp(this.velocity[0], target[0], settle, dt);
      this.velocity[1] = damp(this.velocity[1], target[1], settle, dt);
      this.offset[0] += this.velocity[0] * dt;
      this.offset[1] += this.velocity[1] * dt;
    }

    // Wrap the grid around a point a little ahead of the camera's target.
    const cx = 0;
    const cz = -this.distance * 0.3;

    // Hover: mice and pens only; touch opens on tap.
    if (!this.drag && !this.opening && this.pointer.inside && this.pointer.type !== 'touch') {
      this.setHovered(this.pick(this.pointer.x, this.pointer.y));
    } else if (!this.pointer.inside && this.hovered && !this.opening) {
      this.setHovered(null);
    }

    // Now and then a cover peeks up, as if someone were underneath.
    if (!this.paused && time > this.nextPeek && !this.hovered && !this.opening) {
      const candidates = this.instances.filter((i) => {
        const d = Math.hypot(i.x - this.eye[0], i.z - this.eye[2]);
        return d < this.fog[0] && i.z < this.eye[2] - this.distance * 0.35 && Math.abs(i.x) < this.distance * 0.5;
      });
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      if (pick) pick.peekUntil = time + 1.1;
      this.nextPeek = time + 3 + Math.random() * 3;
    }

    const anyFocus = !!(this.hovered || this.opening);
    const openT = this.opening ? clamp((performance.now() - this.openStarted) / 520, 0, 1) : 0;

    for (const inst of this.instances) {
      inst.x = mod(inst.baseX + this.offset[0] - cx + TILE_W / 2, TILE_W) - TILE_W / 2 + cx;
      inst.z = mod(inst.baseZ + this.offset[1] - cz + TILE_D / 2, TILE_D) - TILE_D / 2 + cz;

      // Intro: covers pop up in a ripple from the centre of the view.
      if (!inst.appearAt) {
        inst.appearAt = 0.25 + Math.hypot(inst.x, inst.z - cz * 0.4) * 0.045 + Math.random() * 0.12;
      }
      inst.appear = easeOutBack(clamp((time - inst.appearAt) / 0.7, 0, 1));

      const isHover = inst === this.hovered;
      const isOpen = inst === this.opening;
      const peeking = time < inst.peekUntil;
      const liftTarget = isOpen ? 1 : isHover ? 1 : peeking ? 0.14 : 0;
      const scaleTarget = isOpen ? 1.25 + openT * 0.9 : isHover ? 1.3 : 1;
      inst.lift = damp(inst.lift, liftTarget, isOpen ? 9 : peeking ? 7 : 10, dt);
      inst.scale = damp(inst.scale, scaleTarget, isOpen ? 7 : 10, dt);
      inst.hover = damp(inst.hover, isHover || isOpen ? 1 : 0, 12, dt);
      inst.dim = damp(inst.dim, anyFocus && !isHover && !isOpen ? 1 : 0, 8, dt);
    }

    for (let i = 0; i < this.loaded.length; i++) {
      if (this.loaded[i] > 0 && this.loaded[i] < 1) this.loaded[i] = Math.min(1, this.loaded[i] + dt * 2.2);
    }

    // Raised covers draw last; the rest far to near.
    this.order.sort((a, b) => a.lift - b.lift || a.z - b.z);

    if (this.hovered) {
      const [x, y] = this.coverTop(this.hovered);
      this.callbacks.onHover?.(this.items[this.hovered.item], x, y);
    }
  }

  private setHovered(inst: Instance | null) {
    if (inst === this.hovered) return;
    this.hovered = inst;
    this.canvas.classList.toggle('is-hovering', !!inst);
    if (!inst) this.callbacks.onHover?.(null, 0, 0);
  }

  private open(inst: Instance) {
    if (this.opening) return;
    this.opening = inst;
    this.openStarted = performance.now();
    this.setHovered(null);
    this.callbacks.onHover?.(null, 0, 0);
    this.callbacks.onOpen?.(this.items[inst.item]);
  }

  /** Reset after returning to the page (back/forward cache). */
  reset() {
    this.opening = null;
    if (!this.paused) this.velocity = [...DRIFT];
  }

  // ─── Picking ──────────────────────────────────────────────────────────────

  private ray(x: number, y: number) {
    const nx = (x / this.width) * 2 - 1;
    const ny = 1 - (y / this.height) * 2 - SHIFT;
    const n = transform(this.invViewProj, nx, ny, -1);
    const f = transform(this.invViewProj, nx, ny, 1);
    const o: Vec3 = [n[0] / n[3], n[1] / n[3], n[2] / n[3]];
    const fa: Vec3 = [f[0] / f[3], f[1] / f[3], f[2] / f[3]];
    const d: Vec3 = [fa[0] - o[0], fa[1] - o[1], fa[2] - o[2]];
    const len = Math.hypot(...d);
    return { o, d: d.map((v) => v / len) as Vec3 };
  }

  private groundAt(x: number, y: number): [number, number] | null {
    const { o, d } = this.ray(x, y);
    if (d[1] > -0.02) return null;
    const t = -o[1] / d[1];
    return [o[0] + d[0] * t, o[2] + d[2] * t];
  }

  /** The cover under a point, testing each disc in its current (lifted) pose. */
  private pick(x: number, y: number): Instance | null {
    const { o, d } = this.ray(x, y);
    let best: Instance | null = null;
    let bestT = Infinity;
    const tilt = 1.5707963 - this.pitch;
    for (const inst of this.instances) {
      if (inst.appear < 0.5) continue;
      const dist = Math.hypot(inst.x - this.eye[0], inst.z - this.eye[2]);
      if (dist > this.fog[1] * 0.85) continue;
      const a = inst.lift * tilt * 0.96;
      const s = inst.scale * inst.appear;
      const c: Vec3 = [inst.x, 0.004 + inst.lift * 0.95 * inst.scale, inst.z];
      const nrm: Vec3 = [0, Math.cos(a), Math.sin(a)];
      const denom = d[0] * nrm[0] + d[1] * nrm[1] + d[2] * nrm[2];
      if (Math.abs(denom) < 1e-5) continue;
      const t = ((c[0] - o[0]) * nrm[0] + (c[1] - o[1]) * nrm[1] + (c[2] - o[2]) * nrm[2]) / denom;
      if (t <= 0 || t >= bestT) continue;
      const hx = o[0] + d[0] * t - c[0];
      const hy = o[1] + d[1] * t - c[1];
      const hz = o[2] + d[2] * t - c[2];
      const u = hx / s;
      const v = (hy * Math.sin(a) - hz * Math.cos(a)) / s;
      // A hovered cover keeps its hover a little past its rim, to avoid flicker.
      const reach = inst === this.hovered ? 1.08 : 0.98;
      if (u * u + v * v <= reach * reach) {
        best = inst;
        bestT = t;
      }
    }
    return best;
  }

  /** CSS pixel position of a cover's top edge. */
  private coverTop(inst: Instance): [number, number] {
    const a = inst.lift * (1.5707963 - this.pitch) * 0.96;
    const s = inst.scale * inst.appear;
    const top: Vec3 = [inst.x, 0.004 + inst.lift * 0.95 * inst.scale + Math.sin(a) * s, inst.z - Math.cos(a) * s];
    const p = transform(this.viewProj, ...top);
    const nx = p[0] / p[3];
    const ny = p[1] / p[3] + SHIFT;
    return [(nx * 0.5 + 0.5) * this.width, (0.5 - ny * 0.5) * this.height];
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  private render(time: number) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    if (this.mipmapsDirty && time - this.lastMipmap > 0.25) {
      gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.mipmapsDirty = false;
      this.lastMipmap = time;
    }

    const cream = rgb(COLORS.cream);
    const ink = rgb(COLORS.ink);

    // Ground.
    gl.useProgram(this.ground.program);
    gl.uniformMatrix4fv(this.ground.u('uInvViewProj'), false, this.invViewProj);
    gl.uniform3fv(this.ground.u('uCamPos'), this.eye);
    gl.uniform1f(this.ground.u('uShift'), SHIFT);
    gl.uniform2fv(this.ground.u('uFog'), this.fog);
    gl.uniform2fv(this.ground.u('uOffset'), this.offset);
    gl.uniform3fv(this.ground.u('uCream'), cream);
    gl.uniform3fv(this.ground.u('uSlate'), rgb(COLORS.slate));
    gl.uniform1f(this.ground.u('uTime'), time);
    gl.bindVertexArray(this.groundVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Instance data, in draw order.
    const data = this.instanceData;
    const tileUv = this.tileSize / this.atlasSize;
    let n = 0;
    for (const inst of this.order) {
      if (inst.appear <= 0.001) continue;
      const o = n * FLOATS_PER_INSTANCE;
      const col = inst.item % this.atlasCols;
      const row = Math.floor(inst.item / this.atlasCols);
      data[o] = inst.x;
      data[o + 1] = inst.z;
      data[o + 2] = inst.lift;
      data[o + 3] = inst.scale;
      data[o + 4] = col * tileUv;
      data[o + 5] = row * tileUv;
      data[o + 6] = tileUv;
      data[o + 7] = smoothstep(0, 1, this.loaded[inst.item]);
      data[o + 8] = inst.rotation;
      data[o + 9] = inst.hover;
      data[o + 10] = inst.dim;
      data[o + 11] = inst.appear;
      n++;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * FLOATS_PER_INSTANCE);
    gl.bindVertexArray(this.instanceVao);

    const shared = (p: ReturnType<typeof program>) => {
      gl.useProgram(p.program);
      gl.uniformMatrix4fv(p.u('uViewProj'), false, this.viewProj);
      gl.uniform3fv(p.u('uCamPos'), this.eye);
      gl.uniform1f(p.u('uShift'), SHIFT);
      gl.uniform1f(p.u('uPitch'), this.pitch);
      gl.uniform2fv(p.u('uFog'), this.fog);
      gl.uniform3fv(p.u('uInk'), ink);
    };

    // Shadows.
    shared(this.shadow);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);

    // Covers.
    shared(this.cover);
    gl.uniform3fv(this.cover.u('uCream'), cream);
    gl.uniform3fv(this.cover.u('uPaper'), rgb(COLORS.paper));
    gl.uniform3fv(this.cover.u('uRust'), rgb(COLORS.rust));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.uniform1i(this.cover.u('uAtlas'), 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);

    gl.bindVertexArray(null);
  }
}
