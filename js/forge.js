// Attack Forge: turns a player's description ("take a sword, throw it, it homes in and explodes with lightning")
// into a custom attack. It runs entirely in the game, with no server or AI service: it reads keywords for the shape,
// element(s), effect, weapon, amounts and extras, then balances the numbers on a fixed budget so a custom attack is
// strong and flashy but never broken. The same text always gives the same attack, so the shop preview matches.

import { PART_SRC } from './parts.js';
import { ARENA } from './env.js';

export const FORGE_MAX = 120, FORGE_SLOTS = 5, SELL_BACK = 0.6;
// how strong you buy it: more power for a little more wait, at a higher price
export const FORGE_TIERS = [
  { n: 'Weak', icon: '🥉', p: 0.72, c: 0.85 }, { n: 'Normal', icon: '🥈', p: 1, c: 1 },
  { n: 'Strong', icon: '🥇', p: 1.25, c: 1.06 }, { n: 'Max', icon: '👑', p: 1.5, c: 1.14 },
];
// keys you can put an attack on (everything else is already used: WASD, E, R, C, V, B, Space, Tab, arrows)
export const FORGE_KEYS = ['KeyQ', 'KeyF', 'KeyG', 'KeyT', 'KeyX', 'KeyZ', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'KeyY', 'KeyN', 'KeyM',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];
export const DEFAULT_KEYS = ['KeyQ', 'KeyF', 'KeyG', 'KeyT', 'KeyX'];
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

// ---------------------------------------------------------------- parts (js/parts.js)
// the keyword each kind of part stands for: the forge reads the part as that word, then adds the part's own name,
// colour, icon and trade-off on top
const PART_INJ = {
  weapon: { sword: 'sword', dagger: 'dagger', axe: 'axe', hammer: 'hammer', spear: 'spear', trident: 'trident', scythe: 'scythe', shuriken: 'shuriken', boomerang: 'boomerang', pan: 'skillet', bat: 'baseball bat', anchor: 'anchor', guitar: 'guitar' },
  elem: { fire: 'fire', ice: 'ice', lightning: 'lightning', wind: 'wind', gravity: 'gravity', water: 'water', earth: 'earth', poison: 'poison', light: 'holy', nature: 'nature', sound: 'sound', steel: 'steel', silly: 'silly' },
  shape: { ring: 'shockwave', cone: 'cone', beam: 'beam', strike: 'strike', dash: 'dash', vortex: 'vortex', projectile: 'projectile', orbit: 'satellite', trap: 'trap' },
  anim: { spin: 'pirouette', flip: 'somersault', leap: 'pounce', punch: 'jab', cast: 'ritual', dance: 'boogie', stomp: 'stomp', point: 'finger', throw: 'pitch', swing: 'cleave', kick: 'roundhouse', roar: 'howl', float: 'hover' },
  eff: { pull: 'yank', launch: 'erupt', spin: 'twirl', push: 'shove' },
  pat: { rain: 'downpour', fan: 'spread', cross: 'cross', star: 'omni', spiral: 'helix', line: 'zigzag', surround: 'encircle' },
  trick: { clone: 'doppel', decoy: 'hologram', combo: 'flurry' },
  power: { homing: 'homing', boom: 'explosive', tele: 'teleport', chg: 'chargeable' },
};
// the part kinds, as the shop's parts browser shows them
export const PART_CATS = [['weapon', 'Weapons', '⚔️'], ['elem', 'Effects', '✨'], ['shape', 'Attacks', '💥'], ['anim', 'Moves', '🤸'], ['eff', 'Knockback', '💨'], ['pat', 'Patterns', '🌀'], ['trick', 'Tricks', '🎭'], ['power', 'Powers', '🎯']];
const PART_ICON = { shape: { ring: '💥', cone: '👊', beam: '🔦', strike: '☄️', dash: '💨', vortex: '🌀', projectile: '🔮', orbit: '🪐', trap: '🪤' }, eff: { pull: '🧲', launch: '🚀', spin: '💫', push: '💨' },
  power: { homing: '🎯', boom: '💥', tele: '✨', chg: '🔋' } };
