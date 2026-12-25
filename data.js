// Every tunable number, plus fragment data. No logic here.

// Attaching atom at (0,0,0), host at (0,0,1). `rings` are hexagons of aromatic
// carbon; `atoms` then adds or replaces sites; `double` indexes into `atoms`.
const FRAGMENTS = {
  methyl:    { atoms: [["C",0,0,0]] },
  amino:     { atoms: [["N",0,0,0]] },
  hydroxyl:  { atoms: [["O",0,0,0]] },
  fluoro:    { atoms: [["F",0,0,0]] },
  chloro:    { atoms: [["Cl",0,0,0]] },
  cf3:       { atoms: [["CF3",0,0,0]] },
  nitro:     { atoms: [["NO2",0,0,0]] },
  isopropyl: { atoms: [["C",0,0,0],["C",0,-1,1],["C",1,-1,1]] },
  vinyl:     { atoms: [["C",0,0,0],["C",0,-1,1]], double: [[0,1]] },
  acyl:      { atoms: [["C",0,0,0],["O",0,-1,1]], double: [[0,1]] },
  carboxyl:  { atoms: [["C",0,0,0],["O",0,-1,1],["O",1,-1,1]], double: [[0,1]] },
  amide:     { atoms: [["C",0,0,0],["O",0,-1,1],["N",1,-1,1]], double: [[0,1]] },
  peroxy:    { atoms: [["O",0,0,0],["O",0,-1,1]] },
  azide:     { atoms: [["N",0,0,0],["N",0,-1,1],["N",0,-1,0]], double: [[0,1]] },
  phenyl:    { rings: [[0,-1]] },
  // Three versions offered through Rotate: N beside, one away from, or opposite the host
  pyridyl:   { rings: [[0,-1]], variants: [[["N",0,-1,1]], [["N",0,-1,0]], [["N",1,-2,1]]] },
  triazinyl: { rings: [[0,-1]], atoms: [["N",0,-1,1],["N",1,-1,1],["N",1,-2,1]] },
  catechol:  { rings: [[0,-1]], atoms: [["O",0,-2,1],["O",1,-2,0]] },
  naphthyl:  { rings: [[0,-1],[0,-2]] },
  pyrenyl:   { rings: [[0,-1],[0,-2],[1,-2],[-1,-1]] },
};

