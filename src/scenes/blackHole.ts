// A spinning black hole's optics for the scenes: the sky's uniforms (shared with the lens pass)
// and a post-processing pass that bends the light of planets and orbit lines behind the hole.
import { Matrix4, Uniform, Vector3 } from 'three'
import type { Camera, PerspectiveCamera, WebGLRenderer, WebGLRenderTarget } from 'three'
import { Effect, EffectAttribute } from 'postprocessing'
import { kerrShadow, iscoRadius, PICTURE_SPIN } from '../models/kerr.js'
import { KERR_SHADOW, SKY_COLOR, DISK_SHADE } from './starShader'

// The spin axis is tilted from "up", so circling the hole changes the viewing angle and the
// flattened side of the shadow moves round, as it would for a real observer moving past it.
export const SPIN_AXIS = new Vector3(0.45, 1, 0.2).normalize()

/** Outer edge of the (hypothetical) gas disk as drawn, in M = GM/c². */
export const DISK_OUT_M = 26

export const createHoleUniforms = () => ({
  uRs: { value: 0 },
  uHolePos: { value: new Vector3() },
  uSpinAxis: { value: SPIN_AXIS.clone() },
  uShadow: { value: kerrShadow(PICTURE_SPIN, Math.PI / 2) },
  // optional gas disk: 0 = none … 1 = full; edges in units of M
  uDisk: { value: 0 },
  uDiskIn: { value: iscoRadius(PICTURE_SPIN) },
  uDiskOut: { value: DISK_OUT_M },
  uTime: { value: 0 },
  // brightness of the starry sky the lens pass shows where bent light comes from empty space;
  // 0 keeps whatever the scene drew there
  uSky: { value: 1 },
})
export type HoleUniforms = ReturnType<typeof createHoleUniforms>

const toCam = new Vector3()
/** Recompute the shadow's shape for where the camera now is relative to the hole. */
export const updateHole = (u: HoleUniforms, rs: number, cameraPosition: Vector3) => {
  u.uRs.value = rs
  if (rs <= 0) return
  const incl = Math.acos(
    Math.min(1, Math.max(-1, toCam.copy(cameraPosition).sub(u.uHolePos.value).normalize().dot(SPIN_AXIS))),
  )
  u.uShadow.value = kerrShadow(PICTURE_SPIN, incl)
}

