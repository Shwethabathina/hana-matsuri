import * as THREE from 'three';
import { Town, townSpawn, glintTexture } from './town.js';
import { HeirloomQuest, S } from './quest.js';
import { Villager } from './villagers.js';
import { Tanuki } from './tanuki.js';

// Festival locations used by the quest (world coordinates, see layout.js).
const FESTIVAL = {
  taiko: new THREE.Vector3(26, 0, -6.6),
  shrine: new THREE.Vector3(44.9, 0, 0),
  townGate: new THREE.Vector3(13.4, 0, 3.7),
  forest: new THREE.Vector3(32, 0, -3.4),
};
import { sfx } from '../audio.js';

// Town Treasure Hunt controller: area switching, villagers, clue interactions, dialogue and the
// Start -> Active -> End -> Reset loop. All progress changes go through quest.advance().
const VILLAGERS = [
  {
    key: 'organizer', name: 'Hanae Sato', role: 'Festival organizer', at: [-1.6, 2.4], heading: 1.1, scan: 0.5,
    gender: 'f', yukata: ['#2d4a8a', '#f4e7c8'], obi: '#f2c14e', greet: 'Excuse me — could you help me?', model: 'kimonoWoman',
    patrol: [[-1.6, 2.4], [-0.3, 0.6]], speed: 0.6,
  },
  {
    key: 'shopkeeper', name: 'Kenta Mori', role: 'Dango seller', at: [-1.5, -2.2], heading: 0, scan: 0.6,
    gender: 'm', yukata: ['#5a3a2a', '#c9b48a'], obi: '#222222', greet: 'Dango, fresh off the grill!', anim: 'cook',
  },
  {
    key: 'child', name: 'Yuki', role: 'Village child', at: [2.6, -7.2], heading: Math.PI, scan: 0.9, range: 7,
    gender: 'f', yukata: ['#e86a92', '#ffffff'], obi: '#ffffff', child: true, greet: 'Are you here for the procession?',
    patrol: [[2.6, -7.2], [1.7, -11.8], [0.8, -1.2]], speed: 1.1,
  },
  {
    key: 'goro', name: 'Goro', role: 'Retired carpenter', at: [3.0, 2.0], heading: 0, scan: 0.5,
    gender: 'm', yukata: ['#3a3f4a', '#9aa4b8'], obi: '#6a5a3a', greet: 'Evening.',
    patrol: [[3.0, 2.0], [5.3, 6.0], [-2.0, 3.6]], speed: 0.55,
  },
  {
    key: 'aiko', name: 'Aiko', role: 'Lantern maker', at: [-4.6, 2.2], heading: Math.PI / 2, scan: 0.6,
    gender: 'f', yukata: ['#6a2d3a', '#f2c6a0'], obi: '#d4a02a', greet: 'Mind the lanterns, they’re still drying.', model: 'floralGeisha',
    patrol: [[-4.6, 2.2], [-3.2, -4.6], [0.4, -3.0]], speed: 0.75,
  },
];

// The investigation: every clue is examined (or heard) -> a question about it opens at once -> a correct
// answer records the clue ("Clue Discovered!") and unlocks the next step. Wrong answers explain why and
// let the player try again. Five clues lead to the final deduction: who the thief is.
const CLUE_TOTAL = 5;
const CLUES = {
  cord: {
    name: 'Torn cord',
    question: 'The bell cord was <b>torn, not cut</b> — frayed and chewed. What does that tell you?',
    options: [
      ['Someone cut it with a knife and ran', false, 'A knife leaves a <b>clean cut</b>. This cord is frayed and chewed — look at the ends again.'],
      ['Something pulled it free with its teeth', true, ''],
      ['The old cord simply snapped', false, 'An old cord snaps in one place. This one is <b>chewed</b> along its length, as if by small teeth.'],
    ],
    found: 'The red-and-white bell cord was chewed through, not cut.',
    why: 'The thief used its <b>teeth</b>, not a blade — this was no ordinary festival-goer.',
  },
  crumbs: {
    name: 'Dango crumbs',
    question: 'Sticky <b>pink-and-white dango crumbs</b> and a licked-clean skewer lie on the cart boards. What do they suggest?',
    options: [
      ['Hanae dropped her own snack', false, 'Hanae runs the procession — she would not leave a <b>licked-clean</b> skewer on the heirloom cart. Someone was eating here.'],
      ['The thief has a sweet tooth and was eating dango', true, ''],
      ['They are an offering left for the bell', false, 'Offerings are placed neatly, not <b>scattered and licked clean</b>. Someone was snacking.'],
    ],
    found: 'Pink-and-white dango crumbs and a licked-clean skewer on the cart.',
    why: 'The thief <b>loves dango</b> — whoever sells dango in town may have seen it.',
  },
  tracks: {
    name: 'Paw prints',
    question: 'Small <b>four-toed paw prints</b>, too small for a dog, lead away from the cart. What made them, and where did it go?',
    options: [
      ['A child in straw sandals, heading south', false, 'Sandals leave long flat prints, not <b>four toes</b> — and these lead <b>north</b>, not south.'],
      ['A small four-legged animal, heading north', true, ''],
      ['A large dog, heading west', false, 'The prints are <b>too small for a dog</b>, and they lead <b>north</b>.'],
    ],
    found: 'Small four-toed paw prints leading from the cart toward the north path.',
    why: 'The thief is a <b>small animal</b> — and it went <b>north</b>.',
  },
  kenta: {
    name: 'Kenta’s sighting',
    question: 'Kenta saw a small, masked, furry thing run up the <b>north path</b> with something that jingled. Does his story fit your evidence?',
    options: [
      ['No — the paw prints lead south', false, 'Check your journal (J): the paw prints at the cart lead <b>north</b>.'],
      ['Yes — a small animal, heading north, like the paw prints', true, ''],
      ['No — the thief was a big two-legged figure', false, 'The chewed cord and the tiny four-toed prints point to a <b>small animal</b>, not a big person.'],
    ],
    found: 'Kenta saw a small masked animal run up the north path, carrying something that jingled. His dango vanished yesterday when the taiko started.',
    why: 'An eyewitness confirms the paw prints: the thief hides <b>up the north path</b>.',
  },
  den: {
    name: 'The den',
    question: 'The den is empty. A chewed festival programme reads “<b>Taiko performance — 19:00</b>”. When does the thief come out?',
    options: [
      ['At dawn, when the town sleeps', false, 'Nothing points to dawn. Kenta’s dango vanished in the <b>evening</b> — and look at what the programme says.'],
      ['When someone leaves food out', false, 'Food is what it steals, not what calls it out. Kenta’s dango went missing <b>at a particular moment</b> — when?'],
      ['When the festival drums play', true, ''],
    ],
    found: 'A den of dry leaves with six licked-clean dango skewers and a chewed programme: “Taiko performance — 19:00”.',
    why: 'The thief comes out <b>when the taiko drums play</b> and everyone looks the other way.',
  },
};
// Optional witnesses: their stories don't fit the evidence (checking them is good detective work, but not required).
const STATEMENTS = {
  goro: {
    name: 'Goro’s account',
    question: 'Goro says a <b>big fellow on two legs</b> left through the <b>south gate</b> — but admits his eyes are poor after dark. Does that fit your evidence?',
    options: [
      ['Yes — the thief went south', false, 'The paw prints at the cart lead <b>north</b>, and the thief is <b>small</b>. Goro’s eyes may be playing tricks.'],
      ['No — the thief is small and four-footed, and went north', true, ''],
    ],
    note: 'A big two-legged figure at the south gate. Doesn’t fit the small, four-footed thief or the northward prints.',
  },
  aiko: {
    name: 'Aiko’s account',
    question: 'Aiko only <b>heard rustling and a cat</b> in the west alley. Does that help you find the thief?',
    options: [
      ['Yes — search the west alley', false, 'Aiko only <b>heard</b> something, and the prints don’t go west. A cat is not a jingling bell thief.'],
      ['No — it doesn’t match the evidence', true, ''],
    ],
    note: 'Rustling and a cat in the west alley. Doesn’t match the jingling thief or the northward prints.',
  },
};

