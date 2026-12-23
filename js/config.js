// Shared constants & game data
export const TICK = 1 / 60;
export const SNAP_EVERY = 2;          // remote snapshots at 30Hz
export const MAX_PLAYERS = 8;
export const START_MONEY = 250;
export const PLACE_MONEY = [400, 260, 180, 130, 110, 100, 100, 100];
export const KO_MONEY = 50;

// collision groups
export const G = { STATIC: 1, CTRL: 2, PART: 4, OBJ: 8, HELD: 16, COIN: 32 };

// snapshot flags
export const F = {
  RAG: 1, DEAD: 2, HOLD: 4, CHG: 8, HELD: 16, GROUND: 32, DASH: 64, KICK: 128,
  POUND: 256, STUN: 512, PROT: 1024, BOMB: 2048, FIN: 4096, // bits 13-14: charge kind
};
export const CHG_KIND = { throw: 0, push: 1, kick: 2, clap: 3 };

// input buttons
export const B = { JUMP: 1, GRAB: 2, ACT: 4, DASH: 8, KICK: 16, CLAP: 32, POUND: 64, HOOK: 128, UPPER: 256, BLINK: 512, TNT: 1024, SHIELD: 2048, JET: 4096, FREEZE: 8192, BLOW: 16384, FORGE: 32768, F1: 65536, F2: 131072, F3: 262144, F4: 524288 };
// the buttons for your five forged attacks (slot 1 to 5)
export const FORGE_BITS = [B.FORGE, B.F1, B.F2, B.F3, B.F4];

export const COLORS = ['#ff4757', '#ff9f1a', '#ffd32a', '#7bed9f', '#2ed573', '#1e90ff', '#70a1ff',
  '#a55eea', '#ff6bcb', '#f8f8f8', '#57606f', '#e17055', '#00cec9', '#fd79a8'];

export const BOT_NAMES = ['Wobbles', 'Sir Flops', 'Noodle', 'Bonkers', 'Jelly Jim', 'Yeetus', 'Captain Tumble',
  'Spaghetti', 'Lil Brick', 'Floppy Joe', 'Mr. Bumps', 'Ragnar', 'Dizzy', 'Plank', 'Big Chungo', 'Turbo Tom'];

// IU Arena: other players see your name, so there it is picked from these words (the dice button), never typed.
// The host checks it too, so a modified client can't show anything else.
export const SAFE_ADJ = ['Bouncy', 'Wobbly', 'Speedy', 'Sneaky', 'Mighty', 'Fuzzy', 'Jolly', 'Zippy', 'Lucky', 'Sunny', 'Turbo', 'Cosmic',
  'Rapid', 'Brave', 'Clever', 'Happy', 'Giddy', 'Snappy', 'Swift', 'Tiny', 'Rocket', 'Silly', 'Bubbly', 'Dizzy'];
export const SAFE_NOUN = ['Panda', 'Otter', 'Fox', 'Llama', 'Gecko', 'Koala', 'Puffin', 'Yeti', 'Comet', 'Noodle', 'Waffle', 'Pickle',
  'Muffin', 'Penguin', 'Badger', 'Rabbit', 'Turtle', 'Bean', 'Robot', 'Dragon', 'Moose', 'Ferret', 'Walrus', 'Bison'];
export const randomSafeName = () => SAFE_ADJ[Math.floor(Math.random() * SAFE_ADJ.length)] + ' ' + SAFE_NOUN[Math.floor(Math.random() * SAFE_NOUN.length)];
export const isSafeName = (n) => { const w = String(n || '').split(' '); return w.length === 2 && SAFE_ADJ.includes(w[0]) && SAFE_NOUN.includes(w[1]); };

export const UPGRADES = {
  str: { name: 'Strength', icon: '💪', desc: 'Throws, pushes & kicks hit harder' },
  spd: { name: 'Speed', icon: '👟', desc: 'Run faster' },
  jmp: { name: 'Jump', icon: '🦘', desc: 'Jump higher' },
  bal: { name: 'Balance', icon: '⚓', desc: 'Harder to knock down, recover faster' },
  grip: { name: 'Grip', icon: '✊', desc: 'Longer grab reach, victims escape slower' },
  chg: { name: 'Quick Hands', icon: '⚡', desc: 'Throws & pushes charge up faster' },
  wt: { name: 'Heavyweight', icon: '🪨', desc: 'You get thrown, pushed & blasted less far' },
};
export const UP_COST = [150, 250, 400, 600, 850];
export const UP_MAX = 5;