const fragment = /* glsl */ `
uniform float uRs;
uniform float uSky;
uniform vec3 uCam;
uniform float uZHole;
uniform mat4 uProjInv;
uniform mat4 uViewInv;
uniform mat4 uViewProj;
${KERR_SHADOW}
${SKY_COLOR}
${DISK_SHADE}
// The starry sky seen along a bent ray; with no sky (uSky = 0) return the dark space backdrop
// rather than the unbent pixel behind the hole (whose real light was bent elsewhere).
vec3 bentSky(vec3 dir, vec3 drawn) {
  return uSky > 0.0 ? uSky * skyColor(dir) : vec3(0.008, 0.012, 0.039);
}
vec3 viewRay(vec2 uv) {
  vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  return normalize((uViewInv * vec4(p.xyz / p.w, 0.0)).xyz);
}
bool toUv(vec3 dir, out vec2 uv) {
  vec4 c = uViewProj * vec4(uCam + dir * 1000.0, 1.0);
  uv = c.xy / c.w * 0.5 + 0.5;
  return c.w > 0.0 && all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)));
}
// Trace each pixel's sight line back past the hole: what it shows is whatever lies along the
// bent line. Things in front of the hole are left alone; the sky is bent in its own shader.
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  outputColor = inputColor;
  if (uRs <= 0.0) return;
  bool sky = depth >= 0.99999;
  float zOwn = sky ? 1e9 : -getViewZ(depth);
  vec3 d = viewRay(uv);
  float t0 = -dot(uCam, d);
  vec3 P = uCam + d * max(t0, 0.0);
  float b = length(P);
  float bc = captureRadius(P, d);
  bool captured = t0 > 0.0 && b < bc;
  float alpha = t0 > 0.0 && !captured ? max(2.0 * uRs / b, -log(b / bc - 1.0) - 0.40) : 0.0;
  vec3 n = P / max(b, 1e-9);
  vec3 bent = normalize(d * cos(alpha) - n * sin(alpha));

  // Gas disk: follow the light path back from the camera in small steps. Light bends by the
  // Schwarzschild orbit equation (Binet, u'' + u = 3Mu²), written as x'' = −(3/2) r_s h² x / r⁵
  // with h = |x × v|; r_s is scaled per direction so the hole captures light exactly inside the
  // spinning hole's shadow edge. Each crossing of the disk plane inside the disk adds that gas,
  // nearest first, so the far side appears bent up over and under the shadow.
  vec3 diskCol = vec3(0.0);
  float diskCover = 0.0;
  bool diskSwallowed = false;
  if (uDisk > 0.0) {
    float M = 0.5 * uRs;
    float rBound = (uDiskOut + 4.0) * M;
    float tc = -dot(uCam, d);
    float bImpact = length(uCam + d * tc);
    if (bImpact < rBound) {
      vec3 fwd = normalize((uViewInv * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
      float tObj = sky ? 1e9 : zOwn / max(dot(d, fwd), 1e-4); // distance to what the scene drew here
      // start where the sight line enters the region around the disk
      float c2 = dot(uCam, uCam) - rBound * rBound;
      float tIn = c2 > 0.0 ? tc - sqrt(max(tc * tc - c2, 0.0)) : 0.0;
      vec3 x = uCam + d * max(tIn, 0.0);
      vec3 v = d;
      float s = max(tIn, 0.0);
      float rsEff = (t0 > 0.0 ? bc : captureRadius(P, d)) / 2.598;
      float h2 = dot(cross(x, v), cross(x, v));
      for (int k = 0; k < 220; k++) {
        float r = length(x);
        if (r < rsEff) { diskSwallowed = true; break; }
        float dt = clamp(0.08 * r, 0.02 * M, 2.0 * M);
        vec3 acc = -1.5 * rsEff * h2 * x / pow(r, 5.0);
        vec3 vNew = v + acc * dt;
        vec3 xNew = x + vNew * dt;
        float a0 = dot(x, uSpinAxis);
        float a1 = dot(xNew, uSpinAxis);
        if (a0 * a1 <= 0.0 && a0 != a1) {
          vec3 hitP = mix(x, xNew, a0 / (a0 - a1));
          float rr = length(hitP) / M;
          float sHit = s + length(hitP - x);
          if (rr > uDiskIn && rr < uDiskOut && sHit < tObj) {
            vec4 gas = diskShade(hitP, -normalize(vNew));
            diskCol += (1.0 - diskCover) * gas.a * gas.rgb;
            diskCover += (1.0 - diskCover) * gas.a;
            if (diskCover > 0.98) break;
          }
        }
        s += length(xNew - x);
        x = xNew;
        v = vNew;
        if (dot(x, x) > rBound * rBound && dot(x, v) > 0.0) break; // left the region, heading out
      }
    }
  }

  // Background lensing (only for pixels not clearly in front of the hole); then composite the gas disk smoothly on top.
  // Subtract uRs from uZHole so the hole's own horizon mesh never counts as being "in front of" the shadow.
  bool inFront = !sky && zOwn < uZHole - uRs;
  if (!inFront && t0 > 0.0) {
    if (captured || diskSwallowed) {
      outputColor = vec4(0.0, 0.0, 0.0, 1.0);
    } else if (uSky > 0.0) {
      // A source at finite distance is bent by only the share f = (D_s − D_l)/D_s of the full angle,
      // and D_s is not known until the source is found. So walk f from 0 to 1 in steps under a pixel
      // and take the first thing found whose own distance gives back that f: its bent image lands
      // here. (Stepping finely matters: thin orbit lines and small planets are easy to step over.)
      vec2 uvFull;
      bool onScreen = toUv(bent, uvFull);
      float shiftFull = onScreen ? length((uvFull - uv) * resolution) : 1e4;
      if (shiftFull >= 1.0) {
        float N = clamp(shiftFull, 2.0, 40.0);
        bool hit = false;
        vec2 uvS;
        for (int k = 0; k <= 40; k++) {
          float f = float(k) / N;
          if (f > 1.0) break;
          if (!toUv(normalize(d * cos(alpha * f) - n * sin(alpha * f)), uvS)) break;
          float dep = readDepth(uvS);
          if (dep >= 0.99999) continue;
          float zs = -getViewZ(dep);
          if (zs <= uZHole) continue; // in front of the hole: not what lies behind it
          float fn = (zs - uZHole) / zs;
          if (abs(fn - f) <= 1.0 / N) { hit = true; break; }
        }
        if (hit) outputColor = texture2D(inputBuffer, uvS);
        // This pixel showed something behind the hole whose light is really bent elsewhere: show the
        // (bent) starry sky that lies behind it instead, computed as the sky sphere does.
        else if (!sky) outputColor = vec4(bentSky(bent, outputColor.rgb), 1.0);
      }
    } else {
      // Galaxy scene (uSky = 0): Sgr A* is enlarged for display, so we do not displace the distant
      // Sun/orbit markers; only softly clear background light in the strong-lensing crescent next to the shadow.
      float clearMask = smoothstep(0.12, 0.45, alpha);
      outputColor = vec4(mix(outputColor.rgb, bentSky(bent, outputColor.rgb), clearMask), 1.0);
    }
  }
  if (diskCover > 0.0) {
    outputColor = vec4(outputColor.rgb * (1.0 - diskCover) + diskCol, 1.0);
  }
}
`