export class TreasureHunt {
  constructor({ world, player, ui, onArea, onComplete, onFinale }) {
    this.onComplete = onComplete;
    this.onFinale = onFinale;
    this.world = world;
    this.player = player;
    this.ui = ui;
    this.onArea = onArea;
    this.area = 'festival';
    this.mode = 'fovlos'; // perception mode: 'fovlos' (prototype) or 'radius' (comparison)
    this.debug = false;
    this.talking = null;
    this.bellPos = new THREE.Vector3();
    this.jingleT = 0;
  }

  async load() {
    this.town = new Town(this.world);
    await this.town.load();
    this.town.cb.enter = () => this.enter();
    this.town.cb.exit = () => this.exit();
    this.quest = new HeirloomQuest(this.town);
    this.villagers = {};
    for (const d of VILLAGERS) this.villagers[d.key] = new Villager(this.town, d);
    // Villagers are solid: the player walks around them. Their collider follows them as they patrol.
    for (const v of Object.values(this.villagers)) {
      this.world.colliders.addCircle(v.pos.x, v.pos.z, 0.28, 'villager');
      v.collider = this.world.colliders.circles[this.world.colliders.circles.length - 1];
    }
    this.tanuki = new Tanuki(this.town, {
      onDrop: (pos) => this.onBellDropped(pos),
      onFlee: (pos, n) => this.onTanukiFled(pos, n),
    });
    this.quest.onChange(() => this.refreshHud());

    const Q = this.quest;
    const inTown = () => this.area === 'town' && !this.talking;
    for (const v of Object.values(this.villagers)) {
      // Interaction depends on perception: a villager who has not noticed you must be hailed first.
      this.world.interactables.push({
        id: `villager-${v.def.key}`, pos: v.pos, radius: 1.9, enabled: inTown,
        label: `Talk to ${v.name}`,
        action: () => this.interact(v),
      });
    }
    // Investigation 1: three pieces of evidence at the cart, each with its own question, then a deduction.
    this.evidence = new Set();
    this.clues = new Set(); // discovered clues (cord, crumbs, tracks, kenta, den)
    this.checked = new Set(); // optional witness statements already weighed
    const cart = Q.worldPoint('cart');
    const EVIDENCE = [
      ['cord', -0.9, 0, 'Investigate the torn cord', 'The red-and-white bell cord is <b>torn, not cut</b> — frayed and chewed, as if pulled free by small teeth.'],
      ['crumbs', 0.9, 0, 'Investigate the cart boards', 'Sticky <b>pink-and-white dango crumbs</b> are scattered over the boards, and a skewer has been licked clean.'],
      ['tracks', 0, -1.3, 'Investigate the tracks in the dust', 'Small <b>four-toed paw prints</b>, too small for a dog, lead away from the cart <b>toward the north path</b>.'],
    ];
    const H = this;
    this.spots = {}; // clue spots that get a small glint while they still need investigating
    for (const [key, dx, dz, label, text] of EVIDENCE) {
      const pos = cart.clone().add(new THREE.Vector3(dx, 0, dz));
      this.spots[key] = { pos, active: () => this.area === 'town' && Q.state === S.FIND_CORD && !this.evidence.has(key) };
      this.world.interactables.push({
        id: `evidence-${key}`, pos, radius: 1.5,
        get priority() { return !H.evidence.has(key); }, // an un-examined clue wins over one already noted
        label: () => (this.evidence.has(key) ? `${label} (noted)` : label),
        enabled: () => inTown() && Q.state === S.FIND_CORD,
        action: () => {
          sfx.chime();
          if (this.evidence.has(key)) {
            // Already solved: re-read it; if the cart deduction is still open, offer it again.
            return this.dialog([{ name: 'Evidence', role: 'Already in your journal', text }], () => this.evidence.size === 3 && this.deduceThief());
          }
          // Examine -> its question opens as soon as the text is read -> correct answer = clue discovered.
          this.dialog([{ name: 'Evidence', role: 'Investigating', text }], () => this.ask(key, () => {
            this.evidence.add(key);
            const all = this.evidence.size === 3;
            this.discover(key, pos, () => all && this.deduceThief(), all ? 'Put the three clues together: what took the bell?' : this.progressObjective());
          }));
        },
      });
    }
    // Investigation 3: the den at the end of the north path (only once the right lead is followed).
    this.denPos = this.town.toWorld(1.7, -12.8);
    this.spots.den = { pos: this.denPos, active: () => this.area === 'town' && Q.state === S.ASK_SHOPKEEPER && this.lead === 'north' };
    this.world.interactables.push({
      id: 'den', pos: this.denPos, radius: 2.2, priority: true,
      label: 'Investigate the hollow under the bushes',
      enabled: () => inTown() && Q.state === S.ASK_SHOPKEEPER && this.lead === 'north',
      action: () => {
        sfx.chime();
        this.dialog([
          { name: 'The hollow', text: 'A nest of dry leaves — and <b>six licked-clean dango skewers</b>. The thief lives here.' },
          { name: 'The hollow', text: 'Pinned under a skewer: a crumpled <b>festival programme</b>. One line is chewed: “<b>Taiko performance — 19:00</b>”. The leaves are flattened as if something left in a hurry.' },
        ], () => {
          if (this.clues.has('den')) return this.deduceWho(); // clue already recorded: straight to the final deduction
          this.ask('den', () => this.discover('den', this.denPos, () => this.deduceWho(), 'All five clues found — make your final deduction: who is the thief?'));
        });
      },
    });
    this.world.interactables.push({
      id: 'tanuki', pos: this.tanuki.pos, radius: 2.4, priority: true,
      label: 'Grab the tanuki', enabled: () => inTown() && !this.struggle && Q.state === S.FIND_TANUKI && this.tanuki.canBeCaught,
      action: () => this.startStruggle(),
    });
    this.world.interactables.push({
      id: 'clue-bell', pos: this.bellPos, radius: 1.6, priority: true,
      label: 'Pick up the Kagura Bell', enabled: () => inTown() && Q.state === S.TAKE_BELL,
      action: () => this.takeBell(),
    });
    this.spotGlints = {};
    for (const key of Object.keys(this.spots)) {
      const g = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      g.scale.setScalar(0.4);
      g.visible = false;
      this.town.root.parent.add(g);
      this.spotGlints[key] = g;
    }
    this.idleT = 0;
    this.hintAt = 35; // first gentle hint after ~35 s without progress, then every ~45 s
    this.lines = this.buildLines();
    this.refreshHud();
  }

