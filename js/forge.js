// Attack Forge: turns a player's description ("a fire tornado that sucks people in") into a custom attack.
// It runs entirely in the game, with no server or AI service: it reads keywords for the shape, element and effect,
// then balances the numbers on a fixed budget so a custom attack is strong and flashy but never broken.
// The same text always gives the same attack, so the shop preview matches what you buy.

export const FORGE_COST = 3000, REFORGE_COST = 300, FORGE_MAX = 80;

const ELEMENTS = {
  fire: { words: ['fire', 'flame', 'burn', 'lava', 'hot', 'inferno', 'magma', 'blaze', 'heat', 'ember', 'phoenix', 'rocket', 'explo'], color: '#ff6a1f', icon: '🔥', label: 'Fire', perk: 'sets them on fire' },
  ice: { words: ['ice', 'frost', 'snow', 'freez', 'cold', 'frozen', 'blizzard', 'glacier', 'chill', 'winter'], color: '#8fe3ff', icon: '❄️', label: 'Ice', perk: 'freezes them for a moment' },
  lightning: { words: ['lightning', 'thunder', 'electric', 'shock', 'zap', 'storm', 'volt', 'spark', 'plasma', 'tesla'], color: '#ffe14d', icon: '⚡', label: 'Lightning', perk: 'stuns them longer' },
  wind: { words: ['wind', 'air', 'gust', 'hurricane', 'breeze', 'cyclone', 'typhoon', 'sky', 'cloud', 'tornado', 'twister', 'whirlwind'], color: '#d9f7ff', icon: '🌪️', label: 'Wind', perk: 'reaches further' },
  gravity: { words: ['gravity', 'black hole', 'void', 'space', 'dark', 'shadow', 'cosmic', 'star', 'galaxy', 'singularity', 'magnet', 'doom', 'death', 'evil'], color: '#a66bff', icon: '🌌', label: 'Gravity', perk: 'drags them around' },
  water: { words: ['water', 'wave', 'tsunami', 'splash', 'ocean', 'sea', 'tide', 'bubble', 'rain', 'flood'], color: '#3fa9ff', icon: '🌊', label: 'Water', perk: 'hits a wider area' },
  earth: { words: ['earth', 'rock', 'stone', 'quake', 'ground', 'boulder', 'mountain', 'sand', 'mud', 'crystal', 'meteor', 'comet', 'asteroid'], color: '#c08a4e', icon: '🪨', label: 'Earth', perk: 'smashes walls harder' },
  poison: { words: ['poison', 'toxic', 'slime', 'acid', 'venom', 'goo', 'gas', 'stink', 'zombie', 'sludge'], color: '#8ee34b', icon: '☣️', label: 'Poison', perk: 'leaves them dizzy longer' },
  light: { words: ['light ', 'holy', 'sun', 'angel', 'divine', 'rainbow', 'glow', 'radiant', 'shine'], color: '#fff6c2', icon: '✨', label: 'Light', perk: 'knocks them extra far' },
  silly: { words: ['banana', 'duck', 'fish', 'chicken', 'cheese', 'pizza', 'taco', 'cat', 'dog', 'funny', 'silly', 'meme', 'toast', 'cake', 'sock'], color: '#ff6bcb', icon: '🤪', label: 'Silly', perk: 'drops a banana peel on them' },
};
// shape: how it reaches people. base numbers are balanced against each other
const SHAPES = {
  ring: { words: ['ring', 'wave', 'shockwave', 'nova', 'explo', 'burst', 'around', 'circle', 'aura', 'stomp', 'shout', 'scream', 'roar', 'clap'], label: 'Burst around you', power: 16, radius: 4.6, range: 0, cd: 7 },
  cone: { words: ['cone', 'breath', 'spray', 'fan', 'blow', 'sneeze', 'flamethrower', 'spit', 'shotgun', 'cannon', 'punch', 'fist', 'slap', 'swing', 'sword', 'hammer', 'kick'], label: 'Cone in front', power: 17, radius: 6.5, range: 0, cd: 6.5 },
  beam: { words: ['beam', 'laser', 'ray', 'shoot', 'bolt', 'arrow', 'bullet', 'missile', 'snipe', 'zap', 'lance', 'spear', 'throw', 'fireball', 'ball'], label: 'Long-range beam', power: 14, radius: 1.3, range: 18, cd: 7.5 },
  strike: { words: ['meteor', 'strike', 'drop', 'from above', 'falling', 'airstrike', 'comet', 'smite', 'bomb', 'nuke', 'orbital', 'pillar'], label: 'Strike where you aim', power: 18, radius: 3.6, range: 18, cd: 8 },
  dash: { words: ['dash', 'charge', 'rush', 'tackle', 'lunge', 'ram', 'zoom', 'sprint', 'bull', 'train', 'rocket', 'teleport'], label: 'Dash through people', power: 16, radius: 1.5, range: 11, cd: 6.5 },
  vortex: { words: ['tornado', 'vortex', 'whirl', 'black hole', 'whirlpool', 'portal', 'trap', 'cage', 'zone', 'field', 'cloud', 'swamp'], label: 'Lingering vortex', power: 13, radius: 4.2, range: 14, cd: 9 },
};
const EFFECTS = {
  pull: { words: ['pull', 'suck', 'yank', 'drag ', 'dragg', 'magnet', 'attract', 'grab', 'hook', 'inhale', 'reel', 'in '], label: 'pulls them in' },
  launch: { words: ['launch', 'up', 'sky', 'uppercut', 'fly', 'rocket', 'moon', 'orbit', 'geyser', 'volcano', 'erupt', 'bounce', 'jump'], label: 'launches them up' },
  spin: { words: ['spin', 'twirl', 'twist', 'dizzy', 'swirl', 'blender', 'rotat'], label: 'spins them around' },
  push: { words: ['push', 'blast', 'knock', 'shove', 'repel', 'away', 'blow', 'smash', 'wave', 'punch', 'kick', 'bash'], label: 'blasts them away' },
};

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
// best-scoring key from a table by keyword hits (earlier words in the text count a bit more), else a pick by hash
function pick(table, t, h, salt) {
  let best = null, bs = 0;
  for (const k in table) {
    let s = 0;
    for (const w of table[k].words) { const i = t.indexOf(' ' + w); if (i >= 0) s += 2 - i * 0.02; }
    if (s > bs) { bs = s; best = k; }
  }
  if (best) return [best, true];
  const keys = Object.keys(table);
  return [keys[(h >>> salt) % keys.length], false];
}
const has = (t, ws) => ws.some(w => t.includes(' ' + w));
const r1 = (v) => Math.round(v * 10) / 10;

