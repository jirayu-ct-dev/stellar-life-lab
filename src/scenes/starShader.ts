// Boiling stellar surface: simplex-noise granulation + limb darkening. Colour and brightness
// come in as uniforms from src/models/star.js; the noise itself is decorative.

// snoise(): 3D simplex noise by Ian McEwan & Stefan Gustavson (webgl-noise, MIT licence).
const NOISE = /* glsl */ `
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
`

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

export const starFragment = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform float uGlow;
uniform float uCellScale;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;

${NOISE}
void main() {
  vec3 p = normalize(vPos);
  float t = uTime * 0.12;
  // Domain-warped fbm reads as convection cells rather than smooth blobs.
  vec3 warp = vec3(snoise(p * 2.0 + t), snoise(p * 2.0 - t + 7.1), snoise(p * 2.0 + 3.7));
  vec3 q = p * uCellScale + warp * 0.7;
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

// Expanding gas shell. uShape 0 = round (supernova remnant); 1 = bipolar "hourglass" like
// planetary nebulae from heavier stars; uStretch elongates it into an ellipse; uBarrel makes
// an open-ended barrel (a ring when seen along its axis) (lobes along the axis, pinched at the waist). Normals are rebuilt
// from the deformed surface so edge brightening still follows the real outline.
export const shellVertex = /* glsl */ `
uniform float uShape;
uniform float uRough;
uniform float uSeed;
uniform float uStretch;
uniform float uBarrel;
uniform vec3 uLobeA;
uniform vec3 uLobeB;
uniform float uLobeAmp;
uniform float uBend;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;
${NOISE}
float lobe(vec3 p, vec3 axis) {
  float d = dot(p, axis);
  return pow(max(0.0, d), 5.0) + pow(max(0.0, -d), 5.0); // a lobe pair along ±axis
}
vec3 shape(vec3 p) {
  float c = abs(p.y);
  float r = mix(1.0, 0.42 + 0.95 * pow(c, 1.6), uShape);
  // Barrel: a rounded cylinder (superellipse in sinθ, cosθ) whose open ends make a ring face-on.
  float sn = sqrt(max(0.0, 1.0 - c * c));
  float barrel = 1.0 / pow(pow(sn / 0.8, 4.0) + pow(c / 0.95, 4.0), 0.25);
  r = mix(r, barrel, uBarrel);
  // Multipolar: extra lobe pairs pointing in other directions.
  r += uLobeAmp * (lobe(p, uLobeA) + lobe(p, uLobeB));
  vec3 q = p * r * (1.0 + uRough * snoise(p * 2.5 + uSeed));
  q.y *= uStretch; // elliptical elongation along the axis
  // Point-symmetric: the lobes curve opposite ways above and below, an S shape.
  q.x += uBend * q.y * abs(q.y);
  return q;
}
void main() {
  vec3 p = normalize(position);
  vec3 axis = abs(p.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 t1 = normalize(cross(p, axis));
  vec3 t2 = cross(p, t1);
  vec3 q = shape(p);
  vec3 n = normalize(cross(shape(normalize(p + t1 * 0.01)) - q, shape(normalize(p + t2 * 0.01)) - q));
  if (dot(n, q) < 0.0) n = -n;
  vPos = p;
  vec4 world = modelMatrix * vec4(q, 1.0);
  vNormal = normalize(mat3(modelMatrix) * n);
  vView = normalize(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

// A shell of gas is brightest just inside its outline (the line of sight crosses the most gas
// there) and fades to nothing at the very edge: real nebulae have no hard cut-off.
// Colour shifts from uInner to uOuter towards the edge and the lobe tips (ionisation layers).
// uWisp = 1 breaks the shell into ragged clumps for the faint outer halo.
export const shellFragment = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uHeat;
uniform float uShape;
uniform float uBarrel;
uniform float uWisp;
uniform float uSeed;
uniform vec3 uInner;
uniform vec3 uOuter;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;
${NOISE}
void main() {
  vec3 p = vPos;
  float mu = abs(dot(vNormal, vView));
  float edge = pow(1.0 - mu, 2.0) * smoothstep(0.0, 0.12, mu);
  float filaments = smoothstep(0.2, 0.8, 0.5 + 0.5 * snoise(p * 3.0 + uTime * 0.03))
                  + 0.5 * (0.5 + 0.5 * snoise(p * 9.0 - uTime * 0.02));
  // Fine clumps and cometary knots, like the grainy texture in telescope images.
  float grain = 0.5 + 0.5 * snoise(p * 22.0 + uSeed);
  float knots = smoothstep(0.55, 0.85, snoise(p * 14.0)) * max(uShape, 0.4);
  float outer = clamp(max(edge, abs(p.y) * 0.8 * uShape), 0.0, 1.0);
  vec3 col = mix(mix(uInner, uOuter, outer), vec3(1.0), uHeat);
  float caps = 1.0 - uBarrel * 0.85 * smoothstep(0.55, 0.8, abs(p.y)); // barrel ends are thin, so they look open
  float body = (0.05 + 0.8 * edge) * (0.3 + filaments + knots) * mix(1.0, 0.4 + 0.9 * grain, 0.6);
  // Halo: only ragged wisps survive, with soft breaks, so the outline dissolves into debris.
  float wisps = smoothstep(0.35, 0.75, 0.5 + 0.5 * snoise(p * 4.0 + uSeed)) * (0.3 + grain);
  body *= mix(1.0, wisps, uWisp);
  gl_FragColor = vec4(col * uOpacity * caps * body, 1.0);
}
`

// Pulsar beam vertex: transverse waves travel outward along the cone and grow with
// distance from the star, so the beam ripples instead of looking like a rigid cone.
export const beamVertex = /* glsl */ `
uniform float uTime;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;

void main() {
  vec3 p = position;
  float along = clamp(0.5 - p.y, 0.0, 1.0);
  vec2 dir = p.xz / max(length(p.xz), 1e-5);
  // Breathing ripples that travel outward; no angular term, so nothing looks like it twists.
  float ripple = 0.6 * sin(along * 12.0 - uTime * 2.0) + 0.4 * sin(along * 19.0 - uTime * 2.8);
  p.xz += dir * ripple * 0.03 * along;
  p.x += sin(along * 5.0 - uTime * 1.2) * 0.008 * along; // barely-there sway
  p.z += cos(along * 4.0 - uTime * 1.0) * 0.006 * along;
  vPos = position; // undeformed, so the streak pattern rides with the wave
  vec4 world = modelMatrix * vec4(p, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vView = normalize(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

// Pulsar beam on a unit cone whose apex is at y = +0.5: thin streaks around the cone with
// knots of light flowing outward from the star. Decorative: real beams are radio/X-ray.
export const beamFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;
${NOISE}
void main() {
  float along = clamp(0.5 - vPos.y, 0.0, 1.0);
  float a0 = atan(vPos.z, vPos.x);
  float t = uTime;
  // Each filament snakes sideways as a wave travelling outward, with its own phase.
  float a = a0 + 0.1 * sin(along * 11.0 - t * 1.6 + 3.0 * cos(a0 * 3.0));
  vec2 ring = vec2(cos(a), sin(a)); // seamless around the cone
  // Long thin filaments: high frequency around the cone, low along it, drifting outward.
  // Domain warp makes filaments wander and cross, like tangled lightning.
  vec3 warp = vec3(snoise(vec3(ring * 2.0, along * 2.5 - t * 0.4)), snoise(vec3(ring * 2.0 + 4.0, along * 2.5 - t * 0.35)), 0.0) * 0.6;
  float streaks = pow(0.5 + 0.5 * snoise(vec3(ring * 5.0, along * 1.2 - t * 0.35) + warp), 4.0)
                + 0.7 * pow(0.5 + 0.5 * snoise(vec3(ring * 11.0 + 7.0, along * 2.0 - t * 0.8) + warp * 1.5), 6.0)
                + 0.5 * pow(1.0 - abs(snoise(vec3(ring * 7.0 + 2.0, along * 3.0 - t * 1.1) + warp)), 12.0);
  // Knots travelling outward along the filaments.
  float knots = smoothstep(0.2, 0.9, snoise(vec3(ring * 3.0, along * 7.0 - t * 1.5)));
  float fade = (1.0 - along) * (1.0 - along) * smoothstep(0.0, 0.04, along);
  // Wavefronts rolling outward, a gentle local shimmer (not a whole-beam flash).
  float waves = 0.75 + 0.25 * sin(along * 30.0 - t * 6.0 + snoise(vec3(ring * 2.0, along * 3.0)) * 2.0);
  // Fade the silhouette to nothing so no cone outline shows.
  float face = smoothstep(0.05, 0.6, abs(dot(vNormal, vView)));
  float i = (0.08 + streaks * (0.8 + 1.2 * knots)) * waves * fade * face;
  gl_FragColor = vec4(uColor * uOpacity * i * 3.0, 1.0);
}
`

export const skyVertex = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

// Black-hole optics shared by the sky and the lens pass. uShadow holds the edge of the spinning
// (Kerr) hole's shadow in units of M at 64 position angles (Bardeen 1973, see models/kerr.js),
// measured from the side receding from us (α) towards the projected spin axis (β).
export const KERR_SHADOW = /* glsl */ `
uniform vec3 uSpinAxis;
uniform float uShadow[64];
float captureRadius(vec3 P, vec3 d) {
  vec3 eB = uSpinAxis - dot(uSpinAxis, d) * d;
  float lb = length(eB);
  eB = lb > 1e-4 ? eB / lb : normalize(cross(d, vec3(1.0, 0.0, 0.0)));
  vec3 eA = normalize(cross(eB, -d)); // spin × (towards us): the receding side
  float phi = atan(dot(P, eB), dot(P, eA));
  if (phi < 0.0) phi += 6.28318530718;
  float f = phi / 6.28318530718 * 64.0;
  int i = int(floor(f));
  int j = i + 1 >= 64 ? 0 : i + 1;
  return mix(uShadow[i], uShadow[j], fract(f)) * 0.5 * uRs; // M = r_s / 2
}
// Bending angle: weak field 2 r_s / b, and near capture the strong-field log limit (Bozza 2002)
// measured from this direction's shadow edge. Returns the direction the light came from.
vec3 bendRay(vec3 d, vec3 P, float b, float bc) {
  float alpha = max(2.0 * uRs / b, -log(b / bc - 1.0) - 0.40);
  return normalize(d * cos(alpha) - (P / b) * sin(alpha));
}
`

// Procedural star field on a sky sphere around the camera. With a black hole at the origin
// (uRs > 0) each view ray is bent before looking up the stars, so lensing has no seams.
// The procedural sky (stars and a faint Milky Way) as a function of direction, shared by the sky
// sphere and the black-hole lens pass (which needs the sky hidden behind a lensed planet).
export const SKY_COLOR = /* glsl */ `
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

vec3 starLayer(vec3 d, float scale, float density, float size) {
  vec3 p = d * scale;
  vec3 c = floor(p);
  if (hash(c) < density) return vec3(0.0);
  vec3 o = (vec3(hash(c + 1.7), hash(c + 3.1), hash(c + 5.3)) - 0.5) * 0.5;
  float r = length(fract(p) - 0.5 - o);
  float b = 0.2 + 1.6 * pow(hash(c + 7.7), 5.0);
  vec3 tint = mix(vec3(1.0, 0.78, 0.6), vec3(0.7, 0.8, 1.0), hash(c + 9.9));
  return tint * b * exp(-r * r / (size * size));
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

// Faint galactic band behind the scene, so lensing has something to bend.
vec3 milkyWay(vec3 d) {
  float band = exp(-pow(dot(d, normalize(vec3(0.3, 1.0, 0.2))) * 3.5, 2.0));
  float n = 0.6 * vnoise(d * 4.0) + 0.3 * vnoise(d * 10.0) + 0.1 * vnoise(d * 25.0);
  float dust = smoothstep(0.45, 0.7, vnoise(d * 7.0 + 3.0));
  return (vec3(0.45, 0.5, 0.7) * n * 0.15 + vec3(0.8, 0.7, 0.6) * band * 0.06) * band * (1.0 - 0.7 * dust);
}
vec3 skyColor(vec3 d) {
  float band = exp(-pow(dot(d, normalize(vec3(0.3, 1.0, 0.2))) * 3.5, 2.0));
  return starLayer(d, 70.0, 0.9, 0.09) + starLayer(d, 170.0, 0.88 - 0.2 * band, 0.12) * 0.6 + milkyWay(d);
}
`

export const skyFragment = /* glsl */ `
uniform float uRs;
varying vec3 vWorld;
${KERR_SHADOW}
${SKY_COLOR}

void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  vec3 C = cameraPosition;
  float t0 = -dot(C, d);
  if (uRs > 0.0 && t0 > 0.0) {
    vec3 P = C + d * t0;
    float b = length(P);
    float bc = captureRadius(P, d); // the spinning hole's shadow edge in this direction
    if (b < bc) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    d = bendRay(d, P, b, bc);
  }
  gl_FragColor = vec4(skyColor(d), 1.0);
}
`

// Dipole magnetic field lines (r ∝ sin²θ). aT runs 0→1 along each line; light flows along it.
export const fieldVertex = /* glsl */ `
attribute float aT;
varying float vT;
void main() {
  vT = aT;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

export const fieldFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
varying float vT;
void main() {
  float pulse = pow(0.5 + 0.5 * sin(vT * 25.0 - uTime * 3.0), 3.0);
  float ends = smoothstep(0.0, 0.08, vT) * smoothstep(1.0, 0.92, vT);
  gl_FragColor = vec4(uColor * uOpacity * (0.25 + 0.9 * pulse) * ends, 1.0);
}
`

// One layer of a stacked "volume" of gas. Many faint layers at increasing radius add up to a
// cloud that thins out with distance instead of a single surface. The ray pattern depends
// only on direction, so it lines up through every layer and reads as streaks pointing
// outward; clumps change with radius and drift outward slowly.
export const cloudFragment = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uLayer;
uniform float uSeed;
uniform float uBarrel;
uniform vec3 uColor;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;
${NOISE}
void main() {
  vec3 d = vPos;
  float soft = smoothstep(0.0, 0.6, abs(dot(vNormal, vView))); // hide this layer's own outline
  float rays = pow(0.5 + 0.5 * snoise(d * 9.0 + uSeed), 3.0)
             + 0.6 * pow(0.5 + 0.5 * snoise(d * 23.0 + uSeed * 1.7), 4.0);
  float clumps = 0.5 + 0.5 * snoise(d * 6.0 + vec3(uLayer * 3.0 - uTime * 0.04) + uSeed);
  float caps = 1.0 - uBarrel * 0.85 * smoothstep(0.55, 0.8, abs(d.y));
  gl_FragColor = vec4(uColor * uOpacity * soft * caps * rays * (0.3 + clumps), 1.0);
}
`

// Thin gas disk around a spinning black hole, in its equatorial plane (at right angles to
// uSpinAxis), used by the lens pass, which follows each sight line through the disk plane.
// Shakura & Sunyaev (1973) temperature profile from the inner edge (ISCO); gas on circular
// orbits at speed √(M/r), so the side coming towards us is Doppler-boosted and bluer, and light
// climbing out near the hole is redshifted (g = δ·√(1 − 3M/r)). Brightness and colour are put on
// a compressed scale: a real disk around a stellar black hole is ~10⁷ K and shines in X-rays.
export const DISK_SHADE = /* glsl */ `
uniform float uDisk;
uniform float uDiskIn;
uniform float uDiskOut;
uniform float uTime;
float dh3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float dn3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(dh3(i), dh3(i + vec3(1, 0, 0)), f.x), mix(dh3(i + vec3(0, 1, 0)), dh3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(dh3(i + vec3(0, 0, 1)), dh3(i + vec3(1, 0, 1)), f.x), mix(dh3(i + vec3(0, 1, 1)), dh3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
// Where a straight path o + t·dir (0 < t < tMax) crosses the disk plane inside the disk.
bool diskCross(vec3 o, vec3 dir, float tMax, out vec3 hit, out float t) {
  float dn = dot(dir, uSpinAxis);
  if (abs(dn) < 1e-6) return false;
  t = -dot(o, uSpinAxis) / dn;
  if (t <= 0.0 || t > tMax) return false;
  hit = o + dir * t;
  float r = length(hit) / (0.5 * uRs);
  return r > uDiskIn && r < uDiskOut;
}
// Colour (rgb) and coverage (a) of the disk at point p, for light leaving towards lightDir.
vec4 diskShade(vec3 p, vec3 lightDir) {
  float M = 0.5 * uRs;
  float r = length(p) / M;
  vec3 eX = normalize(abs(uSpinAxis.z) < 0.9 ? cross(uSpinAxis, vec3(0.0, 0.0, 1.0)) : cross(uSpinAxis, vec3(1.0, 0.0, 0.0)));
  vec3 eY = cross(uSpinAxis, eX);
  // Gas turns at the Kepler rate Ω = r^-3/2 (c = M = 1), shown many thousands of times slower:
  // inner rings lap the outer ones, shearing the clumps into spiral streaks.
  float ang = atan(dot(p, eY), dot(p, eX)) - pow(r, -1.5) * uTime * 13.0;
  vec3 q = vec3(cos(ang) * r, sin(ang) * r, r * 0.8);
  float clumps = 0.55 * dn3(q * 1.1) + 0.3 * dn3(q * 2.7) + 0.15 * dn3(q * 6.1);
  // temperature profile, 1 at its peak (r = 49/36 r_in)
  float T = pow(r / uDiskIn, -0.75) * pow(max(1.0 - sqrt(uDiskIn / r), 0.0), 0.25) / 0.488;
  vec3 tang = normalize(cross(uSpinAxis, p));
  float beta = min(0.75, inversesqrt(r));
  float gamma = inversesqrt(1.0 - beta * beta);
  float delta = 1.0 / (gamma * (1.0 - beta * dot(tang, lightDir)));
  float g = delta * sqrt(max(0.0, 1.0 - 3.0 / r));
  float Tg = clamp(T * g, 0.0, 1.8); // observed temperature, relative
  vec3 col = vec3(1.0, 0.28 + 0.6 * Tg, 0.06 + 0.7 * Tg * Tg);
  float I = pow(T, 2.5) * pow(g, 3.0) * (0.45 + 1.1 * clumps); // compressed from T⁴ g⁴
  float edge = pow(smoothstep(uDiskOut, uDiskOut * 0.28, r), 1.8) * smoothstep(uDiskIn, uDiskIn * 1.08, r);
  return vec4(col * I * 2.2, edge * uDisk);
}
`
