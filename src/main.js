import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { World } from './world.js';
import { Player, EYE } from './player.js';
import { NavGrid } from './nav.js';
import { NPCSystem } from './npc.js';
import { Fireworks } from './fireworks.js';
import { Goldfish } from './games/goldfish.js';
import { Shateki } from './games/shateki.js';
import { Taiko } from './games/taiko.js';
import { Kimodameshi } from './games/kimodameshi.js';
import { TreasureHunt } from './town/hunt.js';
import { LanternFinale, EMBLEMS, emblemCount } from './finale.js';
import { SpiritRealm } from './realm.js';
import { loadSpiritAssets } from './spiritAssets.js';
import { S as QS } from './town/quest.js';
import { buildBooth } from './booth.js';
import { buildStallGoods } from './stallgoods.js';
import { createUI } from './ui.js';
import { G, TUNING } from './state.js';
import { initAudio, setAmbience, sfx, audioTime } from './audio.js';
import { music } from './music.js';
import { Tutorial, tutorialSeen } from './tutorial.js';
import { L, STALLS, stallFront, KIMO_PATH, WORLD_BOUNDS } from './layout.js';
import { damp, lerp, pick } from './util.js';

// ---------------------------------------------------------------- renderer
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
let quality = 'high';
// Render resolution adapts to frame rate (see frame()); start near native.
let maxRatio = Math.min(devicePixelRatio, 1.5);
// Never render below the screen's native resolution: that is what made the image look jagged and blurry.
const minRatio = () => Math.min(1, maxRatio);
let pixelRatio = maxRatio;
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

renderer.toneMapping = THREE.ACESFilmicToneMapping;
// Draw calls / triangles are accumulated over every pass of a frame and reset at the start of frame().
renderer.info.autoReset = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 5000);
scene.add(camera);

// 4x MSAA on the post-processing target gives smooth edges (the canvas' own antialias does not apply here).
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.4, 0.55, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const ui = createUI();
const world = new World(scene, renderer);
const fireworks = new Fireworks(scene, camera);

function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  fireworks.resize(innerHeight * renderer.getPixelRatio(), camera.fov);
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- audio (respects autoplay rules)
// Nothing can play before the first click / key press; the first one starts the sound engine and music.
// The soundtrack itself starts from its first note when the player presses Start Game (see begin()),
// and then plays continuously: area changes only cross-fade its volume, they never restart it.
function startAudio() {
  initAudio();
}
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, startAudio, { capture: true });
{
  // HUD music control: mute button + volume slider (remembered on this device).
  const box = document.getElementById('musicctl');
  const vol = document.getElementById('mus-vol');
  const pct = document.getElementById('mus-pct');
  const btn = document.getElementById('mus-btn');
  music.onChange((s) => {
    vol.value = Math.round(s.volume * 100);
    pct.textContent = s.muted ? 'off' : `${Math.round(s.volume * 100)}%`;
    btn.textContent = s.muted || s.volume === 0 ? '🔇' : '🎵';
    box.classList.toggle('muted', s.muted);
  });
  vol.addEventListener('input', () => music.setVolume(vol.value / 100));
  btn.addEventListener('click', () => music.toggleMute());
  for (const el of [vol, btn]) el.addEventListener('keydown', (e) => e.code !== 'Tab' && el.blur());
}

// ---------------------------------------------------------------- game context
let activeGame = null;
const ctx = { scene, camera, world, ui, fireworks, finish, markDone, canvas };
const games = {};

function markDone(id) {
  if (G.done[id]) return;
  G.done[id] = true;
  ui.objectives();
  ui.emblems(EMBLEMS);
  const em = EMBLEMS.find((e) => e.key === id);
  if (em) {
    const n = emblemCount();
    ui.toast(n < 5 ? `${em.icon} Emblem earned: ${em.name} (${n}/5)` : '🏮 All five emblems! Go to the riverfront deck south of the fireworks viewing area and begin the Lantern Festival.');
  }
}

function finish(id, success, html, opts = {}) {
  if (success) markDone(id);
  hunt?.onActivity(id); // festival activities can move the treasure hunt forward
  player.enabled = false;
  player.unlock();
  ui.panel(html, () => {
    if (activeGame && !opts.noCamera) exitGame();
    else player.enabled = true;
  });
}

// ---------------------------------------------------------------- camera tween between explore / minigame views
let tween = null;
function poseQuat(pos, look) {
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, look, new THREE.Vector3(0, 1, 0)));
}
function tweenCamera(toPos, toQuat, dur, done) {
  tween = { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), toPos, toQuat, t: 0, dur, done };
}

const PRICES = { goldfish: 300, shateki: 400, taiko: 0 };
// First-time introductions for the booth games (objective, controls, how to win, retry / exit).
const INTROS = {
  goldfish: () => ['金魚すくい · Goldfish Scooping', 'Scoop goldfish with a paper poi before the paper tears.',
    '<b>Mouse</b> aim · <b>hold</b> the left button to dip the poi · <b>release</b> under a fish to scoop it · <b>Space</b> or a tap makes ripples that herd the fish (but soak the paper).',
    'Catch at least <b>one</b> goldfish to earn the 🐟 emblem (plus yen for every fish).', `<b>Esc</b> leaves. Press <b>E</b> at the booth to try again (¥${PRICES.goldfish} a try).`],
  shateki: () => ['射的 · Shooting Gallery', 'Knock prizes off the shelf with cork shots.',
    '<b>Mouse</b> aim · <b>click</b> to fire. Corks drop with gravity, so aim a little high.',
    `Knock off at least <b>one</b> prize with your ${TUNING[G.difficulty].corks ?? ''} corks to earn the 🎯 emblem.`, `<b>Esc</b> leaves. Press <b>E</b> at the booth to try again (¥${PRICES.shateki} a try).`],
  taiko: () => ['太鼓 · Taiko Rhythm', 'Hit each drum note as it reaches the circle.',
    '<b>F / J</b> or <b>left click</b> = <span style="color:#ff6a5a">DON</span> (red, centre) · <b>D / K</b> or <b>right click</b> = <span style="color:#5ab8ff">KA</span> (blue, rim).',
    `Reach <b>${TUNING[G.difficulty].taikoPass ?? ''}%</b> accuracy to earn the 🥁 emblem (difficulty: ${TUNING[G.difficulty].label}${TUNING[G.difficulty].anyDrum ? ' — on Easy either drum counts' : ''}).`, '<b>Esc</b> leaves. Playing is free: press <b>E</b> on the stage to play again.'],
};
const introSeen = (id) => {
  try {
    return localStorage.getItem(`hm-intro-${id}`) === '1';
  } catch {
    return true;
  }
};
function gameIntro(id, go) {
  const [title, goal, controls, win, retry] = INTROS[id]();
  player.enabled = false;
  player.unlock();
  ui.complete(
    `<div class="dlg-role">First time here</div><h2 class="fin">${title}</h2>
     <ul class="intro"><li><b>Goal</b> ${goal}</li><li><b>Controls</b> ${controls}</li><li><b>To win</b> ${win}</li><li><b>Retry / exit</b> ${retry}</li></ul>`,
    [
      ['Play', () => {
        try {
          localStorage.setItem(`hm-intro-${id}`, '1');
        } catch {}
        go();
      }],
      ['Not now', () => (player.enabled = true)],
    ],
  );
}
function enterGame(id, skipIntro = false) {
  const game = games[id];
  if (!skipIntro && INTROS[id] && !introSeen(id)) return gameIntro(id, () => enterGame(id, true));
  if (PRICES[id] && G.coins < PRICES[id]) return ui.toast('Not enough yen!');
  G.coins -= PRICES[id] || 0;
  if (PRICES[id]) sfx.coin();
  activeGame = game;
  G.mode = id;
  player.enabled = false;
  player.unlock();
  ui.prompt(null);
  document.getElementById('hint').style.display = 'none';
  tweenCamera(game.cameraPose.pos, poseQuat(game.cameraPose.pos, game.cameraPose.look), 0.9, () => game.enter());
}

