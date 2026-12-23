# YEETER

Online 3D ragdoll brawler. Grab people, charge throws, and be the last one standing.

## Run it
- **Windows:** double-click `start.bat`. It opens http://localhost:8080.
- **Any OS:** `node serve.js` (or `python -m http.server 8080`), then open http://localhost:8080.
- Opening `index.html` directly from disk will **not** work, because browsers block ES modules on `file://`.

## Play online
Matches are peer-to-peer (PeerJS), so the people you play with need to reach the same page, not your computer:
- **Same Wi-Fi:** share the "Same Wi-Fi" address that `serve.js` prints.
- **Anywhere:** upload the folder to any static host, such as GitHub Pages, Netlify Drop or Cloudflare Pages. No backend is needed.

**Play Online** puts everyone in one shared room:
- The first player to arrive hosts it, and everyone after joins them.
- Rounds start by themselves. Everyone votes on the map and on the mode (or 🎲 Random); bots don't get a mode vote.
- Bots fill in while fewer than 4 people are on, and step aside as people join.
- If the host leaves, the room moves to another player within a few seconds. Everyone keeps their cash, upgrades and forged attacks.
- If the room is full (8 players), you go to a second room.

**Private room** is for playing with just your friends:
- Click **Or host a new room for friends**, then send the room code or the copied invite link. Friends type the code and click **Join**.
- The host picks the game mode (or Random). Under **⚙ Room** they can add or remove bots (Easy, Normal or Hard) and turn chaos events on or off.

## IU Arena version (`arena/`)
The same game, packed for IU Arena. The site above keeps running from `index.html` as before.
- **Same code:** `arena/game.js` is built from the same `js/` files: graphics, rules, rewards, modes and the Attack Forge are identical.
- **Packaging:** one plain script with no imports, the fonts as local WOFF2 files (`fonts/`, SIL Open Font License), and no CDN, Google Fonts, PeerJS or workers.
- **Playing together:** **Play Online** and **Private room** use IU's rooms instead of PeerJS.
  - The host is still a player's browser and checks everything, exactly as on the site.
  - Private rooms use IU's 12-character room codes.
  - If the host leaves, IU picks a new one and everyone follows, keeping what they had.
- **Saving:** your look, name and settings go to `IUArena.storage` (key `progress.v1`). Money and upgrades last for the session, as on the site.
- **Names:** other players see your name and your attacks' names. So in Arena the name comes from ready-made words (🎲 for a new one), and attack names are built from the words the Forge understood.

### Building and checking it
Do this after **any** change to `js/`, `index.html`, `style.css` or `fonts/`, before committing:

```
npm install          # once: the bundler, three, cannon-es and the test browser
npm run release      # builds arena/ and runs every check (about 20 minutes on a computer without a graphics card)
```

- `npm run build:arena` only builds.
- `node tests/arena/run.mjs static launch` runs the quick checks.
- Commit `arena/` together with the sources. A push of `js/` changes without a rebuild leaves IU Arena on the old build. The `static` check catches that.
- The checks run with no network. They compare the Arena build with the original version (the CDN files are served from `node_modules`) and use a **local imitation** of IU's rooms and storage (`tests/arena/iu-mock.mjs`). Screenshots go to `tests/arena/out/`.