export class BlackHoleLensEffect extends Effect {
  private cam: Camera | null = null
  private readonly view = new Matrix4()
  private readonly holePos: Uniform<Vector3>
  private readonly tmp = new Vector3()
  constructor(hole: HoleUniforms) {
    super('BlackHoleLensEffect', fragment, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform>([
        ['uRs', hole.uRs as Uniform],
        ['uSpinAxis', hole.uSpinAxis as Uniform],
        ['uShadow', hole.uShadow as Uniform],
        ['uDisk', hole.uDisk as Uniform],
        ['uDiskIn', hole.uDiskIn as Uniform],
        ['uDiskOut', hole.uDiskOut as Uniform],
        ['uTime', hole.uTime as Uniform],
        ['uSky', hole.uSky as Uniform],
        ['uCam', new Uniform(new Vector3())],
        ['uZHole', new Uniform(0)],
        ['uProjInv', new Uniform(new Matrix4())],
        ['uViewInv', new Uniform(new Matrix4())],
        ['uViewProj', new Uniform(new Matrix4())],
      ]),
    })
    this.holePos = hole.uHolePos as Uniform<Vector3>
  }
  set mainCamera(camera: Camera) {
    this.cam = camera
  }
  update(_renderer: WebGLRenderer, _input: WebGLRenderTarget, _dt?: number) {
    const cam = this.cam as PerspectiveCamera | null
    if (!cam) return
    const u = this.uniforms
    const hp = this.holePos.value
    // uCam is the camera position relative to the black hole so the lens works even when the galaxy slides.
    u.get('uCam')!.value.setFromMatrixPosition(cam.matrixWorld).sub(hp)
    u.get('uProjInv')!.value.copy(cam.projectionMatrixInverse)
    u.get('uViewInv')!.value.copy(cam.matrixWorld)
    u.get('uViewProj')!.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    // distance of the hole along the view axis
    this.view.copy(cam.matrixWorldInverse)
    u.get('uZHole')!.value = -this.tmp.copy(hp).applyMatrix4(this.view).z
  }
}