  // ---------------------------------------------------------------- guidance
  get clueCount() {
    return this.quest.state >= S.PLAY_DRUMS ? CLUE_TOTAL : this.clues.size;
  }

  // Objective text with the current investigation's progress (the story itself is unchanged).
  progressObjective() {
    const Q = this.quest;
    if (Q.state === S.FIND_CORD) return `Investigate Hanae’s festival cart — the cord, the boards and the dust (${this.evidence.size} / 3 examined)`;
    if (Q.state === S.ASK_SHOPKEEPER && !this.lead) return 'The dango crumbs point to Kenta’s dango stall — ask Kenta Mori what he saw';
    if (Q.state === S.ASK_SHOPKEEPER && this.lead === 'north') return this.clues.has('den') ? 'Investigate the den again and name the thief' : 'Follow the paw prints up the north path — investigate where the thief hides';
    return null;
  }

  hintText() {
    const Q = this.quest;
    const town = this.area === 'town';
    switch (Q.state) {
      case S.NOT_STARTED:
        return town ? 'Hint: Hanae, the festival organizer, needs help — follow the gold marker and press E to talk.' : null;
      case S.FIND_CORD:
        return town ? `Hint: look closely around Hanae’s cart. The cord, the cart boards and the dust on the ground each hold a clue (${this.evidence.size} / 3) — walk up to a glint and press E.` : 'Hint: Hanae’s cart is in the Old Town — through the small torii on the game plaza.';
      case S.ASK_SHOPKEEPER:
        if (this.lead === 'north') return town ? 'Hint: follow Kenta’s lead up the north path and search the bushes at its end (gold marker).' : 'Hint: the north path is in the Old Town — through the small torii.';
        return town ? 'Hint: the thief loves dango — talk to Kenta, the dango seller (the ? marker).' : 'Hint: Kenta’s dango stall is in the Old Town — through the small torii.';
      case S.PLAY_DRUMS:
        return 'Hint: the thief comes out when the drums play — play the taiko on the festival plaza.';
      case S.FIND_TANUKI:
        return town ? 'Hint: follow the jingling. Hold C to crouch, don’t run, and creep up from behind — tanuki can’t see behind them.' : 'Hint: the drums have played — return to the Old Town and listen for the bell.';
      case S.TAKE_BELL:
        return town ? 'Hint: the bell is lying where the thief dropped it — follow the gold marker and press E.' : 'Hint: the bell is lying in the Old Town where the thief dropped it.';
      case S.RETURN_BELL:
        return town ? 'Hint: bring the bell back to Hanae — follow the gold marker.' : 'Hint: Hanae is waiting in the Old Town.';
      case S.RING_BELL:
        return 'Hint: ring the Kagura Bell at the festival shrine, at the far end of the festival street (follow the arrow).';
      case S.SPIRIT_REALM:
        return 'Hint: go to the haunted path by the game plaza (✨ on the map) and press E. Light the four lanterns, then ring the bell at the bound spirit.';
      case S.RETURN_SPIRIT:
        return 'Hint: carry the festival spirit back to the shrine at the end of the festival street.';
      default:
        return null;
    }
  }

  // A gentle, stage-specific hint after a while without any quest progress.
  updateHints(dt) {
    const Q = this.quest;
    if (!Q || Q.state === S.COMPLETE) return;
    if (this.area !== 'town' && Q.state === S.NOT_STARTED) return; // never nag before the quest has begun
    const sig = `${Q.state}|${this.clues.size}|${this.lead}|${this.area}`;
    if (sig !== this.progressSig) {
      this.progressSig = sig;
      this.idleT = 0;
      this.hintAt = 35;
    }
    if (!this.player.enabled || this.ui.panelOpen || this.talking || this.struggle) return;
    this.idleT += dt;
    if (this.idleT < this.hintAt) return;
    this.idleT = 0;
    this.hintAt = 45;
    const h = this.hintText();
    if (h) {
      this.lastHint = h;
      this.ui.toast(h);
    }
  }

  // ---------------------------------------------------------------- story events
  onBellDropped(pos) {
    this.quest.dropBell(pos);
    this.bellPos.copy(pos);
    this.quest.advance(S.FIND_TANUKI, S.TAKE_BELL);
    this.ui.toast('The tanuki dropped the bell and bolted!');
    for (const v of Object.values(this.villagers)) v.react('tanuki', pos, 'There goes the thief!');
  }

  onTanukiFled(pos, n) {
    sfx.jingle(0.9);
    let seenBy = 0;
    for (const v of Object.values(this.villagers)) if (v.react('tanuki', pos, ['A tanuki!', 'Was that the thief?', 'Look — it’s carrying something!'][n % 3])) seenBy++;
    if (n === 3 && !this.hinted) {
      this.hinted = true;
      this.ui.toast('Tanuki see a wide arc in front and hear running feet. Hold C to crouch and approach from behind.');
    }
    return seenBy;
  }

