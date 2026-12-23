# YEETER: notes for AI sessions

## Two ways the game ships, one source
- **Site (GitHub Pages):** `index.html` loads `js/*.js` as ES modules.
  - Three.js, cannon-es and PeerJS come from CDNs; the fonts come from Google Fonts.
  - Don't change this for IU Arena.
- **IU Arena:** `arena/` (index.html, game.js, style.css, fonts/) is **generated** by `tools/build-arena.mjs` from the same sources.
  - Never edit `arena/` by hand.
  - Arena-only behaviour hangs on `ARENA` from `js/env.js`: IU rooms in `js/iunet.js`, `IUArena.storage` in `js/store.js`, ready-made names.
  - Code that must not be in the Arena file at all (PeerJS, Worker) checks `typeof __ARENA__ === 'undefined'` in place, so esbuild drops it.

## Release order (every change)
1. Edit the sources (`js/`, `index.html`, `style.css`, `fonts/`).
2. Run `npm run release`: it builds `arena/` and runs `tests/arena/run.mjs`, the IU checks (about 20 min with software WebGL).
   - For quick work, run `npm run build:arena && node tests/arena/run.mjs static launch`.
3. Commit the sources **and** `arena/` together, then push to `main`.
   - Pushing source changes without rebuilding leaves IU Arena on the old build.
   - The `static` check fails when `arena/` is stale.
4. Check the commit is on GitHub: compare `git rev-parse HEAD` with `git ls-remote origin refs/heads/main`.

## Rules from IU Arena (guide v1) to keep
- The Arena file allows no imports, eval, workers, fetch, WebSocket, CDN or external fonts.
- Use only local PNG/JPEG/WebP/GIF/AVIF/MP3/WAV/OGG/WOFF/WOFF2 files.
- Stay at or under 96 files and 16 MiB.
- `globalThis.IUArenaTest` (state/save/progress/join/send/received) lives in `js/main.js`. It calls the game's own functions.
- The start button is `#bSolo` with `data-iu-start`.
- Input fields (IU review: `location.pathname`, `<textarea>`, `<input>`):
  - Every text field has `maxlength` and `autocomplete="off"`.
  - Handlers go on with `addEventListener`, never `el.oninput = …` or `on…=` attributes.
  - No forms. Enter and paste stay inside the game.
  - The Arena code field is 12 characters (set in `tools/build-arena.mjs`). A pasted code keeps only letters and digits.
  - `node tests/arena/run.mjs fields` checks all of this.
- Page addresses (`location.*`, `history.*`) are site-only, for invite links. Wrap them in `typeof __ARENA__ === 'undefined'` so they are not in `game.js`. The `static` check fails otherwise.
- In Arena, other players never receive the words typed into the Attack Forge.
  - `Server.lobbyMsg` sends `text: ''`. The owner keeps their own words in `app.myForgeText`.
  - Checked by `tests/arena/forge-privacy.mjs` (part of `net`).
- Don't simplify graphics for Arena or for software WebGL. Keep the menu answering clicks instead: `Engine.warm()` compiles shaders in batches.
- Rewards are not server-verified. The host is a player's browser, as on the site. Server rules would need IU's "Request server connection".