const DATA = {
  FRAGMENTS,

  BOND_LENGTH: 32,
  MAX_ATOMS: 100,
  CAPACITY: { C: 4, N: 3, O: 2, F: 1, Cl: 1, CF3: 1, NO2: 1 },
  // What each grid atom contributes to the formula, before implied hydrogens
  COMPOSITION: { CF3: { C: 1, F: 3 }, NO2: { N: 1, O: 2 } },

  // Bond energies in kJ/mol; health is energy / ENERGY_PER_HEALTH
  ENERGY_PER_HEALTH: 100,
  BOND_ENERGY: {
    'O-O': 146, 'N-N': 163, 'N-O': 201, 'C-N': 305, 'C-Cl': 330, 'C-C': 347,
    'C-O': 358, 'C-F': 485, aromatic: 518, 'C=C': 614, 'C=O': 745,
  },
  DEFAULT_BOND_HEALTH: 2.0,
  BONDS_LIKE: { CF3: 'C', NO2: 'N' },

  PRUNES_PER_CHEST: 1,
  PRUNE_REFUND_PER_ATOM: 2,

  DONORS: ['amino', 'hydroxyl'],
  ACCEPTORS: ['nitro', 'acyl', 'carboxyl', 'amide', 'cf3'],
  PUSH_PULL_DISTANCES: [1, 3], // ring steps: next to, opposite
  LONG_CHAIN_CARBONS: 5,

  // --- fight; distances in world units, times in seconds ---
  STEP: 1 / 60,
  FRAME_SNAP: 0.003,       // a frame this close to whole steps counts as whole steps
  MAX_FRAME: 0.1,          // longest real time one frame may simulate
  PLAYER: { speed: 148, shells: 5, atomRadius: 11.5 },
  DASH: { distance: 170, time: 0.18, recharge: 4, // the distance grows with the view, so it looks as far with a large molecule
    damage: 8, share: 1, push: 130, safe: 0.25 }, // to each enemy passed: at least `damage`, or this share of your DPS; seconds of safety after landing
  RESUME: { clearRadius: 220, clearPush: 120 },
  CORE_SHOT: { damage: 1.4, every: 0.55, range: 260, speed: 420, radius: 5, life: 0.9 },
  DAMAGE: {
    openBreaks: 4, exposedSafe: 1.5, // with this many breaks not yet repaired, each further break costs a shell; seconds of safety after it
    base: 1, growth: 220, safeTime: 0.6, healDelay: 2, healPerSecond: 0.3 }, // damage is base × (1 + seconds ÷ growth)
  SALVAGE: { wait: 2.5, freeAtoms: 40, slower: 12, // the wait grows by itself once for every `slower` atoms above freeAtoms
    speed: 420, bondHealth: 0.5, giveUp: 5.5 }, // giveUp: seconds after the wait; also for broken rings; share of health the bond returns with
  // Effects of the Common fragments
  EFFECTS: {
    methyl: { coreShotBonus: 0.12 },
    amino: { damage: 1.5, every: 1.0, range: 300, speed: 260, radius: 5, life: 2.5 },
    hydroxyl: { damage: 1.9, every: 1.5, range: 74, targets: 4 },
    chloro: { damage: 2, knockback: 2 },
    fluoro: { armor: 0.5 }, // share of damage that gets through
    isopropyl: { coreShotBonus: 0.3 },
    vinyl: { everyShots: 4, split: 3, angle: 0.28 }, // radians between the split shots
    acyl: { range: 90, bonus: 0.2 },
    carboxyl: { damage: 1.2, range: 60, lasts: 3, every: 4, reach: 220 },
    peroxy: { damage: 8, range: 110 },
    amide: { healBonus: 0.6 },
    cf3: { armor: 0.25, range: 60, push: 70, pushEvery: 1 },
    nitro: { damage: 2, burn: 3, burnTime: 3, every: 1.6, range: 300, speed: 340, radius: 6, life: 1.4 },
    pyridyl: { damage: 1.5, every: 1.2, range: 300, speed: 260, radius: 5, life: 2.5, stingers: 1 },
    triazinyl: { damage: 1.5, every: 1.4, range: 300, speed: 260, radius: 5, life: 2.5, stingers: 3 },
    catechol: { every: 3, range: 180, targets: 2, rootTime: 1.5 },
    azide: { damage: 30, every: 4.5, chargeTime: 0.9, range: 520, reach: 900, width: 22, knockback: 90 }, // locks on within range; the shot goes on to reach
    buckyball: { orbit: 130, gap: 30, damage: 4, share: 0.6, turn: 2.6, radius: 16, every: 0.4 }, // at least this orbit and damage; gap outside your atoms, share of your DPS per hit; radians per second; seconds before the same enemy is hit again
    ferrocene: { orbit: 95, turn: -1.6, radius: 14, every: 5 },
  },
  SHOCKWAVE: { damage: 6, every: 1.6, range: 180, knockback: 90,
    fusedDamage: 2.5,  // every extra ring in a fused group multiplies the group's damage by this…
    fusedFull: 4, fusedMore: 0.12, // …up to this many rings; after that each adds this share
    fusedRadius: 0.25, // extra radius per bond a ring shares with another
  }, // one wave per aromatic ring
  VARIETY: 1.3, // every different kind of working piece without a ring multiplies all attacks but shockwaves by this
  // Risk: pieces behind a weak bond hit harder, up to this bonus behind an O–O bond
  RISK: { bonus: 1, from: 'C-C', to: 'O-O' },
  POLAR: ['amino', 'hydroxyl', 'carboxyl', 'peroxy', 'nitro', 'pyridyl', 'triazinyl', 'azide'], // nitrogen and oxygen effects
  SYNERGIES: {
    conjugation: 0.3, // stronger effect; damage gains this share of the ring system's own multiplier
    pushPull: { damage: 5, every: 2.5, length: 320, width: 16, opposite: 2 },
    zwitterion: { every: 12 },
    longChain: { damage: 2.5, every: 1.8, range: 110, arc: 2.1 }, // radians
  },
  CONDITIONS: {
    reflux:    { name: 'Reflux', effect: 'All attacks fire 25% faster', rate: 1.25 },
    inert:     { name: 'Inert atmosphere', effect: 'All bonds gain 40% health', bondHealth: 1.4 },
    polar:     { name: 'Polar solvent', effect: 'Nitrogen and oxygen effects deal 40% more damage', heteroDamage: 1.4 },
    uv:        { name: 'UV lamp', effect: 'Shockwaves gain 40% damage and 20% radius', waveDamage: 1.4, waveRange: 1.2 },
    excess:    { name: 'Excess reagent', effect: 'Chests offer four fragments instead of three', offers: 1 },
    viscosity: { name: 'Low viscosity', effect: 'Move 15% faster, and dash recharges 30% faster', speed: 1.15, dash: 1.3 },
  },
  CONDITION_OFFERS: 3,
  CONTACT: { every: 0.7, knockback: 55, knockTime: 0.15 },

  ENEMIES: {
    carbon:   { el: 'C', health: 3, speed: 52, share: 0.55 },
    nitrogen: { el: 'N', health: 3, speed: 46, share: 0.17, stopAt: 170, shotEvery: 3, shotSpeed: 110, shotRadius: 6, shotLife: 5 },
    oxygen:   { el: 'O', health: 2.2, speed: 48, share: 0.17, dashSpeed: 3.4, dashTime: 0.45, dashEvery: 2.6 },
    fluorine: { el: 'F', health: 3.2, speed: 74, share: 0.11, pack: 6, from: 60, packSpread: 50 },
    hydrogen: { el: 'H', health: 4, speed: 70, share: 0.06, from: 75, most: 3, tunnels: true }, // goes straight through your atoms to the core
    antimatter: { el: 'e⁺', health: 7, speed: 44, share: 0.05, from: 105, most: 2, annihilates: true }, // removes the atom it touches
  },
  ENDLESS: { health: 1.5, damage: 1.2, repair: 1.4, bossEvery: 75, elitesEvery: 25 }, // × this per minute after the win; repair: how long broken pieces stay off
  ELITE: { health: 10, speed: 0.8, size: 2, push: 0.5, damage: 2, electrons: 5, chest: 'flask' },
  BOSSES: { // seconds: health is at least this long a fight at your DPS
    chlorine: { name: 'Chlorine radical', el: 'Cl', health: 300, seconds: 12, speed: 100, radius: 40, push: 0.1, damage: 0.7, electrons: 10, chest: 'crystal',
      chaseTime: 1.9, quick: 0.2, moves: ['charge', 'charge', 'charge', 'ring', 'charge', 'charge', 'fan'] },
    ozone: { name: 'Ozone', el: 'O', health: 800, seconds: 12, speed: 115, radius: 52, push: 0.1, damage: 0.7, electrons: 0, doubleBondDamage: 3, splitAt: 0.5, split: 3,
      chaseTime: 1.9, quick: 0.2, moves: ['spiral', 'charge', 'charge', 'ring', 'fan', 'charge', 'spiral', 'ring'] },
  },
  // What a boss does after `chaseTime`, or after `quick` between two charges. `warn` seconds of warning, then `seconds` of it, with shots `every` so often.
  BOSS_MOVES: {
    charge: { warn: 0.5, seconds: 1.25, faster: 5, every: 0.09, speed: 34 }, // × its speed; bounces off the glass and leaves shots on both sides
    ring:   { warn: 0.6, seconds: 1.05, every: 0.35, shots: 16, speed: 105 }, // each ring turned by half a gap
    fan:    { warn: 0.45, seconds: 1.0, every: 0.25, shots: 5, angle: 0.24, speed: 165 }, // at you
    spiral: { warn: 0.7, seconds: 2.8, every: 0.1, shots: 3, turn: 2.1, speed: 115 }, // one arm for each oxygen
  },
  BOSS_SHOT: { radius: 7, life: 9, power: 0.22 },
  BOSS_ANGRY: { below: 0.5, faster: 1.3 }, // everything it does, once below this share of its health
  ARENA: { // a boss seals you in a reaction vial; sizes are shares of the view
    // room: extra radius, × your molecule's size; gap: what stays free beside the stir bar beyond your molecule
    size: 0.95, room: 0.75, gap: 60, open: 1.7, close: 0.9, bossAt: 0.65, clear: 0.5, // it closes in from `open` in `close` seconds; new enemies keep `clear` away from you
    barAfter: 2.6, bar: 0.72, barWidth: 13, barSpeed: 215, flip: 9, barEvery: 0.8, barPower: 0.8, fling: 70, // bar: share of the radius; barSpeed: of its tips; it turns round every `flip` seconds
    dash: 3 }, // × faster dash recharge inside
  TIMELINE: { elites: [50, 100, 190, 250], miniBoss: 150, finalBoss: 300, warning: 3 },
  BOSS_HURRY: 60, // a boss moves × (1 + seconds alive ÷ this)
  BOSS_SPAWN: { count: 2, every: 6 }, // small radicals while a boss is alive
  ENEMY_RADIUS: 13,
  ENEMY_SPACING: 32,       // centers are pushed apart to this distance
  ENEMY_SPREAD: { passes: 4, blockedAhead: 0.5 }, // blocked when another is this directly ahead (cosine)
  ENEMY_HEALTH_GROWTH: 120, // health × (1 + seconds ÷ this)
  RUBBER_BAND: { from: 120, share: 0.9, bossShare: 0.8, // health × (your DPS ÷ from) ^ share, never below 1
    elites: 0.2, mostElites: 0.4 }, // share of new enemies that are elites, per ×10 DPS above `from`
  ENEMY_SPEED_GROWTH: 300,
  SPAWN: { base: 0.9, perSecond: 0.02, maxAlive: 120, distance: 1.2, recycle: 1.6 }, // distances × view size
  GRID_CELL: 64,

  ELECTRON: { value: 1, speed: 620, pickup: 100, most: 250 }, // pickup: from any atom; beyond `most` on the ground, new ones join an old one
  POWER_DROPS: { chance: 0.02, wait: 14, lasts: 16, pickup: 40, elite: true }, // wait: least seconds between drops; an elite always drops one
  POWERS: {
    magnet:   { name: 'Magnet', effect: 'Pulls in every electron', share: 0.28 },
    flash:    { name: 'Flash', effect: 'Destroys every small enemy on screen', share: 0.22, bigShare: 0.2 }, // bigShare: health elites and bosses lose
    catalyst: { name: 'Catalyst', effect: 'Attacks twice as fast', share: 0.2, seconds: 8, rate: 2 },
    freeze:   { name: 'Liquid nitrogen', effect: 'Freezes enemies in place', share: 0.18, seconds: 4 },
    repair:   { name: 'Repair', effect: 'Mends all bonds and restores a shell', share: 0.12 },
  },
  CHEST_COST: { first: 6, step: 2, late: 7, lateFrom: 5 }, // each chest after the fifth costs `late` more again
  FIRST_CHEST: { time: 12, offers: ['methyl', 'amino', 'hydroxyl'] },
  CHEST: { offers: 3, landWithin: 200, landTime: 0.5, flyWithin: 220, waitAtMost: 6, speed: 420 },
  CHEST_ODDS: { // chance of each rarity per offered fragment
    beaker:  { Common: 0.60, Uncommon: 0.28, Rare: 0.10, Epic: 0.02, Legendary: 0 },
    flask:   { Common: 0.25, Uncommon: 0.40, Rare: 0.25, Epic: 0.09, Legendary: 0.01 },
    crystal: { Common: 0, Uncommon: 0.20, Rare: 0.45, Epic: 0.27, Legendary: 0.08 },
  },
  CHEST_NAMES: { beaker: 'Beaker chest', flask: 'Flask chest', crystal: 'Crystal chest' },
  PITY: 4, // after this many chests with nothing Rare or better, the next has one Rare
  REROLLS: 1,

  // The view's shorter side, grown so the molecule covers at most this share of it; a large one keeps this margin on each side instead
  FIGHT_VIEW: { short: 440, moleculeShare: 0.35, margin: 230 },

  CATALOG: {
    methyl:    { name: 'Methyl', rarity: 'Common', open: 2, effect: 'Core shot +12% damage' },
    amino:     { name: 'Amino', rarity: 'Common', open: 2, effect: 'Homing stinger: 1.5 damage every 1.0 s, range 300' },
    hydroxyl:  { name: 'Hydroxyl', rarity: 'Common', open: 1, effect: 'Zaps up to 4 enemies: 1.9 damage every 1.5 s, radius 74' },
    fluoro:    { name: 'Fluoro', rarity: 'Common', open: 0, effect: 'Armor: hits landing on it deal half damage' },
    chloro:    { name: 'Chloro', rarity: 'Common', open: 0, effect: 'Enemies touching it take 2 damage and are knocked back twice as far' },
    isopropyl: { name: 'Isopropyl', rarity: 'Uncommon', open: 4, effect: 'Core shot +30% damage; the best early scaffold' },
    vinyl:     { name: 'Vinyl', rarity: 'Uncommon', open: 3, effect: 'Every fourth core shot splits into three' },
    acyl:      { name: 'Acyl', rarity: 'Uncommon', open: 1, effect: 'Marks enemies within 90: they take 20% more damage' },
    carboxyl:  { name: 'Carboxyl', rarity: 'Uncommon', open: 1, effect: 'Acid pool: 1.2 damage per second, radius 60, lasts 3 s, every 4 s' },
    peroxy:    { name: 'Peroxy', rarity: 'Uncommon', open: 1, effect: 'Explodes for 8 damage in radius 110 when its O–O bond breaks' },
    amide:     { name: 'Amide', rarity: 'Rare', open: 2, effect: 'All bonds heal 60% faster' },
    cf3:       { name: 'Trifluoromethyl', rarity: 'Rare', open: 0, effect: 'Armor: hits deal one quarter damage; pushes enemies away within 60' },
    nitro:     { name: 'Nitro', rarity: 'Rare', open: 0, effect: 'Burning shot: 2 damage, then 3 over 3 s, every 1.6 s' },
    phenyl:    { name: 'Phenyl', rarity: 'Rare', open: 5, effect: 'Aromatic shockwave: 6 damage, radius 180, every 1.6 s' },
    pyridyl:   { name: 'Pyridyl', rarity: 'Rare', open: 4, effect: 'Shockwave, plus a homing stinger every 1.2 s' },
    azide:     { name: 'Azide', rarity: 'Rare', open: 2, effect: 'Giga shot: locks onto the toughest enemy, charges for 0.9 s, then deals 30 damage to everything in line, every 4.5 s' },
    naphthyl:  { name: 'Naphthyl', rarity: 'Epic', open: 7, effect: 'Two shockwaves, fused bonus included' },
    triazinyl: { name: 'Triazinyl', rarity: 'Epic', open: 2, effect: 'Shockwave, plus three stingers fired together every 1.4 s' },
    catechol:  { name: 'Catechol', rarity: 'Epic', open: 5, effect: 'Shockwave, plus a grip that roots 2 enemies for 1.5 s every 3 s' },
    pyrenyl:   { name: 'Pyrenyl', rarity: 'Legendary', open: 9, effect: 'Four fused rings with overlapping shockwaves' },
    buckyball: { name: 'Buckyball', rarity: 'Legendary', open: 0, satellite: true, effect: 'Orbits just outside you and hits for 60% of your DPS. Uses no slot' },
    ferrocene: { name: 'Ferrocene', rarity: 'Legendary', open: 0, satellite: true, effect: 'Orbits you. Every 5 s, all your fragments fire at once' },
  },

  // Named molecules, drawn like FRAGMENTS. The structure must match exactly.
  NOTEBOOK: {
    ethane: { name: 'Ethane', fact: 'The second simplest alkane, found in natural gas.', atoms: [['C',0,0,0],['C',0,0,1]] },
    methanol: { name: 'Methanol', fact: 'Also called wood alcohol.', atoms: [['C',0,0,0],['O',0,0,1]] },
    methylamine: { name: 'Methylamine', fact: 'It smells strongly of fish.', atoms: [['C',0,0,0],['N',0,0,1]] },
    aceticAcid: { name: 'Acetic acid', fact: 'What makes vinegar sour.', atoms: [['C',0,0,1],['C',0,0,0],['O',0,-1,1],['O',1,-1,1]], double: [[1,2]] },
    glycine: { name: 'Glycine', fact: 'The smallest amino acid in proteins.', atoms: [['C',0,0,1],['C',0,0,0],['O',0,-1,1],['O',1,-1,1],['N',0,1,0]], double: [[1,2]] },
    benzene: { name: 'Benzene', fact: 'The classic aromatic ring.', rings: [[0,0]] },
    toluene: { name: 'Toluene', fact: 'A common solvent in paint thinner.', rings: [[0,-1]], atoms: [['C',0,0,1]] },
    phenol: { name: 'Phenol', fact: 'An early surgical antiseptic.', rings: [[0,-1]], atoms: [['O',0,0,1]] },
    aniline: { name: 'Aniline', fact: 'The starting point of the synthetic dye industry.', rings: [[0,-1]], atoms: [['N',0,0,1]] },
    paraNitroaniline: { name: 'para-Nitroaniline', fact: 'A bright yellow push–pull molecule.', rings: [[0,-1]], atoms: [['N',0,0,1],['NO2',1,-2,0]] },
    pyridine: { name: 'Pyridine', fact: 'Benzene with one nitrogen in the ring.', rings: [[0,0]], atoms: [['N',0,0,0]] },
    naphthalene: { name: 'Naphthalene', fact: 'The smell of old-fashioned mothballs.', rings: [[0,0],[1,0]] },
    anthracene: { name: 'Anthracene', fact: 'Three rings in a row. It glows blue under UV light.', rings: [[0,0],[1,0],[2,0]] },
    phenanthrene: { name: 'Phenanthrene', fact: 'Anthracene with a bend in it.', rings: [[0,0],[1,0],[1,1]] },
    biphenyl: { name: 'Biphenyl', fact: 'Two rings joined by a single bond.', rings: [[0,-1],[-1,1]] },
    pyrene: { name: 'Pyrene', fact: 'Four rings packed tightly together.', rings: [[0,-1],[0,-2],[1,-2],[-1,-1]] },
    coronene: { name: 'Coronene', fact: 'Six rings around a seventh, like a tiny flake of graphene.', rings: [[0,0],[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]] },
  },

  // Every sound is built from three kinds of voice:
  //   glass: a struck tone. `step` counts notes up the scale from its root; `ring` and `bite` shape the glassiness
  //   body:  a plain tone sliding from one pitch to another, in Hz
  //   air:   filtered noise, its filter sliding from one pitch to another
  // Shared: seconds, loud, wait. `room` is how much echo it gets. `gap` is the least time between repeats, `level` turns a whole sound up or down.
  SCALE: { root: 146.83, steps: [0, 3, 5, 7, 10] }, // D minor pentatonic: any two notes fit together
  SOUNDS: {
    // your attacks, quiet because they never stop
    'fire core':   { level: 9, gap: 0.09, voices: [{ body: [900, 420], seconds: 0.05, loud: 0.035, wave: 'triangle' }, { air: [5200, 2400], seconds: 0.035, loud: 0.03 }] },
    'fire homing': { level: 5.5, gap: 0.09, voices: [{ body: [520, 1250], seconds: 0.1, loud: 0.035, wave: 'sine' }, { air: [2500, 6500], seconds: 0.08, loud: 0.02 }] },
    'fire zap':    { level: 8, gap: 0.1, voices: [{ air: [7500, 2600], seconds: 0.11, loud: 0.08, sharp: 5 }, { body: [1900, 260], seconds: 0.08, loud: 0.035, wave: 'sawtooth' }] },
    'fire acid':   { level: 1.3, gap: 0.15, voices: [{ body: [210, 620], seconds: 0.09, loud: 0.09, wave: 'sine' }, { body: [160, 480], seconds: 0.1, loud: 0.07, wave: 'sine', wait: 0.1 }] },
    'fire burn':   { level: 4, gap: 0.12, voices: [{ air: [700, 2600], seconds: 0.22, loud: 0.09, sharp: 0.8 }, { body: [180, 90], seconds: 0.14, loud: 0.06, wave: 'triangle' }] },
    'fire grip':   { level: 1.2, gap: 0.15, voices: [{ glass: true, step: 3, seconds: 0.14, loud: 0.06, ring: 1.41, bite: 5 }, { body: [120, 70], seconds: 0.12, loud: 0.12, wave: 'triangle', wait: 0.06 }] },
    'fire beam':   { level: 2.4, gap: 0.15, voices: [{ glass: true, step: 5, seconds: 0.4, loud: 0.05, ring: 2, bite: 2, room: 0.5 }, { air: [1500, 5000], seconds: 0.25, loud: 0.05, sharp: 3 }] },
    'fire whip':   { level: 2.2, gap: 0.15, voices: [{ air: [900, 5200], seconds: 0.13, loud: 0.11, sharp: 2 }, { air: [6500, 3000], seconds: 0.04, loud: 0.12, wait: 0.12 }] },
    'fire giga':   { level: 1.3, gap: 0.05, voices: [{ body: [240, 28], seconds: 0.9, loud: 0.42, wave: 'sine' }, { body: [900, 60], seconds: 0.28, loud: 0.12, wave: 'sawtooth' }, { air: [9000, 300], seconds: 0.7, loud: 0.24, sharp: 0.5, room: 0.6 }, { glass: true, step: 0, seconds: 1.6, loud: 0.09, ring: 3.5, bite: 3, room: 0.9 }] },
    aim:           { level: 1.4, gap: 0.1, voices: [{ body: [110, 880], seconds: 0.88, loud: 0.05, wave: 'sawtooth', swell: true }, { air: [600, 6000], seconds: 0.88, loud: 0.05, sharp: 6, swell: true }] },
    wave:          { level: 1.2, gap: 0.1, voices: [{ body: [120, 42], seconds: 0.45, loud: 0.26, wave: 'sine' }, { glass: true, step: 0, seconds: 0.9, loud: 0.05, ring: 2, bite: 1.5, room: 0.6 }, { air: [2400, 300], seconds: 0.4, loud: 0.07, sharp: 0.7 }] },
    blast:         { gap: 0.1, voices: [{ body: [170, 30], seconds: 0.6, loud: 0.36, wave: 'sine' }, { air: [6000, 200], seconds: 0.5, loud: 0.2, sharp: 0.5, room: 0.4 }] },
    // Kills climb the scale while they keep coming
    kill:          { level: 3.4, gap: 0.045, climb: 14, voices: [{ glass: true, step: 5, seconds: 0.22, loud: 0.05, ring: 3.01, bite: 1.6, room: 0.3 }, { air: [4200, 1600], seconds: 0.06, loud: 0.05 }] },
    'kill 2':      { gap: 0.1, voices: [{ body: [180, 45], seconds: 0.4, loud: 0.24, wave: 'sine' }, { glass: true, step: 5, seconds: 0.7, loud: 0.09, ring: 3.01, bite: 2, room: 0.5 }, { glass: true, step: 8, seconds: 0.8, loud: 0.08, ring: 3.01, bite: 2, wait: 0.07, room: 0.5 }, { air: [5000, 500], seconds: 0.3, loud: 0.12 }] },
    // harm to you: low, dry and rough, unlike anything else
    hit:           { level: 2.4, gap: 0.09, voices: [{ body: [210, 90], seconds: 0.12, loud: 0.17, wave: 'square' }, { air: [1100, 300], seconds: 0.09, loud: 0.15 }] },
    break:         { gap: 0.1, duck: 0.5, voices: [{ air: [7000, 900], seconds: 0.3, loud: 0.24, sharp: 0.8 }, { glass: true, step: 4, seconds: 0.5, loud: 0.1, ring: 4.7, bite: 6, room: 0.4 }, { glass: true, step: 1, seconds: 0.6, loud: 0.1, ring: 5.3, bite: 6, wait: 0.05, room: 0.4 }, { body: [160, 45], seconds: 0.4, loud: 0.26, wave: 'triangle' }] },
    shell:         { gap: 0.1, duck: 0.9, voices: [{ body: [130, 32], seconds: 0.8, loud: 0.42, wave: 'triangle' }, { body: [233, 220], seconds: 0.5, loud: 0.09, wave: 'sawtooth' }, { body: [247, 220], seconds: 0.5, loud: 0.09, wave: 'sawtooth' }, { air: [2600, 200], seconds: 0.5, loud: 0.2 }] },
    shield:        { gap: 0.1, voices: [{ glass: true, step: 10, seconds: 0.9, loud: 0.1, ring: 2.76, bite: 1.5, room: 0.7 }, { glass: true, step: 12, seconds: 0.9, loud: 0.08, ring: 2.76, bite: 1.5, wait: 0.04, room: 0.7 }] },
    snap:          { level: 1.2, gap: 0.1, voices: [{ air: [1200, 4500], seconds: 0.06, loud: 0.09 }, { glass: true, step: 5, seconds: 0.2, loud: 0.09, bite: 1.2 }, { glass: true, step: 8, seconds: 0.35, loud: 0.09, bite: 1.2, wait: 0.06, room: 0.3 }] },
    dash:          { level: 3.6, gap: 0.1, voices: [{ air: [300, 6500], seconds: 0.13, loud: 0.13, sharp: 0.9 }, { air: [6500, 350], seconds: 0.3, loud: 0.13, sharp: 0.9, wait: 0.1 }, { body: [190, 38], seconds: 0.26, loud: 0.12, wave: 'sine' }, { body: [300, 1300], seconds: 0.12, loud: 0.025, wave: 'sawtooth' }] },
    seal:          { gap: 0.5, voices: [{ air: [400, 5000], seconds: 0.8, loud: 0.14, sharp: 2, swell: true }, { glass: true, step: 2, seconds: 1.8, loud: 0.16, ring: 2.76, bite: 3, wait: 0.85, room: 0.9 }, { body: [120, 40], seconds: 0.5, loud: 0.36, wave: 'sine', wait: 0.85 }] },
    shatter:       { gap: 0.5, voices: [...[12, 9, 11, 7, 10, 5].map((step, n) => ({ glass: true, step, seconds: 0.7, loud: 0.1, ring: 4.7, bite: 6, wait: n * 0.045, room: 0.6 })), { air: [9000, 1500], seconds: 0.6, loud: 0.26, sharp: 0.5 }] },
    stir:          { gap: 0.3, voices: [{ body: [320, 60], seconds: 0.25, loud: 0.3, wave: 'square' }, { glass: true, step: 1, seconds: 0.3, loud: 0.12, ring: 1.41, bite: 4 }] },
    bossshot:      { gap: 0.09, level: 1.5, voices: [{ body: [700, 240], seconds: 0.07, loud: 0.05, wave: 'square' }] },
    ram:           { gap: 0.07, level: 1.4, voices: [{ body: [230, 48], seconds: 0.16, loud: 0.24, wave: 'triangle' }, { air: [3200, 500], seconds: 0.1, loud: 0.17 }] },
    electron:      { gap: 0.04, climb: 12, level: 4.5, voices: [{ glass: true, step: 7, seconds: 0.12, loud: 0.035, ring: 2, bite: 0.8 }] },
    annihilate:    { gap: 0.1, duck: 0.6, voices: [{ air: [400, 9000], seconds: 0.12, loud: 0.2, swell: true }, { body: [1400, 40], seconds: 0.5, loud: 0.3, wave: 'sawtooth', wait: 0.1 }, { air: [7000, 300], seconds: 0.5, loud: 0.25, wait: 0.1, room: 0.6 }] },
    hunter:        { gap: 0.3, level: 1.4, voices: [0, 0.13, 0.26].map((wait) => ({ body: [880, 830], seconds: 0.09, loud: 0.07, wave: 'square', wait })) },
    power:         { gap: 0.05, duck: 0.6, voices: [5, 8, 10, 13].map((step, n) => ({ glass: true, step, seconds: 0.6, loud: 0.09, bite: 1.6, wait: n * 0.05, room: 0.5 })).concat({ body: [90, 180], seconds: 0.3, loud: 0.2, wave: 'sine' }) },
    'power flash': { gap: 0.05, level: 0.75, duck: 1.2, voices: [{ air: [300, 9000], seconds: 0.18, loud: 0.16, swell: true }, { body: [220, 26], seconds: 1.3, loud: 0.42, wave: 'sine', wait: 0.15 }, { air: [9000, 200], seconds: 1.1, loud: 0.3, sharp: 0.5, wait: 0.15, room: 0.7 }] },
    'power freeze': { gap: 0.05, duck: 0.8, voices: [15, 13, 12, 10, 8].map((step, n) => ({ glass: true, step, seconds: 0.8, loud: 0.07, ring: 4.1, bite: 3, wait: n * 0.05, room: 0.7 })).concat({ air: [9000, 3000], seconds: 0.7, loud: 0.12, sharp: 2 }) },
    // chests and building
    land:          { gap: 0.1, voices: [{ body: [140, 42], seconds: 0.32, loud: 0.34, wave: 'sine' }, { glass: true, step: 7, seconds: 0.4, loud: 0.06, ring: 2.76, bite: 2, wait: 0.02, room: 0.4 }] },
    open:          { gap: 0.1, voices: [0, 2, 4, 5, 7, 9].map((step, n) => ({ glass: true, step, seconds: 0.7, loud: 0.07, bite: 1.3, wait: 0.12 + n * 0.055, room: 0.6 })).concat({ air: [600, 7000], seconds: 0.5, loud: 0.07, sharp: 1.5, swell: true }) },
    pick:          { level: 2, gap: 0.05, voices: [{ glass: true, step: 7, seconds: 0.3, loud: 0.1, bite: 1.2, room: 0.3 }] },
    attach:        { level: 1.3, gap: 0.05, voices: [{ body: [240, 110], seconds: 0.09, loud: 0.26, wave: 'triangle' }, { air: [3500, 1200], seconds: 0.04, loud: 0.14 }, { glass: true, step: 5, seconds: 0.4, loud: 0.09, bite: 1.2, wait: 0.05, room: 0.3 }] },
    synergy:       { gap: 0.05, voices: [{ body: [240, 110], seconds: 0.09, loud: 0.26, wave: 'triangle' }, ...[5, 7, 10].map((step, n) => ({ glass: true, step, seconds: 0.7, loud: 0.09, bite: 1.4, wait: 0.05 + n * 0.09, room: 0.6 }))] },
    ring:          { gap: 0.05, voices: [{ body: [73.4, 73.4], seconds: 1.6, loud: 0.24, wave: 'sine' }, ...[0, 2, 3, 5, 7, 10].map((step, n) => ({ glass: true, step, seconds: 1.5, loud: 0.085, bite: 1.4, wait: 0.05 + n * 0.075, room: 0.8 }))] }, // six atoms, six notes
    discover:      { gap: 0.05, voices: [5, 7, 8, 10, 12, 15].map((step, n) => ({ glass: true, step, seconds: 1.0, loud: 0.08, bite: 1.2, wait: n * 0.1, room: 0.8 })) },
    // bosses and endings
    boss:          { gap: 0.5, duck: 1.6, voices: [0, 0.55, 1.1].map((wait) => ({ body: [98, 92], seconds: 0.45, loud: 0.18, wave: 'sawtooth', wait, room: 0.5 })).concat({ body: [60, 34], seconds: 1.9, loud: 0.34, wave: 'sine' }) },
    bossdown:      { gap: 0.5, duck: 1.6, voices: [{ body: [240, 26], seconds: 1.4, loud: 0.42, wave: 'sine' }, { air: [8000, 150], seconds: 1.2, loud: 0.26, sharp: 0.5, room: 0.7 }, ...[0, 2, 3, 5, 7, 10, 12].map((step, n) => ({ glass: true, step, seconds: 1.3, loud: 0.08, bite: 1.5, wait: 0.3 + n * 0.08, room: 0.8 }))] },
    win:           { level: 0.7, gap: 0.5, duck: 4, voices: [[0, 0], [3, 0.18], [5, 0.36], [8, 0.54], [10, 0.9], [13, 0.9], [15, 0.9]].map(([step, wait]) => ({ glass: true, step, seconds: 2.4, loud: 0.1, bite: 1.3, wait, room: 0.9 })).concat({ body: [73.4, 73.4], seconds: 3, loud: 0.26, wave: 'sine', wait: 0.9 }) },
    lose:          { gap: 0.5, level: 0.85, duck: 4, voices: [ // in step with VIEW.death: the power goes, the atoms leave, the core bursts
      { body: [440, 36], seconds: 1.6, loud: 0.13, wave: 'sawtooth' }, { body: [446, 34], seconds: 1.6, loud: 0.11, wave: 'sawtooth' }, { body: [110, 30], seconds: 1.5, loud: 0.26, wave: 'sine' },
      ...[12, 10, 11, 8, 9, 6, 7, 4, 5, 2].map((step, n) => ({ glass: true, step, seconds: 0.4, loud: 0.1, ring: 4.7, bite: 5, wait: 0.4 + n * 0.095, room: 0.5 })),
      { air: [300, 8000], seconds: 0.4, loud: 0.14, wait: 1.2, swell: true },
      { body: [170, 24], seconds: 1.8, loud: 0.5, wave: 'sine', wait: 1.6 }, { air: [7000, 120], seconds: 1.5, loud: 0.32, sharp: 0.5, wait: 1.6, room: 0.8 },
      ...[73.4, 87.3, 110].map((hz) => ({ body: [hz, hz * 0.985], seconds: 3.2, loud: 0.11, wave: 'triangle', wait: 1.75, room: 0.9 })),
    ] },
  },
  SOUND: {
    volume: 1.8, mostVoices: 48, // when more would play at once, new attack sounds are skipped
    pan: 340,          // world units from the core to fully left or right
    climbReset: 1.3,   // seconds without a kill before the notes start again from the bottom
    room: { seconds: 1.8, decay: 3.2, tone: 4200 }, // the echo
    deeper: 0.86,      // pitch of a wave per fused ring, up to three
  },
  MUSIC: {
    volume: 0.24, beatsPerMinute: 104, ahead: 0.25, // seconds written in advance
    chords: [[0, 7, 10, 15], [-4, 3, 8, 12], [3, 10, 15, 19], [-2, 5, 10, 14]], // half steps from the root; one bar each: Dm, B♭, F, C
    calmTone: 700, openTone: 7500, // Hz: the music is muffled in menus and opens up in a fight
    layers: { pad: 0, bell: 0, bass: 0.12, kick: 0.3, hat: 0.5, busy: 0.7 }, // intensity from which each plays
    intensity: { time: 0.6, timeFull: 260, crowd: 0.45, crowdFull: 90 },
    duckTo: 0.25,
    bell: [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0], bellBusy: [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0],
    bass: [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0], bassBusy: [1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 0, 1, 1, 0],
    boss: { // its own faster track; half steps from the bar's root, null is a rest
      beatsPerMinute: 148, level: 1.9, roots: [0, 0, 1, -2], final: 'ozone', // the last boss gets the melody at once, others after four bars
      bass: [0, 0, 12, 0, 0, 10, 0, 0, 12, 0, 0, 10, 0, 7, 8, 7],
      stab: [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0], chord: [12, 15, 19],
      lead: [
        [24, null, null, 27, null, null, 31, null, 30, null, null, 27, null, null, 25, null],
        [24, null, null, 27, null, null, 32, null, 31, null, 30, null, 27, null, 25, null],
        [25, null, null, 29, null, null, 32, null, 31, null, null, 29, null, null, 27, null],
        [34, null, 32, null, 31, null, 29, null, 27, null, 25, null, 24, null, 23, null],
      ] },
  },
  RARITY_COLORS: {
    Common: '#a99bbd', Uncommon: '#2fbf8f', Rare: '#4fa9ff', Epic: '#a06bff', Legendary: '#ffb21f',
  },

  UI: {
    nameLength: 16, checkWait: 180000, boardWait: 8000, // ms before the leaderboard counts as out of reach
    saveKey: 'valence', // where the browser keeps the notebook and records
    howTo: [
      'Drag or use WASD to move. Dash through enemies with the button or Space.',
      'Pick up electrons to earn chests, then choose where each new piece goes.',
      'Close a ring of six for a strong shockwave. Beat the last boss to win, then try endless mode.',
    ],
    powerSeconds: 3, // how long a powerup's name stays up
    lidSeconds: 0.6, endDelay: 0.7, tapGuard: 0.35,
    maxStartRings: 8, bossStarts: [145, 295], // playtest shortcuts ?ring and ?boss
    wholeDpsFrom: 20, // smaller damage numbers show one decimal
    shortFrom: 100000, // from here they are shortened, like 70.4M
    lowScreen: 480, // px; below this height pictures are smaller
    endPicture: { width: 280, height: 190, lowHeight: 120 }, // px
    notebookPicture: { width: 124, height: 88 }, rewardPicture: { width: 280, height: 190 },
  },

  VIEW: {
    // One rule for color: warm is dangerous, cool is yours, gold is a reward.
    ground: '#2c1840', facets: ['#2a163d', '#301b46', '#341d49', '#2b1a45', '#371c48', '#2f2050'], glints: ['#4a2358', '#2b3b63', '#23495c'], glintShare: 0.06,
    ink: '#1b0d29', paper: '#f6efff', font: "'Hanken Grotesk', sans-serif", titleFont: "'Dela Gothic One', sans-serif",
    enemyColors: { 'e⁺': '#ff3355', C: '#ff4a35', H: '#ff5ce1', N: '#ff3f97', O: '#ff9a2e', F: '#ff8a9a', Cl: '#ff2947' },
    styles: { // the color of each kind of attack
      core: '#f6efff', homing: '#4fa9ff', zap: '#9cf3ff', acid: '#b9f24a', burn: '#2fe8a2', grip: '#22cdbd', wave: '#b59bff',
      beam: '#7f86ff', whip: '#c9d6ff', blast: '#ffffff', orbit: '#c3b2ff', spike: '#b9f24a', dash: '#6fe0ff', push: '#2fe8a2', giga: '#ffffff', hostile: '#ff3355',
    },
    atomColors: {
      C: '#4a4066', N: '#3d74f5', O: '#e8483f', F: '#1fa974', Cl: '#7ba818',
      CF3: '#1fa974', NO2: '#3d74f5',
    },
    atomLabels: { CF3: 'CF₃', NO2: 'NO₂' },
    // World units, where one bond is 32
    atomRadius: 11.5, slotRadius: 8, bondWidth: 6, doubleGap: 3.5, doubleWidth: 3.5,
    ringInset: 0.52, labelSize: 10, smallLabelSize: 7.5,
    fitMargin: 48, maxScale: 2.6, cameraSeconds: 0.08,
    hexagonRadius: 130, hexagonDrift: 6, // px, px per second
    previewAlpha: 0.55, slotPulseSeconds: 1.4,
    joystickTurns: 128, joystickDead: 8, joystickRadius: 44, // px
    fireSeconds: 0.16, gigaSeconds: 0.55, lobSeconds: 0.28,
    hit: { seconds: 0.24, most: 36 }, number: { seconds: 0.75, merge: 0.2, most: 28 }, // most: shown at once
    effectSeconds: 0.4, flashSeconds: 0.1, bondFlashSeconds: 0.25, burstSeconds: 0.5, textSeconds: 1.2,
    // Drawing detail
    sharp: { mostPixels: 2.2e6, least: 0.75, step: 0.75, slowFrame: 0.022, frames: 45, share: 0.5 }, // draw fewer pixels when this share of recent frames is slow
    spriteSteps: 4, maxSprites: 600, spinSteps: 6, // zoom levels painted per doubling; pictures kept; pictures per spike of a turning enemy
    outline: 1.6, halo: 3, safeHalo: 6, eliteEdge: 3, pictureMargin: 20, textSize: 17,
    gold: '#ffc83d', hostile: '#ff3355', bondHurt: '#ff3355', bondShine: 'rgba(255,255,255,.35)', shadow: 'rgba(16,6,28,.4)', cork: '#a8692c',
    electron: '#ffc83d', iron: '#c08bff', buckyball: '#6f5fb0', rootColor: '#22cdbd', fire: ['#2fe8a2', '#d5ffee'], // nitro burns green, like copper in a flame
    acid: ['#7fb52a', '#c9ff5c', '#f4ffd0'], poolAlpha: 0.6, // fill, edge, bubbles
    shieldColor: '#4fa9ff', shieldFill: 'rgba(120,170,255,.14)', shieldGap: 24,
    shotLength: { core: 0.05, homing: 0.03, burn: 0.03 }, trail: 9, // seconds of flight; places remembered
    glow: 2.6, kick: { back: 5, swell: 0.3 }, recoil: { by: 6, seconds: 0.14 }, // an atom that fires, an enemy that is hit
    numberSize: { min: 10, max: 34, grow: 5 }, // world units; grows with the damage's digits
    sparks: 5, sparkReach: 26, shards: 7, orbiter: 1.75, // orbiter: a radical's lone electron, × its radius
    spikes: { H: 3, C: 7, N: 5, O: 9, F: 4, Cl: 11 }, hurtSwell: 0.18, flameSeconds: 0.14, burstWarning: 2.2, // × the boss's radius
    blink: { every: 3.7, seconds: 0.12 },
    dash: { fade: 0.32, color: '#6fe0ff', stretch: 1.22, lag: 0.5, catchUp: 7, lines: 9 }, // seconds a ghost stays; share of the dash the camera falls behind, and how fast it catches up
    death: { tremble: 0.4, spread: 0.95, pop: 1.6, seconds: 2.5, fly: 300, flySeconds: 0.9, dim: 0.72, shake: 16 }, // the outer atoms leave first and the core bursts last
    powerColors: { magnet: '#ffc83d', flash: '#ffffff', catalyst: '#b59bff', freeze: '#7fdcff', repair: '#2fe8a2' }, powerSize: 17, powerBlink: 4, // seconds left when it starts to blink
    arena: { zoom: 1.22, liquid: '#3b2a78', glass: '#cfe9ff', outside: 0.62, ticks: 48, swirls: 5, shatter: 0.9 }, // zoom: how much more the camera shows
    iceColor: '#9fe6ff', powerSeconds: 0.7,
    chestColors: { beaker: '#5fb4ff', flask: '#ffc83d', crystal: '#d07bff' }, chestSize: { beaker: 1, flask: 1.2, crystal: 1.45 },
    dropHeight: 260, landSeconds: 0.45,
    arrow: { margin: 40, radius: 17 }, // px
    hurtEdge: { seconds: 0.45, alpha: 0.55 },
    waveColors: ['#cdbcff', '#a98bff', '#7f9bff', '#6fe0ff'], // by number of fused rings
    spectrum: ['#ff8fe0', '#ffd76a', '#62f0c4', '#6aa8ff'], // echoes of fused waves: a crystal between polarizers
    charge: '#a98bff', // fills a ring until its next wave
    wave: { light: 0.55, sizeLight: 0.25, maxLight: 0.8, width: 9, sizeWidth: 0.4, maxWidth: 2.6, edge: 5, steps: 96,
      echoes: 3, echoGap: 0.13, rays: 24, rayLength: 9, shake: 1.5, maxShake: 5, shakeWithin: 0.05 },
    synergyColors: { Conjugation: '#4fa9ff', 'Push–pull': '#7f86ff', Zwitterion: '#22cdbd', 'Long chain': '#c9d6ff', 'Fused rings': '#b59bff' },
    party: { seconds: 1.8, ringSeconds: 0.8, traceSeconds: 0.5, traceWait: 0.2, fadeSeconds: 0.4, traceWidth: 6,
      bounce: { size: 0.45, wait: 0.06, fade: 6, speed: 22, reach: 0.8 } }, // reach: share passed on per bond
    idle: { y: 0.3, short: 330, bob: 4, // y: share of the screen's height
      pieces: [['phenyl', '0,-1,1'], ['hydroxyl', '1,-2,1'], ['amino', '0,0,1']],
      enemies: [ // start as a share of the screen, then units per second
        { type: 'carbon', x: 0.12, y: 0.12, vx: 9, vy: 6 }, { type: 'oxygen', x: 0.85, y: 0.3, vx: -8, vy: 5 },
        { type: 'nitrogen', x: 0.15, y: 0.62, vx: 7, vy: -5 }, { type: 'fluorine', x: 0.8, y: 0.8, vx: -10, vy: -6 },
        { type: 'carbon', x: 0.5, y: 0.93, vx: 6, vy: 3 }, { type: 'carbon', x: 0.95, y: 0.55, vx: -6, vy: 7 },
      ] },
    healthBar: { width: 20, height: 5 },
    shake: { seconds: 0.3, speed: 34, by: { giga: 9, flash: 14, hit: 3, break: 9, shell: 12, blast: 7, boss: 6, bossdown: 12, land: 3, dash: 4, ram: 5, stir: 8 } }, // px
    tapRadius: 22, // px; half of a 44 px target
    thumbSize: 52, thumbMaxScale: 1.1, thumbMargin: 15, satelliteThumb: 1.35,
  },
};

if (typeof module !== 'undefined') module.exports = DATA;