function exitGame() {
  if (!activeGame) return;
  activeGame.exit();
  activeGame = null;
  ui.gameHud(null);
  document.getElementById('hint').style.display = '';
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ'));
  tweenCamera(new THREE.Vector3(player.pos.x, EYE, player.pos.z), q, 0.8, () => {
    G.mode = 'explore';
    player.enabled = true;
  });
}

// ---------------------------------------------------------------- festival actions
const FORTUNES = [
  ['大吉', 'Great blessing', 'Everything you try tonight will go well.'],
  ['中吉', 'Middle blessing', 'Patience brings a pleasant surprise.'],
  ['小吉', 'Small blessing', 'A small kindness returns to you.'],
  ['吉', 'Blessing', 'Walk slowly and enjoy the lanterns.'],
  ['末吉', 'Future blessing', 'Your luck is still growing — keep going.'],
  ['凶', 'Bad luck', 'Tie this paper to the rack to leave the bad luck behind.'],
];

world.cb.pray = () => {
  // Carrying the recovered Kagura Bell: ringing it here opens the procession (quest finale).
  if (hunt?.ringAtShrine()) return;
  world.bell.amp = 0.55;
  sfx.suzu();
  setTimeout(() => sfx.clap(), 1300);
  G.player.shake = 0.3;
  ui.toast('🙏 You ring the bell, bow twice, clap twice and bow once more…');
  markDone('shrine');
};

world.cb.omikuji = () => {
  if (G.coins < 100) return ui.toast('Not enough yen!');
  G.coins -= 100;
  sfx.coin();
  const [jp, en, text] = pick(FORTUNES);
  world.tieFortune();
  player.enabled = false;
  player.unlock();
  ui.panel(`<h2>おみくじ Omikuji</h2><div class="fortune">${jp}</div><p style="text-align:center"><b>${en}</b><br>${text}</p><p class="muted">Your fortune has been tied to the rack.</p>`, () => (player.enabled = true));
};

function startFinale() {
  if (fireworks.show) {
    fireworks.launch();
    return;
  }
  if (world.tod < 0.85) {
    todTarget = 1;
    ui.toast('🌙 Night falls over the festival…');
  }
  ui.toast('🎆 The fireworks finale begins! Visitors head to the viewing area.');
  setTimeout(() => {
    fireworks.startShow(() => {
      markDone('fireworks');
      const act = emblemCount();
      const full = act === 5 && G.done.lanterns;
      player.enabled = false;
      player.unlock();
      ui.panel(`
        <h2>🎆 お疲れさまでした — ${full ? 'Festival complete' : 'Fireworks'}</h2>
        <p>Emblems: <b>${act} / 5</b> ${EMBLEMS.map((e) => (G.done[e.key] ? e.icon : '·')).join(' ')} · Foods tried: <b>${G.foods.size}</b> · Prizes: <b>${G.prizes.length}</b></p>
        ${full ? '<p>Your five lanterns drift on the water as the sky fills with fireworks. Thank you for spending the night at Hana Matsuri.</p>' : ''}
        <p class="muted">The finale mixed firework patterns unlocked by your activities. Complete more games and launch it again with <b>F</b> for new patterns.</p>`,
      () => (player.enabled = true));
    });
  }, world.tod < 0.85 ? 3500 : 400);
}
world.cb.fireworks = startFinale;

// Treasure-hunt finale: the bell rings at the shrine, night falls, the procession lanterns glow,
// visitors gather and the fireworks begin; the quest completion screen follows the show.
function questFinale(done) {
  world.bell.amp = 0.8;
  sfx.suzu();
  setTimeout(() => sfx.clap(), 1200);
  if (world.tod < 0.85) todTarget = 1;
  ui.toast('The Kagura Bell rings out. The night procession begins.');
  setTimeout(() => {
    fireworks.startShow(() => {
      markDone('fireworks');
      done();
    });
  }, world.tod < 0.85 ? 3500 : 800);
}

// ---------------------------------------------------------------- time of day
let autoTime = true;
let todTarget = null;
const todSlider = document.getElementById('tod');
const autoBtn = document.getElementById('btn-auto');
todSlider.addEventListener('input', () => {
  world.tod = todSlider.value / 1000;
  todTarget = null;
  setAuto(false);
});
function setAuto(v) {
  autoTime = v;
  autoBtn.textContent = v ? '⏵ Auto time: on' : '⏸ Auto time: off';
}
autoBtn.addEventListener('click', () => setAuto(!autoTime));
function cycleTime() {
  todTarget = world.tod < 0.55 ? 0.62 : world.tod < 0.95 ? 1 : 0;
  ui.toast(todTarget === 0.62 ? '🌇 Dusk…' : todTarget === 1 ? '🌙 Night…' : '☀️ Back to the afternoon');
}

