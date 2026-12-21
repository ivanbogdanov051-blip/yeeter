// Renderer, camera, lights, sky and quality presets.
import * as THREE from 'three';
import { isTouch } from './input.js';

export const QUALITY = {
  low: { pr: 0.8, shadows: 0, particles: 900, fxMul: 0.5, low: true, aa: false },
  medium: { pr: 1.25, shadows: 1024, particles: 2000, fxMul: 0.8, low: false, aa: false },
  high: { pr: 2, shadows: 2048, particles: 3500, fxMul: 1, low: false, aa: true },
};
export function autoQuality() {
  if (isTouch) return (navigator.hardwareConcurrency || 4) >= 8 ? 'medium' : 'low';
  return 'high';
}

export class Engine {
  constructor(canvas, qname) {
    this.qname = qname; this.q = QUALITY[qname];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.q.aa, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.q.pr));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.q.shadows > 0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.1, 1200);
    this.baseFov = 72;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.castShadow = this.q.shadows > 0;
    if (this.q.shadows) {
      this.sun.shadow.mapSize.set(this.q.shadows, this.q.shadows);
      const c = this.sun.shadow.camera; c.left = c.bottom = -28; c.right = c.top = 28; c.near = 1; c.far = 160;
      this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    }
    this.scene.add(this.sun); this.scene.add(this.sun.target);
    this.sunDir = new THREE.Vector3(0.5, 1, 0.3).normalize();
    // gradient sky dome
    this.skyU = { top: { value: new THREE.Color('#4fa3ff') }, bot: { value: new THREE.Color('#cfeeff') } };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 12), new THREE.ShaderMaterial({
      uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bot; varying vec3 vP; void main(){ float h=clamp(vP.y*1.4+0.25,0.0,1.0); gl_FragColor=vec4(mix(bot,top,pow(h,0.8)),1.0); }',
    }));
    sky.renderOrder = -10; sky.frustumCulled = false;
    this.sky = sky; this.scene.add(sky);
    this.scene.fog = new THREE.Fog(0xcfeeff, 60, 200);
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  applyTheme(th) {
    this.skyU.top.value.set(th.skyTop); this.skyU.bot.value.set(th.skyBot);
    this.scene.fog.color.set(th.fog); this.scene.fog.near = th.fogNear; this.scene.fog.far = th.fogFar;
    this.hemi.color.set(th.hemiSky); this.hemi.groundColor.set(th.hemiGround); this.hemi.intensity = th.hemiI;
    this.sun.color.set(th.sun); this.sun.intensity = th.sunI;
    this.sunDir.set(...th.sunDir).normalize();
  }
  follow(target) {
    this.sun.position.copy(target).addScaledVector(this.sunDir, 70);
    this.sun.target.position.copy(target);
    this.sky.position.copy(this.camera.position);
  }
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.pointScale = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
  }
  render() { this.renderer.render(this.scene, this.camera); }
}