export const MOVES = {
  djump: { name: 'Double Jump', icon: '🪽', key: 'Space x2', cost: 220, desc: 'Jump again in mid-air' },
  pound: { name: 'Ground Pound', icon: '☄️', key: 'C in air', cost: 300, desc: 'Slam down and blast a shockwave' },
  swing: { name: 'Giant Swing', icon: '🌀', key: 'passive', cost: 400, desc: 'Charging a player throw spins them around you. 1.5x power!' },
  yeet: { name: 'Super Yeet', icon: '🚀', key: 'passive', cost: 500, desc: 'Fully charged throws go 40% further and leave a fire trail' },
  bearhug: { name: 'Bear Hug', icon: '🐻', key: 'passive', cost: 300, desc: 'People you grab take 60% longer to escape' },
  cannon: { name: 'Human Cannonball', icon: '💥', key: 'passive', cost: 450, desc: 'Players you throw bowl others over and blast everyone nearby when they land' },
  glide: { name: 'Glider', icon: '🪂', key: 'hold Space', cost: 300, desc: 'Hold jump while falling to glide down slowly' },
  kipup: { name: 'Kip-Up', icon: '🤸', key: 'passive', cost: 250, desc: 'Get back on your feet much faster after being knocked down' },
  sticky: { name: 'Sticky Feet', icon: '🧲', key: 'passive', cost: 200, desc: 'Full grip on ice, never slip on bananas, wind barely moves you' },
  demo: { name: 'Demolisher', icon: '🔨', key: 'passive', cost: 300, desc: 'Everything you throw, hit or slam smashes walls 2.5x harder' },
  rebound: { name: 'Second Wind', icon: '🔁', key: 'passive', cost: 650, desc: 'Once per round, falling off sends you back to a spawn instead of knocking you out' },
  rubber: { name: 'Rubber Body', icon: '🏀', key: 'passive', cost: 300, desc: 'You bounce off walls and floors instead of going splat, and big drops don\'t knock you over' },
  cactus: { name: 'Cactus Skin', icon: '🌵', key: 'passive', cost: 300, desc: 'Prickly! Anyone holding you drops you after 1.4 s and stumbles back' },
  revenge: { name: 'Revenge', icon: '😤', key: 'passive', cost: 350, desc: 'Getting knocked down makes you angry: 4 s of extra speed and much stronger throws and pushes' },
};

export const MODES = {
  ffa: { name: 'Free For All', icon: '🥊', desc: 'Last one standing wins. Throw everyone off the map!', time: 180 },
  koth: { name: 'King of the Hill', icon: '👑', desc: 'Hold the glowing zone to score (alone = 3x faster). First to 30 wins.', time: 150 },
  race: { name: 'Race', icon: '🏁', desc: 'Hit every checkpoint, 2 laps. Shoving is encouraged.', time: 180 },
  potato: { name: 'Hot Potato', icon: '💣', desc: 'Pass the bomb by throwing it or shoving people. Don\'t be holding it!', time: 240 },
  gold: { name: 'Gold Rush', icon: '🪙', desc: 'Grab coins. Knock people over to make them spill theirs!', time: 120 },
  bounty: { name: 'Bounty Brawl', icon: '🎯', desc: 'Everyone respawns. +1 for every player you knock off, the leader is worth 3, falling off on your own costs 1. First to 15!', time: 150 },
  infect: { name: 'Infection', icon: '🧟', desc: 'Zombies turn anyone they hold for 1.3 s: mash to break free! Humans: throw zombies off and survive the clock. Fall off and you turn too!', time: 120 },
  // team modes: Red vs Blue. Teammates can't hit, shove or grab each other
  team: { name: 'Team Brawl', icon: '🛡️', team: true, desc: 'Red vs Blue. No respawns: the last team with someone standing wins. You can\'t hit your own team.', time: 180 },
  tko: { name: 'Team Knockout', icon: '⚔️', team: true, goal: 15, desc: 'Red vs Blue with respawns. Every enemy you knock off scores for your team (falling off on your own scores for theirs). First to 15!', time: 150 },
  flag: { name: 'Flag Rush', icon: '🚩', team: true, goal: 5, desc: 'Red vs Blue. Grab the flag in the middle and bring it home to your base, or throw it to a teammate. Knock the carrier over to steal it. First to 5!', time: 240 },
};
export const TEAM_COLORS = ['#ff4757', '#1e90ff'];
export const TEAM_NAMES = ['Red', 'Blue'];