// ---------------------------------------------------------------- debug / quality
let navDebug = null;
function toggleDebug() {
  G.debug = !G.debug;
  if (navDebug) navDebug.visible = G.debug;
  document.getElementById('btn-debug').classList.toggle('on', G.debug);
  ui.toast(G.debug ? '🧠 AI debug on: NPC behaviour-tree node, A* paths, nav grid (red = blocked)' : 'AI debug off');
}
function toggleQuality() {
  quality = quality === 'high' ? 'low' : 'high';
  const hi = quality === 'high';
  world.sun.castShadow = hi;
  bloom.enabled = hi;
  maxRatio = hi ? Math.min(devicePixelRatio, 1.5) : 0.85;
  pixelRatio = maxRatio;
  renderer.setPixelRatio(pixelRatio);
  resize();
  document.getElementById('btn-quality').textContent = hi ? 'High (G)' : 'Low (G)';
  const sq = document.getElementById('set-quality');
  if (sq) sq.textContent = hi ? 'High' : 'Low';
}
// Optional performance overlay: FPS, frame CPU time, draw calls and triangles from renderer.info.
let perfOn = false;
function togglePerf() {
  perfOn = !perfOn;
  document.getElementById('fps').style.display = perfOn ? 'block' : 'none';
  document.getElementById('btn-perf').classList.toggle('on', perfOn);
  const sp = document.getElementById('set-perf');
  if (sp) sp.textContent = perfOn ? 'On' : 'Off';
}
function toggleDev() {
  document.getElementById('dev').classList.toggle('open');
}
// Area culling (the Assignment 4 performance experiment): while the player is in the town, the festival
// (~200 m away and only partly hidden by fog) is not rendered and its NPC / minigame simulation is paused.
let areaCulling = true;
let festivalObjects = [];
function applyAreaVisibility() {
  const hide = areaCulling && hunt?.area === 'town';
  for (const o of festivalObjects) o.visible = hide ? false : o.userData.festivalVisible;
}
function toggleCulling() {
  areaCulling = !areaCulling;
  applyAreaVisibility();
  const b = document.getElementById('btn-cull');
  b.classList.toggle('on', areaCulling);
  b.textContent = `Area culling: ${areaCulling ? 'on' : 'off'}`;
}
function togglePerceptionDebug() {
  if (!hunt) return;
  hunt.setDebug(!hunt.debug);
  document.getElementById('btn-pdebug').classList.toggle('on', hunt.debug);
  ui.toast(hunt.debug ? '👁 Vision debug: cones = field of view, line = line of sight (red = blocked by a building)' : 'Vision debug off');
}
function togglePerceptionMode() {
  if (!hunt) return;
  hunt.mode = hunt.mode === 'fovlos' ? 'radius' : 'fovlos';
  document.getElementById('btn-pmode').textContent = hunt.mode === 'fovlos' ? 'Vision: FOV+LOS (O)' : 'Vision: radius only (O)';
  ui.toast(hunt.mode === 'fovlos' ? 'Villagers use distance + field of view + line of sight' : 'Comparison mode: villagers use a plain detection radius (they "see" through walls)');
}
document.getElementById('btn-debug').addEventListener('click', toggleDebug);
document.getElementById('btn-quality').addEventListener('click', toggleQuality);
document.getElementById('btn-fw').addEventListener('click', () => {
  startAudio();
  startFinale();
});
document.getElementById('btn-perf').addEventListener('click', togglePerf);
document.getElementById('btn-cull').addEventListener('click', toggleCulling);
document.getElementById('btn-pdebug').addEventListener('click', togglePerceptionDebug);
document.getElementById('btn-pmode').addEventListener('click', togglePerceptionMode);
document.getElementById('btn-tp').addEventListener('click', () => hunt?.area === 'festival' && hunt.enter());
document.getElementById('btn-tp2').addEventListener('click', () => hunt?.area === 'town' && hunt.exit());
document.getElementById('gear').addEventListener('click', toggleDev);
// Mini-game difficulty (Easy by default; remembered on this device).
try {
  const saved = localStorage.getItem('hm-difficulty');
  if (saved && TUNING[saved]) G.difficulty = saved;
} catch {}
function cycleDifficulty() {
  const order = ['easy', 'normal', 'hard'];
  G.difficulty = order[(order.indexOf(G.difficulty) + 1) % 3];
  try {
    localStorage.setItem('hm-difficulty', G.difficulty);
  } catch {}
  document.getElementById('btn-diff').textContent = `Mini-games: ${TUNING[G.difficulty].label}`;
  ui.toast(`Mini-game difficulty: ${TUNING[G.difficulty].label}`);
}
document.getElementById('btn-diff').addEventListener('click', cycleDifficulty);
document.getElementById('btn-diff').textContent = `Mini-games: ${TUNING[G.difficulty].label}`;
document.getElementById('btn-emblems').addEventListener('click', () => {
  for (const e of EMBLEMS) markDone(e.key);
});
document.getElementById('btn-tp3').addEventListener('click', () => {
  const go = () => player.place(new THREE.Vector3(L.viewing.x, 0, L.viewing.z + 0.9), Math.PI);
  if (hunt?.area === 'town') {
    hunt.exit();
    setTimeout(go, 500);
  } else go();
});
document.getElementById('journal-toggle').addEventListener('click', () => ui.toggleJournal());

// ---------------------------------------------------------------- input
const player = new Player(camera, canvas, world.colliders);
G.player = player;
player.canCrouch = true;
player.onStep = (v) => G.mode === 'explore' && sfx.step(v);
player.place(L.start, -Math.PI / 2);