## Maps
| Map | Hazards |
|---|---|
| 🌋 Volcano Isle | Rising lava, lava bombs, a rock shelf that breaks off |
| ✈️ Sky Liner | Turbulence, propellers, wings that tear off, a crash landing |
| 🧊 Frozen Floe | Slippery ice tiles that crack and sink, blizzards |
| 🏗️ Wrecking Yard | Wrecking ball, spinning sweeper, conveyor belts, deck plates that get ripped away |
| 🌙 Moon Base | Low gravity, meteors, gravity flux, a crater rim that cracks off |
| 🏴‍☠️ Pirate Cove | A rocking ship, cannon fire, side walkways that get shot away |
| 🚂 Rail Rumble | Low bridges sweep the roofs (duck into a low car or hang off the side), sudden braking; in FFA the rear cars break away |
| 🏙️ Rooftop Rumble | Skylights you can throw people through, a girder to fight on, a news chopper whose downdraft blows you off |
| 🍳 Kitchen Chaos | Tiny brawlers on a giant counter: hot burners, a rolling pin to jump over, a toaster that launches you |
| 🕹️ Pinball Palace | Brawl on a pinball table: a steel ball rolling around, bumpers that bounce you, flippers that fling you up the table, a drain at the bottom |
| 🛕 Jungle Temple | Swinging logs, a rolling boulder (it warns you first), rope bridges over the river to a shrine island and a ruin |
| 🏰 Sky Castle | A castle on a cloud: thunderstorms with lightning strikes (watch the warning rings), launch pads, rainbow bridges to cloud islands |
| 🪩 Neon Disco | A light-up dance floor: when the music stops, every tile but the called colour drops away; laser shows you have to jump; a stage that never breaks |
| 🌪️ Twister Farm | A tornado roams the farm, pulls you in, spins you up and throws you out (hide in the barn); windmill sails that swat you; corn rows and hay bales |
| 👻 Haunted Graveyard | Ghosts drift through the tombstones and shove you; at midnight the lights dim and hands burst out of the ground; a plank bridge to a ruined chapel |

## Modes
In a private room the host picks one (or Random); in the online room everyone votes. **Free For All**, **King of the Hill**, **Race**, **Hot Potato**, **Gold Rush**, plus:
- **🎯 Bounty Brawl:** everyone respawns. Knocking someone off scores 1 point, the leader carries a bounty worth 3, and falling off on your own costs 1. First to 15, or the most points when time runs out.
- **Team modes (Red vs Blue):** teams are split evenly (people spread across both sides), you spawn on your side of the map, and you can't shove, grab or blast your own team. Your body is tinted your team's colour.
  - **🛡️ Team Brawl:** no respawns. The last team with anyone standing wins.
  - **⚔️ Team Knockout:** everyone respawns. Each knockout scores for the other team, and so does falling off on your own. First to 15.
  - **🚩 Flag Rush:** a flag appears in the middle of the map. Grab it and carry it into your base ring, or throw it to a teammate. You're a bit slower while you carry it, and knocking the carrier over makes them drop it. First to 5 captures. A flag that sits untouched goes back to the middle, and the bases never crumble.
- **🧟 Infection:** one or two players start as zombies. A zombie that holds a human for 1.3 s turns them, so mash Space to break free, or have a friend knock the zombie off you. Falling off also turns you. Humans who survive the 2 minutes win.

## Attack Forge: your 5 attacks
The shop has no ready-made attack moves any more. Instead you make up to **5 attacks of your own**. Describe one (or tap one of the 500 ideas; the dice button deals 10 new ones), for example "fire sword swing combo 5", "5 lightning", "3 clones ice punch" or "take a sword and throw it, it homes in and explodes with lightning". The shop shows exactly what you'll get and what it costs before you pay.
- **Price by strength:** pick Weak, Normal, Strong or Max. Stronger hits cost more, and so does each extra (homing, clones, a combo, teleport and so on). A plain Weak fireball is $450. A Max homing exploding sword with lightning is about $3500.
- **Your own key:** each attack gets a key you choose: Q, F, G, T, X, Z, H, J, K, L, U, I, O, P, Y, N, M or 1–0. Keys the game already uses (WASD, Space, E, R, C, V, Tab) can't be picked, and two attacks can't share one. The bar at the bottom of the screen shows your attacks, their keys and their cooldowns.
- **Phone buttons:** give each attack a button name of up to 3 letters. If you name your "fire sword swing combo 5" **S**, its button says S. Each attack has its own button, which dims while it cools down.
- **Sell:** selling an attack frees its slot and gives back 60% of what you paid. You can change a key or button name for free anytime.

The game builds the attack itself. There's no AI service and no internet needed, and it costs nothing to run. It reads keywords from your description to pick:
- **a shape:** a burst around you, a cone, a long beam, a strike where you aim, a dash, a lingering vortex, a **projectile** (an orb, or a thrown weapon), pieces that **orbit** around you, or **mines** that wait for someone to step on them.
- **elements:** fire, ice, lightning, wind, gravity, water, earth, poison, light, nature, sound, steel or silly. Name more than one ("fire and ice sword") and up to two extra elements come along, each adding its effect.
- **an effect:** blast away, pull in, launch up or spin.