// throwable object types
export const OBJ = {
  crate: { id: 1, shape: 'box', size: [0.9, 0.9, 0.9], mass: 12, color: '#c8873f', knockV: 6, k: 0.9 },
  tnt: { id: 2, shape: 'cyl', r: 0.38, h: 0.9, mass: 16, color: '#e8392e', explode: 1, knockV: 99, k: 0 },
  beach: { id: 3, shape: 'sphere', r: 0.6, mass: 2, color: '#ffffff', bouncy: 1, knockV: 3, k: 2.2 },
  bowling: { id: 4, shape: 'sphere', r: 0.33, mass: 35, color: '#2b2d42', knockV: 3.5, k: 1.15 },
  banana: { id: 5, shape: 'box', size: [0.45, 0.12, 0.18], mass: 1, color: '#ffe135', knockV: 4, k: 0.8, slip: 1 },
  fish: { id: 6, shape: 'box', size: [0.24, 0.3, 1.0], mass: 4, color: '#7fb3d5', knockV: 3, k: 1.8 },
  anvil: { id: 7, shape: 'box', size: [0.5, 0.45, 0.8], mass: 70, color: '#4a4e57', knockV: 2, k: 1.0, heavy: 1 },
  bomb: { id: 8, shape: 'sphere', r: 0.36, mass: 6, color: '#1b1b1b', knockV: 99, k: 0 },
  coin: { id: 9, shape: 'cyl', r: 0.28, h: 0.08, mass: 0.6, color: '#ffcf33', knockV: 99, k: 0 },
  lavabomb: { id: 10, shape: 'sphere', r: 0.5, mass: 25, color: '#ff5a1f', explode: 2, knockV: 99, k: 0 },
  meteor: { id: 11, shape: 'sphere', r: 0.75, mass: 50, color: '#5b4636', explode: 3, knockV: 99, k: 0 },
  cannonball: { id: 12, shape: 'sphere', r: 0.3, mass: 45, color: '#222222', knockV: 2.5, k: 1.1 },
  rubble: { id: 14, shape: 'box', size: [0.6, 0.45, 0.55], mass: 9, color: '#8d8277', knockV: 5, k: 0.9 },
  toast: { id: 15, shape: 'box', size: [0.85, 0.85, 0.2], mass: 3, color: '#d9a25e', knockV: 3, k: 1.5 },
  duck: { id: 13, shape: 'box', size: [0.5, 0.55, 0.6], mass: 3, color: '#ffd700', knockV: 3, k: 1.6, squeak: 1 },
  flag: { id: 16, shape: 'box', size: [0.3, 1.5, 0.3], mass: 10, color: '#ffd32a', knockV: 99, k: 0 },
  // bursts into chunks when it lands hard (thrown, or dropped from high up)
  watermelon: { id: 17, shape: 'sphere', r: 0.42, mass: 8, color: '#3f8f3a', knockV: 3, k: 1.5, burst: 1 },
  // thrown: a rocket for a second, then it goes off in a burst of colour
  firework: { id: 18, shape: 'cyl', r: 0.13, h: 0.8, mass: 2, color: '#e84393', explode: 1, knockV: 99, k: 0 },
  // thrown: glides out and comes back to whoever threw it (it never hits them)
  boomerang: { id: 19, shape: 'box', size: [0.75, 0.1, 0.28], mass: 1.5, color: '#e17055', knockV: 3, k: 1.7 },
  // a big bouncy tyre (rolls and bounces like a ball)
  tire: { id: 20, shape: 'sphere', r: 0.45, mass: 9, color: '#2d3436', bouncy: 1, knockV: 3, k: 1.9 },
  // splats on whoever it hits: they're slowed for a moment
  pie: { id: 21, shape: 'cyl', r: 0.3, h: 0.14, mass: 1.5, color: '#f5e6c8', knockV: 2, k: 0.6 },
  melon: { id: 22, shape: 'box', size: [0.4, 0.2, 0.3], mass: 1.2, color: '#e84a5f', knockV: 4, k: 0.7 }, // a chunk of burst watermelon
};
export const OBJ_BY_ID = {};
for (const k in OBJ) { OBJ[k].key = k; OBJ_BY_ID[OBJ[k].id] = OBJ[k]; }
export const THROWABLE = ['crate', 'tnt', 'beach', 'bowling', 'banana', 'fish', 'anvil', 'duck', 'watermelon', 'firework', 'boomerang', 'tire', 'pie'];