  takeBell() {
    const Q = this.quest;
    sfx.suzu();
    setTimeout(() => sfx.chime(), 350);
    this.player.shake = 0.12;
    this.quest.burst(this.bellPos);
    for (const v of Object.values(this.villagers)) v.react('cheer', this.player.pos, ['The bell!', 'You found it!', 'The Kagura Bell!'][Math.floor(Math.random() * 3)]);
    this.dialog([{ name: 'The Kagura Bell', text: 'Five golden bells on a red handle, still warm from the lantern light. It rings softly as you lift it — <b>the festival heirloom is safe</b>.' }], () => {
      Q.advance(S.TAKE_BELL, S.RETURN_BELL);
      this.card('Heirloom recovered', 'The Kagura Bell', 'Five golden bells on a red handle, a little sticky with dango. The tanuki you tracked down let it go.', 'Bring the Kagura Bell back to Hanae (gold marker).');
    });
  }

  // ---------------------------------------------------------------- bell recovery: a timing struggle
  // Grabbing the tanuki is only the start: a marker swings across a bar and the player must press
  // Space inside the target zone. Each hit shrinks the zone and speeds the marker; three hits pry the
  // bell loose. Two misses (or hesitating too long) and it wriggles free and bolts — sneak up again.
  startStruggle() {
    if (this.struggle) return;
    sfx.splash?.(0.4);
    this.player.shake = 0.15;
    this.player.enabled = false;
    this.tanuki.hold();
    this.struggle = { hits: 0, misses: 0, t: 0, ready: 1.6, phase: -Math.PI / 2, speed: 1.5, zone: 0.5, center: 0.5 + (Math.random() - 0.5) * 0.3, time: 16, fb: '', fbT: 0 };
    this.duelEl = this.duelEl || Object.assign(document.createElement('div'), { id: 'duel' });
    if (!this.duelEl.parentNode) document.body.appendChild(this.duelEl);
    this.duelEl.classList.add('on');
    this.struggleKey = (e) => {
      if (e.code !== 'Space' && e.code !== 'KeyE') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (!e.repeat) this.struggleHit();
    };
    addEventListener('keydown', this.struggleKey, true);
    sfx.don?.(0.4);
  }

  markerPos() {
    const s = this.struggle;
    return 0.5 + 0.5 * Math.sin(s.phase + Math.max(0, s.t - s.ready) * s.speed);
  }

  duelFx(cls, text, color) {
    const s = this.struggle;
    s.fb = `<span style="color:${color}">${text}</span>`;
    s.fbT = 0.7;
    this.duelEl.classList.remove('hit', 'miss');
    void this.duelEl.offsetWidth;
    this.duelEl.classList.add(cls);
  }

  struggleHit() {
    const s = this.struggle;
    if (!s || s.t < s.ready) return; // presses during "Get ready" are ignored, not punished
    const m = this.markerPos();
    if (Math.abs(m - s.center) <= s.zone / 2) {
      s.hits++;
      sfx.chime();
      sfx.don?.(0.25 + s.hits * 0.15);
      this.player.shake = 0.08;
      this.duelFx('hit', ['', 'Got a grip!', 'Hold on!', 'Got it!'][s.hits], '#7cf29a');
      if (s.hits >= 3) {
        s.done = 0.6; // let the success register before the bell drops
        return;
      }
      s.zone *= 0.85; // a little tighter
      s.speed *= 1.15; // a little faster
      s.center = 0.25 + Math.random() * 0.5;
    } else {
      s.misses++;
      sfx.fail?.();
      this.duelFx('miss', s.misses >= 3 ? 'It slipped away!' : s.misses === 2 ? 'Slipped! One more and it escapes' : 'Slipped! Wait for the gold zone', '#ff6a5a');
      if (s.misses >= 3) s.lost = 0.6;
    }
  }

  endStruggle(won) {
    removeEventListener('keydown', this.struggleKey, true);
    this.struggle = null;
    this.duelEl.classList.remove('on');
    this.player.enabled = true;
    if (won) {
      this.quest.note('The struggle', 'Held on through the tanuki’s wriggling until it let go of the bell.');
      sfx.suzu();
      this.quest.burst(this.tanuki.pos.clone());
      this.ui.toast('You pried the bell loose! The tanuki scampers off.');
      this.tanuki.catch(this.player.pos);
    } else {
      this.tanuki.escapeFrom(this.player.pos);
      this.ui.toast('It wriggled free and bolted! Track it down and try again — time your grip.');
    }
  }

  updateStruggle(dt) {
    const s = this.struggle;
    s.t += dt;
    if (s.t > s.ready) s.time -= dt;
    s.fbT -= dt;
    if (s.done !== undefined && (s.done -= dt) <= 0) return this.endStruggle(true);
    if (s.lost !== undefined && (s.lost -= dt) <= 0) return this.endStruggle(false);
    if (s.time <= 0) {
      this.duelFx('miss', 'Too slow — it slipped away!', '#ff6a5a');
      return this.endStruggle(false);
    }
    const m = this.markerPos();
    const pips = [0, 1, 2].map((i) => `<span class="${i < s.hits ? 'on' : 'off'}">●</span>`).join('') + '&nbsp;&nbsp;' + [0, 1, 2].map((i) => `<span class="${i < s.misses ? 'x' : 'off'}">✕</span>`).join('');
    const sub = s.t < s.ready ? 'Get ready… press <b>SPACE</b> when the white marker is inside the gold zone' : `Press <b>SPACE</b> when the marker is in the gold zone · 3 grips win · 3 slips and it escapes · ${Math.ceil(s.time)}s`;
    this.duelEl.innerHTML = `<div class="dt">${s.t < s.ready ? 'You grabbed the thief!' : 'Hold on!'}</div><div class="ds">${sub}</div>
      <div class="track"><div class="zone" style="left:${(s.center - s.zone / 2) * 100}%;width:${s.zone * 100}%"></div><div class="marker" style="left:${m * 100}%"></div></div>
      <div class="pips">${pips}</div><div class="fb" style="opacity:${s.fbT > 0 ? 1 : 0}">${s.fb}</div>`;
  }

  // Called by the festival when an activity finishes (the hunt reaches into the festival's games).
  onActivity(id) {
    if (id === 'taiko' && this.quest.advance(S.PLAY_DRUMS, S.FIND_TANUKI)) {
      this.tanuki.appear();
      this.ui.toast('The drums echo over the rooftops. In the Old Town, something small begins to jingle…');
    }
  }