You can add extras by typing them or tapping the chips under the text box:
- **a weapon:** sword, dagger, axe, hammer, spear, trident, scythe, shuriken, boomerang, frying pan, bat, anchor or guitar. You swing it, or say "throw it" and it flies, spinning. A boomerang flies through people and comes back to your hand.
- **homing:** it steers toward the nearest person in front of you ("homing", "it will home", "seeking").
- **explosive:** it blows up where it lands and smashes more of the map.
- **amounts:** a number sets how many. "5 lightning" is 5 strikes, "3 clones" is 3 clones, "punch 4 times" is a 4-hit combo, and "x3" copies the attack 3 times. The most is 8 copies, 6 clones or a 5-hit combo.
- **a trick:** ghost **clones** copy the attack (2, or as many as you say); a **decoy** makes you invisible and leaves a fake you that blows up when someone comes close; or a **combo** fires it 2–3 times in a row.
- **a pattern:** rain (5 spots), fan, cross, star (8 directions), spiral, a line of blasts, or surround the target.
- **power options**, which can be combined ("chargeable sword swing", "chargeable teleport punch that makes lightning"):
  - **chargeable:** hold the key to charge, then let go. A full charge (about 1.2 s) hits much harder and says CHARGED!. While you charge, a bar under your crosshair fills in the attack's colour with its name (MAX! when it's full). A weapon attack draws the weapon back over your shoulder, glowing and growing as it charges, with energy streaming into your hand and rings tightening at your feet.
  - **teleport:** you blink up to whoever you're aiming at (or 8 m ahead), then the attack goes off. It stops at walls and needs floor to land on.
  - **effect on hit:** "makes lightning", "on hit explosion", "freezes", "sets on fire" or "geyser". Something extra happens wherever it hits someone, such as a sword swing that calls down lightning.
  - **passive:** "you always have a sword and your pushes are now swings". You carry the weapon all the time, and your push becomes the attack (no key needed). While it cools down, a push is a normal push.
- **a move:** the animation you do when you use it: spin, backflip, leap and slam, punch, kick, swing, throw, spellcast, roar, float, dance, stomp or point. A leap goes off when you land, and getting knocked over mid-move cancels the attack.

**1,131 parts.** Under the description, the parts browser has 8 tabs: Weapons, Effects, Attacks, Moves, Knockback, Patterns, Tricks and Powers. There is also a search box. Tap a part to add it to your description, and tap it again to take it out. Some examples:
- **247 weapons**, such as a rapier, chainsaw, nunchaku, wrecking ball or electric guitar.
- **393 effects**, such as napalm, plasma, antimatter, kraken ink or gummy bears.
- **179 attack types**, such as a tractor beam, bazooka, sinkhole or booby trap.
- **166 moves**, such as a moonwalk, breakdance, bicycle kick or war cry.
- **146 knockbacks, patterns, tricks and powers**, such as a lasso, meteor shower, shadow clone or heat seeking.

Each part works like one of the building blocks above. For example, a rapier swings like a sword and napalm burns like fire. Each part also has its own name, colour and icon, and a small trade-off of its own: a bit harder but slower, longer reach but weaker, quicker but weaker, or a longer stun. The parts are defined in `js/parts.js`.

Extras cost power or cooldown, and one use can hit the same person at most 3 times (each hit weaker), so a fancier attack is different, not stronger.

The numbers come from a fixed budget, so a forged attack is a bit stronger than the best shop moves but never broken. Words like "huge", "fast" or "super strong" trade one stat for another. For example, stronger hits mean a longer cooldown.

