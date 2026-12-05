/**
 * A small WebGL2 kit for the hero lab: context and sizing, one texture atlas
 * of every cover, an instanced quad, a full-screen triangle, render targets
 * and the GLSL every concept shares (the cover itself, the seigaiha pattern).
 */
import type { HeroItem, HeroUI } from './shared';

export const QUAD_EXTENT = 1.06;
/** Floats per instance: four vec4s (iA, iB, iTile, iC). */
export const STRIDE = 16;

export const HEAD = /* glsl */ `#version 300 es
precision highp float;
const vec3 CREAM = vec3(0.973, 0.957, 0.914);
const vec3 PAPER = vec3(0.945, 0.918, 0.847);
const vec3 INK = vec3(0.122, 0.161, 0.2);
const vec3 RUST = vec3(0.835, 0.329, 0.235);
const vec3 SLATE = vec3(0.498, 0.655, 0.737);
const vec3 MUSTARD = vec3(0.906, 0.718, 0.267);

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
`;

export const INSTANCE_INPUTS = /* glsl */ `
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 iA;
layout(location = 2) in vec4 iB;
layout(location = 3) in vec4 iTile;
layout(location = 4) in vec4 iC;
`;

export const FULLSCREEN_VERTEX = /* glsl */ `${HEAD}
layout(location = 0) in vec2 aCorner;
out vec2 vNdc;
out vec2 vUv;
void main() {
  vNdc = aCorner;
  vUv = aCorner * 0.5 + 0.5;
  gl_Position = vec4(aCorner, 0.0, 1.0);
}
`;

/** Seigaiha: rows of overlapping fans. Returns line coverage 0 → 1. */
export const SEIGAIHA = /* glsl */ `
float seigaiha(vec2 p) {
  float best = -1.0;
  float k0 = floor(p.y * 2.0);
  for (int i = 2; i >= 0; i--) {
    float k = k0 + float(i);
    float cy = k * 0.5;
    float ox = mod(k, 2.0);
    float cx = ox + 2.0 * floor((p.x - ox) * 0.5 + 0.5);
    float d = distance(p, vec2(cx, cy));
    if (d < 1.0 && best < 0.0) best = d;
  }
  float found = step(0.0, best);
  best = found > 0.5 ? best : 0.999;
  float rings = abs(fract(best * 3.0) - 0.5);
  float w = fwidth(best) * 3.0;
  return found * smoothstep(0.4 - w, 0.4 + w, rings);
}
`;

/**
 * The cover: photo, cream bezel, ink rim. `uv` is in disc radii, `tile` is the
 * atlas rect (u, v, size, loaded). Returns straight (not premultiplied) colour.
 */
export const COVER = /* glsl */ `
uniform sampler2D uAtlas;

float aa(float threshold, float x) {
  float w = max(fwidth(x), 1e-4) * 0.85;
  return smoothstep(threshold - w, threshold + w, x);
}

vec3 coverPhoto(vec2 p, vec4 tile) {
  vec2 tuv = clamp(p / 0.86 * 0.47 + 0.5, 0.004, 0.996);
  tuv.y = 1.0 - tuv.y;
  vec3 photo = texture(uAtlas, tile.xy + tuv * tile.z).rgb;
  vec2 cell = abs(fract(p * 2.4 + 0.5) - 0.5);
  float bar = max(cell.x, cell.y);
  float grate = smoothstep(0.36, 0.36 + fwidth(bar) * 1.5, bar);
  return mix(mix(PAPER, INK, grate * 0.55), photo, tile.w);
}

vec4 cover(vec2 uv, vec4 tile, float rot, float hover) {
  float r = length(uv);
  float alpha = 1.0 - aa(1.0, r);
  float c = cos(rot);
  float s = sin(rot);
  vec2 p = mat2(c, s, -s, c) * uv;
  vec3 col = coverPhoto(p, tile);
  col *= mix(1.0, 0.7, smoothstep(0.5, 0.86, r));
  col = mix(col, CREAM, aa(0.86, r));
  col = mix(col, mix(INK, RUST, hover), aa(0.905, r));
  return vec4(col, alpha);
}
`;