  // Called by the festival shrine. Returns true if the quest handled the shrine interaction.
  ringAtShrine() {
    const Q = this.quest;
    if (Q.state === S.RING_BELL) {
      sfx.suzu();
      this.dialog([
        { name: 'The Kagura Bell', text: 'You ring the bell before the shrine… and it makes no sound. Not a whisper.' },
        { name: 'A voice in the trees', text: 'The spirit that sang in this bell was taken into the forest by its old guardian, turned bitter and dark. Without it, <b>the festival lights will fade by midnight</b>.' },
        { name: 'A voice in the trees', text: 'Walk the haunted path. Slip past the wandering spirits. Light the four shrine lanterns in the clearing, and the guardian will let it go.' },
      ], () => {
        Q.advance(S.RING_BELL, S.SPIRIT_REALM);
        this.card('Final objective', 'Use the sacred bell to free the trapped spirit',
          'The bell’s spirit is bound by the forest guardian. <b>1.</b> Enter the haunted path beside the game plaza and slip past the wandering spirits. <b>2.</b> Light the four shrine lanterns in the clearing to weaken the guardian. <b>3.</b> Go to the bound spirit and ring the Kagura Bell in the <b>Sacred Bell Ritual</b> to break the binding.',
          'Go to the haunted path entrance by the game plaza (✨ on the map, follow the arrow) and press E.', 'Kagura Bell in hand');
      });
      return true;
    }
    if (Q.state === S.RETURN_SPIRIT && Q.advance(S.RETURN_SPIRIT, S.COMPLETE)) {
      sfx.suzu();
      this.onComplete?.();
      this.onFinale?.(() => this.complete());
      return true;
    }
    if (Q.state === S.SPIRIT_REALM) {
      this.ui.toast('The bell is still silent. Its spirit waits in the forest — the haunted path starts by the game plaza.');
      return true;
    }
    return false;
  }

  buildLines() {
    return {
      organizer: {
        [S.NOT_STARTED]: [
          'Thank goodness — a fresh pair of eyes. I’m Hanae; I run the night procession.',
          'Our <b>Kagura Bell</b> has been taken from its cart. The procession can’t begin until it’s rung at the shrine.',
          'The cart is just across the courtyard. Would you look it over? You notice things, I can tell.',
        ],
        [S.FIND_CORD]: ['The cart is on the east side of the courtyard. Please — anything you can find.'],
        [S.ASK_SHOPKEEPER]: ['Dango crumbs? Then Kenta’s your man. His stall is on the north side of the courtyard.'],
        [S.PLAY_DRUMS]: ['A tanuki that comes out for the drums… the taiko stage is in the festival, through the torii.'],
        [S.FIND_TANUKI]: ['Listen for the bell. If it sees you coming, it’ll run — be patient.'],
        [S.TAKE_BELL]: ['It dropped it? Quickly, before it changes its mind!'],
        [S.RETURN_BELL]: [
          'You found it. I can hardly believe it — and look, not a scratch.',
          'Will you carry it one last time? Ring it at the <b>shrine at the end of the festival street</b>, and the procession will begin.',
        ],
        [S.RING_BELL]: ['The shrine is at the far end of the festival street, past the great torii.'],
        [S.COMPLETE]: ['Listen to that. Thank you — the whole town heard it tonight.'],
      },
      shopkeeper: {
        default: ['Three on a stick, sweet soy glaze. …Busy night, isn’t it?'],
        [S.ASK_SHOPKEEPER]: [
          'A small furry thing with a mask on its face? I saw it dash past my stall and up the <b>north path</b>, clutching something that jingled.',
          'Funny thing — yesterday my dango vanished too. Right when the <b>taiko drums started</b> at the festival. Everyone was looking the other way.',
        ],
        [S.PLAY_DRUMS]: ['The taiko stage is in the festival plaza. Make some noise.'],
        [S.FIND_TANUKI]: ['Hear that jingle? Tanuki watch the path ahead of them. Come at it from behind — and don’t run, they’ve sharp ears.'],
        [S.COMPLETE]: ['Have a dango, on the house. You earned it.'],
      },
      child: {
        default: ['The procession starts when the bell rings. I’m going to watch from the very front!'],
        [S.ASK_SHOPKEEPER]: ['A tanuki stole Kenta’s dango yesterday. I saw it!'],
        [S.FIND_TANUKI]: ['It went that way! It hides in quiet corners — behind the shops, or up the north path.'],
        [S.COMPLETE]: ['The bell! Now the procession can start!'],
      },
      goro: {
        default: ['Fifty years I’ve carved those shrine gates. Never once heard the bell go missing.'],
        [S.ASK_SHOPKEEPER]: ['The thief? It went out through the <b>south gate</b>, I’m certain. Big fellow, ran on two legs. Mind you, my eyes aren’t what they were after dark…'],
        [S.FIND_TANUKI]: ['Tanuki are cautious. Stand still, and it’ll forget you. Run, and it’s gone.'],
        [S.COMPLETE]: ['That’s the sound I’ve waited for all evening.'],
      },
      aiko: {
        default: ['Each lantern takes a whole day to paper. We light them all for the procession.'],
        [S.ASK_SHOPKEEPER]: ['I heard rustling in the <b>west alley</b> behind my workshop. Then a cat yowled. Could have been anything, really.'],
        [S.FIND_TANUKI]: ['Something rustled behind my workshop. The alley to the west, I think.'],
        [S.COMPLETE]: ['Now the lanterns can be carried to the shrine. Thank you.'],
      },
    };
  }

  interact(v) {
    // Talking always starts at once. A villager who had not noticed you is startled first (one extra line).
    const startled = !v.noticed;
    const set = this.lines[v.def.key];
    const lines = set[this.quest.state] || set.default;
    const Q = this.quest;
    v.state = 'talk';
    v.lastSeen = 0;
    this.talking = v;
    const pages = lines.map((text) => ({ name: v.name, role: v.role, text }));
    if (startled) pages.unshift({ name: v.name, role: v.role, text: 'Oh! You startled me!' });
    // The dialogue-completion callback drives the quest: no timers, no second press of E.
    this.dialog(pages, () => {
      v.state = 'notice';
      v.lastSeen = 0;
      this.talking = null;
      const key = v.def.key;
      if (key === 'organizer') {
        if (Q.advance(S.NOT_STARTED, S.FIND_CORD)) {
          this.card('Case opened', 'The Missing Festival Heirloom', 'The Kagura Bell was taken from Hanae’s festival cart. The procession cannot begin until it is found.', 'Investigate Hanae’s cart — the glints mark what to examine.', 'Investigation started');
        } else if (Q.advance(S.RETURN_BELL, S.RING_BELL)) {
          Q.note('Case closed', 'The tanuki took the Kagura Bell for its dango. The bell is back with Hanae.');
          this.card('Heirloom returned', 'Case closed in the Old Town', 'You read the cart, heard Kenta out, found the den, named the thief and caught it in the act. Hanae has her bell back — and asks you to carry it one last time.', 'Ring the Kagura Bell at the festival shrine (through the torii, at the end of the festival street).', 'Mystery solved');
        }
        return;
      }
      if (Q.state !== S.ASK_SHOPKEEPER) return;
      // Kenta's account is the lead: his question opens right after he finishes talking.
      if (key === 'shopkeeper' && !this.clues.has('kenta')) {
        this.ask('kenta', () => {
          this.lead = 'north';
          this.discover('kenta', v.pos.clone(), null, this.progressObjective());
        });
      } else if (STATEMENTS[key] && !this.checked.has(key)) {
        // Optional red herrings: weigh their story against the evidence.
        this.ask(key, () => {
          this.checked.add(key);
          Q.note(STATEMENTS[key].name, STATEMENTS[key].note);
          this.card('Statement checked', STATEMENTS[key].name, STATEMENTS[key].note, this.progressObjective() || Q.objective, 'Not a clue');
        }, STATEMENTS[key]);
      }
    });
  }

