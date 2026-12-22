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

// gradient sky with a soft sun glow (also rendered into the environment map for reflections)
const SKY_VS = 'varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
const SKY_FS = `uniform vec3 top; uniform vec3 bot; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunAmt; varying vec3 vP;
void main(){
  vec3 d = normalize(vP);
  float h = clamp(d.y*1.4+0.25,0.0,1.0);
  vec3 c = mix(bot, top, pow(h,0.8));
  float s = max(dot(d, sunDir), 0.0);
  c += sunCol * (pow(s, 900.0) * 3.0 + pow(s, 24.0) * 0.35 + pow(s, 4.0) * 0.08) * sunAmt;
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
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.composer?.setPixelRatio?.(Math.min(devicePixelRatio, this.q.pr));
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.pointScale = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
  }
  render() { if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera); }
}