/**
 * Flat covers in CSS pixel space, for the top-down concepts.
 * iA: x, y, radius, rotation. iB: hover, alpha, brightness, unused.
 */
export const flatVertex = (extent = QUAD_EXTENT) => /* glsl */ `${HEAD}${INSTANCE_INPUTS}
uniform vec2 uRes;
out vec2 vUv;
out vec4 vTile;
out vec4 vA;
out vec4 vB;
out vec4 vC;
void main() {
  vec2 uv = aCorner * ${extent.toFixed(2)};
  vec2 px = iA.xy + uv * iA.z * vec2(1.0, -1.0);
  gl_Position = vec4(px / uRes * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  vUv = uv;
  vTile = iTile;
  vA = iA;
  vB = iB;
  vC = iC;
}
`;

export const FLAT_VERTEX = flatVertex();

export const FLAT_FRAGMENT = /* glsl */ `${HEAD}${COVER}
in vec2 vUv;
in vec4 vTile;
in vec4 vA;
in vec4 vB;
out vec4 outColor;
void main() {
  vec4 c = cover(vUv, vTile, vA.w, vB.x);
  float a = c.a * vB.y;
  if (a <= 0.002) discard;
  outColor = vec4(c.rgb * vB.z * a, a);
}
`;

export type Program = {
  program: WebGLProgram;
  use: () => void;
  u: (name: string) => WebGLUniformLocation | null;
};

export type Target = { fbo: WebGLFramebuffer; texture: WebGLTexture; width: number; height: number };

export type Instances = { data: Float32Array; max: number; draw: (count: number) => void };

export class Kit {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  items: HeroItem[];
  /** CSS pixels. */
  width = 1;
  height = 1;
  dpr = 1;
  /** Desktop-width layout (matches the lab page's 64rem breakpoint). */
  wide = true;
  /** 0 when the visitor prefers reduced motion: scale ambient motion by it. */
  motion: number;
  atlas!: WebGLTexture;
  /** 0 → 1 fade per item as its photo arrives. */
  loaded: Float32Array;

  private atlasCols = 1;
  private tileSize = 256;
  private atlasSize = 256;
  private arrived: Uint8Array;
  private mipmapsDirty = false;
  private lastMipmap = 0;
  private disposed = false;
  private fsVao!: WebGLVertexArrayObject;
  private targets: Target[] = [];
  private observer: ResizeObserver;
  private resizeHandlers: (() => void)[] = [];
  private onLost: (e: Event) => void;

  constructor(canvas: HTMLCanvasElement, items: HeroItem[], ui: HeroUI, onFail?: () => void) {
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
    this.motion = ui.reducedMotion ? 0 : 1;
    this.loaded = new Float32Array(items.length);
    this.arrived = new Uint8Array(items.length);

    this.fsVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.fsVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.initAtlas(ui.coarse);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    this.onLost = (e) => {
      e.preventDefault();
      onFail?.();
    };
    canvas.addEventListener('webglcontextlost', this.onLost);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    this.loadPhotos(ui.coarse);
  }

  // ─── Programs and geometry ────────────────────────────────────────────────