  // A question about what the player just examined or heard. Opens immediately; a wrong answer explains
  // why it doesn't fit and asks again; the right one calls onRight exactly once.
  ask(key, onRight, data = CLUES[key]) {
    this.deduce(data.name, data.question, data.options, onRight, 'Investigation question');
  }

  // "Clue Discovered!" card: records the clue, updates progress, then (on Continue) the next objective.
  discover(key, pos, next, nextText) {
    const Q = this.quest;
    const c = CLUES[key];
    if (this.clues.has(key)) return next?.();
    this.clues.add(key);
    if (pos) Q.burst(pos);
    sfx.chime();
    setTimeout(() => sfx.suzu?.(), 200);
    Q.note(`Clue: ${c.name}`, `${c.found} ${c.why.replace(/<[^>]+>/g, '')}`);
    this.refreshHud();
    this.card('🔎 Clue Discovered!', c.name, `${c.found}<br><br><b>Why it matters:</b> ${c.why}`, nextText, `Clue ${this.clues.size} / ${CLUE_TOTAL}`, next);
  }

  // A readable card that stays until Continue is clicked (or Enter). Shows the next objective if given.
  card(kicker, title, body, nextText, tag, then) {
    const P = this.player;
    P.enabled = false;
    P.unlock();
    const html = `<div class="dlg-role">${kicker}${tag ? ` · ${tag}` : ''}</div><h2 class="fin">${title}</h2><p>${body}</p>` +
      (nextText ? `<p><b>Next:</b> ${nextText}</p>` : '') + '<p class="muted">Review all evidence any time in your journal (J).</p>';
    const onKey = (e) => {
      if (e.code !== 'Enter' || e.repeat) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      document.getElementById('panel-btn').click();
    };
    addEventListener('keydown', onKey, true);
    this.ui.panel(html, () => {
      removeEventListener('keydown', onKey, true);
      P.enabled = true;
      this.refreshHud();
      then?.();
    }, 'Continue');
  }

  // A question: pick an answer (click, or press 1-3). Movement keys and E/Space/Escape cannot close it.
  // A wrong answer explains why it does not fit, then asks again; the right one continues the story.
  deduce(title, question, options, onRight, kicker = 'Deduction') {
    const P = this.player;
    P.enabled = false;
    P.unlock();
    let answered = false;
    const onKey = (e) => {
      const n = /^Digit([1-9])$/.exec(e.code)?.[1] || /^Numpad([1-9])$/.exec(e.code)?.[1];
      if (!n || e.repeat) return;
      const b = document.querySelectorAll('#panel-choices .btn')[n - 1];
      if (!b) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      b.click();
    };
    addEventListener('keydown', onKey, true);
    this.ui.complete(
      `<div class="dlg-role">${kicker}</div><h2 class="fin">${title}</h2><p>${question}</p><p class="muted">Click an answer or press its number. Your journal (J) holds everything you have found.</p>`,
      options.map(([label, right, why], i) => [`${i + 1}. ${label}`, () => {
        removeEventListener('keydown', onKey, true);
        if (answered) return;
        answered = true;
        if (right) {
          sfx.chime();
          P.enabled = true;
          onRight();
        } else {
          sfx.fail?.();
          this.dialog([{ name: 'Not quite — think again', role: 'Hint', text: why }], () => this.deduce(title, question, options, onRight, kicker));
        }
      }]),
    );
  }

  deduceThief() {
    this.deduce('What took the bell?', 'You have examined the cord, the boards and the dust around the cart.', [
      ['A festival-goer pulled it off', false, 'A person would have <b>cut or untied</b> the cord — this one was chewed. And people don’t leave four-toed prints.'],
      ['A crow carried it away', false, 'A crow can’t carry a heavy bell — and birds don’t leave <b>four-toed paw prints</b> in the dust.'],
      ['A small animal with a sweet tooth', true, ''],
    ], () => {
      this.quest.advance(S.FIND_CORD, S.ASK_SHOPKEEPER);
      this.quest.note('Deduction: what took the bell', 'A small animal with teeth, four-toed paws and a taste for dango.');
      this.card('Deduction correct', 'A small animal with a sweet tooth', 'Chewed cord, dango crumbs and four-toed prints: the bell was taken by a small animal that loves dango.', this.progressObjective(), 'Cart solved');
    });
  }

  // Final deduction, unlocked once all five clues are in the journal: name the thief.
  deduceWho() {
    if (this.quest.state !== S.ASK_SHOPKEEPER || this.clues.size < CLUE_TOTAL) return;
    this.deduce('Who stole the Kagura Bell?', 'All five clues are in your journal: a chewed cord, dango crumbs, small four-toed prints heading north, Kenta’s masked runner — and a den full of dango skewers.', [
      ['Goro’s big two-legged stranger', false, 'The thief is <b>small and four-footed</b> — the prints and Kenta both say so. Goro admitted his eyes are poor after dark.'],
      ['A crow from the shrine roof', false, 'Crows don’t leave <b>four-toed paw prints</b>, and Kenta saw a <b>masked, furry</b> runner.'],
      ['A dango-loving tanuki', true, ''],
    ], () => {
      this.quest.override = null;
      this.quest.advance(S.ASK_SHOPKEEPER, S.PLAY_DRUMS);
      this.quest.note('Deduction: the thief', 'A tanuki — small, masked, four-toed and mad about dango. It comes out when the taiko drums play.');
      this.card('Thief identified!', 'A dango-loving tanuki', 'Small, masked, four-toed and mad about dango — and it only comes out when the festival drums play and everyone looks the other way.', 'Return to the festival and play the taiko drums to draw the tanuki out.', 'Final deduction');
    }, 'Final deduction');
  }

