// Keyboard/mouse + touch input. Produces camera yaw/pitch and the button bitmask sent to the host.
import { B, FORGE_BITS } from './config.js';

export const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas; this.s = settings;
    this.keys = new Set(); this.mouse = 0;
    this.yaw = 0; this.pitch = -0.25; this.zoom = 6; this.fp = false;
    this.joy = { x: 0, y: 0, id: null, ox: 0, oy: 0 };
    this.look = { id: null, x: 0, y: 0 };
    this.touchB = 0; this.grabToggle = false;
    this.enabled = false;
    this.forgeKeys = [null, null, null, null, null]; // the keys your forged attacks are on (set from the shop)
    this.onToggleView = null; this.onPanel = null; this.onSpectate = null;
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => { this.keys.clear(); this.mouse = 0; });
    // mouse look: the pointer is locked on a click in the game. Esc lets it go (the browser does that) and the next click
    // locks it again. If the browser refuses the lock, dragging with a button held turns the camera instead.
    this.locked = false; this.lockFail = false; this.onLock = null;
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this.lockFail = false;
      else if (was) { this.mouse = 0; this.grabToggle = false; } // the mouseup can go missing when the lock ends
      if (was !== this.locked) this.onLock?.(this.locked);
    });
    document.addEventListener('pointerlockerror', () => { this.lockFail = true; this.onLock?.(false, true); });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement !== canvas && !isTouch) {
        try { const p = canvas.requestPointerLock?.(); p?.catch?.(() => { this.lockFail = true; this.onLock?.(false, true); }); } catch (err) { this.lockFail = true; }
      }
      if (e.button === 0) { this.mouse |= 1; if (this.s.toggleGrab) this.grabToggle = !this.grabToggle; this.onSpectate?.(); }
      if (e.button === 2) this.mouse |= 2;
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse &= ~1; if (e.button === 2) this.mouse &= ~2; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas && !(this.lockFail && this.enabled && e.buttons && e.target === canvas)) return;
      const k = 0.0022 * this.s.sens;
      this.yaw -= e.movementX * k;
      this.pitch -= e.movementY * k * (this.s.invert ? -1 : 1);
      this.clampPitch();
    });
    addEventListener('wheel', (e) => { if (this.enabled) this.zoom = Math.max(2.5, Math.min(12, this.zoom + Math.sign(e.deltaY) * 0.6)); }, { passive: true });
    if (isTouch) this.setupTouch();
  }
  clampPitch() { this.pitch = Math.max(-1.35, Math.min(1.2, this.pitch)); }
  key(e, down) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
    const k = e.code;
    if (down) {
      if (k === 'KeyV') this.onToggleView?.();
      if (k === 'Tab' || k === 'KeyB') { e.preventDefault(); this.onPanel?.(); }
      if (k === 'KeyE' && this.s.toggleGrab && !e.repeat) this.grabToggle = !this.grabToggle;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(k)) e.preventDefault();
      this.keys.add(k);
    } else this.keys.delete(k);
  }
  buttons() {
    if (!this.enabled) return 0;
    const K = this.keys;
    let b = this.touchB;
    if (K.has('Space')) b |= B.JUMP;
    const grabHeld = (this.mouse & 1) || K.has('KeyE');
    if (this.s.toggleGrab ? this.grabToggle : grabHeld) b |= B.GRAB;
    if ((this.mouse & 2) || K.has('KeyR')) b |= B.ACT;
    if (K.has('KeyC') || K.has('ControlLeft')) b |= B.POUND;
    for (let i = 0; i < FORGE_BITS.length; i++) if (this.forgeKeys[i] && K.has(this.forgeKeys[i])) b |= FORGE_BITS[i];
    return b;
  }
  // returns world-space move vector
  move() {
    if (!this.enabled) return [0, 0];
    const K = this.keys;
    let f = 0, r = 0;
    if (K.has('KeyW') || K.has('ArrowUp')) f += 1;
    if (K.has('KeyS') || K.has('ArrowDown')) f -= 1;
    if (K.has('KeyD') || K.has('ArrowRight')) r += 1;
    if (K.has('KeyA') || K.has('ArrowLeft')) r -= 1;
    f += this.joy.y; r += this.joy.x;
    const l = Math.hypot(f, r); if (l > 1) { f /= l; r /= l; }
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    return [fx * f - fz * r, fz * f + fx * r];
  }
  setupTouch() {
    const tc = document.getElementById('touch');
    tc.classList.add('on');
    const stick = document.getElementById('stick'), knob = document.getElementById('knob');
    const zone = document.getElementById('touchzone');
    zone.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) {
        if (t.clientX < innerWidth * 0.42 && this.joy.id === null) {
          this.joy.id = t.identifier; this.joy.ox = t.clientX; this.joy.oy = t.clientY;
          stick.style.left = t.clientX + 'px'; stick.style.top = t.clientY + 'px'; stick.classList.add('on');
        } else if (this.look.id === null) { this.look.id = t.identifier; this.look.x = t.clientX; this.look.y = t.clientY; this.onSpectate?.(); }
      }
      e.preventDefault();
    }, { passive: false });
    zone.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.joy.id) {
          let dx = t.clientX - this.joy.ox, dy = t.clientY - this.joy.oy;
          const l = Math.hypot(dx, dy), R = 55;
          if (l > R) { dx *= R / l; dy *= R / l; }
          this.joy.x = dx / R; this.joy.y = -dy / R;
          knob.style.transform = `translate(${dx}px,${dy}px)`;
        } else if (t.identifier === this.look.id) {
          const k = 0.0055 * this.s.sens;
          this.yaw -= (t.clientX - this.look.x) * k; this.pitch -= (t.clientY - this.look.y) * k * (this.s.invert ? -1 : 1);
          this.clampPitch(); this.look.x = t.clientX; this.look.y = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.joy.id) { this.joy.id = null; this.joy.x = this.joy.y = 0; knob.style.transform = ''; stick.classList.remove('on'); }
        if (t.identifier === this.look.id) this.look.id = null;
      }
    };
    zone.addEventListener('touchend', end); zone.addEventListener('touchcancel', end);
    // buttons
    for (const el of tc.querySelectorAll('[data-b]')) {
      const bit = B[el.dataset.b];
      const isGrab = el.dataset.b === 'GRAB';
      el.addEventListener('touchstart', (e) => {
        e.preventDefault(); e.stopPropagation(); el.classList.add('down');
        if (isGrab && this.s.toggleGrab) { this.grabToggle = !this.grabToggle; el.classList.toggle('lit', this.grabToggle); }
        else this.touchB |= bit;
      }, { passive: false });
      const up = (e) => { e.preventDefault(); el.classList.remove('down'); if (!(isGrab && this.s.toggleGrab)) this.touchB &= ~bit; };
      el.addEventListener('touchend', up); el.addEventListener('touchcancel', up);
    }
    document.getElementById('tview').addEventListener('touchstart', (e) => { e.preventDefault(); this.onToggleView?.(); }, { passive: false });
    document.getElementById('tpanel').addEventListener('touchstart', (e) => { e.preventDefault(); this.onPanel?.(); }, { passive: false });
  }
  // keep the toggle-grab button in sync when the server says we let go (thrown or knocked)
  syncHolding(holding) { if (this.s.toggleGrab && !holding && this.grabToggle && this._wasHolding) { this.grabToggle = false; document.querySelector('[data-b=GRAB]')?.classList.remove('lit'); } this._wasHolding = holding; }
}
