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
- The host picks the game mode (or Random) and can turn chaos events on or off. Everyone votes on the map.
- Bots can be added or removed in the lobby panel (host only), with Easy, Normal or Hard difficulty.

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
The host picks one (or Random): **Free For All**, **King of the Hill**, **Race**, **Hot Potato**, **Gold Rush**, plus:
- **🎯 Bounty Brawl:** everyone respawns. Knocking someone off scores 1 point, the leader carries a bounty worth 3, and falling off on your own costs 1. First to 15, or the most points when time runs out.
- **🧟 Infection:** one or two players start as zombies. A zombie that holds a human for 1.3 s turns them, so mash Space to break free, or have a friend knock the zombie off you. Falling off also turns you. Humans who survive the 2 minutes win.

## Attack Forge ($3000)
Buy it in the shop and describe your own attack, for example "a giant fire tornado that sucks people in", "5 lightning", "3 clones ice punch" or "take a sword and throw it, it homes in and explodes with lightning". The shop shows exactly what you'll get before you pay. Use it with **U**, or the ⭐ button on phones. Re-forging costs $300.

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
- **a move:** the animation you do when you use it: spin, backflip, leap and slam, punch, kick, swing, throw, spellcast, roar, float, charge up, dance, stomp or point. A leap goes off when you land, and getting knocked over mid-move cancels the attack.

Extras cost power or cooldown, and one use can hit the same person at most 3 times (each hit weaker), so a fancier attack is different, not stronger.

The numbers come from a fixed budget, so a forged attack is a bit stronger than the best shop moves but never broken. Words like "huge", "fast" or "super strong" trade one stat for another. For example, stronger hits mean a longer cooldown.

## Your look
Pick a hat, face, back item and aura in the main menu, or anytime from the **Style** tab. They are only cosmetic. Items marked ✦ are animated: a spinning propeller cap, a bobbing halo, floppy bunny ears, a springy antenna, a flame head, a scanning robo visor, googly eyes, a flapping cape, angel wings, a wagging dragon tail, a floating balloon, and sparkle, love, rainbow, bubble or storm-cloud auras.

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
| Grapple hook / Uppercut / Blink / Pocket TNT | G / X / Z / T (after buying) | buttons appear |
| Bubble Shield / Jetpack / Freeze Ray / Leaf Blower | H / hold J / K / hold L (after buying) | buttons appear |
| Your forged attack | U | ⭐ button |
| 1st / 3rd person | V | 👁 |
| Shop & vote | Tab | ☰ |

## Tips
- Got thrown? Hold grab as you fly past an edge to catch it (a "clutch save").
- Cyan pads launch you into the air, and supply drops fall from the sky during rounds.
- Grabbed? Mash jump fast and keep going: escape progress drains if you stop.
- The shop has 7 upgrades (Strength, Speed, Jump, Balance, Grip, Quick Hands, Heavyweight) and 25 moves, including Grapple Hook, Uppercut, Blink, Pocket TNT, Demolisher, Bear Hug, Human Cannonball, Glider and Second Wind (one extra life per round). Newer ones:
  - Bubble Shield blocks grabs and bounces hits back.
  - Jetpack is a short burst of flight that refuels when you land.
  - Freeze Ray turns a target to ice for 2.4 s.
  - Leaf Blower blows people and things away.
  - Rubber Body makes you bounce instead of going splat.
  - Cactus Skin makes anyone carrying you drop you.
  - Revenge makes you faster and stronger for a moment after you get knocked down.
- Battle maps are 30% wider than before. Heights are unchanged, so every jump and ledge still works.
- Maps can be smashed: brick walls, crates, rocks, ship railings and more break when hit by thrown players, heavy objects, explosions or slams. Their rubble can be picked up and thrown.
- Maps are big at the start and fall apart over the round. After about 20 seconds (about 30 in other modes), the outer floor slabs start to crumble: a slab shakes and glows red, then drops. In FFA this speeds up until only the core is left. Other modes stop at half, and keep the slabs under spawns, hills and checkpoints. Races don't crumble at all.
- TNT blows holes straight through the floor. Meteors and lava bombs wear it down more slowly.
- Chaos events hit about every 30 to 45 seconds: low gravity, hurricane, butter floor, hyper speed, airstrike or earthquake.
- Momentum matters: sprinting into slower players knocks them back, big drops knock you over, and running throws go further.
- Weight matters: carrying a person or an anvil slows you down and lowers your jump. Throwing something heavy pushes you back, which really shows on ice. A captive who mashes to escape makes you stagger.
- Wind blows light things like beach balls, ducks and toast around. A breaking wall or crate shoves anyone standing next to it, and bodies slammed into walls thud and stay dazed longer.
- Graphics: High adds bloom and sky reflections, Medium keeps reflections, and Low turns off shadows for phones.
