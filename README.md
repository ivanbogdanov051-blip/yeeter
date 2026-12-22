# YEETER

Online 3D ragdoll brawler. Grab people, charge throws, and be the last one standing.

## Run it
- **Windows:** double-click `start.bat`. It opens http://localhost:8080.
- **Any OS:** `node serve.js` (or `python -m http.server 8080`), then open http://localhost:8080.
- Opening `index.html` directly from disk will **not** work, because browsers block ES modules on `file://`.

## Play online with friends
Matches are peer-to-peer (PeerJS), so the people you play with need to reach the same page, not your computer:
- **Same Wi-Fi:** share the "Same Wi-Fi" address that `serve.js` prints.
- **Anywhere:** upload the folder to any static host, such as GitHub Pages, Netlify Drop or Cloudflare Pages. No backend is needed.
- Click **Host Online**, then send the room code or the copied invite link. Friends click **Join**.
- Bots can be added or removed in the lobby panel (host only), with Easy, Normal or Hard difficulty.

## Controls
| Action | Desktop | Mobile |
|---|---|---|
| Move / look | WASD + mouse | left stick / drag right side |
| Jump | Space | JUMP |
| Grab (hold), release to drop | Left mouse / E | GRAB |
| Charge throw or push | Right mouse / R (hold, release) | 💥 |
| Slide tackle (while running) | C / Ctrl | ⤓ |
| Hang on a ledge | jump at it, hold grab | hold ✊ |
| Climb up / wall-jump | Space (while hanging / next to a wall in the air) | ⤒ |
| Dash / Kick / Clap / Ground-pound | Shift / F / Q / C in the air (after buying) | buttons appear |
| 1st / 3rd person | V | 👁 |
| Shop & vote | Tab | ☰ |

## Tips
- Got thrown? Hold grab as you fly past an edge to catch it (a "clutch save").
- Cyan pads launch you into the air, and supply drops fall from the sky during rounds.
- Grabbed? Mash jump fast and keep going: escape progress drains if you stop.
- The shop has 7 upgrades (Strength, Speed, Jump, Balance, Grip, Quick Hands, Heavyweight) and 13 moves, including Bear Hug, Human Cannonball, Glider, Kip-Up, Sticky Feet and Second Wind (one extra life per round).
- Graphics: High adds bloom and sky reflections, Medium keeps reflections, and Low turns off shadows for phones.
