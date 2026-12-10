import * as THREE from 'three';
import { G } from './state.js';
import { sfx } from './audio.js';
import { angleDamp, glowTexture } from './util.js';

// Spirit Realm chapter: the haunted forest path becomes the spirit world. The player sneaks past the
// patrolling onibi (SpiritPatrol: FOV + tree line of sight, checkpoints) to a clearing where a corrupted
// guardian holds the festival spirit. Guardian encounter: light four shrine lanterns before time runs out.
// The lanterns weaken the guardian and reveal the bound spirit; the player then uses the Kagura Bell in the
// Sacred Bell Ritual (three timed rings) to break the binding, watches the release, and walks back out.
// Phases: path -> guardian -> bound -> ritual -> won (release) -> freed (walk out) -> off.
// The guardian sees with a vision cone (distance + FOV + line of sight past the trees), hunts the player
// when it spots them, investigates the sound of each lantern being lit, and on contact knocks the player
// back and snuffs out one lantern.
const TIME = 180; // seconds for the lantern challenge
const G_RANGE = 9;
const G_FOV = 70;

export class SpiritRealm {
  constructor({ world, ui, kimo, onDone }) {
    this.world = world;
    this.ui = ui;
    this.kimo = kimo;
    this.onDone = onDone;
    this.active = false;
    this.phase = 'off';
    const curve = kimo.curve;
    this.curve = curve;
    // Clearing at the far end of the forest loop.
    this.center = curve.getPointAt(0.5).setY(0);
    this.entry = curve.getPointAt(0.4).setY(0);
    const scene = world.scene;

    const assets = kimo.ctx.spirits || {};
    // Four stone shrine lanterns (tōrō) around the clearing.
    this.lanterns = [0.42, 0.47, 0.53, 0.58].map((t, i) => {
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const side = i % 2 ? 1.6 : -1.6;
      const want = new THREE.Vector3(p.x - tan.z * side, 0, p.z + tan.x * side);
      const pos = freeSpot(world.colliders, want, p);
      const g = new THREE.Group();
      const stone = new THREE.MeshStandardMaterial({ color: '#7d7a74', roughness: 1 });
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.5, 8), stone);
      base.position.y = 0.25;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.42), stone);
      box.position.y = 0.67;
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.44), new THREE.MeshBasicMaterial({ color: '#2a3550' }));
      light.position.y = 0.67;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.28, 4).rotateY(Math.PI / 4), stone);
      roof.position.y = 0.98;
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffb35a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      flame.scale.setScalar(1.1);
      flame.position.y = 0.7;
      flame.visible = false;
      if (assets.lantern) {
        g.add(assets.lantern.scene.clone(), flame);
        flame.position.y = 0.95;
      } else g.add(base, box, light, roof, flame);
      g.position.copy(pos);
      g.visible = false;
      scene.add(g);
      const src = world.addLight(new THREE.Vector3(pos.x, -50, pos.z), { color: 0xffa050, base: 5, distance: 8, flicker: 0.25 });
      return { g, pos, flame, light, src, lit: false };
    });
    for (const L of this.lanterns) {
      world.addInteractable({
        id: 'realm-lantern', pos: L.pos, radius: 1.8,
        label: 'Light the shrine lantern',
        enabled: () => this.phase === 'guardian' && !L.lit,
        action: () => this.light(L),
      });
    }

    // The guardian: the multi-eyed imp (rigged, with Idle/Run/Enrage/Flinch/Death clips), or a pale ghost fallback.
    this.gScale = 1;
    if (assets.guardian) {
      this.guardian = assets.guardian.scene;
      this.mixer = new THREE.AnimationMixer(this.guardian);
      const clip = (n) => assets.guardian.animations.find((a) => a.name.endsWith('|' + n));
      this.acts = {};
      for (const n of ['Idle', 'Run', 'Enrage', 'Flinch', 'Death']) if (clip(n)) this.acts[n] = this.mixer.clipAction(clip(n));
      for (const n of ['Enrage', 'Flinch', 'Death']) {
        if (!this.acts[n]) continue;
        this.acts[n].setLoop(THREE.LoopOnce, 1);
        this.acts[n].clampWhenFinished = true;
      }
      this.play('Idle');
    } else {
      this.guardian = kimo.makeGhost();
      this.gScale = 1.9;
      this.guardian.scale.setScalar(1.9);
    }
    const half = THREE.MathUtils.degToRad(G_FOV / 2);
    this.cone = new THREE.Mesh(
      new THREE.CircleGeometry(G_RANGE, 28, Math.PI / 2 - half, half * 2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xff5a6a, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
    );
    this.cone.position.y = 0.05;
    this.cone.scale.setScalar(1 / this.gScale);
    this.guardian.add(this.cone);
    this.guardian.visible = false;
    scene.add(this.guardian);
    this.gPos = this.center.clone();
    this.gHeading = 0;
    this.gState = 'patrol';
    this.orbit = 0;

    // The festival spirit (golden orb) shown once the guardian is purified.
    this.spirit = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffd77a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.spirit.scale.setScalar(1.2);
    this.spirit.visible = false;
    scene.add(this.spirit);
    // Binding around the trapped spirit: two dark rings that fade as the bell rings true.
    this.binding = new THREE.Group();
    for (const [r, tilt] of [[0.75, 0.5], [0.6, -0.7]]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 6, 40), new THREE.MeshBasicMaterial({ color: '#6a1030', transparent: true, opacity: 0.85, depthWrite: false }));
      ring.rotation.x = tilt;
      this.binding.add(ring);
    }
    this.binding.visible = false;
    scene.add(this.binding);
    // "Begin Spirit Ritual" at the bound spirit (after the short explanation has been shown).
    world.addInteractable({
      id: 'realm-ritual', pos: this.center, radius: 3.0, priority: true,
      label: () => (this.hits ? `Continue the Spirit Ritual (${this.hits} / 3)` : 'Begin Spirit Ritual — ring the Kagura Bell'),
      enabled: () => this.phase === 'bound' && this.explained,
      action: () => this.startRitual(),
    });
  }

  // Where the player should go next (for the HUD arrow) during the chapter.
  goal(from) {
    if (this.phase === 'path') return this.entry;
    if (this.phase === 'guardian') {
      const left = this.lanterns.filter((l) => !l.lit);
      left.sort((a, b) => a.pos.distanceTo(from) - b.pos.distanceTo(from));
      return left[0]?.pos || this.center;
    }
    if (this.phase === 'bound' || this.phase === 'ritual') return this.center;
    if (this.phase === 'freed') return this.exitPos;
    return null;
  }

  get exitPos() {
    return this.kimo.interact.pos;
  }

  // Objective line for the quest HUD while the chapter runs.
  objective() {
    if (this.phase === 'path') return 'Use the sacred bell to free the trapped spirit — slip past the wandering spirits to the clearing';
    if (this.phase === 'guardian') {
      const m = Math.floor(this.timer / 60);
      const sec = String(Math.floor(this.timer % 60)).padStart(2, '0');
      return `Light the four shrine lanterns to weaken the guardian (${this.litCount} / 4 · ${m}:${sec}) — stay out of its red light`;
    }
    if (this.phase === 'bound') return 'The spirit is bound in the clearing — go to it and press E to begin the Spirit Ritual';
    if (this.phase === 'ritual') return `Sacred Bell Ritual: ${this.hits} / 3 — press Space when the marker is in the gold zone`;
    if (this.phase === 'won') return 'The binding breaks…';
    if (this.phase === 'freed') return 'Spirit freed! Walk back out of the forest to the entrance by the game plaza (follow the arrow)';
    return null;
  }

  // Minimap markers for the chapter (festival map).
  mapMarkers(from) {
    const out = [];
    if (this.phase === 'guardian') {
      const g = this.goal(from);
      for (const L of this.lanterns) out.push({ p: L.pos, icon: '🏮', alpha: L.lit ? 0.4 : 1, ring: L.pos === g });
      out.push({ p: this.center, icon: '✨', alpha: 0.5 });
    } else if (this.phase === 'path') out.push({ p: this.entry, icon: '✨', ring: true });
    else if (this.phase === 'bound' || this.phase === 'ritual') out.push({ p: this.center, icon: '✨', ring: true });
    else if (this.phase === 'freed') out.push({ p: this.exitPos, icon: '⛩️', ring: true });
    return out;
  }

  // Cross-fade the guardian's animation.
  play(name, fade = 0.25) {
    if (!this.acts) return;
    const next = this.acts[name] || this.acts.Idle;
    if (!next || next === this.cur) return;
    next.reset().fadeIn(fade).play();
    this.cur?.fadeOut(fade);
    this.cur = next;
  }

  get litCount() {
    return this.lanterns.filter((l) => l.lit).length;
  }

  // Called when the player steps onto the haunted path during the SPIRIT_REALM quest step.
  start() {
    if (this.active) return;
    this.active = true;
    this.phase = 'path';
    this.hits = 0;
    this.explained = false;
    this.kimo.spiritPatrol.start(() => this.caughtOnPath());
    this.checkpoint = this.curve.getPointAt(0.02).setY(0);
    this.ui.toast('The air turns cold. You have stepped into the spirit realm.');
    sfx.whisper?.();
  }

  caughtOnPath() {
    this.ui.flash();
    sfx.scare();
    G.player.shake = 0.6;
    G.player.place(this.checkpoint, this.headingAlong(0.04));
    G.player.vel.set(0, 0, 0);
    this.ui.toast('A spirit saw you… you wake at the edge of the forest.');
  }

  headingAlong(t) {
    const a = this.curve.getPointAt(t);
    const b = this.curve.getPointAt(Math.min(1, t + 0.02));
    return Math.atan2(-(b.x - a.x), -(b.z - a.z));
  }

  beginGuardian() {
    this.phase = 'guardian';
    this.kimo.spiritPatrol.stop();
    this.timer = TIME;
    this.grace = 2;
    this.gPos.copy(this.center);
    this.gState = 'patrol';
    this.cone.visible = true;
    this.binding.visible = false;
    this.spirit.visible = false;
    this.guardian.visible = true;
    for (const L of this.lanterns) {
      L.g.visible = true;
      L.lit = false;
      L.flame.visible = false;
      L.light.material.color.set('#2a3550');
      L.src.pos.set(L.pos.x, -50, L.pos.z);
    }
    sfx.scare();
    this.ui.flash();
    this.ui.toast('A corrupted guardian blocks the way. Light the four shrine lanterns before the darkness wins.');
  }

  light(L) {
    L.lit = true;
    L.flame.visible = true;
    L.light.material.color.set('#ffcf8a');
    L.src.pos.set(L.pos.x, 1.0, L.pos.z);
    sfx.chime();
    this.play('Flinch', 0.1);
    this.oneShot = 1.0;
    // The guardian hears the lantern catch and comes to investigate.
    this.gTarget = L.pos.clone();
    if (this.gState === 'patrol') this.gState = 'search';
    if (this.litCount === 4) this.weaken();
    else this.ui.toast(`Shrine lantern lit (${this.litCount} / 4) — the guardian heard that…`);
  }

  // All four lanterns burn: the guardian is held in their light and the bound spirit appears.
  weaken() {
    this.phase = 'bound';
    this.gState = 'held';
    this.cone.visible = false;
    this.play('Flinch', 0.1);
    this.oneShot = 0;
    sfx.suzu();
    this.spirit.visible = true;
    this.binding.visible = true;
    this.binding.children.forEach((r) => (r.material.opacity = 0.85));
    this.ui.flash();
    this.ui.toast('The four lanterns hold the guardian in their light. The festival spirit is bound in the clearing — go to it!');
  }

  // Short explanation when the player reaches the bound spirit (once); then the ritual prompt shows.
  explain() {
    this.explained = true;
    const P = G.player;
    P.enabled = false;
    P.vel.set(0, 0, 0);
    this.ui.dialogue([
      { name: 'The festival spirit', role: 'Bound in the clearing', text: 'A small golden light trembles inside two dark rings — the guardian’s binding. It is the voice of the <b>Kagura Bell</b>.' },
      { name: 'A voice in the trees', text: 'The bell remembers its spirit. Ring it <b>in time with the spirit’s pulse</b> — three true rings, and the binding breaks.' },
      { name: 'How to do it', role: 'Sacred Bell Ritual', text: 'A marker swings across a bar. Press <b>Space</b> when it is inside the <b>gold zone</b>. Three hits free the spirit. A miss is fine — just try again.' },
    ], () => (P.enabled = true));
  }

  // ---------------------------------------------------------------- the Sacred Bell Ritual
  startRitual() {
    if (this.phase !== 'bound') return;
    this.phase = 'ritual';
    const P = G.player;
    P.enabled = false;
    P.vel.set(0, 0, 0);
    // Face the spirit.
    P.yaw = Math.atan2(-(this.center.x - P.pos.x), -(this.center.z - P.pos.z));
    this.rit = { t: 0, ready: 1.2, speed: 1.3 + this.hits * 0.15, zone: 0.32 * Math.pow(0.88, this.hits), center: 0.5, phase: -Math.PI / 2, fb: '', fbT: 0, done: undefined };
    this.ritEl = this.ritEl || Object.assign(document.createElement('div'), { id: 'ritual' });
    if (!this.ritEl.parentNode) document.body.appendChild(this.ritEl);
    this.ritEl.classList.add('on');
    this.ritKey = (e) => {
      if (this.phase !== 'ritual') return;
      if (e.code === 'Space' || e.code === 'KeyE') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) this.ring();
      } else if (e.code === 'Escape' || e.code === 'KeyX') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.endRitual(false); // step back: progress is kept, press E at the spirit to continue
      }
    };
    addEventListener('keydown', this.ritKey, true);
    sfx.whisper?.();
  }

  ritMarker() {
    const r = this.rit;
    return 0.5 + 0.5 * Math.sin(r.phase + Math.max(0, r.t - r.ready) * r.speed);
  }

  ritFx(cls, text, color) {
    this.rit.fb = `<span style="color:${color}">${text}</span>`;
    this.rit.fbT = 0.9;
    this.ritEl.classList.remove('hit', 'miss');
    void this.ritEl.offsetWidth;
    this.ritEl.classList.add(cls);
  }

  ring() {
    const r = this.rit;
    if (!r || r.t < r.ready || r.done !== undefined) return; // presses during "Get ready" are ignored
    const m = this.ritMarker();
    if (Math.abs(m - r.center) <= r.zone / 2) {
      this.hits++;
      sfx.suzu();
      sfx.chime();
      G.player.shake = 0.06;
      this.play('Flinch', 0.1);
      this.binding.children.forEach((ring) => (ring.material.opacity = 0.85 * (1 - this.hits / 3)));
      this.ritFx('hit', ['', 'The bell rings true — the binding weakens!', 'Again! The rings are cracking!', 'The binding breaks!'][this.hits], '#7cf29a');
      if (this.hits >= 3) {
        r.done = 0.9;
        return;
      }
      r.zone *= 0.88;
      r.speed *= 1.12;
      r.center = 0.3 + Math.random() * 0.4;
    } else {
      sfx.fail?.();
      this.ritFx('miss', m < r.center ? 'Too early — wait for the gold zone' : 'Too late — catch it on the next swing', '#ff8a6a');
    }
  }

  endRitual(success) {
    removeEventListener('keydown', this.ritKey, true);
    this.ritEl?.classList.remove('on');
    this.rit = null;
    G.player.enabled = true;
    if (success) this.win();
    else {
      this.phase = 'bound';
      this.ui.toast(`Ritual paused (${this.hits} / 3). Press E at the spirit to continue.`);
    }
  }

  updateRitual(dt) {
    const r = this.rit;
    r.t += dt;
    r.fbT -= dt;
    if (r.done !== undefined && (r.done -= dt) <= 0) return this.endRitual(true);
    const m = this.ritMarker();
    const pips = [0, 1, 2].map((i) => `<span class="${i < this.hits ? 'on' : 'off'}">🔔</span>`).join('');
    const sub = r.t < r.ready ? 'Get ready… press <b>SPACE</b> when the white marker is inside the gold zone' : 'Press <b>SPACE</b> in the gold zone · misses are fine, keep trying · <b>Esc</b> to step back';
    this.ritEl.innerHTML = `<div class="dt">Sacred Bell Ritual: ${this.hits} / 3</div><div class="ds">${sub}</div>
      <div class="track"><div class="zone" style="left:${(r.center - r.zone / 2) * 100}%;width:${r.zone * 100}%"></div><div class="marker" style="left:${m * 100}%"></div></div>
      <div class="pips">${pips}</div><div class="fb" style="opacity:${r.fbT > 0 ? 1 : 0}">${r.fb}</div>`;
  }

  win() {
    this.phase = 'won';
    this.wonT = 0;
    this.binding.visible = false;
    this.play('Death', 0.2);
    sfx.suzu();
    this.ui.toast('The guardian’s darkness breaks apart. The festival spirit is free!');
  }

  // After the release: the story resolution, then the player walks out (or returns at once).
  freedCard() {
    const P = G.player;
    P.enabled = false;
    P.unlock?.();
    this.ui.complete(
      `<div class="dlg-role">Spirit Freed</div><h2 class="fin">Spirit Freed — Test of Courage Complete!</h2>
       <p>Three true rings of the Kagura Bell broke the guardian’s binding. The old guardian’s darkness melted away, and the festival spirit — the voice of the bell — is free. It settles at your shoulder, warm and golden, ready to go home.</p>
       <p><b>Next:</b> carry the spirit back to the <b>shrine at the end of the festival street</b> to restore the festival lights and complete the quest.</p>
       <p class="muted">To leave: walk back along the lantern path to the forest entrance by the game plaza (red arrow, ⛩️ on the map) — or return straight away.</p>`,
      [
        ['Walk back through the forest', () => (P.enabled = true)],
        ['Return to the festival now', () => this.ui.fade?.(() => {
          P.place(new THREE.Vector3(32, 0, -1.4), Math.PI);
          P.vel.set(0, 0, 0);
          this.leave();
          P.enabled = true;
        })],
      ],
    );
  }

  // The player is out of the forest: the chapter ends (the haunted music lasts until here).
  leave() {
    if (this.phase !== 'freed') return;
    this.phase = 'off';
    this.active = false;
    this.spirit.visible = false;
    for (const L of this.lanterns) L.src.pos.set(L.pos.x, -50, L.pos.z);
    this.ui.toast('You step out of the spirit realm. Carry the festival spirit to the shrine.');
  }

  fail(reason) {
    this.ui.flash();
    sfx.scare();
    G.player.shake = 0.8;
    G.player.place(this.entry, this.headingAlong(0.42));
    G.player.vel.set(0, 0, 0);
    this.grace = 3;
    this.gState = 'patrol';
    this.gPos.copy(this.center);
    if (reason === 'time') {
      for (const L of this.lanterns) {
        L.lit = false;
        L.flame.visible = false;
        L.light.material.color.set('#2a3550');
        L.src.pos.set(L.pos.x, -50, L.pos.z);
      }
      this.timer = TIME;
      this.ui.toast('The darkness swallowed every lantern. Try again.');
    } else {
      const lit = this.lanterns.filter((l) => l.lit);
      if (lit.length) {
        const L = lit[Math.floor(Math.random() * lit.length)];
        L.lit = false;
        L.flame.visible = false;
        L.light.material.color.set('#2a3550');
        L.src.pos.set(L.pos.x, -50, L.pos.z);
      }
      this.ui.toast('The guardian caught you and snuffed out a lantern!');
    }
  }

  // Guardian sight: distance + field of view + line of sight past the tree trunks.
  sees(P) {
    const dx = P.pos.x - this.gPos.x;
    const dz = P.pos.z - this.gPos.z;
    const d = Math.hypot(dx, dz);
    const range = G_RANGE * (1 - 0.4 * P.crouch);
    if (d > range) return false;
    if ((Math.sin(this.gHeading) * dx + Math.cos(this.gHeading) * dz) / (d || 1) < Math.cos(THREE.MathUtils.degToRad(G_FOV / 2))) return false;
    return this.kimo.spiritPatrol.clear(this.gPos.x, this.gPos.z, P.pos.x, P.pos.z);
  }

  update(dt, t) {
    if (!this.active) return;
    const P = G.player;
    if (this.phase === 'path') {
      this.kimo.spiritPatrol.update(dt, t);
      // Seals on the path still act as checkpoints.
      const near = this.kimo.nearestT(P.pos);
      if (near.d < 4 && near.t > 0.2) this.checkpoint = this.curve.getPointAt(Math.max(0.02, near.t - 0.03)).setY(0);
      if (P.pos.distanceTo(this.entry) < 3.5) this.beginGuardian();
      return;
    }
    if (this.phase === 'guardian') {
      this.timer -= dt;
      this.grace = Math.max(0, this.grace - dt);
      if (this.timer <= 0) return this.fail('time');
      const seen = this.grace <= 0 && this.sees(P);
      if (seen && this.gState !== 'hunt') {
        this.play('Enrage', 0.15); // roars when it first spots the player
        this.oneShot = 1.1;
        sfx.scare();
      }
      if (seen) {
        this.gState = 'hunt';
        this.lostT = 0;
        this.gTarget = P.pos.clone();
      } else if (this.gState === 'hunt') {
        this.lostT += dt;
        if (this.lostT > 1.5) this.gState = 'search'; // keeps going to where it last saw the player
      }
      let goal;
      let speed;
      if (this.gState === 'patrol') {
        this.orbit += dt * 0.25;
        goal = new THREE.Vector3(this.center.x + Math.cos(this.orbit) * 4.5, 0, this.center.z + Math.sin(this.orbit) * 4.5);
        speed = 1.2;
      } else {
        goal = this.gTarget;
        speed = this.gState === 'hunt' ? 1.9 : 1.4; // the player can out-walk it, but not while crouching
        if (this.gState === 'search' && this.gPos.distanceTo(goal) < 0.6) {
          this.searchT = (this.searchT || 0) + dt;
          if (this.searchT > 2.5) {
            this.gState = 'patrol';
            this.searchT = 0;
          }
        }
      }
      const dx = goal.x - this.gPos.x;
      const dz = goal.z - this.gPos.z;
      const d = Math.hypot(dx, dz);
      this.oneShot = Math.max(0, (this.oneShot || 0) - dt);
      if (this.mixer) {
        if (this.oneShot <= 0) this.play(d > 0.3 ? 'Run' : 'Idle');
        if (this.acts?.Run) this.acts.Run.timeScale = this.gState === 'hunt' ? 1 : 0.6;
        this.mixer.update(dt);
      }
      if (d > 0.3 && this.oneShot <= 0) {
        this.gPos.x += (dx / d) * Math.min(d, speed * dt);
        this.gPos.z += (dz / d) * Math.min(d, speed * dt);
        this.gHeading = angleDamp(this.gHeading, Math.atan2(dx, dz), 4, dt);
      } else {
        this.gHeading += dt * 0.9; // looks around
      }
      if (this.grace <= 0 && Math.hypot(P.pos.x - this.gPos.x, P.pos.z - this.gPos.z) < 1.0) return this.fail('caught');
      this.guardian.position.set(this.gPos.x, this.mixer ? 0 : 0.2 + Math.sin(t * 2) * 0.12, this.gPos.z);
      this.guardian.rotation.y = this.gHeading;
      this.cone.material.color.setHex(this.gState === 'hunt' ? 0xff3a3a : this.gState === 'search' ? 0xffa04a : 0xff8aa0);
      const m = Math.floor(this.timer / 60);
      const sec = String(Math.floor(this.timer % 60)).padStart(2, '0');
      this.note = `Shrine lanterns ${this.litCount} / 4 · ${m}:${sec} · ${this.gState === 'hunt' ? 'it has seen you!' : this.gState === 'search' ? 'it is searching' : 'stay out of its red light'}`;
      return;
    }
    if (this.phase === 'bound' || this.phase === 'ritual') {
      // The guardian stands frozen in the lantern light; the bound spirit pulses in the clearing.
      this.mixer?.update(dt);
      this.guardian.position.set(this.gPos.x, this.mixer ? 0 : 0.2, this.gPos.z);
      this.spirit.position.set(this.center.x, 1.3 + Math.sin(t * 2) * 0.08, this.center.z);
      this.spirit.material.color.set(this.hits >= 2 ? '#ffd77a' : this.hits === 1 ? '#e8a070' : '#b06a80');
      this.spirit.material.opacity = 0.45 + Math.sin(t * 5) * 0.2 + this.hits * 0.12;
      this.binding.position.copy(this.spirit.position);
      this.binding.rotation.y += dt * (1.2 - this.hits * 0.3);
      if (this.phase === 'bound' && !this.explained && P.enabled && Math.hypot(P.pos.x - this.center.x, P.pos.z - this.center.z) < 4.5) this.explain();
      if (this.phase === 'ritual' && this.rit) this.updateRitual(dt);
      return;
    }
    if (this.phase === 'won') {
      this.wonT += dt;
      const k = Math.min(1, this.wonT / 2.5);
      this.mixer?.update(dt);
      const fadeK = Math.max(0, (this.wonT - 1.6) / 1.4);
      this.guardian.scale.setScalar(this.gScale * (1 - fadeK));
      this.spirit.visible = true;
      this.spirit.material.color.set('#ffd77a');
      this.spirit.position.set(this.center.x, 1.2 + k * 1.5 + Math.sin(t * 3) * 0.1, this.center.z);
      this.spirit.material.opacity = 0.6 + Math.sin(t * 6) * 0.3;
      if (this.wonT > 3) {
        this.guardian.visible = false;
        this.guardian.scale.setScalar(this.gScale);
        this.play('Idle', 0);
        this.phase = 'freed';
        this.onDone?.(); // quest: carry the spirit back to the shrine (advances exactly once)
        this.freedCard();
      }
      return;
    }
    if (this.phase === 'freed') {
      // The freed spirit floats at the player's shoulder until they leave the forest.
      this.spirit.position.set(P.pos.x + Math.sin(t) * 0.5, 1.9 + Math.sin(t * 3) * 0.08, P.pos.z + Math.cos(t) * 0.5);
      this.spirit.scale.setScalar(0.6);
      const near = this.kimo.nearestT(P.pos);
      if (P.enabled && (P.pos.distanceTo(this.exitPos) < 3 || (near.d < 4 && (near.t < 0.03 || near.t > 0.97)))) {
        this.spirit.scale.setScalar(1.2);
        this.leave();
      }
    }
  }

  reset() {
    if (this.rit) this.endRitual(false);
    this.active = false;
    this.phase = 'off';
    this.hits = 0;
    this.explained = false;
    this.cone.visible = true;
    this.binding.visible = false;
    this.spirit.scale.setScalar(1.2);
    this.guardian.visible = false;
    this.spirit.visible = false;
    this.kimo.spiritPatrol.stop();
    for (const L of this.lanterns) {
      L.g.visible = false;
      L.lit = false;
      L.src.pos.set(L.pos.x, -50, L.pos.z);
    }
  }
}

// Nearest spot to `want` (searching outward, then toward the path) where the lantern and the player fit.
function freeSpot(colliders, want, onPath) {
  for (let r = 0; r <= 2.5; r += 0.25) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      const x = want.x + Math.cos(a) * r;
      const z = want.z + Math.sin(a) * r;
      if (!colliders.blocked(x, z, 0.6)) return new THREE.Vector3(x, 0, z);
    }
  }
  return new THREE.Vector3(onPath.x, 0, onPath.z);
}
