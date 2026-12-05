/**
 * GLSL for the street: an infinite cream ground with a seigaiha texture, soft
 * contact shadows, and the covers themselves (photo, cream bezel, ink rim).
 */

/** Half-size of a cover's quad in disc radii: room for anti-aliasing the rim. */
export const QUAD_EXTENT = 1.06;
/** Shadow quads are larger so the blur has room to fall off. */
export const SHADOW_EXTENT = 1.7;

const common = /* glsl */ `#version 300 es
precision highp float;
`;

/** Per-instance attributes shared by the shadow and cover passes. */
const instanceInputs = /* glsl */ `
layout(location = 0) in vec2 aCorner;
// x, z on the ground; lift 0 (flat) → 1 (raised to face the camera); scale.
layout(location = 1) in vec4 iPos;
// Atlas tile u, v, size; loaded 0 → 1.
layout(location = 2) in vec4 iTile;
// Rotation, hover 0 → 1, dim 0 → 1, appear 0 → 1.
layout(location = 3) in vec4 iMisc;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uShift;
uniform float uPitch;
uniform vec2 uFog;
`;

export const coverVertex = /* glsl */ `${common}${instanceInputs}
out vec2 vUv;
out float vFog;
out vec4 vTile;
out vec4 vMisc;
out float vLift;

void main() {
  float lift = iPos.z;
  float appear = iMisc.w;
  float s = iPos.w * appear;
  // Tilt about the x axis until the cover faces the camera.
  float a = lift * (1.5707963 - uPitch) * 0.96;
  vec2 uv = aCorner * ${QUAD_EXTENT.toFixed(3)};
  vec3 local = vec3(uv.x * s, uv.y * s * sin(a), -uv.y * s * cos(a));
  vec3 world = vec3(iPos.x, 0.004 + lift * 0.95 * iPos.w, iPos.y) + local;

  gl_Position = uViewProj * vec4(world, 1.0);
  gl_Position.y += uShift * gl_Position.w;

  vUv = uv;
  vFog = smoothstep(uFog.x, uFog.y, distance(vec3(iPos.x, 0.0, iPos.y), uCamPos)) * (1.0 - lift * 0.9);
  vTile = iTile;
  vMisc = iMisc;
  vLift = lift;
}
`;

export const coverFragment = /* glsl */ `${common}
in vec2 vUv;
in float vFog;
in vec4 vTile;
in vec4 vMisc;
in float vLift;

uniform sampler2D uAtlas;
uniform vec3 uCream;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uRust;

out vec4 outColor;

const float PHOTO_R = 0.86;
const float RIM_R = 0.905;

float edge(float threshold, float x) {
  float w = max(fwidth(x), 1e-4) * 0.85;
  return smoothstep(threshold - w, threshold + w, x);
}

void main() {
  float r = length(vUv);
  float alpha = 1.0 - edge(1.0, r);
  if (alpha <= 0.001) discard;

  float rot = vMisc.x;
  float hover = vMisc.y;
  float dim = vMisc.z;
  float c = cos(rot);
  float s = sin(rot);
  vec2 p = mat2(c, s, -s, c) * vUv;

  // Photo: the circle covers 94% of the square thumbnail.
  vec2 tuv = p / PHOTO_R * 0.47 + 0.5;
  tuv.y = 1.0 - tuv.y;
  vec3 photo = texture(uAtlas, vTile.xy + tuv * vTile.z).rgb;

  // Placeholder until the photo arrives: the brand's grate, ink on paper.
  vec2 cell = abs(fract(p * 2.4 + 0.5) - 0.5);
  float bar = max(cell.x, cell.y);
  float grate = smoothstep(0.36, 0.36 + fwidth(bar) * 1.5, bar);
  vec3 placeholder = mix(uPaper, uInk, grate * 0.55);

  vec3 col = mix(placeholder, photo, vTile.w);
  // Recessed: darken towards the bezel, a touch of light across the top when lifted.
  col *= mix(1.0, 0.7, smoothstep(0.5, PHOTO_R, r));
  col += vLift * 0.06 * smoothstep(0.2, -0.8, p.y);

  float inBezel = edge(PHOTO_R, r);
  float inRim = edge(RIM_R, r);
  col = mix(col, uCream, inBezel);
  col = mix(col, mix(uInk, uRust, hover), inRim);

  // Other covers recede while one is chosen.
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, mix(vec3(lum), uCream, 0.55), dim * 0.75);

  col = mix(col, uCream, vFog);
  alpha *= 1.0 - smoothstep(0.85, 1.0, vFog);
  outColor = vec4(col * alpha, alpha);
}
`;

