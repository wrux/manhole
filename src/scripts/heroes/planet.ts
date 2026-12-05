/**
 * Planet: "a world of art beneath your feet", literally. A paved globe rises
 * over the horizon, its covers set into the surface, turning towards you as
 * if you were walking it. Drag to spin it in any direction.
 */
import { invert, mat4, multiply, perspective, transform } from '~/scripts/street/math';
import { COVER, FULLSCREEN_VERTEX, HEAD, INSTANCE_INPUTS, Kit, QUAD_EXTENT, SEIGAIHA, STRIDE } from './kit';
import { type Concept, clamp, damp, loop, pointer, rand, setHovering } from './shared';

const COUNT = 620;
const RADIUS = 0.054;
const CAMERA = 2.2;

const groundFragment = /* glsl */ `${HEAD}${SEIGAIHA}
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform mat3 uRot;
uniform float uShift;
uniform float uTime;
out vec4 outColor;

void main() {
  vec2 ndc = vec2(vNdc.x, vNdc.y - uShift);
  vec4 n = uInvViewProj * vec4(ndc, -1.0, 1.0);
  vec4 f = uInvViewProj * vec4(ndc, 1.0, 1.0);
  n /= n.w;
  f /= f.w;
  vec3 o = n.xyz;
  vec3 dir = normalize(f.xyz - o);

  float b = dot(o, dir);
  float c = dot(o, o) - 1.0;
  float miss = sqrt(max(dot(o, o) - b * b, 0.0));
  float w = fwidth(miss);
  float inside = 1.0 - smoothstep(1.0 - w, 1.0 + w, miss);

  vec3 hit = o + dir * (-b - sqrt(max(b * b - c, 0.0)));
  vec3 local = hit * uRot;
  vec3 tw = pow(abs(local), vec3(8.0));
  tw /= tw.x + tw.y + tw.z;
  float k = 9.0;
  float pattern = seigaiha(local.zy * k) * tw.x + seigaiha(local.xz * k) * tw.y + seigaiha(local.xy * k) * tw.z;

  float light = clamp(dot(hit, normalize(vec3(-0.25, 0.85, 0.45))) * 0.5 + 0.5, 0.0, 1.0);
  float facing = clamp(dot(hit, -dir), 0.0, 1.0);
  vec3 ground = mix(PAPER * 0.94, CREAM, light);
  ground = mix(ground, SLATE, pattern * 0.3 * smoothstep(0.02, 0.35, facing));
  ground = mix(ground, SLATE, pow(1.0 - facing, 4.0) * 0.55);

  // Sky: cream, with a breath of slate hugging the horizon.
  float glow = exp(-max(miss - 1.0, 0.0) * 14.0);
  vec3 sky = mix(CREAM, SLATE, glow * 0.22);

  vec3 col = mix(sky, ground, inside);
  float limb = 1.0 - smoothstep(w * 0.6, w * 2.2, abs(miss - 1.0));
  col = mix(col, INK, limb * 0.85);
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;

// iA: centre xyz, radius. iB: tangent xyz, hover. iC: alpha, lift.
const coverVertex = /* glsl */ `${HEAD}${INSTANCE_INPUTS}
uniform mat4 uViewProj;
uniform float uShift;
out vec2 vUv;
out vec4 vTile;
out vec3 vInfo;
void main() {
  vec3 n = normalize(iA.xyz);
  vec3 t = normalize(iB.xyz);
  vec3 bt = cross(n, t);
  vec2 uv = aCorner * ${QUAD_EXTENT.toFixed(2)};
  float r = iA.w * (1.0 + iC.y * 0.35);
  vec3 world = n * (1.002 + iC.y * 0.07) + (t * uv.x + bt * uv.y) * r;
  gl_Position = uViewProj * vec4(world, 1.0);
  gl_Position.y += uShift * gl_Position.w;
  vUv = uv;
  vTile = iTile;
  vInfo = vec3(iB.w, iC.x, n.y);
}
`;

const coverFragment = /* glsl */ `${HEAD}${COVER}
in vec2 vUv;
in vec4 vTile;
in vec3 vInfo;
out vec4 outColor;
void main() {
  vec4 c = cover(vUv, vTile, 0.0, vInfo.x);
  float a = c.a * vInfo.y;
  if (a <= 0.002) discard;
  outColor = vec4(c.rgb * a, a);
}
`;

const concept: Concept = (root, canvas, items, ui) => {
  const kit = new Kit(canvas, items, ui, () => root.setAttribute('data-fallback', ''));
  const gl = kit.gl;
  const ground = kit.program(FULLSCREEN_VERTEX, groundFragment);
  const cover = kit.program(coverVertex, coverFragment);
  const inst = kit.instances(COUNT);

  // Fibonacci sphere: evenly spread points, each with a fixed tangent.
  const points = new Float32Array(COUNT * 6);
  const lift = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    const y = 1 - (2 * (i + 0.5)) / COUNT;
    const r = Math.sqrt(1 - y * y);
    const phi = i * 2.399963;
    const p = [Math.cos(phi) * r, y, Math.sin(phi) * r];
    const spin = rand(i) * Math.PI * 2;
    // Tangent: east, twisted by a random angle so photos don't all align.
    let e = [-p[2], 0, p[0]];
    const el = Math.hypot(e[0], e[2]) || 1;
    e = [e[0] / el, 0, e[2] / el];
    const nrt = [p[1] * e[2] - p[2] * e[1], p[2] * e[0] - p[0] * e[2], p[0] * e[1] - p[1] * e[0]];
    const cs = Math.cos(spin);
    const sn = Math.sin(spin);
    points.set([...p, e[0] * cs + nrt[0] * sn, e[1] * cs + nrt[1] * sn, e[2] * cs + nrt[2] * sn], i * 6);
  }
  const itemOf = (i: number) => (i * 37) % items.length;

  // Row-major rotation, sphere → world.
  let rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mul3 = (a: number[], b: number[]) => {
    const o = new Array(9);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    return o;
  };
  const rotate = (ax: number, ay: number) => {
    const cx = Math.cos(ax);
    const sx = Math.sin(ax);
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    rot = mul3([1, 0, 0, 0, cx, -sx, 0, sx, cx], mul3([cy, 0, sy, 0, 1, 0, -sy, 0, cy], rot));
  };
  rotate(0.6, 0.4);

  const proj = mat4();
  const view = mat4();
  view[14] = -CAMERA;
  const viewProj = mat4();
  const inv = mat4();
  let shift = 0;
  let rho = 1;
  let focal = 1;

  kit.onResize(() => {
    const { width: w, height: h } = kit;
    const cap = h * 0.4;
    rho = Math.max(((0.575 * w) ** 2 + cap ** 2) / (2 * cap), h * 0.85);
    const ndcRadius = rho / (h / 2);
    const tanHalfSphere = (1 / CAMERA) / Math.sqrt(1 - 1 / (CAMERA * CAMERA));
    focal = ndcRadius / tanHalfSphere;
    perspective(proj, 2 * Math.atan(1 / focal), w / h, 0.1, 10);
    multiply(viewProj, proj, view);
    invert(inv, viewProj);
    shift = 1 - (2 * (h - cap + rho)) / h;
  });

  const vel = { x: 0, y: 0 };
  let hovered = -1;
  const ptr = pointer(canvas, {
    drag(dx, dy) {
      rotate(dy / rho, dx / rho);
      vel.x = 0;
      vel.y = 0;
    },
    release(vx, vy) {
      vel.x = clamp(vy / rho, -3, 3);
      vel.y = clamp(vx / rho, -3, 3);
    },
    tap() {
      if (hovered >= 0) ui.open(items[itemOf(hovered)]);
    },
  });

  const world = new Float32Array(COUNT * 3);
  const pick = () => {
    const s = ptr.state;
    if (!s.inside || s.down) return -1;
    const nx = (2 * s.x) / kit.width - 1;
    const ny = 1 - (2 * s.y) / kit.height - shift;
    const a = transform(inv, nx, ny, -1);
    const b = transform(inv, nx, ny, 1);
    const o = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
    let d = [b[0] / b[3] - o[0], b[1] / b[3] - o[1], b[2] / b[3] - o[2]];
    const dl = Math.hypot(d[0], d[1], d[2]);
    d = d.map((v) => v / dl);
    const bb = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
    const disc = bb * bb - (o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - 1);
    if (disc < 0) return -1;
    const t = -bb - Math.sqrt(disc);
    const hx = o[0] + d[0] * t;
    const hy = o[1] + d[1] * t;
    const hz = o[2] + d[2] * t;
    let best = -1;
    let bestD = RADIUS * RADIUS * 1.15;
    for (let i = 0; i < COUNT; i++) {
      const dx = world[i * 3] - hx;
      const dy = world[i * 3 + 1] - hy;
      const dz = world[i * 3 + 2] - hz;
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    }
    return best;
  };

  let walk = 1;
  const stop = loop(canvas, (dt, time) => {
    kit.frame(dt);

    // Walk forward unless a cover is under the pointer; coast after a drag.
    walk = damp(walk, hovered >= 0 || ptr.state.down ? 0 : 1, 4, dt);
    if (!ptr.state.down) {
      rotate((0.045 * walk * kit.motion + vel.x) * dt, vel.y * dt);
      vel.x = damp(vel.x, 0, 2.2, dt);
      vel.y = damp(vel.y, 0, 2.2, dt);
    }

    for (let i = 0; i < COUNT; i++) {
      const px = points[i * 6];
      const py = points[i * 6 + 1];
      const pz = points[i * 6 + 2];
      world[i * 3] = rot[0] * px + rot[1] * py + rot[2] * pz;
      world[i * 3 + 1] = rot[3] * px + rot[4] * py + rot[5] * pz;
      world[i * 3 + 2] = rot[6] * px + rot[7] * py + rot[8] * pz;
    }
    hovered = pick();
    setHovering(canvas, hovered >= 0);

    let count = 0;
    const write = (i: number) => {
      const x = world[i * 3];
      const y = world[i * 3 + 1];
      const z = world[i * 3 + 2];
      // Facing the camera, and on the cap that is on screen.
      const facing = z * CAMERA - 1;
      lift[i] = damp(lift[i], i === hovered ? 1 : 0, 10, dt);
      if (facing <= 0 || y < 0.25) return;
      const tx = points[i * 6 + 3];
      const ty = points[i * 6 + 4];
      const tz = points[i * 6 + 5];
      const o = count * STRIDE;
      const d = inst.data;
      d[o] = x;
      d[o + 1] = y;
      d[o + 2] = z;
      d[o + 3] = RADIUS;
      d[o + 4] = rot[0] * tx + rot[1] * ty + rot[2] * tz;
      d[o + 5] = rot[3] * tx + rot[4] * ty + rot[5] * tz;
      d[o + 6] = rot[6] * tx + rot[7] * ty + rot[8] * tz;
      d[o + 7] = lift[i];
      kit.tile(d, o + 8, itemOf(i));
      d[o + 12] = clamp(facing * 5, 0, 1);
      d[o + 13] = lift[i];
      count++;
    };
    for (let i = 0; i < COUNT; i++) if (i !== hovered) write(i);
    if (hovered >= 0) write(hovered);

    ground.use();
    gl.uniformMatrix4fv(ground.u('uInvViewProj'), false, inv);
    gl.uniformMatrix3fv(ground.u('uRot'), true, rot);
    gl.uniform1f(ground.u('uShift'), shift);
    gl.uniform1f(ground.u('uTime'), time);
    kit.fullscreen();

    cover.use();
    gl.uniformMatrix4fv(cover.u('uViewProj'), false, viewProj);
    gl.uniform1f(cover.u('uShift'), shift);
    kit.sampler(cover, 'uAtlas', kit.atlas, 0);
    inst.draw(count);

    if (hovered >= 0) {
      const x = world[hovered * 3] * 1.07;
      const y = world[hovered * 3 + 1] * 1.07;
      const z = world[hovered * 3 + 2] * 1.07;
      const c = transform(viewProj, x, y, z);
      const sx = ((c[0] / c[3]) * 0.5 + 0.5) * kit.width;
      const sy = (1 - (c[1] / c[3] + shift)) * 0.5 * kit.height;
      const pr = ((RADIUS * 1.35 * focal) / (CAMERA - z)) * (kit.height / 2);
      ui.hover(items[itemOf(hovered)], sx, sy - pr);
    } else {
      ui.hover(null);
    }
  });

  return () => {
    stop();
    ptr.destroy();
    kit.destroy();
  };
};

export default concept;
