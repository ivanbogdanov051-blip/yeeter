// The Attack Forge's parts: 500+ weapons, effects, attacks, moves, patterns and tricks you can name in a description.
// Each part runs on one of the forge's tested building blocks (a "rapier" is a sword, "napalm" is fire, "moonwalk" is
// a dance), with its own name, colour, icon and a small trade-off of its own, so every one of them really works.
// Entry format: "word" with optional "@emoji" (its icon), "#rrggbb" (its colour) and "+word" (an extra keyword it brings).
export const PART_SRC = {
  weapon: {
    sword: 'cutlass, rapier, scimitar, broadsword, zweihander, falchion, gladius, machete, estoc, flamberge, nodachi, shortsword, epee, jian, khopesh, '
      + 'laser sword#ff3df0, energy sword#3dd6ff, bone sword#f2ead8, glass sword#bff4ff, wooden sword#c08a4e, toy sword#ff6bcb, pool noodle#4cf07a+silly, baguette@🥖#e0a85a+silly, '
      + 'runeblade#7d5cff, buster blade, cane, keyblade#ffd23f, icicle@🧊#bfefff+ice, umbrella#ff5e3a, chainsaw#ff8a3a, crystal sword#9ef7ff+earth, flame sword#ff6a1f+fire',
    dagger: 'stiletto, dirk, shiv, kris, sai, karambit, switchblade, butter knife@🧈#ffe9a0+silly, scalpel, fork#d9e1ea+silly, letter opener, needle, ice pick#bfefff+ice, '
      + 'katar, tanto, kukri, bayonet, pencil#ffd23f+silly, chopstick#c08a4e+silly, stinger#ffd23f+poison, fang#ffffff, claw dagger, poison dagger#8ee34b+poison',
    axe: 'battle axe, cleaver, pickaxe, ice axe#9fe6ff+ice, labrys, bardiche, poleaxe, woodaxe, double axe, fire axe#ff4a1c+fire, franciska, broadaxe, adze, lumber axe, viking axe',
    hammer: 'maul, gavel, mace, morning star, flail, meat tenderizer, squeaky hammer#ff6bcb+silly, rubber mallet#ffd23f+silly, ban hammer#ff3b3b, pipe wrench, wrench, '
      + 'sledge, warclub, thunder hammer#ffe14d+lightning, war hammer, toy hammer#ff6bcb+silly, gong hammer+sound, judge gavel',
    spear: 'naginata, glaive, partisan, ranseur, spetum, yari, assegai, pilum, pogo stick#ff6bcb+silly, broomstick, rake, jousting lance, pole, flag pole@🏁, '
      + 'lightning spear#ffe14d+lightning, frost spear#9fe6ff+ice, war spear, dragon spear@🐉#ff5e3a+fire',
    trident: 'bident, garden fork, eel spear, sea fork@🌊+water, triton spear+water, devil fork#ff3b3b+fire, toasting fork+silly, poseidon trident#3fa9ff+water',
    scythe: 'kama, war scythe, death scythe#a66bff+gravity, crescent blade@🌙, hook sword, grim scythe#a66bff+gravity, harvest scythe, bone scythe#f2ead8, moon blade@🌙#cfd8ff+light',
    shuriken: 'throwing knife, chakram, frisbee#ff6bcb+silly, throwing card, playing card, sawblade, buzzsaw, saw blade, circular saw, gear, cog, pizza cutter+silly, disk, '
      + 'hubcap, vinyl record#ff9ee8+sound, star blade, kunai star, coin@🪙#ffd23f, cd disc#cfd8ff, ninja disk',
    boomerang: 'yoyo, kylie, returning disc, return blade, bumerang, glaive disc, banana boomerang#ffe14d+silly, curved stick',
    pan: 'pot, saucepan, cooking pot, spatula, ladle, kettle, lid, tray, cauldron#8ee34b+poison, baking tray, cake tin+silly, waffle iron, griddle',
    bat: 'cricket bat, hockey stick, golf club, paddle, oar, rolling pin@🥖, plank, two by four, baton, nunchaku, nunchucks, tonfa, lead pipe, crowbar, shovel, broom, mop, '
      + 'plunger+silly, walking stick, branch@🌿+nature, bone club, bamboo stick@🌿+nature, tennis racket, racket, bo staff, quarterstaff, pool cue, cue stick, drumstick+sound, '
      + 'giant spoon+silly, ladder, traffic cone@🚧#ff8a3a+silly, lamp post, big stick, club bat, wiffle bat+silly',
    anchor: 'wrecking ball, ball and chain, kettlebell, dumbbell, barbell, anvil, cinder block@🧱, piano+sound, fridge+silly, refrigerator+silly, toilet+silly, bowling ball, '
      + 'iron ball, boat anchor@⚓, tire, couch+silly, vending machine+silly, safe box, giant magnet@🧲+gravity, tombstone@👻+gravity',
    guitar: 'bass guitar, electric guitar#ffe14d+lightning, ukulele, banjo, violin, cello, keytar, tuba, trumpet, trombone, saxophone, sax, accordion, harp, lute, '
      + 'microphone, cymbal, gong, tambourine, bagpipes, xylophone, kazoo+silly, flute, cowbell, mandolin, boombox+sound, drum kit',
  },
  elem: {
    fire: 'hellfire#ff2a10, wildfire#ff7a1a, brimstone#ff3b1f, napalm#ff8a00, cinder#ff6a3a, ash#9b8f8a, dragonfire@🐉#ff4a1c, firestorm#ff5a10, pyro#ff7a2a, scorch#ff5e1a, '
      + 'incinerate#ff3a00, combustion#ff9a20, blue fire#4aa8ff, black fire#5a2a6a, ghost fire@👻#9fffe0, spicy#ff3b1f, chili#ff2a2a, hot sauce#ff2a10, jalapeno#4fd36b, '
      + 'nitro#ffb03c, thermite#ffd060, campfire#ff8a3a, bonfire#ff7a1a, molten#ff5a00, torch flame@🔦#ffb03c, sunfire#ffd23f, wasabi#8ee34b, fireworks@🎆#ff6bcb, flare#ff8a3a',
    ice: 'permafrost#bfefff, sleet#cfe8ff, frostbite#9fe6ff, polar#e6f7ff, arctic#bfe6fb, tundra#cfe0e8, avalanche@🌨#f0faff, cryo#7fd8ff, liquid nitrogen#cfefff, '
      + 'ice cream#ffd3e8, popsicle#ff9ee8, slush#9fd8ff, snowflake#e6f7ff, yeti#e6f7ff, penguin#2a3550, freezer#bfe6fb, glacial#8fe3ff, rime#dff4ff, ice crystal@🧊#bff4ff, frosty#cfefff',
    lightning: 'static#fff3a0, ion#9fd8ff, voltage#ffe14d, megavolt#fff066, emp#7fd8ff, neon#3dfff0, circuit#3dd6ff, battery@🔋#9cf07a, taser#ffe14d, stun gun#ffe14d, '
      + 'power surge#fff3a0, surge#ffe066, overload#ff5e3a, dynamo#ffd23f, photon#ffffff, quantum#a6e1ff, cyber#3dd6ff, robo@🤖#9fd8ff, glitch#ff3df0, pixel#3dff9e, '
      + 'thunderbolt#fff066, ball lightning#fff3a0, red lightning#ff3b3b, black lightning#5a3a8a, blue lightning#4aa8ff',
    wind: 'zephyr#e6fbff, gale#d9f7ff, monsoon#bfe6fb, draft#eef9ff, jet stream#cfefff, vacuum#b9c6d6, feather@🪽#ffffff, pillow#f6f0ff+silly, eagle#c08a4e, falcon#b07a4e, '
      + 'hawk#a8743e, propeller#cfd8e3, turbine#cfd8e3, jetpack@🚀#ffb03c, dust devil#d9c39a, air horn#ff9ee8+sound, sandstorm#e0c48a+earth, windmill#e6fbff, kite#ff6bcb, squall#cfe8ff',
    gravity: 'antimatter#c48bff, dark matter#5a2a9a, nebula#ff6bcb, pulsar#9fd8ff, quasar#c49bff, wormhole#8a4fff, event horizon#3a1a6a, abyss#2a1a4a, nightmare#5a1a6a, '
      + 'hex#9a3aff, demon#ff2a4a, phantom@👻#c8c0ff, spirit#c8f0ff, necro#7a3aaa, undead@🧟#8ee34b, skull#e8e0d0, vampire#c0103a, raven#3a2a5a, eclipse#2a1a3a, lunar@🌙#dfe6ff, '
      + 'astral#b9a0ff, psychic#ff6bff, telekinesis#d07aff, chaos#ff3d9a, entropy#7a5aaa, oblivion#2a1a3a, nether#7a1a3a, umbra#3a2a5a, gloom#4a3a6a, midnight#2a2a6a',
    water: 'river#3fa9ff, lake#4aa0e0, steam#e6eef6+fire, mist#d6e6f6, fog#c6d0dc, ink#2a2a4a, octopus#ff6b9a, squid#ff9ec8, kraken#5a3a8a, shark@🦈#7a9ab8, whale#4a6ab0, '
      + 'coral#ff7a6a, pearl#f6f0ff, jellyfish#ff9ee8, hydro#3fc9ff, aqua#3fe0ff, torrent#2a8ae0, waterfall#7fd0ff, puddle#6ab0e0, soap#c8f0ff, foam#f0faff, milk#ffffff+silly, '
      + 'juice#ffb03c+silly, soda#a85a2a, cola#6a3a1a, lemonade#fff066, tea#c08a4e, coffee#6a4a2a, syrup#c0702a, bubble bath@🫧#c8f0ff',
    earth: 'granite#a09a90, marble#f0ece6, obsidian#2a2a3a, diamond#bff4ff, gold#ffd23f, gem#ff6bcb, ruby#ff2a4a, emerald#3ddc97, sapphire#3a6aff, quartz#f0e6ff, '
      + 'amethyst#a66bff, gravel#9a9080, pebble#b0a898, brick@🧱#c05a3a, concrete#a0a0a0, cement#b0b0b0, clay#c07a4a, dirt#8a5a3a, dust#c8b090, desert#e0c48a, canyon#c0703a, '
      + 'cliff#9a8a7a, tectonic#8a6a4a, landslide#9a7a5a, rockslide#8a8278, golem#8a8278, titan#b0a090, dinosaur#6a9a4a, rhino#9a9aa0, elephant#a0a0b0, bedrock#5a5048, '
      + 'fossil#d8c8a8, geode#b08aff, salt#f6f6f6, meteorite@☄#8a5a3a, lava rock#ff5a00+fire',
    poison: 'plague#9ab03a, virus#8ee34b, germ#7ad03a, disease#a0c03a, spores#c0d060, mold#8a9a3a, fungus#a07a5a, mushroom#ff5a5a, rot#7a8a3a, decay#6a7a3a, sewer#6a7a4a, '
      + 'garbage#7a8a5a, trash#7a7a5a, radioactive#9cff3a, radiation#c8ff3a, smog#8a8a7a, pollution#6a6a5a, skunk#2a2a2a, onion#e8d0f0, garlic#f0ecd8, durian#c8c03a, '
      + 'rotten egg#e0e060, stink bomb#9ab03a, scorpion#c08a3a, spider#3a2a3a, snake#6ab03a, cobra#a0903a, viper#3a9a3a, wasp#ffd23f, nettle#5aa03a, hemlock#5a8a3a, swamp gas#7a9a3a',
    light: 'solar#ffe14d, sunbeam#fff3a0, starlight#fff6c2, moonlight@🌙#dfe6ff, aurora#7affc8, prism#ff9ef0, heaven#fffbe6, celestial#fff3c0, paladin#ffe9a0, saint#fff6c2, '
      + 'miracle#fffbd0, blessing#fff6c2, dawn#ffc8a0, sunrise#ffb070, beacon#fff3a0, lighthouse#fff3a0, lantern#ffd070, flashlight@🔦#fff6c2, spotlight#fffbe6, glitter#ffd3f8, '
      + 'shimmer#f0f6ff, dazzle#fffbd0, prismatic#c8a0ff, lumen#ffffff, unicorn#ff9ef0+silly, fairy#ffc8f8, pixie#c8ffe8, halo@😇#fff3a0, supernova#ffffff+gravity, stardust#fff0c0',
    nature: 'cactus@🌵#4fb03a, rose#ff4a6a, lotus#ffa0d0, sakura#ffc0d8, cherry blossom#ffb0d0, ivy#3a9a3a, moss#5a8a3a, fern#4fb04a, seed#c0a060, acorn#a0703a, pinecone#8a5a3a, '
      + 'coconut#8a5a3a+silly, bee#ffd23f, honey#ffb020, hornet#ffb020+poison, butterfly#ff9ee8, wolf#9aa0b0, bear@🐻#a0703a, tiger#ff9020, monkey#a0703a+silly, gorilla#5a5a5a, '
      + 'beast#8a6a4a, druid#4fd36b, elf#7affa0, treant#6a8a3a, oak#8a6a3a, willow#8ab05a, pollen#ffe060, grass#5ad04a, hay#e0c060, wheat#e0c070, corn#ffe040, carrot#ff8a20+silly, '
      + 'apple#ff3a3a, pumpkin#ff8a20, watermelon#ff4a6a+silly, pineapple#ffd040+silly, sunflower#ffd23f, bamboo#8ad04a, dragon@🐉#4fd36b+fire',
    sound: 'opera#ff9ee8, rap#ffd23f, rock music#ff5e3a, metal music#cfd8e3, dubstep#9a5aff, techno#3dd6ff, edm#ff3df0, beat drop#ff6bcb, karaoke#ff9ee8, choir#fff6c2, whistle#e6f7ff, '
      + 'horn#ffd070, siren@🚨#ff3b3b, bell#ffd23f, alarm#ff5e3a, sonic boom#e6f7ff, ultrasound#c8f0ff, vibration#ff9ee8, frequency#c49bff, rhythm#ff6bcb, melody#ffb0e0, '
      + 'lullaby#c8c0ff, yodel#ffd070, beatbox#ff9ee8, applause#ffe9a0, megaphone#ff8a3a, subwoofer#5a3a8a, record scratch#3a3a3a, disco@🪩#ff6bcb, heavy metal#9aa0b0',
    steel: 'titanium#d0d8e0, tungsten#a0a8b0, cobalt#3a6aff, adamant#c8d0ff, mithril#e0f0ff, bronze#cd7f32, copper#d07a3a, brass#d0a040, platinum#f0f0f8, mech@🤖#b0b8c8, '
      + 'cyborg#9fd8ff, tank#6a7a5a, armor#c0c8d0, knight#c8d0e0, samurai#ff3b3b, spartan#cd7f32, shrapnel#9aa0a8, nails#b0b8c0, screws#c0c8d0, rust#b0502a, '
      + 'chainmail#a0a8b0, gunmetal#5a6068, iron fist@✊#a0a8b0, robot arm@🤖#b0b8c8, scrap metal#8a8a7a',
    silly: 'rubber chicken#ffd23f, pie#e0a060, cream pie#fff6e0, custard#ffe9a0, jelly#ff6b9a, jello#ff3d6a, pudding#a0703a, donut#ff9ec8, cupcake#ff9ee8, cookie#c08a4e, '
      + 'candy#ff6bcb, lollipop#ff6bff, gummy bear#ff5a5a, marshmallow#fff6f0, popcorn#fff0c0, hotdog#ff8a3a, burger#c08a4e, fries#ffd23f, noodle#ffe0a0, spaghetti#ffd080, '
      + 'sushi#ff8a6a, bacon#ff6a5a, egg#fff6e0, potato#c8a060, tomato#ff3a3a, cabbage#8ad04a, frog#5ad04a, goat#e0d8c8, llama#e8d8c0, cow#ffffff, pig#ff9ec8, sheep#f6f6f6, '
      + 'hamster#e0a060, slipper#ff9ee8, teddy bear@🐻#c08a4e, rubber duck#ffd23f, clown@🤡#ff3b3b, confetti#ff6bcb, balloon@🎈#ff3b5a, party popper@🥳#ff6bcb, '
      + 'whoopee cushion#ff6b9a, tickle#ffb0e0, giggle#ffd3f0, emoji#ffd23f, bunny@🐰#ffffff, unicorn horn#ff9ef0',
  },
  shape: {
    ring: 'thunderclap#fff3a0+lightning, big bang#ffffff, aftershock, war stomp, belly flop+silly, ground slam, body slam, flashbang#ffffff+light, shock nova, mega clap, '
      + 'quake ring+earth, power wave, battle aura, explosion ring, impact wave',
    cone: 'haymaker, karate chop, headbutt, body check, elbow strike, backhand, dragon breath@🐉+fire, leaf blower+wind, hair dryer+wind, water gun+water, squirt+water, '
      + 'blunderbuss, burp+silly, belch+silly, fire breath+fire, frost breath+ice, palm blast, sonic shout+sound, glitter cannon+light',
    beam: 'death ray+gravity, eye laser, eye beams, hyper beam, light beam+light, sniper, rifle, ray gun, blaster, particle beam, photon beam+light, mega beam, '
      + 'freeze ray+ice, shrink ray, heat ray+fire, sun beam+light, plasma beam+lightning, laser eyes, finger laser',
    strike: 'airdrop@✈, artillery, mortar, anvil drop+silly, piano drop+silly, satellite laser@📡, sky drop, thunder strike+lightning, divine judgment+light, falling star@⭐+light, '
      + 'starfall+light, skyfall, moon drop@🌙, meteor drop+earth, lightning strike+lightning, ice spike+ice, fire pillar+fire, cow drop+silly',
    dash: 'blitz, stampede, bulldoze, bulldozer, steamroller, juggernaut, rampage, flash step, quickstep, shoulder charge, zoomies+silly, missile dash, rocket dash@🚀+fire, '
      + 'shadow dash+gravity, comet dash@☄+earth, lightning dash+lightning, bull rush',
    vortex: 'maelstrom+water, sinkhole+earth, quicksand+earth, gravity well+gravity, storm cloud@⛈+lightning, tar pit, spider web, web trap, mud pit+earth, sandpit+earth, '
      + 'time warp@🕛, slow field, fog cloud+wind, bubble field@🫧+water, blizzard zone+ice, fire tornado+fire, poison cloud+poison',
    projectile: 'cannonball, torpedo, spitball+silly, water balloon@🎈+water, pie throw+silly, energy ball, magic missile, spike ball, mudball+earth, slimeball+poison, '
      + 'dodgeball@🏀, basketball@🏀, soccer ball, football, baseball, volleyball, tennis ball, pellet, slingshot, crossbow, crossbow bolt, longbow, bow, blowgun, nerf dart+silly, '
      + 'paintball+silly, firecracker+fire, rocket launcher@🚀, bazooka@🚀, plasma ball+lightning, ice shard+ice, rock throw+earth, egg throw+silly',
    orbit: 'force field, ring of blades, moons@🌙, planets@🪐, asteroid belt@☄+earth, electron, atom, swarm, drones, wisp, fairies+light, guardian, sentinel, '
      + 'flying swords, spinning plates+silly, bee swarm+nature, crystal ring+earth, fire ring+fire',
    trap: 'pitfall, spike trap, caltrops, banana trap+silly, glue, tar trap, oil slick, booby trap, c4, sticky bomb, proximity mine, sea mine+water, mousetrap+silly, rune, glyph, '
      + 'sigil, ward, totem, fire rune+fire, ice rune+ice, thunder rune+lightning, net trap, cheese trap+silly',
  },
  anim: {
    spin: 'windmill spin, spinning top, drill, corkscrew, ballerina, figure skate, hurricane spin, three sixty, top spin, tailspin, barrel roll, spin dash, whirl spin, tornado spin',
    flip: 'handspring, gainer, side flip, back handspring, parkour, freerun, vault, wall flip, moonsault, twist flip, aerial flip',
    leap: 'superman, elbow drop, piledriver, rocket jump, super jump, high jump, long jump, frog jump, bunny hop, skydive, swan dive, dive bomb, meteor leap, kangaroo jump',
    punch: 'power punch, rocket punch, one punch, palm strike, judo, sumo, wrestling, muay thai, shadow boxing, iron punch, hook punch, straight punch, jab cross, mega punch',
    cast: 'incantation, enchant, conjure, invoke, chant, necromancy, voodoo, alchemy, sorcery, divination, shaman, warlock, hocus pocus, abracadabra, spellbook, grimoire',
    dance: 'breakdance, tango, salsa, waltz, ballet, shuffle, robot dance, the worm, conga, cha cha, jig, hula, limbo, polka, tap dance, hip hop, krump, cancan, victory dance, '
      + 'happy dance, chicken dance+silly',
    stomp: 'tantrum, foot stomp, heel drop, mega stomp, elephant stomp, rage stomp, jump stomp, war drum+sound',
    point: 'finger gun, point blank, finger snap, salute, peace sign, thumbs up, glare, stare, death stare+gravity, evil eye+gravity',
    throw: 'overhand, underhand, sidearm, curveball, fastball, pitcher, quarterback, shot put, discus, skip stone, slam dunk, bowling throw',
    swing: 'crescent slash, iaido, quickdraw, golf swing, home run, batter up, whip, lash, backswing, overhead swing, wide swing',
    kick: 'bicycle kick, scissor kick, axe kick, front kick, side kick, flying kick, spin kick, donkey kick, mule kick, penalty kick, punt, field goal, knee strike, tornado kick',
    roar: 'war cry, kiai, bellow, screech, shriek, holler, primal scream, dragon roar@🐉, rally cry, taunt, trash talk, hiccup+silly',
    float: 'levitation, zero g, glide, drift, astral projection, balloon float@🎈, bubble float@🫧, cloud walk, magic carpet',
  },
  eff: {
    pull: 'lasso, grappling hook, tractor beam, tether, fishing rod, rope pull, chain pull, vacuum pull, gravity pull, whirl in, kidnap+silly',
    launch: 'catapult, trampoline, blast off, liftoff, skyrocket, ejector seat, launchpad, cannon launch, moon jump, pop up, sky launch',
    spin: 'washing machine, merry go round, carousel, ferris wheel, roulette, whirligig, fidget spinner, ceiling fan, beyblade spin, tilt a whirl',
    push: 'battering ram, bouncer, palm push, force push, repulse, deflect, reflect, sumo push, hip check, belly bump, body bump, shoulder shove',
  },
  pat: {
    rain: 'meteor shower+earth, hailstorm+ice, acid rain+poison, firestorm rain+fire, cats and dogs+silly, rainfall, deluge, sprinkle, confetti rain+silly, arrow rain, star shower+light',
    fan: 'wide spread, shotgun spread, volley, salvo, fan out, triple spread, spread shot',
    cross: 'plus sign, crossfire, compass, four corners, quad shot',
    star: 'starburst, compass rose, sunburst, radial, wheel shot',
    spiral: 'pinwheel, coil, cyclone shot, snail shell, galaxy spiral',
    line: 'fence, conga line, column, laser wall, caterpillar, wall of fire+fire, ice wall+ice',
    surround: 'dome, ring around, fortress, moat, stonehenge, encirclement, cage of',
  },
  trick: {
    clone: 'shadow clone, mirror image, afterimage, copycat, multiply, hive mind, body double, clone army',
    decoy: 'smoke bomb, cardboard box, mannequin, mirage, stealth, camouflage, ninja vanish, puppet, cloak',
    combo: 'beatdown, pummel, frenzy, onslaught, double tap, one two, fury, rapid strikes, hit streak, nonstop',
  },
  power: {
    homing: 'heat seeking, smart bullet, guided missile, radar, gps, tracker, bloodhound, sticky aim',
    boom: 'semtex, cherry bomb, powder keg, kablooey, megaton, blast core',
    tele: 'shadow step, ninja step, phase shift, beam me up, warp step, instant step',
    chg: 'wind up, build up, supercharge, overcharge, chakra, mana, rev up, ki blast',
  },
};
