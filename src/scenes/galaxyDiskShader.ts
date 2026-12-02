// GPU vertex/fragment shaders for the Milky Way disk stars: differential rotation for field stars,
// density-wave rotation for spiral-arm stars, and smooth vertical harmonic bobbing + outer warp.
export const diskVertex = /* glsl */ `
attribute vec4 aOrbit; // (rKpc, th0, omegaRadPerMyr, zPhase)
attribute vec2 aStyle; // (sizePx, alpha)
attribute vec3 color;

uniform float uTime;
uniform float uPixelRatio;

varying vec3 vColor;
varying float vAlpha;

void main() {
  float r = aOrbit.x;
  float th = aOrbit.y + aOrbit.z * uTime;
  float u = clamp((r - 8.0) / 8.0, 0.0, 1.0);

  // Realistic outer S-warp beyond r ≈ 8 kpc (Skowron et al. 2019; Chen et al. 2019), ~0.95 kpc at r = 16 kpc.
  float warp = 0.95 * u * u * sin(th);
  // Realistic vertical harmonic oscillation (~100 pc amplitude, ~85 Myr period, like the Sun).
  float bob = 0.1 * sin(0.074 * uTime + aOrbit.w);

  vec3 pos = vec3(r * cos(th), position.y + warp + bob, r * sin(th));
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  float depthScale = clamp(32.0 / max(-mv.z, 1.0), 0.65, 1.65);
  gl_PointSize = aStyle.x * depthScale * uPixelRatio;
  vColor = color;
  vAlpha = aStyle.y;
}
`

export const diskFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  // Crisp bright core with no faint dark fringe so writing depth never creates black halos in front of Sgr A*.
  if (r2 > 0.16) discard;
  float glow = smoothstep(0.16, 0.0, r2);
  gl_FragColor = vec4(vColor * (0.45 + 0.75 * glow), vAlpha * glow);
}
`