// cosmetic accessories, picked in the menu or the Style tab. anim = it moves
export const ACC = {
  hat: {
    none: { name: 'None', icon: '🚫' }, tophat: { name: 'Top Hat', icon: '🎩' }, crown: { name: 'Crown', icon: '👑' },
    cowboy: { name: 'Cowboy', icon: '🤠' }, party: { name: 'Party Hat', icon: '🥳' }, viking: { name: 'Viking', icon: '⚔️' },
    chef: { name: 'Chef', icon: '👨‍🍳' }, cone: { name: 'Traffic Cone', icon: '🚧' }, propeller: { name: 'Propeller Cap', icon: '🚁', anim: 1 },
    halo: { name: 'Halo', icon: '😇', anim: 1 }, bunny: { name: 'Bunny Ears', icon: '🐰', anim: 1 }, antenna: { name: 'Antenna', icon: '📡', anim: 1 },
    flame: { name: 'Flame Head', icon: '🔥', anim: 1 },
  },
  face: {
    none: { name: 'None', icon: '🚫' }, shades: { name: 'Shades', icon: '😎' }, mustache: { name: 'Mustache', icon: '🥸' },
    monocle: { name: 'Monocle', icon: '🧐' }, clown: { name: 'Clown Nose', icon: '🤡' }, visor: { name: 'Robo Visor', icon: '🤖', anim: 1 },
    googly: { name: 'Googly Eyes', icon: '👀', anim: 1 },
  },
  back: {
    none: { name: 'None', icon: '🚫' }, shell: { name: 'Turtle Shell', icon: '🐢' }, fin: { name: 'Shark Fin', icon: '🦈' },
    cape: { name: 'Hero Cape', icon: '🦸', anim: 1 }, wings: { name: 'Angel Wings', icon: '👼', anim: 1 }, tail: { name: 'Dragon Tail', icon: '🐉', anim: 1 },
    balloon: { name: 'Balloon', icon: '🎈', anim: 1 },
  },
  aura: {
    none: { name: 'None', icon: '🚫' }, sparkle: { name: 'Sparkles', icon: '✨', anim: 1 }, hearts: { name: 'Love', icon: '💕', anim: 1 },
    rainbow: { name: 'Rainbow Trail', icon: '🌈', anim: 1 }, bubbles: { name: 'Bubbles', icon: '🫧', anim: 1 }, storm: { name: 'Storm Cloud', icon: '⛈️', anim: 1 },
  },
};
export const ACC_SLOTS = { hat: 'Hat', face: 'Face', back: 'Back', aura: 'Aura' };
export function cleanAcc(a) {
  const o = {};
  for (const k in ACC) o[k] = a && typeof a[k] === 'string' && ACC[k][a[k]] ? a[k] : 'none';
  return o;
}
export function randomAcc(rng = Math.random) {
  const o = {};
  for (const k in ACC) { const keys = Object.keys(ACC[k]); o[k] = rng() < 0.45 ? 'none' : keys[1 + Math.floor(rng() * (keys.length - 1))]; }
  return o;
}
export function upCost(level) { return UP_COST[level] ?? Infinity; }
export function power(info) { return 100 + (info.spent || 0); }

export function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + d * t;
}