let nearest = null;
addEventListener('keydown', (e) => {
  if (started && e.code === 'KeyM' && !e.repeat) {
    music.toggleMute();
    ui.toast(music.muted ? '🔇 Music off (M)' : `🎵 Music on · ${Math.round(music.volume * 100)}%`);
  }
  if (!started || ui.panelOpen) return;
  if (activeGame) {
    if (e.code === 'Escape') exitGame();
    else activeGame.keyDown?.(e);
    return;
  }
  if (G.mode !== 'explore') return;
  switch (e.code) {
    case 'KeyE':
      nearest?.action();
      break;
    case 'KeyT':
      cycleTime();
      break;
    case 'KeyF':
      if (!G.tutorial) startFinale();
      break;
    case 'KeyN':
      toggleDebug();
      break;
    case 'KeyG':
      toggleQuality();
      break;
    case 'KeyH':
      player.unlock();
      player.enabled = false;
      ui.complete(`<h2>How to play</h2>${document.getElementById('howto').innerHTML}`, [
        ['Close', () => (player.enabled = true)],
        ['Replay tutorial', () => replayTutorial()],
      ]);
      break;
    case 'KeyJ':
      ui.toggleJournal();
      break;
    case 'KeyL':
    case 'KeyQ':
    case 'KeyR':
    case 'KeyX':
      kimo?.courage?.key(e.code); // Test of Courage tools: hand lantern, throw a pebble
      break;
    case 'Backquote':
      toggleDev();
      break;
    case 'KeyY':
      togglePerf();
      break;
    case 'KeyP':
      togglePerceptionDebug();
      break;
    case 'KeyO':
      togglePerceptionMode();
      break;
  }
});
const ndc = new THREE.Vector2();
canvas.addEventListener('pointermove', (e) => {
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  if (activeGame && !tween) activeGame.pointerMove?.(ndc);
});
canvas.addEventListener('pointerdown', (e) => {
  if (activeGame && !tween) activeGame.pointerDown?.(e);
});
addEventListener('pointerup', (e) => {
  if (activeGame) activeGame.pointerUp?.(e);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------- minimap
const mm = document.getElementById('minimap').getContext('2d');
const MM = { minX: -13, maxX: 58, minZ: -56, maxZ: 15 };
const mmX = (x) => ((x - MM.minX) / (MM.maxX - MM.minX)) * 388;
const mmY = (z) => ((z - MM.minZ) / (MM.maxZ - MM.minZ)) * 388;
function drawTownMinimap() {
  const T = hunt.town;
  const B = T.bounds;
  const sx = 388 / (B.maxX - B.minX);
  const sz = 388 / (B.maxZ - B.minZ);
  const tx = (x) => (x - B.minX) * sx;
  const tz = (z) => (z - B.minZ) * sz;
  mm.fillStyle = '#1c2a1c';
  mm.fillRect(0, 0, 388, 388);
  mm.imageSmoothingEnabled = false;
  mm.drawImage(T.minimap, 0, 0, 388, 388);
  mm.font = '20px sans-serif';
  mm.textAlign = 'center';
  mm.textBaseline = 'middle';
  const gate = T.toWorld(0.5, 16.3);
  mm.fillText('⛩️', tx(gate.x), tz(gate.z));
  for (const v of Object.values(hunt.villagers)) {
    mm.fillStyle = v.marker.visible ? '#ffd24a' : '#ffe9c0';
    mm.beginPath();
    mm.arc(tx(v.pos.x), tz(v.pos.z), v.marker.visible ? 7 : 5, 0, 7);
    mm.fill();
  }
  const tg = hunt.target();
  // Walking route to the goal (dotted gold line).
  if (tg && hunt.route?.length) {
    mm.strokeStyle = 'rgba(255,210,74,0.9)';
    mm.lineWidth = 4;
    mm.setLineDash([6, 6]);
    mm.beginPath();
    mm.moveTo(tx(player.pos.x), tz(player.pos.z));
    for (const [x, z] of hunt.route) mm.lineTo(tx(x), tz(z));
    mm.stroke();
    mm.setLineDash([]);
  }
  if (tg) {
    mm.fillStyle = '#ffd24a';
    mm.strokeStyle = '#4a2a08';
    mm.lineWidth = 3;
    mm.beginPath();
    mm.moveTo(tx(tg.x) - 11, tz(tg.z) - 14);
    mm.lineTo(tx(tg.x) + 11, tz(tg.z) - 14);
    mm.lineTo(tx(tg.x), tz(tg.z) + 6);
    mm.closePath();
    mm.stroke();
    mm.fill();
  }
  drawPlayerArrow(tx(player.pos.x), tz(player.pos.z));
}

function drawPlayerArrow(px, py) {
  mm.save();
  mm.translate(px, py);
  mm.rotate(-player.yaw);
  mm.fillStyle = '#ff5a3a';
  mm.beginPath();
  mm.moveTo(0, -13);
  mm.lineTo(8, 9);
  mm.lineTo(-8, 9);
  mm.closePath();
  mm.fill();
  mm.restore();
}

// Test of Courage: a zoomed forest map — forest area, the trail, the player, and the current objective(s).
let forestBox = null;
function drawForestMinimap(C) {
  if (!forestBox) {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (const p of KIMO_PATH) {
      a = Math.min(a, p.x); b = Math.max(b, p.x); c = Math.min(c, p.z); d = Math.max(d, p.z);
    }
    const cx = (a + b) / 2, cz = (c + d) / 2, half = Math.max(b - a, d - c) / 2 + 7;
    forestBox = { minX: cx - half, minZ: cz - half, s: 388 / (half * 2) };
  }
  const B = forestBox;
  const fx = (x) => (x - B.minX) * B.s;
  const fz = (z) => (z - B.minZ) * B.s;
  mm.fillStyle = '#0d140f';
  mm.fillRect(0, 0, 388, 388);
  // Walkable forest (the challenge's flood-filled grid), rasterised once into an offscreen canvas.
  if (C.grid && C.reach && !B.img) {
    const g = C.grid, cell = 0.5;
    B.img = document.createElement('canvas');
    B.img.width = B.img.height = 388;
    const o = B.img.getContext('2d');
    o.fillStyle = '#1d2d1d';
    const cs = cell * B.s + 0.6;
    for (let i = 0; i < g.w * g.h; i++) {
      if (!C.reach[i] || !g.free[i]) continue;
      o.fillRect(fx(g.minX + (i % g.w) * cell), fz(g.minZ + Math.floor(i / g.w) * cell), cs, cs);
    }
  }
  if (B.img) mm.drawImage(B.img, 0, 0);
  mm.strokeStyle = '#8a7656';
  mm.lineWidth = 6;
  mm.beginPath();
  KIMO_PATH.forEach((p, i) => (i ? mm.lineTo(fx(p.x), fz(p.z)) : mm.moveTo(fx(p.x), fz(p.z))));
  mm.stroke();
  // Red dotted route from the player to the current objective along walkable ground (around trees).
  if (C.route?.length) {
    mm.strokeStyle = 'rgba(255,74,58,0.95)';
    mm.lineWidth = 4;
    mm.setLineDash([6, 6]);
    mm.beginPath();
    mm.moveTo(fx(player.pos.x), fz(player.pos.z));
    for (const q of C.route) mm.lineTo(fx(q.x), fz(q.z));
    mm.stroke();
    mm.setLineDash([]);
  }
  mm.font = '24px sans-serif';
  mm.textAlign = 'center';
  mm.textBaseline = 'middle';
  for (const m of C.mapMarkers?.() || []) {
    mm.globalAlpha = m.alpha ?? 1;
    if (m.ring) {
      mm.strokeStyle = 'rgba(255,214,90,0.9)';
      mm.lineWidth = 3;
      mm.beginPath();
      mm.arc(fx(m.p.x), fz(m.p.z), 15 + Math.sin(performance.now() / 250) * 3, 0, 7);
      mm.stroke();
    }
    mm.fillText(m.icon, fx(m.p.x), fz(m.p.z));
  }
  mm.globalAlpha = 1;
  drawPlayerArrow(fx(player.pos.x), fz(player.pos.z));
}

function drawMinimap(npcs) {
  const C = kimo?.courage;
  const nm = document.getElementById('mapname');
  if (C?.running) {
    if (nm.textContent !== 'Haunted forest') nm.textContent = 'Haunted forest';
    return drawForestMinimap(C);
  }
  if (nm.textContent === 'Haunted forest') nm.textContent = hunt?.area === 'town' ? 'Old Town' : 'Festival street';
  if (hunt?.area === 'town') return drawTownMinimap();
  mm.fillStyle = '#1c2a1c';
  mm.fillRect(0, 0, 388, 388);
  mm.fillStyle = '#26361f';
  mm.fillRect(mmX(17), mmY(-56), mmX(58) - mmX(17), mmY(-11) - mmY(-56));
  mm.fillStyle = '#6a5a48';
  mm.fillRect(mmX(-11), mmY(-2.4), mmX(10) - mmX(-11), mmY(2) - mmY(-2.4));
  mm.fillRect(mmX(10), mmY(-1.6), mmX(45) - mmX(10), mmY(1.6) - mmY(-1.6));
  mm.fillStyle = '#8a6a4a';
  mm.fillRect(mmX(-7), mmY(-3.8), mmX(9.5) - mmX(-7), mmY(-2.5) - mmY(-3.8));
  mm.fillRect(mmX(-7), mmY(2.05), mmX(9.5) - mmX(-7), mmY(3.55) - mmY(2.05));
  mm.strokeStyle = '#7a6448';
  mm.lineWidth = 7;
  mm.beginPath();
  KIMO_PATH.forEach((p, i) => (i ? mm.lineTo(mmX(p.x), mmY(p.z)) : mm.moveTo(mmX(p.x), mmY(p.z))));
  mm.stroke();
  mm.fillStyle = '#9a8f80';
  mm.fillRect(mmX(44.4), mmY(-4.5), mmX(53.5) - mmX(44.4), mmY(4.5) - mmY(-4.5));
  mm.font = '22px sans-serif';
  mm.textAlign = 'center';
  mm.textBaseline = 'middle';
  const icons = [
    [L.goldfish, '🐟', G.done.goldfish], [L.shateki, '🎯', G.done.shateki], [L.taiko, '🥁', G.done.taiko],
    [L.kimoEntrance, '👻', G.done.kimodameshi], [L.torii, '⛩️', false], [L.offering, '🙏', G.done.shrine],
    [L.viewing, '🎆', G.done.fireworks], [L.omikuji, '📜', false], [new THREE.Vector3(0, 0, 0), '🏮', G.done.explore],
    [new THREE.Vector3(13.4, 0, 4.7), '🔔', G.done.treasure],
    [new THREE.Vector3(31, 0, 19.5), '🏮', G.done.lanterns],
  ];
  for (const [p, ic, done] of icons) {
    mm.globalAlpha = done ? 0.45 : 1;
    mm.fillText(ic, mmX(p.x), mmY(p.z));
  }
  // Spirit Realm chapter: highlight where to go (entrance, lanterns, the bound spirit, the way out).
  const rm = realm?.active ? realm.mapMarkers(player.pos) : hunt?.quest?.state === QS.SPIRIT_REALM && hunt.area === 'festival' ? [{ p: L.kimoEntrance, icon: '✨', ring: true }] : [];
  for (const m of rm) {
    mm.globalAlpha = m.alpha ?? 1;
    if (m.ring) {
      mm.strokeStyle = 'rgba(255,214,90,0.95)';
      mm.lineWidth = 3;
      mm.beginPath();
      mm.arc(mmX(m.p.x), mmY(m.p.z), 13 + Math.sin(performance.now() / 250) * 3, 0, 7);
      mm.stroke();
    }
    mm.fillText(m.icon, mmX(m.p.x), mmY(m.p.z));
  }
  mm.globalAlpha = 1;
  mm.fillStyle = '#ffe9c0';
  for (const a of npcs.agents) {
    mm.beginPath();
    mm.arc(mmX(a.pos.x), mmY(a.pos.z), 4, 0, 7);
    mm.fill();
  }
  drawPlayerArrow(mmX(player.pos.x), mmY(player.pos.z));
}

// ---------------------------------------------------------------- boot
let started = false;
const standees = []; // static kimono models standing in the festival
let npcs = null;
let kimo = null;
let hunt = null;
let finale = null;
let realm = null;
let tutorial = null;
let forceTutorial = false; // Settings -> "Replay tutorial" before starting

// Replay from Help: back to the street entrance (leaving the Old Town if needed), then the tutorial.
function replayTutorial() {
  if (activeGame || kimo?.courage?.running || realm?.active || finale?.state === 'intro' || finale?.state === 'show') {
    player.enabled = true;
    return ui.toast('Finish the current activity first, then replay the tutorial from Help (H).');
  }
  const go = () => ui.fade(() => tutorial.start({ first: false }));
  if (hunt?.area === 'town') {
    hunt.exit();
    setTimeout(go, 650);
  } else go();
}

async function boot() {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (url, loaded, total) => ui.progress(loaded / total, `Loading ${url.split('/').pop()} (${loaded}/${total})`);
  try {
    await world.loadModel(manager);
  } catch (err) {
    console.error(err);
    ui.progress(1, '⚠️ Could not load the festival street model — continuing with the procedural world.');
  }
  ui.progress(1, 'Building games, navigation grid and NPCs…');
  const goods = buildStallGoods(world);
  console.info(`Stall goods: ${goods.items} items on ${goods.spots} counters`);
  await new Promise((r) => setTimeout(r, 30));

  games.goldfish = new Goldfish(ctx);
  games.shateki = new Shateki(ctx);
  games.taiko = new Taiko(ctx);
  ui.progress(1, 'Summoning the spirits…');
  ctx.spirits = await loadSpiritAssets();
  kimo = new Kimodameshi(ctx);
  buildBooth(world, { pos: L.ringtoss, flip: true, sign: '輪投げ', signBg: '#2e6b3a', awning: ['#3a9a4a', '#ffffff'], counter: true });

  for (const g of [games.goldfish, games.shateki, games.taiko]) {
    world.addInteractable({ ...g.interact, action: () => enterGame(g.interact.id) });
  }
  world.addInteractable({ ...kimo.interact, enabled: () => !kimo.active && !realm?.active && hunt?.quest?.state !== QS.SPIRIT_REALM, action: () => kimo.start() });
  // Spirit Realm chapter: the same haunted path, with a guardian encounter in the clearing.
  realm = new SpiritRealm({
    world, ui, kimo,
    onDone: () => {
      if (hunt?.quest.advance(QS.SPIRIT_REALM, QS.RETURN_SPIRIT)) ui.toast('Journal updated: The guardian — carry the spirit back to the shrine');
    },
  });
  // Clear prompt at the haunted path while the spirit waits (walking onto the path still starts it too).
  world.addInteractable({
    id: 'realm-enter', pos: L.kimoEntrance.clone(), radius: 2.6, priority: true,
    label: 'Enter the spirit realm — free the trapped spirit with the Kagura Bell',
    enabled: () => hunt?.quest?.state === QS.SPIRIT_REALM && !realm.active && !kimo.active && hunt.area === 'festival',
    action: () => realm.start(),
  });

  // Everything that blocks movement is registered: rasterise the nav grid.
  // Two kimono-clad festival-goers standing by the torii and at the fireworks viewing spot (static models;
  // solid, so visitors path around them and the player cannot walk through them).
  for (const [key, x, z, face] of [['floralGeisha', 35.8, 3.2, Math.PI], ['kimonoWoman', 33.4, 6.4, Math.PI * 0.75]]) {
    const m = ctx.spirits?.[key];
    if (!m) continue;
    const root = new THREE.Group();
    const body = m.scene.clone(true);
    root.add(body);
    root.position.set(x, 0, z);
    root.rotation.y = face;
    world.scene.add(root);
    world.colliders.addCircle(x, z, 0.35, 'standee');
    standees.push({ root, body, face, heading: face, phase: Math.random() * 6 });
  }
  const nav = new NavGrid(world.colliders, { minX: WORLD_BOUNDS.minX, maxX: 52, minZ: -14, maxZ: WORLD_BOUNDS.maxZ, cell: 0.5, agentRadius: 0.4 });
  navDebug = nav.debugMesh();
  navDebug.visible = false;
  scene.add(navDebug);
  npcs = new NPCSystem(scene, world, nav);

  for (const s of STALLS) {
    world.addInteractable({
      id: `food-${s.name}`,
      pos: stallFront(s),
      radius: 1.6,
      label: `Buy ${s.name} ${s.jp} (¥${s.price})`,
      action: () => {
        if (G.coins < s.price) return ui.toast('Not enough yen!');
        G.coins -= s.price;
        G.foods.add(s.name);
        sfx.coin();
        npcs.ownerOf(s)?.thank();
        ui.toast(`${s.emoji} いただきます! You enjoy some ${s.name}.`);
      },
    });
  }

  // Everything in the scene so far belongs to the festival area (lights, sky, stars and moon stay on).
  const keep = new Set([camera, world.sky, world.stars, world.moon, world.sun, world.sun.target, world.hemi]);
  festivalObjects = scene.children.filter((o) => !keep.has(o) && !o.isLight);
  for (const o of festivalObjects) o.userData.festivalVisible = o.visible;

  ui.progress(1, 'Loading the Old Town…');
  hunt = new TreasureHunt({
    world, player, ui,
    onComplete: () => markDone('treasure'),
    onFinale: (done) => questFinale(done),
    onArea: (area) => {
      applyAreaVisibility();
      document.getElementById('mapname').textContent = area === 'town' ? 'Old Town' : 'Festival street';
    },
  });
  try {
    await hunt.load();
  } catch (err) {
    console.error(err);
    hunt = null;
    ui.progress(1, '⚠️ Could not load the Old Town model — the treasure hunt is unavailable.');
  }

  finale = new LanternFinale({
    world, ui, player, fireworks, spirits: ctx.spirits,
    onNight: () => {
      if (world.tod < 0.95) todTarget = 1;
    },
    onDone: () => markDone('fireworks'),
  });
  tutorial = new Tutorial({ world, player, ui, camera, spirits: ctx.spirits, canvas });
  ui.objectives();
  ui.emblems(EMBLEMS);
  // Handle for debugging / automated screenshots from the console.
  window.__hana = { THREE, world, player, G, camera, games, kimo, npcs, fireworks, enterGame, exitGame, startFinale, setAuto, hunt, finale, realm, markDone, renderer, music, get tutorial() { return tutorial; }, replayTutorial, ui, measure, audioTime, toggleCulling, get areaCulling() { return areaCulling; } };
  // Warm up shaders so the first frame after entering doesn't hitch.
  renderer.compile(scene, camera);
  // Tree models stream in after start-up; compile their shaders before they first appear.
  Promise.allSettled([world.forestReady, games.goldfish.ready]).then(() => renderer.compileAsync?.(scene, camera));
  ui.progress(1, 'Ready');
  setTimeout(() => (document.getElementById('progress').style.visibility = 'hidden'), 600);
  const begin = (toTown) => {
    startAudio();
    music.start(); // 0:00 of the soundtrack
    const start = document.getElementById('start');
    start.classList.add('fading');
    setTimeout(() => start.classList.add('hidden'), 600);
    document.body.classList.remove('menu');
    started = true;
    player.place(L.start, -Math.PI / 2);
    player.pitch = -0.05;
    player.enabled = true;
    try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch {}
    const story = () => {
      if (!hunt) return (player.enabled = true);
      // Story opening, told in the dialogue box over the festival street.
      player.enabled = false;
      ui.dialogue([
        { name: 'Hana Matsuri', role: 'The Lost Festival Spirit', text: 'Every summer, the lanterns of Hana Matsuri are lit by the spirit that lives in the shrine’s <b>Kagura Bell</b>.' },
        { name: 'Hana Matsuri', role: 'The Lost Festival Spirit', text: 'Tonight the bell has vanished from its cart in the Old Town — and as the sun sets, the lights are already beginning to dim.' },
        { name: 'Hana Matsuri', role: 'The Lost Festival Spirit', text: 'Enjoy the stalls and games, but find <b>Hanae</b>, the festival organizer, in the Old Town. The small torii on the game plaza leads there.' },
      ], () => (player.enabled = true));
    };
    if (toTown && hunt) hunt.enter();
    // First visit (or replay requested in Settings): welcome card with Start / Skip Tutorial.
    else if (!tutorialSeen() || forceTutorial) {
      forceTutorial = false;
      tutorial.welcome({ onSkip: story });
    } else story();
  };
  const btn = document.getElementById('enter');
  btn.disabled = false;
  btn.addEventListener('click', () => begin(false));
  const btnTown = document.getElementById('enter-town');
  btnTown.disabled = !hunt;
  btnTown.addEventListener('click', () => begin(true));
}

// ---------------------------------------------------------------- opening menu pages
{
  const page = document.getElementById('menu-page');
  let open = null;
  const show = (id) => {
    if (open === id) {
      page.classList.remove('open');
      open = null;
      return;
    }
    open = id;
    page.innerHTML = document.getElementById(id).innerHTML;
    page.classList.add('open');
    if (id === 'settings') {
      const sync = () => {
        page.querySelector('#set-quality').textContent = quality === 'high' ? 'High' : 'Low';
        page.querySelector('#set-perf').textContent = perfOn ? 'On' : 'Off';
        page.querySelector('#set-auto').textContent = autoTime ? 'On' : 'Off';
        page.querySelector('#set-diff').textContent = TUNING[G.difficulty].label;
        page.querySelector('#set-music').value = Math.round(music.volume * 100);
        page.querySelector('#set-music-pct').textContent = music.muted ? 'muted' : `${Math.round(music.volume * 100)}%`;
        page.querySelector('#set-tut').textContent = forceTutorial ? 'Will play on start ✓' : 'Replay on start';
      };
      page.querySelector('#set-music').oninput = (e) => (music.setVolume(e.target.value / 100), sync());
      page.querySelector('#set-tut').onclick = () => ((forceTutorial = !forceTutorial), sync());
      page.querySelector('#set-diff').onclick = () => (cycleDifficulty(), sync());
      page.querySelector('#set-quality').onclick = () => (toggleQuality(), sync());
      page.querySelector('#set-perf').onclick = () => (togglePerf(), sync());
      page.querySelector('#set-auto').onclick = () => (setAuto(!autoTime), sync());
      sync();
    }
  };
  document.getElementById('btn-howto').addEventListener('click', () => show('howto'));
  document.getElementById('btn-settings').addEventListener('click', () => show('settings'));
}

// ---------------------------------------------------------------- measurement (performance experiment)
// Averages renderer statistics and frame timings over a window of frames: used to compare area culling
// on / off in the same position and view. Frame CPU time = JS update + render submission (not GPU time).
let sampler = null;
function measure(seconds = 4) {
  return new Promise((resolve) => {
    sampler = { until: performance.now() + seconds * 1000, n: 0, calls: 0, tris: 0, cpu: 0, dt: 0, resolve };
  });
}

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock();
let elapsed = 0;
let ambT = 0;
let fpsAcc = 0;
let fpsN = 0;
let mmT = 0;
let perfT = 0;
let perfN = 0;

let cpuMs = 0;
let realmNoteT = 0;
let realmObjective = null; // the chapter's objective replaces the quest line only while it runs
let lastFinaleState = 'idle';
let inForest = false;
let finaleScreen = false; // the "Festival Restored" screen of the show that just ended
function frame() {
  requestAnimationFrame(frame);
  const t0 = performance.now();
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.05);
  elapsed += dt;
  renderer.info.reset();

  // Time of day
  if (todTarget !== null) {
    world.tod = damp(world.tod, todTarget, 1.4, dt);
    if (Math.abs(world.tod - todTarget) < 0.003) {
      world.tod = todTarget;
      todTarget = null;
    }
  } else if (autoTime && started && !G.tutorial) {
    world.tod = Math.min(1, world.tod + dt / 480); // golden hour -> night over ~4 minutes
  }
  todSlider.value = Math.round(world.tod * 1000);

  // Opening menu: the festival is the backdrop, with a slow look along the street.
  if (!started) {
    player.yaw = -Math.PI / 2 + Math.sin(elapsed * 0.08) * 0.35;
    player.pitch = 0.04 + Math.sin(elapsed * 0.05) * 0.03;
  }
  player.update(dt);
  world.update(dt, player.pos);

  const festivalPaused = areaCulling && hunt?.area === 'town';
  if (npcs && !festivalPaused) {
    npcs.update(dt, elapsed);
    for (const g of Object.values(games)) g.update(dt, elapsed);
    kimo.update(dt, elapsed);
  }
  hunt?.update(dt, elapsed);
  // Spirit Realm: starts when the player steps onto the haunted path during that quest step.
  if (realm && hunt?.quest) {
    const st = hunt.quest.state;
    if (st === QS.SPIRIT_REALM && !realm.active && !kimo.active && hunt.area === 'festival' && Math.hypot(player.pos.x - L.kimoEntrance.x, player.pos.z - L.kimoEntrance.z) < 2.5) realm.start();
    realm.update(dt, elapsed);
    hunt.festivalGoal = realm.active ? realm.goal(player.pos) : null;
    // The chapter's live objective (lantern count and time, ritual progress, how to leave) in the quest panel.
    realmNoteT -= dt;
    if (realmNoteT <= 0) {
      realmNoteT = 0.25;
      const obj = realm.active ? realm.objective() : null;
      if (obj !== realmObjective) {
        realmObjective = obj;
        hunt.quest.override = obj;
        hunt.refreshHud();
      }
    }
    // The lights fade while the festival spirit is lost; they return when it is restored.
    const target = st >= QS.COMPLETE ? 1 : st >= QS.RING_BELL ? 0.5 + Math.sin(elapsed * 7) * 0.04 * Math.random() : 1 - 0.3 * Math.max(0, world.tod - 0.7) / 0.3;
    world.lightLevel = damp(world.lightLevel, target, 1.5, dt);
  }
  if (!festivalPaused) finale?.update(dt, elapsed);
  fireworks.update(dt);
  tutorial?.update(dt, elapsed);
  // Music: area mood (cross-faded) and ducking under dialogue, panels and mini-games.
  if (music.running) {
    let mood = !started ? 'menu' : 'festival';
    // Haunted forest: from the moment a Test of Courage (or Spirit Realm) run starts until the player is back
    // in control outside it — so the result / "Leave the forest?" screens keep the forest music too.
    if (kimo?.courage?.running || realm?.active) inForest = true;
    else if (player.enabled) inForest = false;
    // Winning celebration: only while the Lantern Festival show runs (intro cinematic + show) and its
    // "Festival Restored" screen is open — never in ordinary play, even with five emblems.
    if (finale?.state === 'done' && lastFinaleState === 'show') finaleScreen = true; // the show just ended
    if (finaleScreen && (finale?.state !== 'done' || document.getElementById('panel').classList.contains('hidden'))) finaleScreen = false;
    const finaleOn = finale?.state === 'intro' || finale?.state === 'show' || finaleScreen;
    if (inForest) mood = 'haunted';
    else if (finaleOn) mood = 'finale';
    else if (hunt?.area === 'town') mood = 'town';
    // Each new Lantern Festival (including replays) starts the finale track from 0:00.
    if (finale?.state === 'intro' && lastFinaleState !== 'intro') music.cue('finale');
    lastFinaleState = finale?.state;
    let duck = 1;
    // The procedural score sits out the taiko rhythm game; the recorded festival track keeps playing (softer).
    if (activeGame === games.taiko) duck = music.mode === 'files' ? 0.4 : 0;
    else if (activeGame || hunt?.struggle) duck = 0.4;
    else if (started && ui.panelOpen) duck = 0.55;
    music.set(mood, duck);
  }

  // Camera: tween, minigame pose, or first-person
  if (tween) {
    tween.t += dt / tween.dur;
    const k = Math.min(1, tween.t);
    const e = k * k * (3 - 2 * k);
    camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
    camera.quaternion.slerpQuaternions(tween.fromQuat, tween.toQuat, e);
    if (k >= 1) {
      const done = tween.done;
      tween = null;
      done?.();
    }
  } else if (finale?.cam) {
    finale.applyCamera(camera); // Lantern Festival cinematic
  } else if (!activeGame) {
    player.applyCamera();
  }

  // Interaction prompt
  if (started && G.mode === 'explore' && !ui.panelOpen) {
    nearest = null;
    let best = 1e9;
    for (const it of world.interactables) {
      if (G.tutorial && !it.tutorial) continue; // only the tutorial's own interactions during the tutorial
      if (!it.enabled()) continue;
      const d = Math.hypot(it.pos.x - player.pos.x, it.pos.z - player.pos.z);
      const score = it.priority ? d * 0.4 : d; // quest clues win over a bystander standing next to them
      if (d < it.radius && score < best) {
        best = score;
        nearest = it;
      }
    }
    ui.prompt(typeof nearest?.label === 'function' ? nearest.label() : nearest?.label);
  } else {
    nearest = null;
    ui.prompt(null);
  }

  if (!G.done.explore && !G.tutorial && player.pos.x > 11) {
    markDone('explore');
    ui.toast('🏮 You reached the game plaza! Booths ahead, shrine to the east.');
  }

  // The town is an open plain facing the low evening sun: tone down the sun halo, bloom and exposure there.
  const inTown = hunt?.area === 'town';
  const skyU = world.sky.material.uniforms;
  skyU.mieCoefficient.value = inTown ? 0.0015 : 0.005;
  skyU.mieDirectionalG.value = inTown ? 0.9 : 0.8;
  if (inTown) renderer.toneMappingExposure *= 0.82;
  bloom.strength = lerp(0.15, 0.38, world.glow) * (inTown ? 0.45 : 1);
  ambT -= dt;
  if (ambT <= 0) {
    ambT = 0.5;
    const streetness = hunt?.area === 'town' ? 0.25 : player.pos.x < 36 ? 1 - world.forest : 0;
    setAmbience({ day: 1 - world.glow, night: world.night, crowd: streetness * (G.fireworksActive ? 1.4 : 1) });
    ui.clock(world.clockLabel());
  }
  mmT -= dt;
  if (npcs && mmT <= 0) {
    mmT = 0.1;
    drawMinimap(npcs);
  }
  // Standing festival-goers: breathe, sway, and turn to look at the player when they come close.
  for (const s of standees) {
    const dx = player.pos.x - s.root.position.x, dz = player.pos.z - s.root.position.z;
    const want = dx * dx + dz * dz < 16 ? Math.atan2(dx, dz) : s.face;
    s.heading += Math.atan2(Math.sin(want - s.heading), Math.cos(want - s.heading)) * (1 - Math.exp(-2.5 * dt));
    s.root.rotation.y = s.heading;
    s.body.rotation.z = Math.sin(elapsed * 0.5 + s.phase) * 0.012;
    s.body.scale.y = 1 + Math.sin(elapsed * 1.7 + s.phase) * 0.004;
  }

  // Adaptive resolution: drop render scale when the frame rate sags, restore it when smooth.
  perfT += dt;
  perfN++;
  if (perfT > 1.5) {
    const fps = perfN / perfT;
    perfT = 0;
    perfN = 0;
    let next = pixelRatio;
    if (fps < 45 && pixelRatio > minRatio()) next = Math.max(minRatio(), pixelRatio - 0.15);
    else if (fps > 57 && pixelRatio < maxRatio) next = Math.min(maxRatio, pixelRatio + 0.1);
    if (next !== pixelRatio) {
      pixelRatio = next;
      renderer.setPixelRatio(pixelRatio);
      resize();
    }
  }

  composer.render();
  cpuMs = performance.now() - t0;

  const info = renderer.info.render;
  if (sampler) {
    sampler.n++;
    sampler.calls += info.calls;
    sampler.tris += info.triangles;
    sampler.cpu += cpuMs;
    sampler.dt += rawDt;
    if (performance.now() > sampler.until) {
      const s = sampler;
      sampler = null;
      s.resolve({ frames: s.n, fps: +(s.n / s.dt).toFixed(1), frameMs: +((s.dt / s.n) * 1000).toFixed(2), cpuMs: +(s.cpu / s.n).toFixed(2), drawCalls: Math.round(s.calls / s.n), triangles: Math.round(s.tris / s.n), area: hunt?.area, areaCulling, pixelRatio });
    }
  }
  if (perfOn) {
    fpsAcc += rawDt;
    fpsN++;
    if (fpsAcc > 0.5) {
      const mem = renderer.info.memory;
      const area = hunt?.area === 'town' ? `town · culling ${areaCulling ? 'on' : 'off'}` : 'festival';
      document.getElementById('fps').textContent =
        `${Math.round(fpsN / fpsAcc)} fps · ${((fpsAcc / fpsN) * 1000).toFixed(1)} ms/frame\n` +
        `CPU ${cpuMs.toFixed(1)} ms · ${pixelRatio.toFixed(2)}x res\n` +
        `draw calls ${info.calls} · tris ${info.triangles.toLocaleString()}\n` +
        `geometries ${mem.geometries} · textures ${mem.textures}\n${area}`;
      fpsAcc = 0;
      fpsN = 0;
    }
  }
  if (hunt && document.getElementById('dev').classList.contains('open')) {
    const st = hunt.stats();
    document.getElementById('pstats').textContent =
      `Perception (${hunt.mode === 'fovlos' ? 'FOV+LOS' : 'radius'}) · samples ${st.senses}\n` +
      `radius-only detections: ${st.radiusHits}\nFOV+LOS detections: ${st.fovLosHits}\n` +
      `rejected (behind/blocked): ${st.falsePositivesAvoided}`;
    document.getElementById('pstats').style.whiteSpace = 'pre';
  }
}

boot();
frame();