export const shadowVertex = /* glsl */ `${common}${instanceInputs}
out vec2 vUv;
out float vFog;
out float vLift;
out float vDim;

void main() {
  float lift = iPos.z;
  float s = iPos.w * iMisc.w * (1.0 + lift * 0.35);
  vec2 uv = aCorner * ${SHADOW_EXTENT.toFixed(3)};
  // The light sits high behind the camera, so a raised cover's shadow falls away from it.
  vec3 world = vec3(iPos.x + uv.x * s, 0.002, iPos.y - lift * 0.55 * iPos.w - uv.y * s);

  gl_Position = uViewProj * vec4(world, 1.0);
  gl_Position.y += uShift * gl_Position.w;

  vUv = uv;
  vFog = smoothstep(uFog.x, uFog.y, distance(vec3(iPos.x, 0.0, iPos.y), uCamPos));
  vLift = lift;
  vDim = iMisc.z;
}
`;

export const shadowFragment = /* glsl */ `${common}
in vec2 vUv;
in float vFog;
in float vLift;
in float vDim;

uniform vec3 uInk;

out vec4 outColor;

void main() {
  float r = length(vUv);
  float inner = mix(0.92, 0.55, vLift);
  float outer = mix(1.18, 1.65, vLift);
  float a = (1.0 - smoothstep(inner, outer, r)) * mix(0.26, 0.2, vLift);
  a *= (1.0 - vFog) * (1.0 - vDim * 0.6);
  outColor = vec4(uInk * a, a);
}
`;

/** Full-screen triangle: the ground plane is ray-cast per pixel. */
export const groundVertex = /* glsl */ `${common}
layout(location = 0) in vec2 aCorner;
out vec2 vNdc;
void main() {
  vNdc = aCorner;
  gl_Position = vec4(aCorner, 0.0, 1.0);
}
`;

export const groundFragment = /* glsl */ `${common}
in vec2 vNdc;

uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform float uShift;
uniform vec2 uFog;
uniform vec2 uOffset;
uniform vec3 uCream;
uniform vec3 uSlate;
uniform float uTime;

out vec4 outColor;

const float PATTERN_SCALE = 1.35;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

// Seigaiha: rows of overlapping fans, each nearer row drawn over the one behind.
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
  // Lines where best * 3 is a whole number: three rings and the fan's edge.
  float rings = abs(fract(best * 3.0) - 0.5);
  float w = fwidth(best) * 3.0;
  return found * smoothstep(0.4 - w, 0.4 + w, rings);
}

void main() {
  vec2 ndc = vec2(vNdc.x, vNdc.y - uShift);
  vec4 n = uInvViewProj * vec4(ndc, -1.0, 1.0);
  vec4 f = uInvViewProj * vec4(ndc, 1.0, 1.0);
  n /= n.w;
  f /= f.w;
  vec3 dir = normalize(f.xyz - n.xyz);

  // Derivatives need uniform control flow, so the sky is masked rather than branched.
  float ground = step(dir.y, -1e-4);
  float t = -n.y / min(dir.y, -1e-4);
  vec3 w = n.xyz + dir * t;
  float fog = smoothstep(uFog.x * 0.8, uFog.y, distance(w, uCamPos));
  float pattern = seigaiha((w.xz - uOffset) / PATTERN_SCALE);
  vec3 col = mix(uCream, uSlate, pattern * 0.2 * (1.0 - fog) * ground);

  // A whisper of grain keeps the gradients from banding.
  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (1.5 / 255.0);
  outColor = vec4(col, 1.0);
}
`;