export function cleanForgeText(text) { return String(text || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, FORGE_MAX); }

export function forgeAttack(text) {
  const raw = cleanForgeText(text), t = ' ' + raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ', h = hash(t);
  const [shape, ks] = pick(SHAPES, t, h, 5);
  let [elem, ke] = pick(ELEMENTS, t, h, 0);
  // no element named: the shape suggests one (a laser is light, a tornado is wind…)
  if (!ke && ks) elem = { ring: 'lightning', cone: 'fire', beam: 'light', strike: 'fire', dash: 'wind', vortex: 'gravity' }[shape];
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
  // element perks
  if (elem === 'wind') { radius *= 1.15; range *= 1.15; }
  if (elem === 'water') radius *= 1.2;
  if (elem === 'light') power *= 1.08;
  if (elem === 'lightning' || elem === 'poison') stun += 0.7;
  if (elem === 'ice') stun += 0.3;
  // the balancing budget: bigger, harder hits wait longer. A custom attack lands a bit above the best shop moves.
  power = Math.min(20, Math.max(10, power)); radius = Math.min(6.8, Math.max(1.1, radius)); range = Math.min(22, range);
  const area = shape === 'beam' || shape === 'dash' ? 1 : radius / S.radius;
  cd = Math.max(cd, 6.6 * (power / 16) * Math.sqrt(area) * (stun > 1.8 ? 1.12 : 1) * (elem === 'ice' ? 1.1 : 1));
  cd = Math.min(12, Math.max(4.5, cd));
  // a name: the player's own words, tidied up
  const STOP = /^(that|which|who|to|and|with|of|for|it|then|so|but|from|the|in|on|at|into|by|like)$/i, ws = raw.replace(/^(a|an|the|my|i want|make|give me|create)\s+/i, '').split(' '), nw = [];
  for (const w of ws) { if (nw.length >= 2 && STOP.test(w)) break; nw.push(w); if (nw.length >= 4) break; }
  while (nw.length > 1 && STOP.test(nw[nw.length - 1])) nw.pop();
  let name = nw.join(' ');
  name = name.replace(/[^\p{L}\p{N}' -]/gu, '').trim().slice(0, 26) || (E.label + ' ' + SHAPES[shape].label.split(' ')[0]);
  name = name.replace(/\b\p{L}/gu, c => c.toUpperCase());
  return {
    text: raw, name, icon: E.icon, color: E.color, elem, shape, eff,
    power: r1(power), radius: r1(radius), range: r1(range), cd: r1(cd), stun: r1(stun),
    guessed: !(ke || ks || kf),
  };
}

// plain-language summary for the shop
export function describeForge(f) {
  const S = SHAPES[f.shape], E = ELEMENTS[f.elem], X = EFFECTS[f.eff];
  const reach = f.shape === 'ring' ? `${f.radius} m all around you` : f.shape === 'cone' ? `${f.radius} m in front of you` : f.shape === 'beam' ? `up to ${f.range} m away` :
    f.shape === 'strike' ? `${f.radius} m wide, up to ${f.range} m away` : f.shape === 'dash' ? `${f.range} m dash` : `${f.radius} m wide, lasts 2.5 s`;
  return [`${S.label} · ${E.label}`, `${X.label}, ${E.perk}`, `Reach: ${reach}`, `Power ${f.power} · knocks over for ${f.stun} s · every ${f.cd} s`];
}

// what bots type when they splash out
export const BOT_FORGE = ['giant fire tornado that sucks people in', 'laser beam of pure lightning', 'meteor strike from the sky', 'banana dash',
  'ice breath', 'thunder clap shockwave', 'black hole', 'rocket uppercut of doom', 'toxic slime wave', 'holy light beam', 'earthquake stomp', 'duck cannon'];
