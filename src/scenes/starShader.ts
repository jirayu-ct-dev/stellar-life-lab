// Boiling stellar surface: simplex-noise granulation + limb darkening. Colour and brightness
// come in as uniforms from src/models/star.js; the noise itself is decorative.

export const starVertex = /* glsl */ `
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;

void main() {
  vPos = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vView = normalize(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

// snoise(): 3D simplex noise by Ian McEwan & Stefan Gustavson (webgl-noise, MIT licence).
export const starFragment = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform float uGlow;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

void main() {
  vec3 p = normalize(vPos);
  float t = uTime * 0.12;
  // Domain-warped fbm reads as convection cells rather than smooth blobs.
  vec3 warp = vec3(snoise(p * 2.0 + t), snoise(p * 2.0 - t + 7.1), snoise(p * 2.0 + 3.7));
  vec3 q = p * 4.0 + warp * 0.7;
  float n = 0.0;
  float amp = 0.6;
  for (int i = 0; i < 4; i++) {
    n += amp * snoise(q + vec3(0.0, 0.0, t * float(i + 1)));
    q *= 2.0;
    amp *= 0.5;
  }
  // Bright convection cells separated by dark lanes where the noise crosses zero.
  float cells = smoothstep(0.0, 0.25, abs(n));
  float heat = 0.5 + 0.5 * snoise(p * 3.0 - t * 0.5);
  float spots = smoothstep(0.72, 0.85, snoise(p * 2.5 + t * 0.1)) * 0.6;

  float mu = clamp(dot(vNormal, vView), 0.0, 1.0);
  float limb = 1.0 - 0.6 * (1.0 - mu); // linear limb darkening, u ≈ 0.6 like the Sun in visible light

  float b = mix(0.7, 1.0, cells) * mix(0.75, 1.2, heat) * (1.0 - spots);
  vec3 col = uColor * b * limb * 0.8;
  float rim = pow(1.0 - mu, 2.5) * 0.5;
  gl_FragColor = vec4((col + uColor * rim) * uGlow, 1.0);
}
`

// Corona halo: a larger back-faced sphere, brightest at the stellar limb, fading outward.
export const haloFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uGlow;
varying vec3 vNormal;
varying vec3 vView;

void main() {
  // d = closest approach of the line of sight to the centre, in star radii (halo mesh is 1.8×).
  float c = dot(vNormal, vView);
  float d = 1.8 * sqrt(max(0.0, 1.0 - c * c));
  float a = exp(-4.0 * max(0.0, d - 1.0)) * (1.0 - smoothstep(1.3, 1.8, d)) * 0.6;
  gl_FragColor = vec4(uColor * uGlow * a, 1.0);
}
`
