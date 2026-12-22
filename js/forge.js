// Attack Forge: turns a player's description ("take a sword, throw it, it homes in and explodes with lightning")
// into a custom attack. It runs entirely in the game, with no server or AI service: it reads keywords for the shape,
// element(s), effect, weapon, amounts and extras, then balances the numbers on a fixed budget so a custom attack is
// strong and flashy but never broken. The same text always gives the same attack, so the shop preview matches.

export const FORGE_MAX = 120, FORGE_SLOTS = 3, SELL_BACK = 0.6;
// how strong you buy it: more power for a little more wait, at a higher price
export const FORGE_TIERS = [
  { n: 'Weak', icon: '🥉', p: 0.72, c: 0.85 }, { n: 'Normal', icon: '🥈', p: 1, c: 1 },
  { n: 'Strong', icon: '🥇', p: 1.25, c: 1.06 }, { n: 'Max', icon: '👑', p: 1.5, c: 1.14 },
];
// keys you can put an attack on (everything else is already used: WASD, E, R, C, V, B, Space, Tab, arrows)
export const FORGE_KEYS = ['KeyQ', 'KeyF', 'KeyG', 'KeyT', 'KeyX', 'KeyZ', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'KeyY', 'KeyN', 'KeyM',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];
export const DEFAULT_KEYS = ['KeyQ', 'KeyF', 'KeyG'];
export const keyName = (code) => String(code || '').replace(/^(Key|Digit)/, '');
export const cleanKey = (code) => FORGE_KEYS.includes(code) ? code : null;
// the label on the phone button: up to 3 letters, digits or symbols
export function cleanLabel(s) { return [...String(s || '')].filter(ch => /[\p{L}\p{N}!?+*#&@$%=-]/u.test(ch)).slice(0, 3).join('').toUpperCase(); }
export function defaultLabel(name) { const w = String(name || '').split(/\s+/).filter(x => /^[\p{L}\p{N}]/u.test(x)); return cleanLabel(w.length > 1 ? w.map(x => x[0]).join('') : (w[0] || 'ATK')) || 'ATK'; }

const ELEMENTS = {
  fire: { words: ['fire', 'flame', 'burn', 'lava', 'hot', 'inferno', 'magma', 'blaze', 'heat', 'ember', 'phoenix', 'rocket', 'flaming'], color: '#ff6a1f', icon: '🔥', label: 'Fire', perk: 'sets them on fire' },
  ice: { words: ['ice', 'frost', 'snow', 'freez', 'cold', 'frozen', 'blizzard', 'glacier', 'chill', 'winter'], color: '#8fe3ff', icon: '❄️', label: 'Ice', perk: 'freezes them for a moment' },
  lightning: { words: ['lightning', 'thunder', 'electric', 'shock', 'zap', 'storm', 'volt', 'spark', 'plasma', 'tesla'], color: '#ffe14d', icon: '⚡', label: 'Lightning', perk: 'stuns them longer' },
  wind: { words: ['wind', 'air', 'gust', 'hurricane', 'breeze', 'cyclone', 'typhoon', 'sky', 'cloud', 'tornado', 'twister', 'whirlwind'], color: '#d9f7ff', icon: '🌪️', label: 'Wind', perk: 'reaches further' },
  gravity: { words: ['gravity', 'black hole', 'void', 'space', 'dark', 'shadow', 'cosmic', 'galaxy', 'singularity', 'magnet', 'doom', 'death', 'evil'], color: '#a66bff', icon: '🌌', label: 'Gravity', perk: 'drags them around' },
  water: { words: ['water', 'wave', 'tsunami', 'splash', 'ocean', 'sea', 'tide', 'bubble', 'flood'], color: '#3fa9ff', icon: '🌊', label: 'Water', perk: 'hits a wider area' },
  earth: { words: ['earth', 'rock', 'stone', 'quake', 'ground', 'boulder', 'mountain', 'sand', 'mud', 'crystal', 'meteor', 'comet', 'asteroid'], color: '#c08a4e', icon: '🪨', label: 'Earth', perk: 'smashes walls harder' },
  poison: { words: ['poison', 'toxic', 'slime', 'acid', 'venom', 'goo', 'gas', 'stink', 'zombie', 'sludge'], color: '#8ee34b', icon: '☣️', label: 'Poison', perk: 'leaves them dizzy longer' },
  light: { words: ['light ', 'holy', 'sun', 'angel', 'divine', 'rainbow', 'glow', 'radiant', 'shine'], color: '#fff6c2', icon: '✨', label: 'Light', perk: 'knocks them extra far' },
  nature: { words: ['nature', 'vine', 'leaf', 'leaves', 'flower', 'thorn', 'plant', 'tree', 'forest', 'root', 'jungle', 'petal'], color: '#4fd36b', icon: '🌿', label: 'Nature', perk: 'tangles them up longer' },
  sound: { words: ['sound', 'sonic', 'music', 'bass', 'guitar', 'sing', 'drum', 'echo', 'loud', 'speaker', 'dj '], color: '#ff9ee8', icon: '🔊', label: 'Sound', perk: 'carries further' },
  steel: { words: ['steel', 'metal', 'iron', 'blade', 'razor', 'chrome', 'silver'], color: '#cfd8e3', icon: '⚔️', label: 'Steel', perk: 'hits a bit harder' },
  silly: { words: ['banana', 'duck', 'fish', 'chicken', 'cheese', 'pizza', 'taco', 'cat', 'dog', 'funny', 'silly', 'meme', 'toast', 'cake', 'sock', 'chair'], color: '#ff6bcb', icon: '🤪', label: 'Silly', perk: 'drops a banana peel on them' },
};
// shape: how it reaches people. base numbers are balanced against each other
const SHAPES = {
  ring: { words: ['ring', 'shockwave', 'nova', 'explosion', 'burst', 'around', 'circle', 'stomp', 'shout', 'scream', 'roar', 'clap', 'pulse'], label: 'Burst around you', power: 16, radius: 4.6, range: 0, cd: 7 },
  cone: { words: ['cone', 'breath', 'spray', 'fan', 'blow', 'sneeze', 'flamethrower', 'spit', 'shotgun', 'cannon', 'punch', 'fist', 'slap', 'swing', 'slash', 'slice', 'kick', 'claw', 'bite'], label: 'Cone in front', power: 17, radius: 6.5, range: 0, cd: 6.5 },
  beam: { words: ['beam', 'laser', 'ray', 'shoot', 'bolt', 'snipe', 'zap', 'lance', 'railgun', 'kamehameha'], label: 'Long-range beam', power: 14, radius: 1.3, range: 18, cd: 7.5 },
  strike: { words: ['meteor', 'strike', 'drop', 'from above', 'falling', 'airstrike', 'comet', 'smite', 'bomb', 'nuke', 'orbital', 'pillar'], label: 'Strike where you aim', power: 18, radius: 3.6, range: 18, cd: 8 },
  dash: { words: ['dash', 'charge', 'rush', 'tackle', 'lunge', 'ram', 'zoom', 'sprint', 'bull', 'train', 'rocket'], label: 'Dash through people', power: 16, radius: 1.5, range: 11, cd: 6.5 },
  vortex: { words: ['tornado', 'vortex', 'whirl', 'black hole', 'whirlpool', 'portal', 'cage', 'zone', 'field', 'cloud', 'swamp'], label: 'Lingering vortex', power: 13, radius: 4.2, range: 14, cd: 9 },
  projectile: { words: ['fireball', 'orb ', 'orbs ', 'ball', 'missile', 'bullet', 'projectile', 'throw', 'toss', 'hurl', 'fling', 'chuck', 'yeet', 'grenade', 'arrow', 'dart', 'snowball', 'javelin', 'bubble'], label: 'Projectile', power: 15, radius: 1.4, range: 20, cd: 6.5 },
  orbit: { words: ['orbit', 'circling', 'spinning blades', 'shield', 'barrier', 'aura', 'guard', 'satellite', 'rotating', 'revolving', 'floating'], label: 'Orbits around you', power: 12, radius: 2.3, range: 0, cd: 8.5 },
  trap: { words: ['trap', 'mine', 'landmine', 'snare', 'tripwire', 'bear trap', 'pressure plate', 'claymore'], label: 'Trap that waits', power: 17, radius: 2.6, range: 7, cd: 8 },
};
const EFFECTS = {
  pull: { words: ['pull', 'suck', 'yank', 'drag ', 'dragg', 'magnet', 'attract', 'grab', 'hook', 'inhale', 'reel', 'sucks people in', 'pull in'], label: 'pulls them in' },
  launch: { words: ['launch', 'up', 'sky', 'uppercut', 'fly', 'rocket', 'moon', 'orbit', 'geyser', 'volcano', 'erupt', 'bounce', 'jump'], label: 'launches them up' },
  spin: { words: ['spin', 'twirl', 'twist', 'dizzy', 'swirl', 'blender', 'rotat'], label: 'spins them around' },
  push: { words: ['push', 'blast', 'knock', 'shove', 'repel', 'away', 'blow', 'smash', 'wave', 'punch', 'kick', 'bash'], label: 'blasts them away' },
};

// extras: one trick, one pattern and one move (the animation you do when you use it). Each one costs some power or
// cooldown, so a fancier attack isn't a stronger one, just a different one.
const TRICKS = {
  clone: { words: ['clone', 'copies', 'copy', 'mirror', 'twin', 'army', 'minion', 'squad', 'duplicat', 'doppel'], icon: '👥', label: 'clones copy it' },
  decoy: { words: ['decoy', 'fake', 'illusion', 'bait', 'hologram', 'disguise', 'invisib', 'vanish', 'sneak', 'dummy', 'scarecrow', 'ambush'], icon: '🎭', label: 'Decoy: you vanish, it blows up' },
  combo: { words: ['combo', 'chain', 'flurry', 'barrage', 'triple', 'double', 'twice', 'repeat', 'multi', 'again', 'three times', 'two times', 'rapid fire'], icon: '🔁', label: 'Combo' },
};
const PATTERNS = {
  rain: { words: ['rain', 'shower', 'hail', 'scatter', 'downpour', 'storm of', 'drizzle'], icon: '🌧️', label: 'Rains on spots', n: 5 },
  fan: { words: ['spread', 'fan', 'three way', '3 way', 'triple shot', 'split'], icon: '🔱', label: 'Fan', n: 3 },
  cross: { words: ['cross', 'plus', 'four way', '4 way', 'x shape'], icon: '➕', label: '4 directions', n: 4 },
  star: { words: ['all directions', 'every direction', 'star', 'eight', 'omni', 'everywhere'], icon: '✴️', label: '8 directions', n: 8 },
  spiral: { words: ['spiral', 'swirling', 'helix', 'sprinkler'], icon: '🌀', label: 'Spiral', n: 8 },
  line: { words: ['in a line', 'line', 'wall', 'trail', 'path', 'row', 'zigzag', 'domino', 'march'], icon: '➖', label: 'Line of blasts', n: 4 },
  surround: { words: ['surround', 'encircle', 'circle of', 'ring of', 'around them', 'prison'], icon: '⭕', label: 'Surrounds the target', n: 6 },
};
// patterns whose number of hits an amount ("5 …") can change
const PAT_COUNTED = { rain: 1, fan: 1, spiral: 1, line: 1, surround: 1 };
const ANIMS = {
  spin: { words: ['spinning', 'spin move', 'spin attack', 'pirouette', 'helicopter', 'beyblade', 'whirling', 'twirling'], icon: '💫', label: 'Spin' },
  flip: { words: ['backflip', 'flip', 'somersault', 'cartwheel', 'frontflip', 'acrobat'], icon: '🤸', label: 'Backflip' },
  leap: { words: ['leap', 'jump', 'hop', 'pounce', 'dive', 'slam', 'aerial', 'superhero'], icon: '🦘', label: 'Leap & slam' },
  punch: { words: ['punch', 'fist', 'jab', 'karate', 'kung fu', 'ninja', 'boxing', 'hadouken', 'kamehameha'], icon: '👊', label: 'Punch' },
  cast: { words: ['spell', 'summon', 'cast', 'wizard', 'magic', 'mage', 'witch', 'sorcer', 'pray', 'wand', 'ritual'], icon: '🙌', label: 'Spellcast' },
  dance: { words: ['dance', 'dancing', 'disco', 'groove', 'floss', 'moonwalk', 'party', 'boogie'], icon: '💃', label: 'Dance' },
  stomp: { words: ['stomp', 'ground pound', 'quake', 'earthquake'], icon: '🦶', label: 'Stomp' },
  point: { words: ['point', 'finger', 'snipe', 'aim'], icon: '👉', label: 'Point' },
  throw: { words: ['throw', 'toss', 'hurl', 'yeet', 'pitch', 'chuck', 'fling', 'lob'], icon: '🤾', label: 'Throw' },
  swing: { words: ['swing', 'slash', 'slice', 'cut', 'chop', 'cleave', 'sweep'], icon: '🤺', label: 'Swing' },
  kick: { words: ['kick', 'roundhouse', 'dropkick', 'sweep kick'], icon: '🦵', label: 'Kick' },
  roar: { words: ['roar', 'scream', 'shout', 'yell', 'battle cry', 'howl', 'rage'], icon: '🦁', label: 'Roar' },
  float: { words: ['float', 'levitate', 'hover', 'rise up', 'ascend', 'meditat'], icon: '🧘', label: 'Float' },
};
const SHAPE_ANIM = { ring: 'stomp', cone: 'punch', beam: 'point', strike: 'cast', dash: '', vortex: 'cast', projectile: 'throw', orbit: 'cast', trap: 'throw' };
// [power, cooldown] multipliers for each pattern
const PAT_COST = { rain: [0.8, 1.25], fan: [0.9, 1.1], cross: [0.85, 1.15], star: [0.78, 1.3], spiral: [0.8, 1.3], line: [0.85, 1.15], surround: [0.8, 1.2] };

// weapons: swing them, or throw them (they fly, spinning, and can home in). m: [power, reach, cooldown, flight speed]
export const WEAPONS = {
  sword: { words: ['sword', 'katana', 'sabre', 'saber', 'excalibur', 'lightsaber', 'longsword', 'greatsword'], icon: '⚔️', label: 'Sword', m: [1, 1, 1, 1] },
  dagger: { words: ['dagger', 'knife', 'kunai', 'knives', 'daggers'], icon: '🗡️', label: 'Dagger', m: [0.9, 0.85, 0.85, 1.15] },
  axe: { words: ['axe', 'hatchet', 'tomahawk', 'battleaxe'], icon: '🪓', label: 'Axe', m: [1.06, 1, 1.05, 0.95] },
  hammer: { words: ['hammer', 'mallet', 'mjolnir', 'warhammer', 'sledgehammer'], icon: '🔨', label: 'Hammer', m: [1.12, 0.95, 1.12, 0.85] },
  spear: { words: ['spear', 'javelin', 'lance', 'harpoon', 'pike', 'halberd'], icon: '🏹', label: 'Spear', m: [1, 1.2, 1, 1.25] },
  trident: { words: ['trident', 'pitchfork'], icon: '🔱', label: 'Trident', m: [1.03, 1.15, 1.03, 1.1] },
  scythe: { words: ['scythe', 'reaper', 'sickle'], icon: '🌙', label: 'Scythe', m: [0.95, 1.2, 1, 0.95] },
  shuriken: { words: ['shuriken', 'ninja star', 'throwing star', 'shurikens'], icon: '💠', label: 'Shuriken', m: [0.9, 1, 0.9, 1.25], thrown: true },
  boomerang: { words: ['boomerang', 'comes back', 'returns to me', 'come back'], icon: '🪃', label: 'Boomerang', m: [0.95, 1, 1.08, 1], thrown: true },
  pan: { words: ['frying pan', 'pan ', 'pans ', 'skillet', 'wok'], icon: '🍳', label: 'Frying pan', m: [1, 0.9, 1, 0.95], silly: true },
  bat: { words: ['baseball bat', 'bat ', 'bats ', 'club ', 'stick ', 'bonk'], icon: '🏏', label: 'Bat', m: [1.05, 0.95, 1.02, 0.95] },
  anchor: { words: ['anchor'], icon: '⚓', label: 'Anchor', m: [1.15, 0.9, 1.2, 0.8] },
  guitar: { words: ['guitar'], icon: '🎸', label: 'Guitar', m: [1.02, 1, 1, 0.95], silly: true },
};
const THROW_WORDS = ['throw', 'toss', 'hurl', 'fling', 'chuck', 'yeet', 'lob', 'launch it', 'shoot it', 'send it', 'thrown'];
const HOMING_WORDS = ['homing', 'home ', 'homes', 'home in', 'seek', 'track', 'follow', 'chase', 'chasing', 'guided', 'lock on', 'locks on', 'auto aim', 'aimbot', 'never miss', 'heat seek', 'hunts'];
const BOOM_WORDS = ['explosive', 'explode', 'exploding', 'explosion', 'explodes', 'boom', 'kaboom', 'detonat', 'grenade', 'nuke', 'bomb', 'blow up', 'blows up', 'dynamite', 'tnt', 'blast damage', 'explosiv'];
// amounts: "5 lightning", "3 clones", "4 times", "x3"
const NUMW = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, twenty: 20, thirty: 30, fifty: 50, hundred: 100, thousand: 1000, million: 1e6, infinite: 1e9, infinity: 1e9 };
const CLONE_W = /^(clone|copies|copy|twin|minion|ninja|shadow|doppel|duplicat|me$|mes$)/;
const COMBO_W = /^(times|time|hits|hit|combo|combos|in a row|rounds|swings|slashes|punches)$/;
export const FORGE_LIMITS = { count: 8, clones: 6, combo: 5 };
// extra powers you can stack with anything: hold to charge, teleport first, or put it on your push (passive)
const CHG_WORDS = ['chargeable', 'chargable', 'charge up', 'charging', 'power up', 'powering up', 'charged', 'hold to charge', 'channel', 'focus'];
const TELE_WORDS = ['teleport', 'blink', 'warp', 'appear behind', 'behind them', 'phase through', 'instant transmission'];
const PASSIVE_WORDS = ['passive', 'always', 'every push', 'pushes', 'when i push', 'on push', 'my push', 'instead of push'];
// something extra that happens where it hits: "a sword swing that makes lightning", "punch, on hit explosion"
export const ONHIT = {
  lightning: { words: ['lightning', 'thunder', 'bolt', 'zap', 'electric', 'shock', 'storm'], icon: '⚡', label: 'Lightning' },
  boom: { words: ['explosion', 'explode', 'explosive', 'boom', 'blast', 'kaboom', 'bomb', 'detonat'], icon: '💥', label: 'Explosion' },
  ice: { words: ['ice', 'freeze', 'frost', 'frozen', 'snow'], icon: '❄️', label: 'Freeze' },
  fire: { words: ['fire', 'flame', 'burn', 'lava', 'inferno'], icon: '🔥', label: 'Burn' },
  launch: { words: ['geyser', 'eruption', 'launch', 'pillar', 'volcano', 'uppercut'], icon: '🌋', label: 'Geyser' },
};
const ONHIT_TRIG = ['on hit', 'on impact', 'when it hits', 'when it lands', 'where it hits', 'that makes', 'that creates', 'that causes', 'that summons', 'that spawns',
  'and makes', 'and creates', 'and causes', 'and summons', 'and spawns', 'making', 'creating', 'causing', 'summoning', 'spawning', 'makes', 'creates', 'causes', 'summons', 'spawns', 'hits make', 'hits create'];
// find "<trigger> … <kind>" and take both out of the text, so the rest of it reads as usual
function readOnHit(t) {
  for (const tr of ONHIT_TRIG) {
    const i = t.indexOf(' ' + tr + ' '); if (i < 0) continue;
    const after = t.slice(i + tr.length + 2).split(' ').slice(0, 4);
    for (let j = 0; j < after.length; j++) for (const k in ONHIT) if (ONHIT[k].words.some(w => after[j].startsWith(w))) {
      const rest = t.slice(i + tr.length + 2).split(' '); rest.splice(j, 1);
      return [k, (t.slice(0, i) + ' ' + rest.join(' ')).replace(/\s+/g, ' ')];
    }
  }
  return [null, t];
}

// tap-to-add chips in the shop editor. Each phrase is one the keyword reader understands. g: the row it sits in
export const FORGE_ADDONS = [
  { g: 'type', k: 'shape', v: 'projectile', icon: '🔮', label: 'Orb', add: 'orbs' },
  { g: 'type', k: 'shape', v: 'orbit', icon: '🪐', label: 'Orbit', add: 'orbiting' },
  { g: 'type', k: 'shape', v: 'trap', icon: '🪤', label: 'Mine', add: 'mine' },
  { g: 'type', k: 'shape', v: 'strike', icon: '☄️', label: 'Strike', add: 'strike' },
  { g: 'type', k: 'shape', v: 'beam', icon: '🔦', label: 'Beam', add: 'beam' },
  { g: 'weapon', k: 'weapon', v: 'sword', icon: '⚔️', label: 'Sword', add: 'sword' },
  { g: 'weapon', k: 'weapon', v: 'axe', icon: '🪓', label: 'Axe', add: 'axe' },
  { g: 'weapon', k: 'weapon', v: 'hammer', icon: '🔨', label: 'Hammer', add: 'hammer' },
  { g: 'weapon', k: 'weapon', v: 'spear', icon: '🏹', label: 'Spear', add: 'spear' },
  { g: 'weapon', k: 'weapon', v: 'shuriken', icon: '💠', label: 'Shuriken', add: 'shuriken' },
  { g: 'weapon', k: 'weapon', v: 'boomerang', icon: '🪃', label: 'Boomerang', add: 'boomerang' },
  { g: 'weapon', k: 'weapon', v: 'scythe', icon: '🌙', label: 'Scythe', add: 'scythe' },
  { g: 'weapon', k: 'weapon', v: 'pan', icon: '🍳', label: 'Pan', add: 'frying pan' },
  { g: 'power', k: 'thrown', v: 'on', icon: '🤾', label: 'Throw it', add: 'throw it' },
  { g: 'power', k: 'homing', v: 'on', icon: '🎯', label: 'Homing', add: 'homing' },
  { g: 'power', k: 'boom', v: 'on', icon: '💥', label: 'Explosive', add: 'explosive' },
  { g: 'power', k: 'chg', v: 'on', icon: '🔋', label: 'Chargeable', add: 'chargeable' },
  { g: 'power', k: 'tele', v: 'on', icon: '✨', label: 'Teleport', add: 'teleport' },
  { g: 'power', k: 'passive', v: 'on', icon: '♾️', label: 'Passive (on push)', add: 'passive' },
  { g: 'onhit', k: 'onhit', v: 'lightning', icon: '⚡', label: 'Lightning', add: 'on hit lightning' },
  { g: 'onhit', k: 'onhit', v: 'boom', icon: '💥', label: 'Explosion', add: 'on hit explosion' },
  { g: 'onhit', k: 'onhit', v: 'ice', icon: '❄️', label: 'Freeze', add: 'on hit freeze' },
  { g: 'onhit', k: 'onhit', v: 'fire', icon: '🔥', label: 'Burn', add: 'on hit fire' },
  { g: 'onhit', k: 'onhit', v: 'launch', icon: '🌋', label: 'Geyser', add: 'on hit geyser' },
  { g: 'count', k: 'count', v: '2', icon: '✌️', label: '×2', add: 'x2' },
  { g: 'count', k: 'count', v: '3', icon: '🔢', label: '×3', add: 'x3' },
  { g: 'count', k: 'count', v: '5', icon: '🖐️', label: '×5', add: 'x5' },
  { g: 'count', k: 'count', v: '8', icon: '🎆', label: '×8', add: 'x8' },
  { g: 'trick', k: 'trick', v: 'clone', icon: '👥', label: 'Clones', add: 'with clones' },
  { g: 'trick', k: 'trick', v: 'decoy', icon: '🎭', label: 'Decoy', add: 'decoy' },
  { g: 'trick', k: 'trick', v: 'combo', icon: '🔁', label: 'Combo', add: 'triple combo' },
  { g: 'pattern', k: 'pattern', v: 'rain', icon: '🌧️', label: 'Rain', add: 'rain' },
  { g: 'pattern', k: 'pattern', v: 'fan', icon: '🔱', label: 'Fan', add: 'spread' },
  { g: 'pattern', k: 'pattern', v: 'cross', icon: '➕', label: 'Cross', add: 'cross' },
  { g: 'pattern', k: 'pattern', v: 'star', icon: '✴️', label: 'Star', add: 'all directions' },
  { g: 'pattern', k: 'pattern', v: 'spiral', icon: '🌀', label: 'Spiral', add: 'spiral' },
  { g: 'pattern', k: 'pattern', v: 'line', icon: '➖', label: 'Line', add: 'in a line' },
  { g: 'pattern', k: 'pattern', v: 'surround', icon: '⭕', label: 'Surround', add: 'surround' },
  { g: 'anim', k: 'anim', v: 'spin', icon: '💫', label: 'Spin', add: 'spinning' },
  { g: 'anim', k: 'anim', v: 'flip', icon: '🤸', label: 'Backflip', add: 'backflip' },
  { g: 'anim', k: 'anim', v: 'leap', icon: '🦘', label: 'Leap', add: 'leap' },
  { g: 'anim', k: 'anim', v: 'punch', icon: '👊', label: 'Punch', add: 'punch' },
  { g: 'anim', k: 'anim', v: 'kick', icon: '🦵', label: 'Kick', add: 'roundhouse' },
  { g: 'anim', k: 'anim', v: 'swing', icon: '🤺', label: 'Swing', add: 'swing' },
  { g: 'anim', k: 'anim', v: 'throw', icon: '🤾', label: 'Throw', add: 'toss' },
  { g: 'anim', k: 'anim', v: 'cast', icon: '🙌', label: 'Spell', add: 'spell' },
  { g: 'anim', k: 'anim', v: 'roar', icon: '🦁', label: 'Roar', add: 'battle cry' },
  { g: 'anim', k: 'anim', v: 'float', icon: '🧘', label: 'Float', add: 'levitate' },
  { g: 'anim', k: 'anim', v: 'dance', icon: '💃', label: 'Dance', add: 'dance' },
];
export const FORGE_GROUPS = [['type', 'Type'], ['weapon', 'Weapon'], ['power', 'Power'], ['onhit', 'On hit'], ['count', 'Amount'], ['trick', 'Trick'], ['pattern', 'Pattern'], ['anim', 'Move']];

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
// keyword score of one table entry (earlier words in the text count a bit more)
function score(words, t) { let s = 0; for (const w of words) { const i = t.indexOf(' ' + w); if (i >= 0) s += 2 - i * 0.02; } return s; }
// best-scoring key from a table by keyword hits, else a pick by hash
function pick(table, t, h, salt) {
  let best = null, bs = 0;
  for (const k in table) { const s = score(table[k].words, t); if (s > bs) { bs = s; best = k; } }
  if (best) return [best, true];
  const keys = Object.keys(table);
  return [keys[(h >>> salt) % keys.length], false];
}
const has = (t, ws) => ws.some(w => t.includes(' ' + w));
// best option from a table by keyword, or none (options are never guessed)
function pickOpt(table, t) { const [k, hit] = pick(table, t, 0, 0); return hit ? k : null; }
const r1 = (v) => Math.round(v * 10) / 10;
const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

export function cleanForgeText(text) { return String(text || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, FORGE_MAX); }

// numbers in the text: what each one counts (clones, combo hits, or copies of the attack). The last one of each kind wins.
function readAmounts(t) {
  const w = t.trim().split(' '), out = { count: 0, clones: 0, combo: 0, capped: null };
  for (let i = 0; i < w.length; i++) {
    let s = w[i], n = 0, xform = false;
    if (/^x\d{1,6}$/.test(s)) { n = +s.slice(1); xform = true; } else if (/^\d{1,6}x$/.test(s)) { n = +s.slice(0, -1); xform = true; }
    else if (/^\d{1,9}$/.test(s)) n = +s; else if (NUMW[s]) n = NUMW[s];
    if (!(n >= 2)) continue;
    const next = w.slice(i + 1, i + 4), nx = w[i + 1] || '';
    if (next.some(x => CLONE_W.test(x)) && !xform) { out.clones = n; continue; }
    if (COMBO_W.test(nx) || (xform && next[0] && COMBO_W.test(next[0])) || /^(combo|combos|chain|flurry|barrage)$/.test(w[i - 1] || '')) { out.combo = n; continue; }
    if (/^(sec|second|seconds|s|m|meter|meters|metres|percent|damage|power|km|mph)$/.test(nx)) continue; // "10 seconds", "100 damage": not an amount
    out.count = n;
  }
  const L = FORGE_LIMITS;
  out.capped = out.count > L.count ? `max ${L.count} copies` : out.clones > L.clones ? `max ${L.clones} clones` : out.combo > L.combo ? `max ${L.combo} hits` : null;
  out.count = out.count ? clampN(out.count, 2, L.count) : 0;
  out.clones = out.clones ? clampN(out.clones, 1, L.clones) : 0;
  out.combo = out.combo ? clampN(out.combo, 2, L.combo) : 0;
  return out;
}

export function forgeAttack(text, lvl = 2) {
  const raw = cleanForgeText(text); let [onhit, t] = readOnHit(' ' + raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ');
  const tier = clampN(Math.round(+lvl) || 2, 1, 4);
  const chg = has(t, CHG_WORDS) ? 'on' : null, tele = has(t, TELE_WORDS) ? 'on' : null, passive = has(t, PASSIVE_WORDS) ? 'on' : null;
  for (const w of [...CHG_WORDS, ...TELE_WORDS, 'passive']) t = t.split(' ' + w).join(' ');
  const h = hash(t);
  const amt = readAmounts(t);
  let [shape, ks] = pick(SHAPES, t, h, 5);
  const weapon = pickOpt(WEAPONS, t), W = weapon ? WEAPONS[weapon] : null;
  let homing = has(t, HOMING_WORDS) ? 'on' : null;
  const boom = has(t, BOOM_WORDS) ? 'on' : null;
  const throwIt = has(t, THROW_WORDS) || !!W?.thrown;
  // a weapon: thrown (or homing) it flies as a projectile; otherwise you swing it, unless another shape was named
  if (shape === 'projectile' && has(t, ['orbit', 'circling', 'around me'])) shape = 'orbit'; // "orbs orbiting": they circle you
  const placed = ks && (shape === 'orbit' || shape === 'trap'); // named on purpose (a guessed shape never blocks a throw)
  if (W && (throwIt || homing) && !placed) { shape = 'projectile'; ks = true; }
  else if (W && (!ks || shape === 'projectile')) { shape = 'cone'; ks = true; }
  // homing needs something that flies: "homing lightning" becomes a homing lightning orb
  if (homing && !W && !placed) { shape = 'projectile'; ks = true; }
  if (placed) homing = null;
  let trick = pickOpt(TRICKS, t);
  if (amt.clones) trick = 'clone'; else if (amt.combo && trick !== 'decoy') trick = 'combo';
  let pattern = trick === 'decoy' ? null : pickOpt(PATTERNS, t);
  if (placed) pattern = null; // they place their own pieces
  if (pattern === 'star' && weapon === 'shuriken' && !has(t, ['all directions', 'every direction', 'omni', 'everywhere', 'eight'])) pattern = null; // a "ninja star" is the weapon
  const animSet = pickOpt(ANIMS, t);
  // no shape word: rain, surround or an amount ("5 lightning") falls from the sky; a move suggests one
  if (!ks && (pattern === 'rain' || pattern === 'surround' || amt.count)) shape = 'strike';
  else if (!ks && animSet && animSet !== 'flip') shape = { leap: 'ring', stomp: 'ring', spin: 'ring', dance: 'ring', punch: 'cone', point: 'beam', cast: 'strike', throw: 'projectile', swing: 'cone', kick: 'cone', roar: 'ring', float: 'orbit', charge: 'beam' }[animSet];
  const anim = animSet || (W && shape === 'cone' ? 'swing' : SHAPE_ANIM[shape]);
  // elements: the best match leads; up to two more come along as extras ("fire and lightning")
  const scored = Object.keys(ELEMENTS).map(k => [k, score(ELEMENTS[k].words, t)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
  let elem = scored[0]?.[0], ke = !!elem;
  // no element named: a weapon is steel (or silly), otherwise the shape suggests one (a laser is light, a tornado is wind…)
  if (!ke) elem = W ? (W.silly ? 'silly' : 'steel') : ks ? { ring: 'lightning', cone: 'fire', beam: 'light', strike: 'fire', dash: 'wind', vortex: 'gravity', projectile: 'fire', orbit: 'light', trap: 'fire' }[shape] : Object.keys(ELEMENTS)[h % 10];
  const elems = scored.slice(1, 3).map(x => x[0]);
  let [eff, kf] = pick(EFFECTS, t, h, 11);
  if (!kf) eff = shape === 'vortex' ? 'pull' : elem === 'gravity' ? 'pull' : elem === 'earth' ? 'launch' : elem === 'wind' ? 'spin' : 'push';
  const S = SHAPES[shape], E = ELEMENTS[elem];
  let power = S.power, radius = S.radius, range = S.range, cd = S.cd, stun = 1.5;
  // adjectives trade one stat for another; nothing is free
  if (has(t, ['big', 'huge', 'giant', 'massive', 'mega', 'enormous', 'wide', 'gigantic', 'colossal'])) { radius *= 1.3; power *= 0.86; }
  if (has(t, ['tiny', 'small', 'mini', 'little', 'focused', 'precise', 'sharp'])) { radius *= 0.75; power *= 1.12; }
  if (has(t, ['fast', 'quick', 'rapid', 'speed', 'instant', 'swift', 'spam'])) { cd *= 0.72; power *= 0.85; }
  if (has(t, ['strong', 'power', 'ultra', 'super', 'deadly', 'ultimate', 'insane', 'op ', 'max', 'destroy', 'mighty', 'legendary', 'god', 'op', 'doom'])) { power *= 1.2; cd *= 1.35; }
  if (has(t, ['long', 'far', 'snipe', 'distant', 'range'])) { range *= 1.2; power *= 0.92; }
  // element perks (the leading element, and a smaller share for the extras)
  const perk = (el, k) => {
    if (el === 'wind') { radius *= 1 + 0.15 * k; range *= 1 + 0.15 * k; }
    if (el === 'water') radius *= 1 + 0.2 * k;
    if (el === 'sound') { range *= 1 + 0.15 * k; radius *= 1 + 0.08 * k; }
    if (el === 'light') power *= 1 + 0.08 * k;
    if (el === 'steel') power *= 1 + 0.05 * k;
    if (el === 'lightning' || el === 'poison') stun += 0.7 * k;
    if (el === 'nature') stun += 0.5 * k;
    if (el === 'ice') stun += 0.3 * k;
  };
  perk(elem, 1); for (const x of elems) perk(x, 0.5);
  if (W) { power *= W.m[0]; if (shape === 'cone') radius *= W.m[1]; else range *= W.m[1]; cd *= W.m[2]; }
  // the balancing budget: bigger, harder hits wait longer. A custom attack lands a bit above the best shop moves.
  power = Math.min(20, Math.max(10, power)); radius = Math.min(6.8, Math.max(1.1, radius)); range = Math.min(24, range);
  const area = shape === 'beam' || shape === 'dash' || shape === 'projectile' ? 1 : radius / S.radius;
  cd = Math.max(cd, 6.6 * (power / 16) * Math.sqrt(area) * (stun > 1.8 ? 1.12 : 1) * (elem === 'ice' ? 1.1 : 1));
  cd = Math.min(12, Math.max(4.5, cd));
  // extras: more hits per use means less power per hit and a longer wait (and the same person can only be hit 3 times per use)
  let combo = 0, clones = 0;
  if (trick === 'combo') { combo = amt.combo || (has(t, ['double', 'twice', 'two times']) ? 2 : 3); power *= { 2: 0.8, 3: 0.68, 4: 0.6, 5: 0.54 }[combo]; cd *= 1 + 0.15 * (combo - 1); }
  if (trick === 'clone') { clones = amt.clones || 2; power *= 0.86 ** clones; cd *= 1 + 0.125 * clones; }
  if (trick === 'decoy') cd *= 1.15;
  let count = amt.count;
  if (pattern) {
    power *= PAT_COST[pattern][0]; cd *= PAT_COST[pattern][1];
    if (count && PAT_COUNTED[pattern]) { const x = count / PATTERNS[pattern].n; if (x > 1) { power *= x ** -0.35; cd *= 1 + 0.05 * (count - PATTERNS[pattern].n); } }
    else count = 0;
  } else if (shape === 'orbit') { const n = count || 3; power *= (n / 3) ** -0.42; count = n; }
  else if (shape === 'trap') { const n = count || 1; power *= n ** -0.3; cd *= 1 + 0.08 * (n - 1); count = n; }
  else if (count) { power *= count ** -0.42; cd *= 1 + 0.06 * (count - 1); }
  if (homing) { power *= 0.88; cd *= 1.12; }
  if (boom) { power *= 0.9; cd *= 1.1; }
  power *= 0.93 ** elems.length;
  if (anim === 'leap' || anim === 'flip') cd *= 0.95; // you have to get close and wait for the landing
  if (chg) power *= 0.88; // a full charge hits up to 1.5x as hard
  if (tele) { power *= 0.92; cd *= 1.12; }
  if (onhit) { power *= 0.9; cd *= 1.08; }
  if (passive) power *= 0.85;
  power = Math.max(6, power); cd = Math.min(15, Math.max(4.5, cd));
  // the strength you paid for
  const TT = FORGE_TIERS[tier - 1]; power *= TT.p; cd *= TT.c;
  if (passive) cd = Math.max(3.5, cd * 0.8); // it goes off on a push, so it can't be spammed anyway
  const thrown = W && shape === 'projectile' ? 'on' : null;
  const out = {
    text: raw, name: forgeName(raw, { elem, elems, shape, weapon, thrown, homing, boom, count, clones, onhit, tele, chg, passive, ke }), icon: W ? W.icon : E.icon, color: E.color, elem, elems, shape, eff,
    power: r1(power), radius: r1(radius), range: r1(range), cd: r1(cd), stun: r1(stun),
    trick, combo, clones, count, pattern, anim, animSet: !!animSet,
    weapon, thrown, homing, boom, ret: weapon === 'boomerang' && thrown ? 'on' : null, capped: amt.capped,
    chg, tele, passive, onhit, lvl: tier,
    guessed: !(ke || ks || kf || trick || pattern || animSet || weapon || homing || boom || chg || tele || onhit),
  };
  out.price = forgePrice(out);
  return out;
}
// the price follows how strong it is: hard hits, many hits, long reach, short waits and extra powers cost more
const REACH_K = { ring: 1, cone: 0.95, beam: 1.1, strike: 1.1, dash: 1, vortex: 1.05, projectile: 1.05, orbit: 0.95, trap: 0.9 };
const TIER_BASE = [450, 800, 1250, 1800];
export function forgePrice(f) {
  // extras: each power counts one, more hits count by how many
  let x = 0;
  for (const k of ['homing', 'boom', 'onhit', 'tele', 'chg', 'passive', 'weapon', 'pattern']) if (f[k]) x += 1;
  x += 0.6 * (f.elems?.length || 0);
  if (f.trick === 'combo') x += 0.5 * (f.combo - 1); else if (f.trick === 'clone') x += 0.5 * (f.clones || 2); else if (f.trick === 'decoy') x += 1;
  if (f.count > 1 && !f.pattern) x += 0.8 * Math.log2(f.count);
  // and a little for reach
  const S = SHAPES[f.shape] || SHAPES.ring, reach = (REACH_K[f.shape] || 1) * (f.radius / S.radius) ** 0.3;
  const p = TIER_BASE[(f.lvl || 2) - 1] * reach * (1 + 0.22 * x);
  return Math.round(Math.min(6000, Math.max(250, p)) / 50) * 50;
}

// a name: short texts keep the player's own words; long ones get a tidy name built from what was understood
const SHAPE_NOUN = { ring: 'Nova', cone: 'Blast', beam: 'Beam', strike: 'Strike', dash: 'Dash', vortex: 'Vortex', projectile: 'Orb', orbit: 'Orbit', trap: 'Mine' };
function forgeName(raw, x) {
  const ws = raw.replace(/^(a|an|the|my|i want|make|give me|create|take|grab|use|summon)\s+/i, '').split(' ').filter(Boolean);
  let name;
  if (ws.length <= 4) name = ws.join(' ');
  else {
    // the thing itself, then as many describing words as fit: element first, then homing, then exploding
    name = x.weapon ? WEAPONS[x.weapon].label : SHAPE_NOUN[x.shape];
    for (const a of [x.onhit ? ONHIT[x.onhit].label : '', x.weapon && !x.ke ? '' : ELEMENTS[x.elem].label, x.homing ? 'Homing' : '', x.boom ? 'Exploding' : '', x.tele ? 'Blink' : '', x.chg ? 'Charged' : '']) if (a && (a + ' ' + name).length <= 24) name = a + ' ' + name;
    if (x.count > 1 && x.shape !== 'orbit' && x.shape !== 'trap') name = x.count + ' ' + name + (x.weapon ? 's' : '');
  }
  if (x.passive && !/\s/.test(name.trim())) name = 'Ever ' + name;
  name = name.replace(/[^\p{L}\p{N}' -]/gu, '').trim().slice(0, 28) || (ELEMENTS[x.elem].label + ' ' + SHAPE_NOUN[x.shape]);
  return name.replace(/\b\p{L}/gu, c => c.toUpperCase());
}

// plain-language summary for the shop
export function describeForge(f) {
  const S = SHAPES[f.shape] || SHAPES.ring, E = ELEMENTS[f.elem] || ELEMENTS.fire, X = EFFECTS[f.eff] || EFFECTS.push, n = f.count || 0;
  const reach = f.shape === 'ring' ? `${f.radius} m all around you` : f.shape === 'cone' ? `${f.radius} m in front of you` : f.shape === 'beam' ? `up to ${f.range} m away` :
    f.shape === 'strike' ? `${f.radius} m wide, up to ${f.range} m away` : f.shape === 'dash' ? `${f.range} m dash` : f.shape === 'projectile' ? `flies up to ${f.range} m` :
    f.shape === 'orbit' ? `${n || 3} pieces circle you for 3.5 s` : f.shape === 'trap' ? `${n > 1 ? n + ' mines wait' : 'waits'} up to 10 s` : `${f.radius} m wide, lasts 2.5 s`;
  const els = [E.label, ...(f.elems || []).map(e => ELEMENTS[e]?.label)].filter(Boolean).join(' + ');
  const ex = forgeExtras(f).map(e => e.icon + ' ' + e.label).join(' · ');
  return [`${S.label} · ${els}`, `${X.label}, ${E.perk}`, `Reach: ${reach}`, `Power ${f.power} · knocks over for ${f.stun} s · every ${f.cd} s`].concat(ex ? [ex] : []);
}

// the extras as short tags for the shop
export function forgeExtras(f) {
  const out = [];
  if (f.weapon && WEAPONS[f.weapon]) out.push({ icon: WEAPONS[f.weapon].icon, label: WEAPONS[f.weapon].label + (f.thrown ? (f.ret ? ' (comes back)' : ' (thrown)') : '') });
  if (f.homing) out.push({ icon: '🎯', label: 'Homing' });
  if (f.boom) out.push({ icon: '💥', label: 'Explosive' });
  for (const e of f.elems || []) if (ELEMENTS[e]) out.push({ icon: ELEMENTS[e].icon, label: '+ ' + ELEMENTS[e].label });
  if (f.count > 1 && !f.pattern) out.push({ icon: '🔢', label: f.shape === 'orbit' ? `${f.count} orbiting` : f.shape === 'trap' ? `${f.count} mines` : `×${f.count}` });
  if (f.trick) out.push({ icon: TRICKS[f.trick].icon, label: f.trick === 'combo' ? `Combo ×${f.combo}` : f.trick === 'clone' ? `${f.clones || 2} ${TRICKS.clone.label}` : TRICKS[f.trick].label });
  if (f.pattern) { const n = f.count && PAT_COUNTED[f.pattern] ? f.count : PATTERNS[f.pattern].n; out.push({ icon: PATTERNS[f.pattern].icon, label: PATTERNS[f.pattern].label + ' (' + n + ')' }); }
  if (f.anim && ANIMS[f.anim]) out.push({ icon: ANIMS[f.anim].icon, label: ANIMS[f.anim].label });
  if (f.chg) out.push({ icon: '🔋', label: 'Chargeable' });
  if (f.tele) out.push({ icon: '✨', label: 'Teleport' });
  if (f.passive) out.push({ icon: '♾️', label: 'Passive: your push' });
  if (f.onhit && ONHIT[f.onhit]) out.push({ icon: ONHIT[f.onhit].icon, label: ONHIT[f.onhit].label + ' on hit' });
  if (f.capped) out.push({ icon: '⚠️', label: String(f.capped) });
  return out;
}

// turn a flying thing's velocity toward a direction by at most maxA radians, keeping its speed. Straight behind,
// it turns round sideways (a U-turn arc) rather than through the floor. Used by the host and the client alike.
export function steerVec(vx, vy, vz, ex, ey, ez, maxA) {
  const sp = Math.hypot(vx, vy, vz) || 1, el = Math.hypot(ex, ey, ez) || 1, ux = vx / sp, uy = vy / sp, uz = vz / sp, tx = ex / el, ty = ey / el, tz = ez / el;
  const ang = Math.acos(Math.max(-1, Math.min(1, ux * tx + uy * ty + uz * tz))); if (ang < 1e-4) return [vx, vy, vz];
  let ax = uy * tz - uz * ty, ay = uz * tx - ux * tz, az = ux * ty - uy * tx, al = Math.hypot(ax, ay, az);
  // a sharp turn (more than a right angle) goes round sideways, about the vertical, never through the floor
  if (al < 1e-3 || ang > 1.6) { ax = 0; ay = uz * tx - ux * tz >= 0 ? 1 : -1; az = 0; al = 1; }
  ax /= al; ay /= al; az /= al;
  const a = Math.min(ang, maxA), c = Math.cos(a), s = Math.sin(a), kd = ax * ux + ay * uy + az * uz;
  return [(ux * c + (ay * uz - az * uy) * s + ax * kd * (1 - c)) * sp, (uy * c + (az * ux - ax * uz) * s + ay * kd * (1 - c)) * sp, (uz * c + (ax * uy - ay * ux) * s + az * kd * (1 - c)) * sp];
}

// what bots type when they splash out
export const BOT_FORGE = ['giant fire tornado that sucks people in', 'laser beam of pure lightning', 'meteor strike from the sky', 'banana dash',
  'ice breath', 'thunder clap shockwave', 'black hole', 'rocket uppercut of doom', 'toxic slime wave', 'holy light beam', 'earthquake stomp', 'duck cannon',
  'meteor rain', 'ninja shadow clone punch', 'triple fire punch combo', 'exploding banana decoy', 'lightning laser in all directions', 'spinning ice burst',
  'wizard spell of fire spiral', 'backflip thunder cross', 'dance party confetti surround', 'leap and slam earthquake',
  'homing sword throw with lightning', '5 lightning strikes', '3 clones ice punch', 'explosive boomerang', 'orbiting fire swords', 'ice mines x3',
  'homing fireball x3', 'giant hammer slam', 'chargeable sword swing', 'teleport punch', 'axe swing that makes lightning', 'fire punch on hit explosion', 'shuriken spread', 'axe swing of thunder', 'poison dagger throw', 'frying pan bonk', 'four lightning orbs that home in'];
