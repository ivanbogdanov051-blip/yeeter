// Where the game is running.
// The site (index.html, GitHub Pages) loads these modules as they are, so ARENA is false there.
// tools/build-arena.mjs bundles the same modules into arena/game.js with __ARENA__ defined as true: that build uses IU's
// rooms, IU's storage and ready-made player names. Everything else (graphics, rules, rewards, modes) is the same code.
// (Code that must not even be in the Arena file checks typeof __ARENA__ itself, so the bundler drops it.)
export const ARENA = typeof __ARENA__ !== 'undefined';
// IU Arena adds globalThis.IUArena in a published game. In IU's preview (and on the site) it may be missing.
export const getIU = () => globalThis.IUArena || null;