  program(vs: string, fs: string): Program {
    const gl = this.gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        throw new Error(`Shader compile failed: ${log}\n${source.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n')}`);
      }
      return shader;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Link failed: ${gl.getProgramInfoLog(p)}`);
    const uniforms = new Map<string, WebGLUniformLocation | null>();
    return {
      program: p,
      use: () => gl.useProgram(p),
      u(name) {
        if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(p, name));
        return uniforms.get(name)!;
      },
    };
  }

  /** An instanced quad with `max` instances of four vec4s each. */
  instances(max: number): Instances {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const data = new Float32Array(max * STRIDE);
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, STRIDE * 4, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindVertexArray(null);
    return {
      data,
      max,
      draw: (count) => {
        if (count <= 0) return;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * STRIDE);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
        gl.bindVertexArray(null);
      },
    };
  }

  /** Draw the full-screen triangle with the current program. */
  fullscreen() {
    const gl = this.gl;
    gl.bindVertexArray(this.fsVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  /** A canvas-sized colour target that follows resizes. */
  target(): Target {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    const target: Target = { fbo, texture, width: 0, height: 0 };
    this.targets.push(target);
    this.sizeTarget(target);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return target;
  }

  private sizeTarget(target: Target) {
    const gl = this.gl;
    target.width = this.canvas.width;
    target.height = this.canvas.height;
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, target.width, target.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  /** Render into a target (or the canvas when null). */
  bind(target: Target | null) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  clear(r: number, g: number, b: number) {
    this.gl.clearColor(r, g, b, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  /** Bind a texture to a unit and point a sampler uniform at it. */
  sampler(program: Program, name: string, texture: WebGLTexture, unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(program.u(name), unit);
  }

  /**
   * A standalone photo texture (mirrored repeat, mipmapped). `ready` flips to
   * true once it has loaded; until then it is a single cream pixel.
   */
  photo(url: string): { texture: WebGLTexture; ready: boolean } {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([241, 234, 216, 255]));
    const entry = { texture, ready: false };
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.disposed) return;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      } catch {
        return;
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      entry.ready = true;
    };
    img.src = url;
    return entry;
  }

  // ─── Atlas ────────────────────────────────────────────────────────────────

  private initAtlas(coarse: boolean) {
    const gl = this.gl;
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.tileSize = coarse ? 256 : 384;
    this.atlasCols = Math.max(1, Math.ceil(Math.sqrt(this.items.length)));
    while (this.atlasCols * this.tileSize > Math.min(maxSize, 4096) && this.tileSize > 128) this.tileSize /= 2;
    this.atlasSize = this.atlasCols * this.tileSize;
    this.atlas = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(this.atlasSize)) + 1, gl.RGBA8, this.atlasSize, this.atlasSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) {
      const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number;
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, max));
    }
  }

  private async loadPhotos(coarse: boolean) {
    const gl = this.gl;
    const large = this.tileSize > 256 && !coarse;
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
          continue;
        }
        this.mipmapsDirty = true;
        this.arrived[next.index] = 1;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }

  /** Write an item's atlas rect (u, v, size, loaded) at `offset` in instance data. */
  tile(data: Float32Array, offset: number, item: number) {
    const col = item % this.atlasCols;
    const row = Math.floor(item / this.atlasCols);
    const size = this.tileSize / this.atlasSize;
    data[offset] = col * size;
    data[offset + 1] = row * size;
    data[offset + 2] = size;
    data[offset + 3] = this.loaded[item];
  }

  // ─── Frame ────────────────────────────────────────────────────────────────

  /** Call once per frame before drawing: photo fades and atlas mipmaps. */
  frame(dt: number) {
    const gl = this.gl;
    for (let i = 0; i < this.loaded.length; i++) {
      if (this.arrived[i] && this.loaded[i] < 1) this.loaded[i] = Math.min(1, this.loaded[i] + dt * 2.2);
    }
    const now = performance.now();
    if (this.mipmapsDirty && now - this.lastMipmap > 250) {
      gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.mipmapsDirty = false;
      this.lastMipmap = now;
    }
    this.bind(null);
  }

  onResize(handler: () => void) {
    this.resizeHandlers.push(handler);
    handler();
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = rect.width;
    this.height = rect.height;
    this.wide = window.innerWidth >= 1024;
    const w = Math.round(rect.width * this.dpr);
    const h = Math.round(rect.height * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.targets.forEach((t) => this.sizeTarget(t));
    }
    this.resizeHandlers.forEach((fn) => fn());
  }

  destroy() {
    this.disposed = true;
    this.observer.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    // The canvas element is discarded with the page; let the context go with it.
  }
}

/** Visible cells of a staggered grid in pixel space, offset by (ox, oy). */
export function staggeredCells(
  width: number,
  height: number,
  cell: number,
  ox: number,
  oy: number,
  margin: number,
  visit: (col: number, row: number, x: number, y: number) => void,
) {
  const rowH = cell * 0.88;
  const row0 = Math.floor((-margin - oy) / rowH);
  const row1 = Math.ceil((height + margin - oy) / rowH);
  for (let row = row0; row <= row1; row++) {
    const shift = (((row % 2) + 2) % 2) * 0.5;
    const col0 = Math.floor((-margin - ox) / cell - shift);
    const col1 = Math.ceil((width + margin - ox) / cell - shift);
    for (let col = col0; col <= col1; col++) {
      visit(col, row, (col + shift) * cell + ox, row * rowH + oy);
    }
  }
}

/** Which item a grid cell shows: steps of 7 and 13 keep repeats apart. */
export const cellItem = (col: number, row: number, n: number) => (((col * 7 + row * 13) % n) + n) % n;

/**
 * For the side-by-side layout: 0 where the copy sits (left on desktop, top on
 * small screens), 1 where the animation has the stage.
 */
export function sideMask(kit: Kit, x: number, y: number) {
  const t = kit.wide ? (x - kit.width * 0.4) / (kit.width * 0.12) : (y - kit.height * 0.5) / (kit.height * 0.12);
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/**
 * Covers as discs anywhere in 3D, for the concepts that treat them as coins.
 * iA: centre xyz, radius. iB: tangent xyz, mode (0 → 1 hover, 2 ink slab,
 * 3 soft shadow). iC: normal xyz, alpha. `uShift` is a lens shift in NDC.
 */
export const ORIENTED_VERTEX = /* glsl */ `${HEAD}${INSTANCE_INPUTS}
uniform mat4 uViewProj;
uniform vec2 uShift;
out vec2 vUv;
out vec4 vTile;
out vec3 vInfo;
void main() {
  vec3 n = normalize(iC.xyz);
  vec3 t = normalize(iB.xyz);
  vec3 bt = cross(n, t);
  vec2 uv = aCorner * ${QUAD_EXTENT.toFixed(2)};
  vec3 world = iA.xyz + (t * uv.x + bt * uv.y) * iA.w;
  gl_Position = uViewProj * vec4(world, 1.0);
  gl_Position.xy += uShift * gl_Position.w;
  vUv = uv;
  vTile = iTile;
  float shade = 0.8 + 0.2 * dot(n, normalize(vec3(-0.3, 0.8, 0.5)));
  vInfo = vec3(iB.w, iC.w, shade);
}
`;

export const ORIENTED_FRAGMENT = /* glsl */ `${HEAD}${COVER}
in vec2 vUv;
in vec4 vTile;
in vec3 vInfo;
out vec4 outColor;
void main() {
  float r = length(vUv);
  vec4 c = cover(vUv, vTile, 0.0, clamp(vInfo.x, 0.0, 1.0));
  vec3 rgb = c.rgb * vInfo.z;
  float a = c.a;
  if (vInfo.x > 2.5) {
    rgb = INK;
    a = 1.0 - smoothstep(0.45, 1.0, r);
  } else if (vInfo.x > 1.5) {
    rgb = INK * 1.2;
  }
  a *= vInfo.y;
  if (a <= 0.002) discard;
  outColor = vec4(rgb * a, a);
}
`;

/** Write one oriented instance at index `i`; the tile is written separately. */
export function oriented(
  data: Float32Array,
  i: number,
  centre: ArrayLike<number>,
  radius: number,
  tangent: ArrayLike<number>,
  mode: number,
  normal: ArrayLike<number>,
  alpha: number,
) {
  const o = i * STRIDE;
  data[o] = centre[0];
  data[o + 1] = centre[1];
  data[o + 2] = centre[2];
  data[o + 3] = radius;
  data[o + 4] = tangent[0];
  data[o + 5] = tangent[1];
  data[o + 6] = tangent[2];
  data[o + 7] = mode;
  data[o + 12] = normal[0];
  data[o + 13] = normal[1];
  data[o + 14] = normal[2];
  data[o + 15] = alpha;
  return o + 8;
}
