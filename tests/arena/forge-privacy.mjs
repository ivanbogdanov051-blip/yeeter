// What another player receives about your Attack Forge attacks, from the game's own Server (js/host.js).
// In IU Arena (run with "arena": __ARENA__ defined, as tools/build-arena.mjs does) the lobby message carries each attack
// and its built name, but never the words its owner typed; on the site ("site") it stays as it was.
// usage: node tests/arena/forge-privacy.mjs arena|site   → prints one JSON line
const arena = process.argv[2] === 'arena';
if (arena) globalThis.__ARENA__ = true;
const { Server } = await import('../../js/host.js');
const { randomSafeName } = await import('../../js/config.js');

const server = new Server('ABCDE', true); // the public room: a player who moves here brings their attacks along
const got = { a: [], b: [] };
const SECRET = 'zork lightning ring';
// player A arrives from another room with an attack they made there (typed words included, as the game sends them)
const a = server.join({ name: randomSafeName(), color: '#ff0000', carry: { money: 250, forges: [{ text: SECRET, lvl: 1, key: 'Digit1', label: 'ZLR', paid: 450 }] } }, (m) => got.a.push(m), true);
const b = server.join({ name: randomSafeName(), color: '#00ff00' }, (m) => got.b.push(m), true);
for (let i = 0; i < 30; i++) server.update(1 / 60);
const lobbyB = got.b.filter(m => m && m.t === 'lobby').map(m => JSON.stringify(m)).join('');
const lobbyA = got.a.filter(m => m && m.t === 'lobby').at(-1);
const mine = lobbyA?.players.find(p => p.id === a)?.forges?.[0];
console.log(JSON.stringify({
  arena, ids: [a, b], forged: !!mine, name: mine?.name || '', label: mine?.label || '',
  nameToOther: !!mine && lobbyB.includes(mine.name), wordsToOther: /zork/i.test(lobbyB.replace(mine?.name || '\u0000', '')),
  wordsInOwnLobby: mine?.text === SECRET,
}));
process.exit(0);