## Your look
Everything is free. Click **🎨 Look** in the main menu (or open the **Style** tab anytime) and tap an item to wear it. What you wear glows. They are only cosmetic. Items marked ✦ are animated: a spinning propeller cap, a bobbing halo, floppy bunny ears, a springy antenna, a flame head, a scanning robo visor, googly eyes, a flapping cape, angel wings, a wagging dragon tail, a floating balloon, and sparkle, love, rainbow, bubble or storm-cloud auras.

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
| Double jump / Ground pound / Glider | Space twice / C in the air / hold Space (after buying) | ⤒ / ⤓ |
| Your 5 forged attacks | the keys you picked (Q, F, G, T, X by default) | buttons named by you |
| 1st / 3rd person | V | 👁 |
| Shop & vote | Tab | ☰ |

## Tips
- Got thrown? Hold grab as you fly past an edge to catch it (a "clutch save").
- Cyan pads launch you into the air, and supply drops fall from the sky during rounds.
- Grabbed? Mash jump fast and keep going: escape progress drains if you stop.
- The shop has 7 upgrades (Strength, Speed, Jump, Balance, Grip, Quick Hands, Heavyweight) and 14 moves: Double Jump, Ground Pound and Glider, plus passives that need no key, like Demolisher, Bear Hug, Human Cannonball, Giant Swing and Second Wind (one extra life per round). Attacks come from the Attack Forge. Some of the passives:
  - Rubber Body makes you bounce instead of going splat.
  - Cactus Skin makes anyone carrying you drop you.
  - Revenge makes you faster and stronger for a moment after you get knocked down.
- Battle maps are 30% wider than before. Heights are unchanged, so every jump and ledge still works.
- Maps can be smashed: brick walls, crates, rocks, ship railings and more break when hit by thrown players, heavy objects, explosions or slams. Their rubble can be picked up and thrown.
- Maps are big at the start and fall apart over the round. After about 20 seconds (about 30 in other modes), the outer floor slabs start to crumble: a slab shakes and glows red, then drops. In FFA this speeds up until only the core is left. Other modes stop at half, and keep the slabs under spawns, hills and checkpoints. Races don't crumble at all.
- TNT blows holes straight through the floor. Meteors and lava bombs wear it down more slowly.
- Chaos events hit about every 30 to 45 seconds: low gravity, hurricane, butter floor, hyper speed, airstrike or earthquake.
- Each round starts with a 7-second look at the map: GET READY (with the mode, and in team modes which side you're on), then 5-4-3-2-1.
- Momentum matters: sprinting into slower players knocks them back, big drops knock you over, and running throws go further. Running into a shove or an attack hits harder and carries your speed into them.
- Bodies react to hits: a medium hit makes you stagger the way it pushed you, arms flailing, and a second hit while you're reeling floors you much more easily. Standing right at an edge makes you teeter with your arms going round, and a small shove takes you over. When you're knocked down, your head and arms fly further than your legs, so bodies fold and tumble.
- Landing from a big jump or fall while running turns into a forward roll that keeps most of your speed.
- Attacks have weight: sword swings leave a glowing slash and step you into the swing, beams are solid glowing beams that kick you back as you fire, whoever gets hit flashes white, and a big hit near you freezes the action for a split second.
- Weight matters: carrying a person or an anvil slows you down and lowers your jump. Throwing something heavy pushes you back, which really shows on ice. A captive who mashes to escape makes you stagger.
- Wind blows light things like beach balls, ducks and toast around. A breaking wall or crate shoves anyone standing next to it, and bodies slammed into walls thud and stay dazed longer.
- Map surfaces look like real materials: cracked stone, wood boards with grain and knots, brushed and riveted metal, concrete, grass, rippled sand, cracked ice and lava with a cooling crust. They are drawn in code (`js/textures.js`) with a bump map, so light catches cracks and gaps. Textures follow the world, so slab sides don't stretch and neighbouring slabs line up. Plain-coloured pieces get faint weathering.
- Water swells and ripples smoothly and reflects the sky, and clouds drift overhead (dim ones at night, none on the Moon).
- Graphics: High adds bloom and sky reflections, Medium keeps reflections, and Low turns off shadows and bump maps for phones.
- Less lag: if frames run slow, the game draws at a lower resolution, and turns off bloom if even that isn't enough. It goes back up when there's room again. Floor slabs with nothing below them don't cast shadows, and neither do tiny accessory bits. Online, the game measures how evenly updates arrive and only buffers as much as your connection needs.