  dialog(pages, done) {
    const P = this.player;
    P.enabled = false;
    this.ui.dialogue(pages, () => {
      P.enabled = true;
      done?.();
    });
  }

  // Shown after the shrine finale.
  complete() {
    const P = this.player;
    P.enabled = false;
    P.unlock();
    this.ui.complete(
      `<div class="dlg-role">Quest complete</div><h2 class="fin">The Lost Festival Spirit</h2>
       <p>You read the clues on the cart, learned the thief’s habits from Kenta, drew it out with the festival drums and crept up on it unseen. In the spirit realm you slipped past the wandering onibi and lit the four lanterns that purified the guardian. The festival spirit sings in the Kagura Bell again, and the lights of Hana Matsuri burn bright.</p>
       <p class="muted">Emblem earned · Old Town Treasure Hunt</p>`,
      [
        ['Continue exploring', () => (P.enabled = true)],
        ['Restart the hunt', () => this.restart()],
      ],
    );
  }

  // ---------------------------------------------------------------- game loop: reset / areas
  restart() {
    this.quest.reset();
    this.tanuki.reset();
    this.hinted = false;
    this.evidence = new Set();
    this.clues = new Set();
    this.checked = new Set();
    this.lead = null;
    if (this.area !== 'town') {
      this.enter();
      return;
    }
    for (const v of Object.values(this.villagers)) {
      v.state = 'idle';
      v.lastSeen = 99;
    }
    this.ui.fade(() => {
      this.placeInTown();
      this.player.enabled = true;
      this.ui.toast('The hunt has been reset. Speak to Hanae to begin again.');
    });
  }

  placeInTown() {
    const P = this.player;
    P.bounds = this.town.bounds;
    P.groundAt = (x, z) => this.town.heightAt(x, z);
    P.slide = true;
    P.vel.set(0, 0, 0);
    P.place(townSpawn(), 0);
    P.pitch = -0.05;
  }

  enter() {
    this.ui.fade(() => {
      this.area = 'town';
      this.placeInTown();
      if (this.quest.state === S.FIND_TANUKI && this.tanuki.state === 'hidden') this.tanuki.appear();
      this.onArea?.('town');
      this.refreshHud();
      this.player.enabled = true;
      if (!this.introShown) {
        this.introShown = true;
        this.howToPlay();
      }
    });
  }

  exit() {
    this.ui.fade(() => {
      const P = this.player;
      this.area = 'festival';
      P.bounds = undefined;
      P.groundAt = null;
      P.slide = false;
      P.vel.set(0, 0, 0);
      P.place(new THREE.Vector3(12.2, 0, 1.2), -Math.PI / 2);
      this.onArea?.('festival');
      this.refreshHud();
      P.enabled = true;
    });
  }

  howToPlay() {
    const P = this.player;
    P.enabled = false;
    P.unlock();
    this.ui.panel(`<div class="dlg-role">The Old Town</div><h2 class="fin">The Missing Festival Heirloom</h2>
      <p>The festival’s Kagura Bell has been stolen on the night of the procession. Talk to the townsfolk, read the clues, and track down the thief.</p>
      <ul class="intro">
        <li><b>Investigate</b> Talk to townsfolk and examine glowing objects with <b>E</b>. Clues are saved in your journal (<b>J</b>); the objective at the top and the gold arrow / dotted route on the map show where to go next.</li>
        <li><b>Catch the tanuki</b> It flees if it sees or hears you. Hold <b>C</b> to crouch and creep up from behind (don’t run). Within about 2 m, press <b>E</b> to grab it.</li>
        <li><b>The struggle</b> Press <b>Space</b> when the white marker is inside the gold zone, three times. Three misses and it slips away; find it again and retry.</li>
        <li><b>Exit</b> The torii at the edge of town leads back to the festival.</li>
      </ul>`,
    () => (P.enabled = true), 'Begin');
  }

  // Where the player should go next (world position), following the quest state.
  target() {
    const Q = this.quest;
    const V = this.villagers;
    switch (Q.state) {
      case S.NOT_STARTED:
      case S.RETURN_BELL:
        return V.organizer.pos;
      case S.FIND_CORD: {
        // Nearest clue on the cart that has not been investigated yet.
        const p = this.player.pos;
        const left = ['cord', 'crumbs', 'tracks'].filter((k) => !this.evidence.has(k)).map((k) => this.spots[k].pos);
        left.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
        return left[0] || Q.worldPoint('cart');
      }
      case S.ASK_SHOPKEEPER: {
        return this.lead === 'north' ? this.denPos : V.shopkeeper.pos; // Kenta's stall, then the den
      }
      case S.TAKE_BELL:
        return this.bellPos;
      case S.PLAY_DRUMS:
      case S.RING_BELL:
      case S.SPIRIT_REALM:
      case S.RETURN_SPIRIT:
        return this.town.toWorld(3.2, 3.0); // the next step is at the festival: point to the town's torii exit
      default:
        return null; // tracking the tanuki is not marked: listen, look and sneak
    }
  }

  // Gold beacon above the next goal (witnesses still to question wear their own ? marker instead).
  get beaconFor() {
    const st = this.quest.state;
    return st !== S.FIND_TANUKI && st !== S.COMPLETE && !(st === S.ASK_SHOPKEEPER && this.lead !== 'north'); // Kenta wears a ? marker
  }

  refreshHud() {
    const Q = this.quest;
    if (!Q) return;
    const active = true; // the story is the spine of the game: always show the current objective
    if (Q.state === S.FIND_CORD || Q.state === S.ASK_SHOPKEEPER) Q.override = this.progressObjective();
    this.ui.questHud(active ? { title: 'The Lost Festival Spirit', objective: Q.objective, clues: this.clueCount, total: CLUE_TOTAL, bell: Q.hasBell, done: Q.state === S.COMPLETE } : null);
    this.ui.questJournal(Q.journal(), Q.objective);
  }

  // Festival-side guidance for the steps that happen there (direct line: the festival is open ground).
  updateFestival(dt) {
    this.updateHints(dt);
    const st = this.quest?.state;
    const goal = this.festivalGoal ?? (st === S.NOT_STARTED ? FESTIVAL.townGate : st === S.PLAY_DRUMS ? FESTIVAL.taiko : st === S.RING_BELL || st === S.RETURN_SPIRIT ? FESTIVAL.shrine : st === S.SPIRIT_REALM ? FESTIVAL.forest : null);
    this.dirT = (this.dirT || 0) - dt;
    if (this.dirT > 0) return;
    this.dirT = 0.15;
    if (!goal) return this.ui.questDir(null);
    const p = this.player;
    const d = Math.hypot(goal.x - p.pos.x, goal.z - p.pos.z);
    const f = p.forward;
    const dx = (goal.x - p.pos.x) / (d || 1);
    const dz = (goal.z - p.pos.z) / (d || 1);
    this.ui.questDir(Math.atan2(f.x * dz - f.z * dx, f.x * dx + f.z * dz), d);
  }