// small trade-offs, so two parts of the same kind still play a bit differently (none is simply better)
const TRAITS = ['', 'heavy', 'long', 'quick', 'stun'];
const WPAL = ['#ff5e3a', '#3dd6ff', '#ffd23f', '#a66bff', '#3ddc97', '#ff6bcb', '#e8eef6', '#ff8a3a', '#7affc8', '#ff3b5a'];
export const FORGE_PARTS = [];
for (const cat in PART_SRC) for (const base in PART_SRC[cat]) for (const e of PART_SRC[cat][base].split(',')) {
  const m = e.trim().match(/^([a-z0-9 ]+?)(?:@(\S+?))?(?:(#[0-9a-f]{6}))?(?:\+([a-z]+))?$/); if (!m) continue;
  const w = m[1].trim(), extra = m[4] ? (PART_INJ.elem[m[4]] || m[4]) : '', h = hash(w);
  const icon = m[2] || (cat === 'weapon' ? WEAPONS[base].icon : cat === 'elem' ? ELEMENTS[base].icon : cat === 'anim' ? ANIMS[base].icon : cat === 'pat' ? PATTERNS[base].icon : cat === 'trick' ? TRICKS[base].icon : PART_ICON[cat]?.[base] || '⭐');
  FORGE_PARTS.push({ w, cat, base, label: w.replace(/\b[a-z]/g, c => c.toUpperCase()), icon, color: m[3] || (cat === 'weapon' ? WPAL[h % WPAL.length] : null),
    inj: (PART_INJ[cat][base] + ' ' + extra).trim(), tr: TRAITS[h % TRAITS.length] });
}
const PART_ORDER = FORGE_PARTS.slice().sort((a, b) => b.w.length - a.w.length); // "laser sword" before "sword"
// find the parts in a description and put their keywords in their place
function readParts(t) {
  const found = [];
  for (const p of PART_ORDER) {
    for (const v of [p.w, p.w + 's', p.w + 'es']) {
      const i = t.indexOf(' ' + v + ' '); if (i < 0) continue;
      t = t.slice(0, i) + ' ' + p.inj + ' ' + t.slice(i + v.length + 2); found.push([i, p]); break;
    }
  }
  return [t, found.sort((a, b) => a[0] - b[0]).map(x => x[1])];
}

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
  const raw = cleanForgeText(text), [t0, parts] = readParts(' ' + raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ');
  let [onhit, t] = readOnHit(t0);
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
  // each part's own trade-off (the first three count)
  for (const p of parts.slice(0, 3)) {
    if (p.tr === 'heavy') { power *= 1.07; cd *= 1.08; } else if (p.tr === 'long') { radius *= 1.08; range *= 1.1; power *= 0.95; }
    else if (p.tr === 'quick') { cd *= 0.92; power *= 0.94; } else if (p.tr === 'stun') { stun += 0.3; power *= 0.96; }
  }
  // the parts that give the attack its look: its weapon, its element, and any other part with a colour or icon of its own
  const wp = parts.find(p => p.cat === 'weapon' && p.base === weapon), ep = parts.find(p => p.cat === 'elem' && p.base === elem), op = parts.find(p => p.cat !== 'weapon' && p.cat !== 'elem');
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
    text: raw, name: forgeName(raw, { elem, elems, shape, weapon, thrown, homing, boom, count, clones, onhit, tele, chg, passive, ke, wl: wp?.label, el: ep?.label, ol: parts.find(p => p.cat === 'shape')?.label }),
    icon: wp?.icon || (W ? W.icon : ep?.icon || op?.icon || E.icon), color: ep?.color || (scored.length ? E.color : wp?.color || op?.color || ep?.color || E.color),
    parts: parts.map(p => p.label), elem, elems, shape, eff,
    power: r1(power), radius: r1(radius), range: r1(range), cd: r1(cd), stun: r1(stun),
    trick, combo, clones, count, pattern, anim, animSet: !!animSet,
    weapon, thrown, homing, boom, ret: weapon === 'boomerang' && thrown ? 'on' : null, capped: amt.capped,
    chg, tele, passive, onhit, lvl: tier,
    guessed: !(parts.length || ke || ks || kf || trick || pattern || animSet || weapon || homing || boom || chg || tele || onhit),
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

// a name: short texts keep the player's own words; long ones get a tidy name built from what was understood.
// In IU Arena other players see the name over your head, so there it is always built from what was understood.
const SHAPE_NOUN = { ring: 'Nova', cone: 'Blast', beam: 'Beam', strike: 'Strike', dash: 'Dash', vortex: 'Vortex', projectile: 'Orb', orbit: 'Orbit', trap: 'Mine' };
function forgeName(raw, x) {
  const ws = raw.replace(/^(a|an|the|my|i want|make|give me|create|take|grab|use|summon)\s+/i, '').split(' ').filter(Boolean);
  let name;
  if (ws.length <= 4 && !ARENA) name = ws.join(' ');
  else {
    // the thing itself, then as many describing words as fit: element first, then homing, then exploding
    name = x.wl || (x.weapon ? WEAPONS[x.weapon].label : x.ol || SHAPE_NOUN[x.shape]);
    for (const a of [x.onhit ? ONHIT[x.onhit].label : '', x.weapon && !x.ke ? '' : x.el || ELEMENTS[x.elem].label, x.homing ? 'Homing' : '', x.boom ? 'Exploding' : '', x.tele ? 'Blink' : '', x.chg ? 'Charged' : '']) if (a && (a + ' ' + name).length <= 24) name = a + ' ' + name;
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
export const BOT_FORGE = ['napalm rapier', 'breakdance thunderclap', 'homing torpedo', 'kraken maelstrom', 'buzzsaw volley', 'chainsaw frenzy', 'gummy bear meteor shower', 'electric guitar sonic boom', 'giant fire tornado that sucks people in', 'laser beam of pure lightning', 'meteor strike from the sky', 'banana dash',
  'ice breath', 'thunder clap shockwave', 'black hole', 'rocket uppercut of doom', 'toxic slime wave', 'holy light beam', 'earthquake stomp', 'duck cannon',
  'meteor rain', 'ninja shadow clone punch', 'triple fire punch combo', 'exploding banana decoy', 'lightning laser in all directions', 'spinning ice burst',
  'wizard spell of fire spiral', 'backflip thunder cross', 'dance party confetti surround', 'leap and slam earthquake',
  'homing sword throw with lightning', '5 lightning strikes', '3 clones ice punch', 'explosive boomerang', 'orbiting fire swords', 'ice mines x3',
  'homing fireball x3', 'giant hammer slam', 'chargeable sword swing', 'teleport punch', 'axe swing that makes lightning', 'fire punch on hit explosion', 'shuriken spread', 'axe swing of thunder', 'poison dagger throw', 'frying pan bonk', 'four lightning orbs that home in'];

// 500 ideas for the shop's idea buttons (every one is a phrase the reader above understands)
export const FORGE_IDEAS = [
  'passive sword: my pushes are swings', 'passive fire punch: my pushes burn', 'always have an axe and my pushes are chops',
  'passive hammer: every push is a slam', 'passive lightning fist on push', 'passive ice punch: my pushes freeze',
  'chargeable sword swing that makes lightning', 'teleport behind them and punch', 'teleport hammer slam on hit geyser', '5 lightning',
  '8 homing fireballs', '3 clones ice punch', 'explosive boomerang', 'homing sword throw with lightning', 'poison bomb from above on hit geyser',
  'teleport spinning gravity field combo', 'mega water shield spiral', 'chargeable holy aura in a line', 'triple banana trap',
  'teleport triple toxic ray x2', 'fire nova in all directions', 'explosive giant meteor strike with a leap', 'triple mega rock drop with a spin',
  'teleport sword throw in a line', 'whirlpool that pulls people in', 'chargeable triple lightning shield', 'chargeable holy charge with a leap',
  'leaf tornado that sets them on fire', 'ninja poison dart in all directions', 'guitar smash', 'shadow punch combo', 'ninja whirlpool x2',
  'homing poison orb spiral', 'teleport triple mega fire pillar', 'triple giant sand blast that surrounds them', 'spinning holy light orb',
  'spinning tornado', 'giant lightning shield rain', 'spinning steel ram', 'mega poison punch rain', 'explosive water splash ring x5',
  'chargeable rock fist that homes in', 'bass drop shockwave with a spin', 'wind rush', 'ninja super rock drop', 'giant fish slap on hit explosion',
  'water splash ring combo', 'teleport triple gravity field spread', 'explosive fire nova with a leap', 'giant ice dash that homes in',
  'fire axe chop that spins them', 'roundhouse kick with a backflip', 'water beam with 3 clones', 'frost nova', 'chargeable ice trap with 3 clones',
  'explosive rock punch with a dance', 'triple mega poison landmine x5', 'rainbow laser on hit explosion', 'explosive fire punch that pulls people in',
  'chargeable triple laser beam on hit explosion', 'teleport super fire nova that spins them', 'chargeable giant laser beam with 2 clones',
  'ninja super magma meteor that pulls people in', 'spinning super orbiting shurikens', 'chargeable sonic punch combo',
  'triple rock barrier that surrounds them', 'chargeable super thunder clap with 3 clones', 'mega tornado', 'orbital laser strike that homes in',
  'uppercut spread', 'explosive rock drop', 'fire nova on hit geyser', 'ninja orbital laser strike', 'giant steel ram on hit freeze',
  'teleport mega frost nova that spins them', 'triple holy rune trap that surrounds them', 'super banana slap', 'chargeable explosive magma mine',
  'ninja toxic swamp', 'giant orbital laser strike', 'water shield', 'giant lightning cage with a leap', 'ninja super trident stab in a line',
  'ninja ice sword slash on hit geyser', 'teleport explosive falling anvil strike', 'teleport banana airstrike with a dance spread',
  'teleport giant frost claw', 'teleport mega lightning cage with 3 clones', 'ninja super ice punch that spins them', 'ninja poison punch x2',
  'mega holy aura that homes in', 'teleport mega water beam', 'teleport ninja steel lance that spins them', 'teleport triple giant magma meteor',
  'super holy light orb in all directions', 'ninja dance party that surrounds them', 'teleport giant dagger throw with a dance',
  'explosive giant fire breath spiral', 'teleport homing lightning arrow and a decoy', 'super fire dash with a roar', 'tornado trap',
  'triple shadow portal that pulls people in', 'teleport mega rocket tackle with a roar', 'teleport meteor strike that pulls people in',
  'teleport spinning giant holy burst x2', 'explosive orbital laser strike', 'mega fire kick in all directions', 'steel ram x5',
  'explosive super shadow ray combo', 'triple shadow dash with 2 clones', 'fireball', 'guitar smash on hit geyser',
  'chargeable explosive water splash ring', 'teleport ninja banana airstrike', 'triple tornado trap with a leap', 'homing rainbow laser',
  'mega lightning cage', 'mega thunder hammer smash spiral', 'frost nova on hit geyser', 'ninja frost claw', 'axe swing that makes lightning',
  'sand ball on hit explosion on hit freeze', 'teleport ninja scythe slash', 'mega meteor strike', 'teleport snowball spread',
  'giant battle cry on hit freeze', 'teleport triple banana dash that spins them', 'teleport spinning trident throw with 3 clones',
  'teleport scythe slash x5', 'super axe throw with 3 clones', 'guitar smash with 2 clones', 'chargeable ninja super lightning punch x3',
  'chargeable triple snowball', 'triple ice vortex on hit geyser', 'bear trap on hit geyser', 'explosive super steel ram',
  'triple holy rune trap with a leap', 'teleport ninja super fire nova on hit freeze', 'teleport triple poison cloud burst',
  'fish slap with 3 clones combo', 'ice trap with 3 clones that sets them on fire', 'homing rock drop with 2 clones', 'teleport ninja rock barrier x2',
  'rocket tackle', 'chargeable toxic swamp x5', 'teleport sand tornado', 'banana dash in all directions', 'lightning shield that spins them',
  'giant chicken missile x5', 'teleport explosive giant fireball', 'chargeable lightning dash x2', 'holy smite', 'ice vortex spread',
  'spinning fire pillar', 'chargeable homing giant steel ram rain', 'triple sand tornado that launches them up', 'teleport giant thunder clap',
  'teleport poison landmine on hit freeze', 'teleport spinning meteor ball in a line', 'explosive giant fire tornado',
  'homing water bubble and a decoy', 'ninja duck cannon that pulls people in', 'holy light beam with a backflip', 'chargeable steel ram and a decoy',
  'chargeable rock fist', 'teleport explosive rock drop', 'explosive poison landmine x2', 'teleport axe throw with a backflip',
  'teleport explosive super poison punch', 'chargeable triple mega frost claw', 'mega banana airstrike', 'lightning trap in all directions',
  'chargeable frost nova', 'teleport super steel claymore spread', 'snowball that sets them on fire', 'teleport tornado that makes lightning',
  'explosive bear trap spiral in all directions', 'ice vortex with a roar', 'mega hammer slam with a leap', 'teleport rock punch x3',
  'chargeable giant tornado trap', 'teleport shadow portal on hit freeze', 'toxic ray that pulls people in', 'super floating hammers with a backflip',
  'chargeable plasma beam', 'chargeable explosive plasma beam', 'thunder from above in all directions', 'triple floating hammers', 'sword throw',
  'triple fire punch x3', 'sonic scream on hit freeze', 'teleport ninja storm cloud that spins them', 'spinning mega sonic scream with a roar',
  'ice comet spread', 'teleport trident throw', 'mega sword swing x5', 'spinning lightning beam on hit freeze', 'battle cry with 2 clones',
  'mega fire mine', 'spinning ice vortex with a leap', 'teleport triple holy smite', 'teleport giant toxic swamp spread with a dance',
  'teleport giant sword swing', 'teleport giant shadow punch x5 on hit geyser', 'ninja holy smite', 'spinning dagger throw with a roar',
  'ninja poison lunge', 'teleport mega ice dash in a line', 'chargeable ninja giant bear trap', 'ninja tornado', 'teleport spinning lightning strike',
  'hammer throw x5', 'giant fire dash', 'explosive bass drop shockwave', 'giant ice dash x2', 'spinning fire kick x2', 'fire sword swing',
  'ninja poison bomb from above', 'teleport lightning orb with a dance', 'teleport steel blade slash', 'explosive holy aura that spins them',
  'fire laser that spins them', 'triple ice arrow in all directions', 'homing giant sword throw with a backflip', 'spinning baseball bat smash',
  'homing fire dash that makes lightning', 'giant ice sword slash that launches them up', 'chargeable spinning wind blast x3',
  'toxic swamp with a spin', 'super ice arrow on hit freeze', 'giant leaf burst with 2 clones', 'chargeable super tornado trap', 'fire tornado',
  'teleport poison punch', 'teleport mega poison lunge with a roar', 'giant rocket tackle that sets them on fire', 'mega steel lance x3',
  'chargeable floating hammers', 'chargeable guitar smash with a spin', 'mega pizza toss that homes in', 'teleport ninja super steel lance spread',
  'ninja fire pillar', 'leaf tornado with a spin', 'teleport rock barrier', 'spinning rock drop', 'spinning mega sonic punch with 2 clones',
  'teleport homing giant magma meteor spiral', 'teleport super rock throw x3', 'super water shield that surrounds them',
  'teleport super shadow ray in a line', 'teleport chicken missile', 'toxic breath', 'shuriken throw that surrounds them',
  'spinning holy charge in a line', 'cheese grenade on hit freeze', 'triple leaf tornado x2', 'banana bomb spiral',
  'ninja vine whip that surrounds them', 'ninja super banana bomb with 3 clones', 'chargeable storm cloud with a backflip',
  'super thorn burst that homes in with 2 clones', 'giant holy charge x2', 'chargeable explosive duck cannon on hit geyser', 'boomerang throw combo',
  'explosive holy sword slash', 'mega magma meteor', 'chargeable ninja lightning sword slash', 'shadow portal', 'chargeable mega lightning beam',
  'triple super holy charge combo', 'fire sword swing with 2 clones', 'spinning bear trap', 'chargeable ice trap', 'chargeable ninja shadow dash x2',
  'mega kamehameha that homes in', 'chargeable water splash ring', 'rock barrier with a spin', 'wind blast that spins them on hit freeze',
  'chargeable ice trap that surrounds them', 'teleport giant water splash ring', 'teleport triple fire laser x3',
  'mega poison cloud burst with a leap', 'lightning trap', 'teleport boomerang throw with a backflip', 'bear trap x2', 'rock drop on hit freeze',
  'giant shadow dash on hit geyser', 'teleport giant laser beam that homes in', 'triple shadow punch with a leap', 'teleport fire axe chop spread',
  'frost ray with a spin', 'super bass drop shockwave', 'teleport shadow portal', 'water shield on hit freeze', 'railgun that makes lightning',
  'teleport giant shadow portal that homes in x5', 'teleport triple thunder clap rain', 'chargeable spinning super ice comet x5',
  'chargeable rock punch', 'super sonic scream on hit geyser', 'super bear trap with a spin', 'giant ice beam', 'teleport wind rush',
  'ninja super poison landmine combo', 'chargeable vine whip', 'chargeable fire kick that launches them up', 'teleport triple rock throw spiral',
  'explosive baseball bat smash on hit freeze', 'spinning mega boomerang throw combo', 'super rocket tackle on hit geyser', 'super railgun x5',
  'poison orbs circling spread', 'chargeable giant lightning shockwave', 'explosive magma mine', 'triple fire axe chop with 3 clones',
  'chargeable water shield that spins them', 'teleport ice sword slash that homes in', 'orbiting bananas that homes in', 'super water beam rain',
  'thunder from above that sets them on fire', 'chargeable ninja orbiting shurikens', 'super chicken missile', 'chargeable giant magma mine',
  'triple giant soap bubble', 'chargeable triple wind rush that homes in', 'homing mega frost ray spread', 'teleport plasma missile',
  'teleport super ice vortex that pulls people in', 'rock punch on hit explosion', 'spinning banana trap that sets them on fire',
  'chargeable ninja giant lightning sword slash', 'spinning trident throw', 'teleport triple guitar smash with a spin', 'shadow dash on hit geyser',
  'teleport spinning snowball', 'super rock throw with a leap', 'chargeable rocket tackle with a dance', 'mega orbital laser strike with a dance',
  'ninja banana bomb with 3 clones', 'meteor strike', 'explosive whirlpool in all directions', 'ninja super poison dagger slash and a decoy',
  'boomerang throw x3', 'railgun x3', 'explosive holy light orb with a leap', 'ninja super chicken missile that spins them', 'ninja steel claymore',
  'teleport poison orb that spins them', 'teleport toxic ray with a leap', 'teleport ice arrow', 'teleport thunder hammer smash spiral',
  'teleport spinning giant sand ball spiral', 'chargeable giant rock drop that surrounds them', 'teleport giant tornado trap',
  'spinning wind blast x2', 'explosive giant frying pan throw', 'rock throw in a line', 'teleport giant lightning cage on hit freeze',
  'triple super anchor slam on hit explosion', 'ninja ice vortex', 'teleport lightning strike with 2 clones', 'chargeable triple toxic swamp spiral',
  'fire dash combo', 'spinning shadow orb that sets them on fire', 'teleport roundhouse kick with a roar', 'thorn burst', 'shadow orb',
  'explosive fire axe chop with 2 clones', 'ninja giant fish slap', 'explosive super gravity field that homes in',
  'orbiting fire swords with a backflip', 'teleport giant orbiting fire swords', 'axe throw', 'explosive giant whirlpool spiral', 'super rock drop',
  'explosive mega ice comet x5', 'explosive floating hammers spread', 'thorn burst rain with a leap', 'spear lunge x5', 'ninja giant train rush x2',
  'teleport super magma meteor', 'super fire mine with a spin', 'chargeable giant snowball with a dance rain', 'tornado',
  'teleport triple holy light orb with a spin', 'chargeable sand ball x3', 'fish slap combo', 'fire tornado that pulls people in', 'water bubble',
  'ninja orbiting fire swords', 'teleport lightning beam with a dance', 'chargeable fish slap spread', 'spinning battle cry on hit geyser in a line',
  'laser beam rain', 'meteor strike spread', 'explosive karate chop with a leap', 'triple mega sword throw',
  'teleport mega dance party spiral on hit geyser', 'ninja giant bull charge that surrounds them', 'spinning mega anchor slam in a line',
  'super poison bomb from above', 'teleport spinning dagger throw', 'chargeable steel blade slash', 'lightning orb on hit freeze',
  'teleport triple mega fire kick with 3 clones', 'teleport frying pan throw', 'shuriken throw with a dance',
  'explosive fire tornado in all directions', 'giant orbiting ice shards', 'chargeable giant sword throw', 'triple banana trap that spins them',
  'super steel claymore on hit freeze', 'lightning strike spread', 'chargeable super lightning dash', 'explosive fire dash with a leap',
  'railgun in a line', 'spinning blades x5', 'explosive giant lightning cage with a backflip', 'homing wind rush', 'teleport fire nova with a leap',
  'toxic ray', 'chargeable duck cannon', 'ninja poison orbs circling x3', 'holy sword slash that surrounds them', 'homing ice dash',
  'pizza toss spread', 'explosive lightning punch with a dance rain', 'explosive water splash ring with a dance',
  'super holy aura that makes lightning', 'explosive super toxic ray that surrounds them', 'explosive orbiting fire swords', 'tornado spread',
  'spinning shadow punch in all directions', 'chargeable holy smite x3', 'ninja poison cloud burst x3', 'mega poison landmine',
  'teleport triple fire mine', 'triple fireball', 'explosive poison dagger slash with a roar', 'giant banana dash in a line with a roar',
  'chargeable holy rune trap x3', 'chargeable homing giant frying pan throw', 'toxic breath with a leap', 'mega lightning trap in a line',
  'super lightning shield that homes in', 'anchor slam with a roar', 'sonic beam x5', 'anchor slam', 'steel blade slash that makes lightning',
  'tornado with a spin', 'teleport tornado with a leap', 'chargeable giant duck cannon spread', 'ninja plasma missile in a line',
  'super trident throw that spins them spread', 'mega sonic scream in all directions', 'sonic beam with a roar',
  'mega shadow ray that pulls people in', 'teleport holy light beam', 'teleport spinning guitar smash', 'mega kamehameha with 2 clones',
  'chargeable fire axe chop that surrounds them', 'guitar smash that sets them on fire x2', 'giant rock punch with 2 clones',
  'chargeable mega sand tornado with a leap', 'mega rock throw x2', 'explosive fireball x3', 'chargeable thunder from above on hit geyser',
  'railgun spread that sets them on fire', 'chargeable vine whip with a spin', 'teleport giant gravity field', 'chargeable sword swing',
  'poison landmine', 'chargeable shadow dash in a line', 'triple rock throw that homes in', 'triple shadow punch', 'giant sonic punch with a backflip',
  'chargeable shadow portal x3', 'explosive steel blade slash with a dance', 'teleport triple holy smite with a spin',
  'teleport super banana slap that homes in', 'teleport water shield with 3 clones', 'earthquake stomp on hit geyser', 'ninja super poison lunge',
  'teleport explosive super sonic punch', 'teleport dagger throw spread', 'teleport giant water beam with a leap',
  'teleport super fish slap that spins them', 'ninja fire tornado with a roar', 'mega holy aura and a decoy', 'spinning lightning dash x2',
  'chargeable ninja steel claymore', 'teleport triple duck cannon spiral', 'teleport poison dart on hit explosion',
  'teleport ninja banana trap in all directions', 'teleport super lightning strike', 'ice breath with 3 clones', 'spinning poison landmine rain',
  'teleport explosive duck cannon spiral', 'explosive thunder clap rain', 'chargeable shadow portal x2 that homes in'
];
