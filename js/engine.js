// Renderer, camera, lights, sky and quality presets.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { isTouch } from './input.js';

export const QUALITY = {
  low: { pr: 0.8, shadows: 0, particles: 900, fxMul: 0.5, low: true, aa: false, env: false, bloom: false },
  medium: { pr: 1.25, shadows: 1024, particles: 2000, fxMul: 0.8, low: false, aa: false, env: true, bloom: false },
  high: { pr: 1.75, shadows: 2048, particles: 3500, fxMul: 1, low: false, aa: true, env: true, bloom: true },
};
export function autoQuality() {
  if (isTouch) return (navigator.hardwareConcurrency || 4) >= 8 ? 'medium' : 'low';
  return 'high';
}

// gradient sky with a soft sun glow and drifting clouds (also rendered into the environment map for reflections)
const SKY_VS = 'varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
const SKY_FS = `uniform vec3 top; uniform vec3 bot; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunAmt;
uniform float cloudAmt; uniform vec3 cloudCol; uniform float time; varying vec3 vP;
float sh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(sh(i), sh(i+vec2(1.0,0.0)), f.x), mix(sh(i+vec2(0.0,1.0)), sh(i+vec2(1.0,1.0)), f.x), f.y); }
float sf(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a*sn(p); p = p*2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
void main(){
  vec3 d = normalize(vP);
  float h = clamp(d.y*1.4+0.25,0.0,1.0);
  vec3 c = mix(bot, top, pow(h,0.8));
  float s = max(dot(d, sunDir), 0.0);
  c += sunCol * (pow(s, 900.0) * 3.0 + pow(s, 24.0) * 0.35 + pow(s, 4.0) * 0.08) * sunAmt;
  if (cloudAmt > 0.0 && d.y > 0.0) {
    // clouds on a far flat layer: thicker toward the horizon, brighter toward the sun, darker where dense
    vec2 cp = d.xz / (d.y + 0.12) * 1.4 + vec2(time * 0.006, time * 0.0025);
    float n = sf(cp), cov = smoothstep(1.0 - cloudAmt, 1.0 - cloudAmt + 0.32, n);
    float shade = mix(0.72, 1.0, smoothstep(0.75, 0.3, sf(cp * 1.7 + 4.3) * cov));
    vec3 cc = cloudCol * shade * (0.82 + 0.3 * pow(s, 3.0)) + sunCol * pow(s, 10.0) * 0.25 * sunAmt;
    c = mix(c, cc, cov * smoothstep(0.0, 0.22, d.y) * 0.95);
  }
  c = mix(c, bot * 1.05, smoothstep(0.12, -0.05, d.y) * 0.6);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
function makeSky(u) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
    uniforms: u, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false, vertexShader: SKY_VS, fragmentShader: SKY_FS,
  }));
  m.renderOrder = -10; m.frustumCulled = false;
  return m;
}

export class Engine {
  constructor(canvas, qname) {
    this.qname = qname; this.q = QUALITY[qname];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.q.aa, powerPreference: 'high-performance' });
    this.prScale = 1; this.perf = { last: 0, acc: 0, n: 0, slow: 0 };
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.q.pr));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.q.shadows > 0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.1, 1400);
    this.baseFov = 72;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.castShadow = this.q.shadows > 0;
    if (this.q.shadows) {
      this.sun.shadow.mapSize.set(this.q.shadows, this.q.shadows);
      const c = this.sun.shadow.camera; c.left = c.bottom = -34; c.right = c.top = 34; c.near = 1; c.far = 180;
      this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    }
    this.scene.add(this.sun); this.scene.add(this.sun.target);
    this.sunDir = new THREE.Vector3(0.5, 1, 0.3).normalize();
    this.skyU = {
      top: { value: new THREE.Color('#4fa3ff') }, bot: { value: new THREE.Color('#cfeeff') },
      sunDir: { value: this.sunDir.clone() }, sunCol: { value: new THREE.Color('#fff4dd') }, sunAmt: { value: 1 },
      cloudAmt: { value: 0.5 }, cloudCol: { value: new THREE.Color('#ffffff') }, time: { value: 0 },
    };
    this.sky = makeSky(this.skyU); this.scene.add(this.sky);
    this.scene.fog = new THREE.Fog(0xcfeeff, 60, 200);
    if (this.q.env) {
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      this.envScene = new THREE.Scene(); this.envScene.add(makeSky(this.skyU));
    }
    if (this.q.bloom) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.5, 0.88);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  applyTheme(th) {
    this.skyU.top.value.set(th.skyTop); this.skyU.bot.value.set(th.skyBot);
    this.skyU.sunCol.value.set(th.sun); this.skyU.sunAmt.value = th.stars ? 0.4 : 1;
    // clouds: white by day (warmed by the sun's colour); dim, sky-tinted ones on dark skies. th.clouds overrides how many
    const dark = this.skyU.top.value.r + this.skyU.top.value.g + this.skyU.top.value.b < 0.06;
    this.skyU.cloudAmt.value = th.clouds ?? (dark ? 0.32 : 0.5);
    if (dark) this.skyU.cloudCol.value.copy(this.skyU.bot.value).multiplyScalar(1.15);
    else this.skyU.cloudCol.value.set('#ffffff').lerp(this.skyU.sunCol.value, 0.2);
    this.scene.fog.color.set(th.fog); this.scene.fog.near = th.fogNear * 1.75; this.scene.fog.far = th.fogFar * 1.75;
    this.hemi.color.set(th.hemiSky); this.hemi.groundColor.set(th.hemiGround);
    this.sun.color.set(th.sun); this.sun.intensity = th.sunI;
    this.sunDir.set(...th.sunDir).normalize();
    this.skyU.sunDir.value.copy(this.sunDir);
    this.hemi.intensity = th.hemiI * (this.pmrem ? 0.6 : 1);
    if (this.pmrem) {
      // image-based lighting from the map's own sky: soft colored fill + reflections on metal
      const old = this.envRT;
      this.envRT = this.pmrem.fromScene(this.envScene, 0.04, 0.1, 2000);
      this.scene.environment = this.envRT.texture;
      old?.dispose();
    }
    if (this.bloom) {
      const bright = th.ambient === 'snow' || th.ambient === 'speed';
      this.bloom.strength = th.ambient === 'embers' ? 0.5 : th.stars ? 0.45 : bright ? 0.16 : 0.26;
      this.bloom.threshold = bright ? 1.05 : 0.9;
    }
  }
  follow(target) {
    this.sun.position.copy(target).addScaledVector(this.sunDir, 80);
    this.sun.target.position.copy(target);
    this.sky.position.copy(this.camera.position);
  }
  resize() {
    const w = innerWidth, h = innerHeight, pr = Math.max(0.5, Math.min(devicePixelRatio, this.q.pr) * this.prScale);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio?.(pr);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.pointScale = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
  }
  // A new map's shaders are compiled a few at a time before it is first drawn, with a pause after each batch, so the
  // page keeps answering clicks meanwhile: a slow GPU or a software renderer can take seconds to compile them all,
  // and compiling them inside the first frame would freeze the page for that long. The last frame stays on screen.
  warmUp() { this.needWarm = true; }
  async warm() {
    const r = this.renderer, gl = r.getContext(), seen = new Set(), objs = [];
    this.scene.traverse((o) => { if (o.material && o.visible) objs.push(o); });
    const pause = () => new Promise(res => setTimeout(res, 16));
    let t = performance.now();
    for (const o of objs) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      if (ms.every(m => seen.has(m))) continue;
      for (const m of ms) seen.add(m);
      const fresh = r.compile(o, this.camera, this.scene);
      // and its textures go to the GPU now too, not in the first frame
      for (const m of ms) for (const k in m) { const v = m[k]; if (v && v.isTexture && !seen.has(v)) { seen.add(v); r.initTexture(v); } }
      // wait for this batch only (a status query waits for the GPU to finish what was asked so far)
      for (const m of fresh) { const p = r.properties.get(m).currentProgram; if (p?.program) gl.getProgramParameter(p.program, gl.LINK_STATUS); }
      if (performance.now() - t > 30) { await pause(); t = performance.now(); }
    }
  }
  render() {
    const now = performance.now(); this.skyU.time.value = now / 1000;
    if (this.needWarm) {
      this.needWarm = false;
      this.warming = this.warm().catch(() => { }).then(() => { this.warming = null; this.perf.last = 0; });
    }
    if (this.warming) return;
    this.drawn = (this.drawn || 0) + 1;
    this.adapt(now);
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  }
  // keep the frame rate up: if frames run slow, draw at a lower resolution; if even that isn't enough, drop the
  // bloom glow. When there's room again the resolution creeps back up.
  adapt(now) {
    const pf = this.perf, dt = (now - pf.last) / 1000; pf.last = now;
    if (!(dt > 0) || dt > 3 || (dt > 0.25 && document.hidden)) return; // first frame, or the tab was hidden (a slow frame still counts)
    pf.acc += dt; pf.n++;
    if (pf.acc < 1.5) return;
    const avg = pf.acc / pf.n; pf.acc = 0; pf.n = 0;
    let s = this.prScale;
    if (avg > 1 / 48) {
      if (s > 0.55) s = Math.max(0.55, s - (avg > 1 / 30 ? 0.15 : 0.08));
      else if (this.composer && ++pf.slow >= 2) { this.composer = null; this.bloom = null; } // still slow at the lowest resolution
    } else if (avg < 1 / 58 && s < 1) { s = Math.min(1, s + 0.05); pf.slow = 0; }
    if (s !== this.prScale) { this.prScale = s; this.resize(); }
  }
}