  update(dt, t) {
    if (this.area !== 'town') return this.updateFestival(dt);
    const p = this.player;
    if (this.struggle) this.updateStruggle(dt);
    this.updateHints(dt);
    this.tanuki.update(dt, t, p);
    // The stolen bell jingles as the tanuki moves: louder when close, muffled behind buildings.
    if (this.quest.state === S.FIND_TANUKI && this.tanuki.root.visible) {
      const d = Math.hypot(this.tanuki.pos.x - p.pos.x, this.tanuki.pos.z - p.pos.z);
      this.jingleT -= dt;
      if (this.jingleT <= 0 && d < 20) {
        this.jingleT = 1.3 + Math.random() * 0.9;
        const muffled = this.tanuki.last && !this.tanuki.last.los ? 0.55 : 1;
        sfx.jingle(Math.pow(1 - d / 20, 1.5) * muffled);
      }
      this.noteT = (this.noteT || 0) - dt;
      if (this.noteT <= 0) {
        this.noteT = 0.25;
        const hint = this.struggle ? 'Hold on!' : this.tanuki.state === 'flee' ? 'It saw you — let it settle down' : d < 2.4 ? 'Right next to you — press E to grab it!' : d < 4 ? 'The jingling is right here — crouch (C) and creep closer' : d < 9 ? 'The jingle is close' : d < 20 ? 'A faint jingle somewhere nearby' : 'Search the town and listen';
        this.ui.questNote(`${hint}${p.crouch > 0.5 ? ' · crouching' : ''}`);
      }
    }
    for (const v of Object.values(this.villagers)) v.update(dt, t, p, this.mode, this.debug);
    // The organizer shows a marker when she is the next person to talk to.
    const st = this.quest.state;
    const asking = st === S.ASK_SHOPKEEPER && !this.lead;
    for (const [k, v] of Object.entries(this.villagers)) {
      v.marker.visible = !this.talking && (k === 'organizer' ? st === S.NOT_STARTED || st === S.RETURN_BELL : asking && k === 'shopkeeper');
    }
    // Small glints on clue spots that still need investigating.
    for (const [k, g] of Object.entries(this.spotGlints)) {
      const sp = this.spots[k];
      const on = sp.active() && Math.hypot(sp.pos.x - p.pos.x, sp.pos.z - p.pos.z) < 25;
      g.visible = on;
      if (on) {
        g.position.set(sp.pos.x, this.town.heightAt(sp.pos.x, sp.pos.z) + (k === 'den' ? 0.5 : 0.35) + Math.sin(t * 3 + sp.pos.x) * 0.05, sp.pos.z);
        g.material.opacity = 0.55 + Math.sin(t * 6 + sp.pos.z) * 0.3;
      }
    }
    this.quest.update(dt, t, p.pos);

    // Guidance: a gold marker above the next goal (visible through buildings), plus direction + distance.
    const tg = this.target();
    if (!this.beacon) {
      this.beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: beaconTexture(), depthTest: false, transparent: true }));
      this.beacon.renderOrder = 10;
      this.town.root.parent.add(this.beacon);
    }
    this.beacon.visible = !!tg && !this.talking && this.beaconFor;
    if (tg) {
      const d = Math.hypot(tg.x - p.pos.x, tg.z - p.pos.z);
      const s = THREE.MathUtils.clamp(d * 0.045, 0.3, 1.2);
      this.beacon.scale.set(s, s, 1);
      this.beacon.position.set(tg.x, this.town.heightAt(tg.x, tg.z) + 2.7 + Math.sin(t * 2.5) * 0.12, tg.z);
      this.beacon.material.opacity = d < 2.5 ? 0.35 : 1;
      // Route along walkable streets (not a straight line through buildings), refreshed 4x per second.
      this.routeT = (this.routeT || 0) - dt;
      if (this.routeT <= 0) {
        this.routeT = 0.25;
        const o = this.town.root.position;
        this.route = this.town.findPath([p.pos.x - o.x, p.pos.z - o.z], [tg.x - o.x, tg.z - o.z]).map(([x, z]) => [x + o.x, z + o.z]);
      }
      // Steer towards a point ~2.5 m ahead along the route; distance = remaining walking distance.
      let wx = tg.x;
      let wz = tg.z;
      let walk = 0;
      let px = p.pos.x;
      let pz = p.pos.z;
      let picked = false;
      for (const [x, z] of this.route || []) {
        walk += Math.hypot(x - px, z - pz);
        px = x;
        pz = z;
        if (!picked && walk >= 2.5) {
          wx = x;
          wz = z;
          picked = true;
        }
      }
      if (!this.route?.length) walk = d;
      const f = p.forward;
      const wd = Math.hypot(wx - p.pos.x, wz - p.pos.z) || 1;
      const dx = (wx - p.pos.x) / wd;
      const dz = (wz - p.pos.z) / wd;
      const ang = Math.atan2(f.x * dz - f.z * dx, f.x * dx + f.z * dz);
      this.dirT = (this.dirT || 0) - dt;
      if (this.dirT <= 0) {
        this.dirT = 0.1; // HUD text at 10 Hz is plenty and avoids per-frame DOM work
        this.ui.questDir(ang, d < 2.5 ? d : Math.max(d, walk));
      }
    } else if (this.quest.state !== S.FIND_TANUKI) {
      this.ui.questDir(null);
    }
  }

  setDebug(on) {
    this.debug = on;
  }

  // Aggregate perception statistics (radius-only vs FOV + line of sight).
  stats() {
    const out = { senses: 0, radiusHits: 0, fovLosHits: 0, falsePositivesAvoided: 0 };
    for (const v of Object.values(this.villagers)) for (const k in out) out[k] += v.stats[k];
    return out;
  }
}

let beaconTex = null;
function beaconTexture() {
  if (beaconTex) return beaconTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 54, 4, 64, 54, 60);
  grd.addColorStop(0, 'rgba(255,220,120,0.55)');
  grd.addColorStop(1, 'rgba(255,200,80,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#ffd24a';
  g.strokeStyle = '#4a2a08';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(34, 30);
  g.lineTo(94, 30);
  g.lineTo(64, 92);
  g.closePath();
  g.stroke();
  g.fill();
  beaconTex = new THREE.CanvasTexture(c);
  beaconTex.colorSpace = THREE.SRGBColorSpace;
  return beaconTex;
}
