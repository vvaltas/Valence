// Simulation: movement, enemies, attacks, electrons and chests.
// Fixed steps and one seeded generator, so a seed and its inputs replay a run.
const createGame = (DATA, lattice, build, seed) => {
  const { PLAYER, DASH, RESUME, CORE_SHOT, EFFECTS, SHOCKWAVE, DAMAGE, SALVAGE, CONTACT, ENEMIES, BOSSES, ELITE, SYNERGIES, TIMELINE, SPAWN, CHEST, ARENA, BOSS_MOVES, BOSS_SHOT } = DATA;
  const { sin, cos, hypot, atan2, log10, pow } = lattice.exact; // the same in every browser
  const dt = DATA.STEP;
  const state = {
    seed, time: 0, mode: 'fight', // "fight" | "chest" | "build" | "condition" | "end"
    core: { x: 0, y: 0, shells: PLAYER.shells },
    mol: null,
    enemies: [], shots: [], pellets: [], chests: [], tokens: [], repairs: [], // repairs: broken ring bonds waiting to mend
    powers: [], powerWait: 0, boost: 0, frozen: 0, // boost and frozen: seconds left
    effects: [], aims: [], // aims: giga shots charging up
    salvage: null, safe: 0, sinceHit: Infinity, // seconds left without damage, seconds since the last hit
    electrons: 0, chestIndex: 0, kills: 0,
    offers: [], rerolls: DATA.REROLLS, chestKind: null, pity: 0, // chests in a row with nothing Rare
    conditions: [], conditionOffers: [], satellites: [], pools: [], shield: null,
    arena: null, boss: null, bossWarning: 0, won: false, endlessFrom: null, nextBoss: null, best: null, formed: [], // formed: notebook molecules built this run
    synergyCooldowns: new Map(), shieldLeft: 0, splitCharge: 0, // splitCharge: at 1, the next core shot splits
    coreCooldown: 0, ringCooldowns: new Map(),
    dash: { left: 0, cooldown: 0, x: 1, y: 0, distance: DASH.distance, hit: new Set() }, lostTo: null, // the kind of enemy that ended the run, or 'exposed'
    facing: { x: 1, y: 0 },
    spawning: true, spawnCredit: 0, nextSpawn: null, freeChestDue: true,
    view: { x: 0, y: 0, reach: 0, size: 0, short: DATA.FIGHT_VIEW.short },
  };
  const input = { x: 0, y: 0 };
  const api = { onEvent: null }; // told what happens, as it happens: "kill", "hit", "land"…
  const emit = (kind, detail, x = 0) => api.onEvent?.(kind, detail, x); // x: how far left or right of the core it happened
  const V = DATA.VIEW;
  let atoms = [], kit = null, unspent = 0, bossSpawnIn = 0, widest = DATA.ENEMY_RADIUS;
  const timeline = [...TIMELINE.elites.map((at) => ({ at, elite: true })), { at: TIMELINE.miniBoss, boss: 'chlorine' }, { at: TIMELINE.finalBoss, boss: 'ozone' }].sort((a, b) => a.at - b.at);

  let rngState = seed | 0;
  const random = () => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // One number from the chosen reaction conditions, multiplied together
  const condition = (field) => state.conditions.reduce((total, id) => total * (DATA.CONDITIONS[id][field] ?? 1), 1);

  // What a structure can do, with every bonus included. The fight and the DPS estimate both use this.
  const loadout = (mol) => {
    const working = [...mol.pieces].filter(([id, p]) => p.fragment !== 'core' && lattice.intact(mol, id));
    const synergies = lattice.synergies(mol), conjugated = new Set(synergies.filter((s) => s.kind === 'Conjugation').map((s) => s.piece));
    const rate = condition('rate') * (state.boost > 0 ? DATA.POWERS.catalyst.rate : 1), polar = condition('heteroDamage');
    const result = {
      weapons: [], beams: [], whip: null, marks: [], pushers: [], coreShotBonus: 0, splits: 0, splitDamage: 1, heal: 1,
      zwitterion: synergies.some((s) => s.kind === 'Zwitterion'), armor: new Map(), fragmentAt: new Map(), strength: new Map(),
    };
    const waves = lattice.ringPower(mol), partners = new Map(synergies.filter((s) => s.kind === 'Conjugation').map((s) => [s.piece, s.atoms[1]]));
    // Rings lend their strength to what sits on them. They get none back, or they would be the answer to everything.
    const lent = (keys) => { const best = Math.max(0, ...waves.filter(({ id }) => mol.rings.get(id).some((key) => keys.includes(key))).map((ring) => ring.strength)); return best && 1 + SYNERGIES.conjugation * best; };
    const variety = result.variety = pow(DATA.VARIETY, new Set(working.filter(([, p]) => !p.atomKeys.some((key) => mol.atoms.get(key).aromatic)).map(([, p]) => p.fragment)).size);
    for (const [id, piece] of working) {
      const spec = EFFECTS[piece.fragment], [x, y] = lattice.posOf(piece.attachKey);
      const strength = lattice.risk(mol, piece.attachKey) * (conjugated.has(id) ? 1 + SYNERGIES.conjugation : 1);
      const power = lattice.risk(mol, piece.attachKey) * (lent([...piece.atomKeys, partners.get(id)]) || 1) * variety * (DATA.POLAR.includes(piece.fragment) ? polar : 1);
      result.strength.set(id, power);
      for (const key of piece.atomKeys) { result.fragmentAt.set(key, piece.fragment); if (spec?.armor) result.armor.set(key, spec.armor / strength); }
      if (!spec) continue;
      if (spec.coreShotBonus) result.coreShotBonus += spec.coreShotBonus * strength;
      if (spec.healBonus) result.heal += spec.healBonus * strength;
      if (piece.fragment === 'vinyl') { result.splits++; result.splitDamage = Math.max(result.splitDamage, strength); }
      if (piece.fragment === 'acyl') result.marks.push({ x, y, range: spec.range, bonus: spec.bonus * strength });
      if (piece.fragment === 'cf3') result.pushers.push({ x, y, range: spec.range, push: spec.push * strength });
      if (spec.every) {
        const damage = (spec.damage || 0) * power, burn = (spec.burn || 0) * power, every = spec.every / rate;
        const total = damage * (spec.stingers || spec.lasts || 1) + burn * Math.min(1, every / (spec.burnTime || 1));
        result.weapons.push({ piece, fragment: piece.fragment, spec, x, y, damage, burn, every, strength, total });
      }
    }
    const wave = condition('waveDamage'), wide = condition('waveRange');
    result.rings = waves.map((ring) => {
      const damage = ring.damage * wave;
      return { ...ring, damage, range: ring.range * wide, every: SHOCKWAVE.every / rate, total: damage };
    });
    for (const { id, kind, atoms: sites, opposite } of synergies) {
      if (kind === 'Push–pull') {
        const { damage, every, opposite: twice } = SYNERGIES.pushPull, [ax, ay] = lattice.posOf(sites[0]), [bx, by] = lattice.posOf(sites[3]), d = hypot(bx - ax, by - ay);
        const total = damage * (opposite ? twice : 1) * lent([sites[1]]) * variety;
        result.beams.push({ id, x: ax, y: ay, ux: (bx - ax) / d, uy: (by - ay) / d, damage: total, every: every / rate, total });
      }
      if (kind === 'Long chain') {
        const { damage, every } = SYNERGIES.longChain, ends = [sites[0], sites.at(-1)].map(lattice.posOf);
        const [x, y] = hypot(...ends[0]) > hypot(...ends[1]) ? ends[0] : ends[1];
        result.whip = { x, y, damage: damage * variety, every: every / rate, total: damage * variety };
      }
    }
    result.core = { damage: CORE_SHOT.damage * (1 + result.coreShotBonus) * variety, every: CORE_SHOT.every / rate };
    result.splitShare = Math.min(1, result.splits / EFFECTS.vinyl.everyShots); // of all core shots
    const extra = (EFFECTS.vinyl.split * result.splitDamage - 1) * result.splitShare;
    result.core.total = result.core.damage * (1 + extra);
    return result;
  };
  const attacksOf = (set) => [set.core, ...set.weapons, ...set.rings, ...set.beams, ...(set.whip ? [set.whip] : [])];
  const baseDps = (set) => attacksOf(set).reduce((sum, a) => sum + a.total / a.every, 0); // without satellites and marks
  const ballDamage = (set) => Math.max(EFFECTS.buckyball.damage, EFFECTS.buckyball.share * baseDps(set));
  // Estimated damage per second if every attack hits one enemy
  const dps = (mol = state.mol) => {
    const set = mol === state.mol && kit ? kit : loadout(mol), attacks = attacksOf(set);
    let total = baseDps(set);
    for (const { kind } of state.satellites) {
      if (kind === 'buckyball') total += ballDamage(set) * EFFECTS.buckyball.turn / (2 * Math.PI);
      else total += attacks.reduce((sum, a) => sum + a.total, 0) / EFFECTS.ferrocene.every;
    }
    return total * (1 + Math.max(0, ...set.marks.map((mark) => mark.bonus)));
  };

  // Everything the fight needs from the structure, worked out only when it changes
  const adopt = (mol) => {
    state.mol = mol;
    kit = loadout(mol);
    if (!state.best || mol.atoms.size >= state.best.size) state.best = { mol, size: mol.atoms.size };
    atoms = [...mol.atoms].map(([key, atom]) => {
      const [x, y] = lattice.posOf(key);
      return { key, x, y, fragment: kit.fragmentAt.get(key), armor: kit.armor.get(key) ?? 1, strength: kit.strength.get(atom.pieceId) ?? 1 };
    });
    if (!kit.zwitterion) state.shield = null;
    else state.shield ??= { ready: state.shieldLeft === 0 };
    for (const id of state.ringCooldowns.keys()) if (!mol.rings.has(id)) state.ringCooldowns.delete(id);
    const xs = atoms.map((a) => a.x), ys = atoms.map((a) => a.y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const size = Math.max(right - left, bottom - top) + 2 * PLAYER.atomRadius;
    state.view = {
      x: (left + right) / 2, y: (top + bottom) / 2, reach: hypot(right - left, bottom - top) / 2, size,
      short: Math.max(DATA.FIGHT_VIEW.short, Math.min(size / DATA.FIGHT_VIEW.moleculeShare, size + 2 * DATA.FIGHT_VIEW.margin)),
    };
  };

  // --- enemies ---
  const endlessly = (field) => (state.endlessFrom === null ? 1 : pow(DATA.ENDLESS[field], (state.time - state.endlessFrom) / 60));
  const repairWait = () => SALVAGE.wait * endlessly('repair') * (1 + Math.max(0, state.mol.atoms.size - SALVAGE.freeAtoms) / SALVAGE.slower);
  // How far your DPS is ahead of what enemies are made for, at least 1. A powerup does not count.
  const steadyDps = () => dps() / (state.boost > 0 ? DATA.POWERS.catalyst.rate : 1);
  const lead = () => Math.max(1, steadyDps() / DATA.RUBBER_BAND.from);
  const spawn = (type, x, y, elite = false) => {
    if (ENEMIES[type]?.most) elite = false; // the special ones
    if (ENEMIES[type]?.tunnels) { emit('hunter', null, x - state.core.x); }
    const boss = BOSSES[type], kind = boss || ENEMIES[type], growth = boss ? 0 : state.time;
    const { share, bossShare } = DATA.RUBBER_BAND;
    const hp = Math.max((boss?.seconds || 0) * steadyDps(), kind.health * (1 + growth / DATA.ENEMY_HEALTH_GROWTH) * (elite ? ELITE.health : 1) * endlessly('health') * pow(lead(), boss ? bossShare : share));
    const enemy = {
      type, el: kind.el, elite, boss: Boolean(boss), radius: kind.radius || DATA.ENEMY_RADIUS * (elite ? ELITE.size : 1),
      power: kind.damage || (elite ? ELITE.damage : 1), heft: kind.push || (elite ? ELITE.push : 1),
      x, y, hp, maxHp: hp, speed: kind.speed * (1 + growth / DATA.ENEMY_SPEED_GROWTH) * (elite ? ELITE.speed : 1),
      hitCooldown: 0, push: null, age: 0, charge: null, shotCooldown: kind.shotEvery || 0, dead: false, sinceHurt: Infinity,
      hitX: 0, hitY: 0, number: null, rooted: 0, burning: 0, burns: new Map(), marked: false, markBonus: 0, shoved: 0, orbitHit: 0, warn: 0, phase: 'chase', phaseLeft: kind.chaseTime || kind.burst?.every || 0,
    };
    widest = Math.max(widest, enemy.radius);
    state.enemies.push(enemy);
    return enemy;
  };
  const edgePoint = () => { // just outside the screen, or at the glass on the far side of you
    if (state.arena) {
      const { x, y, radius } = state.arena, angle = random() * 2 * Math.PI, ux = cos(angle) * (radius - 30), uy = sin(angle) * (radius - 30);
      return hypot(x + ux - state.core.x, y + uy - state.core.y) < state.view.short * ARENA.clear ? [x - ux, y - uy] : [x + ux, y + uy];
    }
    const angle = random() * 2 * Math.PI, distance = state.view.short * SPAWN.distance;
    return [state.core.x + state.view.x + cos(angle) * distance, state.core.y + state.view.y + sin(angle) * distance];
  };
  const pickType = () => {
    // Packs are rolled less often, so each type's share counts single enemies
    const options = Object.entries(ENEMIES).filter(([type, e]) => state.time >= (e.from || 0) && !(e.most && state.enemies.filter((o) => o.type === type).length >= e.most)).map(([type, e]) => [type, e.share / (e.pack || 1)]);
    let roll = random() * options.reduce((sum, [, weight]) => sum + weight, 0);
    for (const [type, weight] of options) if ((roll -= weight) < 0) return type;
    return options[0][0];
  };
  // Elites and bosses arrive on a schedule. Anything long past (after a jump in time) is skipped.
  let endlessBosses = 0;
  const runTimeline = () => {
    if (state.endlessFrom !== null && !timeline.length && !state.boss) { // the next round
      const { bossEvery, elitesEvery } = DATA.ENDLESS;
      for (let at = elitesEvery; at < bossEvery; at += elitesEvery) timeline.push({ at: state.time + at });
      timeline.push({ at: state.time + bossEvery, boss: endlessBosses++ % 2 ? 'ozone' : 'chlorine' });
    }
    while (timeline.length && state.time >= timeline[0].at) {
      if (timeline[0].boss && state.boss) { timeline[0].held = true; break; } // one boss at a time
      const { at, boss, held } = timeline.shift();
      if (state.time - at > 1 && !held) continue;
      if (!boss) { spawn(pickType(), ...edgePoint(), true); continue; }
      const { short, size, x, y } = state.view, angle = random() * 2 * Math.PI, away = short * ARENA.size * ARENA.bossAt;
      state.arena = { x: state.core.x + x, y: state.core.y + y, radius: short * ARENA.open + size * ARENA.room, full: short * ARENA.size + size * ARENA.room, from: short * ARENA.open + size * ARENA.room, age: 0, angle: angle + Math.PI / 2, spin: 0, hit: 0 };
      state.boss = spawn(boss, state.arena.x + cos(angle) * away, state.arena.y + sin(angle) * away);
      state.core.shells = Math.min(PLAYER.shells, state.core.shells + 1); // a breath before the fight
      emit('seal');
      bossSpawnIn = DATA.BOSS_SPAWN.every;
      emit('boss', boss);
    }
    const next = timeline.find((event) => event.boss);
    state.nextBoss = next?.boss ?? null;
    state.bossWarning = next && !next.held && next.at - state.time <= TIMELINE.warning ? next.at - state.time : 0;
  };
  const spawnWave = () => {
    if (state.boss) { // only a few small ones while a boss is alive
      if ((bossSpawnIn -= dt) > 0) return;
      bossSpawnIn += DATA.BOSS_SPAWN.every;
      for (let n = 0; n < DATA.BOSS_SPAWN.count && state.enemies.length < SPAWN.maxAlive; n++) spawn(pickType(), ...edgePoint());
      return;
    }
    state.spawnCredit += (SPAWN.base + SPAWN.perSecond * state.time) * dt;
    for (;;) {
      state.nextSpawn ??= pickType();
      const { pack = 1, packSpread = 0 } = ENEMIES[state.nextSpawn];
      if (state.enemies.length + pack > SPAWN.maxAlive) { state.spawnCredit = Math.min(state.spawnCredit, pack); return; }
      if (state.spawnCredit < pack) return;
      state.spawnCredit -= pack;
      const [x, y] = edgePoint();
      const { elites, mostElites } = DATA.RUBBER_BAND, chance = Math.min(mostElites, elites * log10(lead()));
      if (chance > 0 && pack === 1 && !ENEMIES[state.nextSpawn].most && random() < chance) spawn(state.nextSpawn, x, y, true).common = true; // no chest
      else for (let n = 0; n < pack; n++) spawn(state.nextSpawn, x + (random() - 0.5) * packSpread * (pack > 1), y + (random() - 0.5) * packSpread * (pack > 1));
      state.nextSpawn = null;
    }
  };

  // --- what the view and the sound are told about attacks ---
  const flash = (effect) => { state.effects.push({ age: 0, ...effect }); };
  const isShowing = (effect) => effect && effect.age < effect.life;
  const room = (kind) => state.effects.reduce((n, e) => n + (e.kind === kind), 0) < V[kind].most;
  // `key` is the atom that fired, x and y its place, and `at` what it fired at
  const fired = (style, key, x, y, at) => {
    const dx = at.x - x, dy = at.y - y, d = hypot(dx, dy) || 1;
    flash({ kind: 'fire', style, key, ux: dx / d, uy: dy / d, onMolecule: true, life: V.fireSeconds });
    emit('fire', style, x - state.core.x);
  };
  const showHit = (enemy, amount, style, x, y) => {
    const dx = enemy.x - x, dy = enemy.y - y, d = hypot(dx, dy) || 1;
    enemy.hitX = dx / d; enemy.hitY = dy / d;
    if (room('hit')) flash({ kind: 'hit', style, x: enemy.x - enemy.hitX * enemy.radius * 0.7, y: enemy.y - enemy.hitY * enemy.radius * 0.7, ux: enemy.hitX, uy: enemy.hitY, life: V.hit.seconds });
    const { number } = enemy;
    if (isShowing(number) && number.age < V.number.merge) Object.assign(number, { amount: number.amount + amount, x: enemy.x, y: enemy.y - enemy.radius, style, fresh: number.age });
    else if (room('number')) { enemy.number = { kind: 'number', style, amount, x: enemy.x, y: enemy.y - enemy.radius, age: 0, fresh: 0, life: V.number.seconds }; state.effects.push(enemy.number); }
  };

  // --- powerups ---
  const rollPower = () => {
    let roll = random() * Object.values(DATA.POWERS).reduce((sum, { share }) => sum + share, 0);
    return Object.entries(DATA.POWERS).find(([, { share }]) => (roll -= share) < 0)[0];
  };
  const dropPower = (kind, x, y) => { state.powers.push({ kind, x, y, age: 0 }); };
  const usePower = {
    magnet: () => { for (const pellet of state.pellets) pellet.pulled = true; },
    flash: () => {
      const reach = state.view.short * SPAWN.distance;
      for (const e of [...state.enemies]) {
        if (e.dead || hypot(e.x - state.core.x, e.y - state.core.y) > reach) continue;
        hurt(e, e.elite || e.boss ? e.maxHp * DATA.POWERS.flash.bigShare : e.hp, { style: 'blast' });
      }
      state.shots = state.shots.filter((shot) => !shot.hostile);
    },
    catalyst: () => { state.boost = DATA.POWERS.catalyst.seconds; adopt(state.mol); },
    freeze: () => { state.frozen = DATA.POWERS.freeze.seconds; },
    repair: () => {
      for (const bond of state.mol.bonds.values()) bond.hp = bond.maxHp;
      state.core.shells = Math.min(PLAYER.shells, state.core.shells + 1);
    },
  };
  const movePowers = () => {
    state.powerWait = Math.max(0, state.powerWait - dt); state.frozen = Math.max(0, state.frozen - dt);
    if (state.boost > 0 && (state.boost -= dt) <= 0) { state.boost = 0; adopt(state.mol); }
    for (const power of [...state.powers]) {
      power.age += dt;
      const taken = closeTo(power, DATA.POWER_DROPS.pickup);
      if (!taken && power.age < DATA.POWER_DROPS.lasts) continue;
      state.powers.splice(state.powers.indexOf(power), 1);
      if (!taken) continue;
      flash({ kind: 'power', power: power.kind, x: power.x, y: power.y, life: V.powerSeconds });
      emit('power', power.kind);
      usePower[power.kind]();
    }
  };
  // Is any atom within `range` of this?
  const closeTo = ({ x, y }, range) => {
    const dx = x - state.core.x, dy = y - state.core.y;
    return hypot(dx - state.view.x, dy - state.view.y) <= range + state.view.reach && atoms.some((a) => hypot(a.x - dx, a.y - dy) <= range);
  };
  const dropElectrons = (x, y, value) => {
    if (state.pellets.length < DATA.ELECTRON.most) { state.pellets.push({ x, y, value }); return; }
    state.pellets.reduce((best, p) => (hypot(p.x - x, p.y - y) < hypot(best.x - x, best.y - y) ? p : best)).value += value;
  };

  // `style` names the attack and (x, y) is where it came from. `quiet` damage over time shows nothing.
  const hurt = (enemy, damage, { style = 'core', x = state.core.x, y = state.core.y, quiet = false } = {}) => {
    if (enemy.dead) return;
    const amount = damage * (1 + enemy.markBonus);
    enemy.hp -= amount;
    if (!quiet) { enemy.sinceHurt = 0; showHit(enemy, amount, style, x, y); }
    const { splitAt } = BOSSES[enemy.type] || {};
    if (splitAt && !enemy.split && enemy.hp <= enemy.maxHp * splitAt) { enemy.splitting = true; enemy.hp = Math.max(1, enemy.hp); }
    if (enemy.hp > 1e-9) return;
    enemy.dead = true;
    state.kills++;
    const { electrons, chest } = BOSSES[enemy.type] || (enemy.elite ? ELITE : { electrons: DATA.ELECTRON.value });
    if (electrons) dropElectrons(enemy.x, enemy.y, electrons);
    const { chance, wait, elite } = DATA.POWER_DROPS;
    if (!enemy.boss && ((elite && enemy.elite && !enemy.common) || (state.powerWait === 0 && random() < chance))) { state.powerWait = wait; dropPower(rollPower(), enemy.x, enemy.y); }
    if (chest && !enemy.common) dropChest(false, chest);
    state.effects.push({ kind: 'burst', x: enemy.x, y: enemy.y, el: enemy.el, radius: enemy.radius, ux: quiet ? 0 : enemy.hitX, uy: quiet ? 0 : enemy.hitY, foe: true, age: 0, life: V.burstSeconds });
    emit(enemy.boss ? 'bossdown' : 'kill', enemy.elite ? 2 : 1, enemy.x - state.core.x);
  };
  // After a step: ozone's split, and what follows a dead boss
  const bossEvents = () => {
    const { boss } = state;
    if (!boss) return;
    if (boss.splitting && !boss.split) {
      boss.split = true;
      const { split } = BOSSES[boss.type];
      for (let n = 0; n < split; n++) {
        const angle = n * 2 * Math.PI / split, piece = spawn('oxygen', boss.x + cos(angle) * boss.radius, boss.y + sin(angle) * boss.radius, true);
        pushAway(piece, boss.x, boss.y, boss.radius * 2);
      }
      emit('break');
    }
    if (!boss.helped && boss.hp <= boss.maxHp * DATA.BOSS_ANGRY.below) { boss.helped = true; dropPower('repair', boss.x, boss.y); } // help for the hard half
    if (!boss.dead) return;
    state.boss = null;
    flash({ kind: 'shatter', x: state.arena?.x, y: state.arena?.y, radius: state.arena?.radius ?? 0, life: V.arena.shatter });
    if (state.arena) emit('shatter');
    state.arena = null;
    state.shots = state.shots.filter((shot) => !shot.hostile);
    widest = Math.max(DATA.ENEMY_RADIUS, ...state.enemies.map((e) => e.radius));
    if (boss.type === 'ozone' && state.endlessFrom !== null) dropChest(false, 'crystal');
    if (boss.type === 'ozone' && state.endlessFrom === null) {
      for (const e of state.enemies) if (!e.dead) state.effects.push({ kind: 'burst', x: e.x, y: e.y, el: e.el, radius: e.radius, ux: 0, uy: 0, foe: true, age: 0, life: V.burstSeconds });
      state.enemies = []; state.shots = [];
      state.mode = 'end'; state.won = true; emit('win'); return; }
    state.rerolls++;
    state.conditionOffers = shuffle(Object.keys(DATA.CONDITIONS).filter((id) => !state.conditions.includes(id))).slice(0, DATA.CONDITION_OFFERS);
    if (state.conditionOffers.length) state.mode = 'condition';
  };
  const pushAway = (enemy, fromX, fromY, distance) => {
    const dx = enemy.x - fromX, dy = enemy.y - fromY, d = hypot(dx, dy) || 1;
    enemy.push = { x: dx / d, y: dy / d, left: distance * enemy.heft, speed: distance * enemy.heft / CONTACT.knockTime };
  };

  const moveEnemy = (e) => {
    const kind = BOSSES[e.type] || ENEMIES[e.type];
    e.age += dt;
    e.shoved = Math.max(0, e.shoved - dt); e.orbitHit = Math.max(0, e.orbitHit - dt);
    e.sinceHurt += dt;
    e.hitCooldown = Math.max(0, e.hitCooldown - dt);
    if (e.push) {
      const move = Math.min(e.push.left, e.push.speed * dt);
      e.x += e.push.x * move; e.y += e.push.y * move;
      e.push.left -= move;
      if (e.push.left <= 1e-9) e.push = null;
      return;
    }
    if (state.frozen > 0 && !e.boss) return;
    if (e.rooted > 0) { e.rooted = Math.max(0, e.rooted - dt); return; }
    const dx = state.core.x - e.x, dy = state.core.y - e.y, d = hypot(dx, dy) || 1;
    if (!state.arena && d > state.view.short * SPAWN.recycle) { [e.x, e.y] = edgePoint(); return; } // left behind
    let x = dx / d, y = dy / d, move = Math.min(e.speed * dt, d);
    if (e.boss) { moveBoss(e, kind, x, y, Math.min(move * (1 + e.age / DATA.BOSS_HURRY), d)); return; }
    if (kind.stopAt) {
      move = Math.min(move, Math.max(0, d - kind.stopAt));
      e.shotCooldown = Math.max(0, e.shotCooldown - dt);
      if (d <= kind.stopAt + 1 && e.shotCooldown === 0) {
        e.shotCooldown = kind.shotEvery;
        state.shots.push({ x: e.x, y: e.y, vx: x * kind.shotSpeed, vy: y * kind.shotSpeed, radius: kind.shotRadius, life: kind.shotLife, hostile: true, from: e });
      }
    }
    if (kind.dashEvery) {
      if (e.age % kind.dashEvery >= kind.dashEvery - kind.dashTime) {
        e.charge ??= { x, y }; // keeps its heading for the whole dash
        ({ x, y } = e.charge);
        move = e.speed * kind.dashSpeed * dt;
      } else e.charge = null;
    }
    if (!e.charge && !e.elite && !kind.most && blocked(e, x, y)) return;
    e.x += x * move; e.y += y * move;
  };

  // Turn a charge away from what it ran into
  const glance = (e, wall) => {
    const into = e.aim.x * wall.x + e.aim.y * wall.y;
    if (into > 0) e.aim = { x: e.aim.x - 2 * into * wall.x, y: e.aim.y - 2 * into * wall.y };
  };
  // Bosses chase, warn, then do the next of their moves
  const moveBoss = (e, kind, x, y, move) => {
    const { below, faster } = DATA.BOSS_ANGRY, rate = e.hp < e.maxHp * below ? faster : 1;
    e.phaseLeft -= dt * rate;
    const enter = (phase, seconds) => { e.phase = phase; e.phaseLeft = seconds; };
    const next = () => kind.moves[(e.moves || 0) % kind.moves.length];
    const shoot = (angle, speed, ahead = e.radius) => {
      const vx = cos(angle), vy = sin(angle);
      state.shots.push({ x: e.x + vx * ahead, y: e.y + vy * ahead, vx: vx * speed, vy: vy * speed, radius: BOSS_SHOT.radius, life: BOSS_SHOT.life, hostile: true, from: { type: e.type, x: e.x, y: e.y, power: BOSS_SHOT.power * DATA.FIGHT_VIEW.short / state.view.short } });
    };
    if (e.phase === 'chase') {
      e.x += x * move; e.y += y * move;
      if (e.phaseLeft <= 0) { e.move = next(); e.aim = { x, y }; enter('warn', BOSS_MOVES[e.move].warn); }
    } else if (e.phase === 'warn') {
      if (e.phaseLeft <= 0) { e.volley = 0; e.shotCooldown = 0; e.turned = atan2(y, x); enter(e.move === 'charge' ? 'charge' : 'fire', BOSS_MOVES[e.move].seconds); }
    } else if (e.phase === 'charge' || e.phase === 'fire') {
      const { every, shots, speed, faster: rush, angle, turn } = BOSS_MOVES[e.move];
      if (e.phase === 'charge') {
        e.x += e.aim.x * e.speed * rush * dt; e.y += e.aim.y * e.speed * rush * dt;
        const wall = keepIn(e, e, e.radius);
        if (wall) glance(e, wall);
      }
      if ((e.shotCooldown -= dt * rate) <= 0) {
        e.shotCooldown += every;
        const at = atan2(y, x);
        if (e.move === 'charge') for (const side of [-1, 1]) shoot(atan2(e.aim.y, e.aim.x) + side * Math.PI / 2, speed, e.radius * 0.5);
        if (e.move === 'fan') for (let n = 0; n < shots; n++) shoot(at + (n - (shots - 1) / 2) * angle, speed);
        if (e.move === 'ring') for (let n = 0; n < shots; n++) shoot(e.turned + (n + 0.5 + e.volley / 2) * 2 * Math.PI / shots, speed);
        if (e.move === 'spiral') for (let n = 0; n < shots; n++) shoot(e.turned + e.volley * every * turn + n * 2 * Math.PI / shots, speed);
        e.volley++;
        emit('bossshot', null, e.x - state.core.x);
      }
      if (e.phaseLeft <= 0) { const was = e.move; e.moves = (e.moves || 0) + 1; enter('chase', was === 'charge' && next() === 'charge' ? kind.quick : kind.chaseTime); }
    }
    e.warn = e.phase === 'warn' ? Math.max(0, e.phaseLeft) : 0;
  };

  // --- the vial ---
  // Moves `body` back in when the circle around `at` pokes through the glass, and says which way out it went
  const keepIn = (at, body, radius) => {
    if (!state.arena) return null;
    const dx = at.x - state.arena.x, dy = at.y - state.arena.y, d = hypot(dx, dy), over = d + radius - state.arena.radius;
    if (over <= 0) return null;
    body.x -= dx / d * over; body.y -= dy / d * over;
    return { x: dx / d, y: dy / d };
  };
  const moveArena = () => {
    const { arena, core } = state, { close, barAfter, bar, barWidth, barSpeed, flip, barEvery, barPower, fling } = ARENA;
    arena.age += dt;
    const shut = Math.min(1, arena.age / close);
    arena.full = Math.max(arena.full, state.view.short * ARENA.size + state.view.size * ARENA.room); // the molecule may grow in here
    arena.radius = arena.from + (arena.full - arena.from) * shut * shut * (3 - 2 * shut);
    for (let pass = 0; pass < 3; pass++) for (const { x, y } of atoms) keepIn({ x: core.x + x, y: core.y + y }, core, PLAYER.atomRadius);
    const live = arena.age - barAfter;
    if (live < 0) return; // shown, but not turning yet
    const reach = arena.reach = Math.min(arena.radius * bar, arena.radius - state.view.size - ARENA.gap), way = Math.floor(live / flip) % 2 ? -1 : 1;
    arena.spin += (way * barSpeed / reach - arena.spin) * Math.min(1, 2 * dt);
    arena.angle += arena.spin * dt;
    arena.hit = Math.max(0, arena.hit - dt);
    const ux = cos(arena.angle), uy = sin(arena.angle);
    const swept = (x, y, radius) => { // how it lies to the bar, if they touch
      const dx = x - arena.x, dy = y - arena.y, along = Math.max(-reach, Math.min(reach, dx * ux + dy * uy)), px = arena.x + ux * along, py = arena.y + uy * along;
      return hypot(x - px, y - py) < radius + barWidth ? { x: px, y: py } : null;
    };
    for (const e of state.enemies) if (!e.boss && !e.push) { const from = swept(e.x, e.y, e.radius); if (from) pushAway(e, from.x, from.y, fling); }
    if (arena.hit > 0 || state.dash.left > 0) return;
    let struck = null; // the outermost atom takes it
    for (const atom of atoms) {
      const from = swept(core.x + atom.x, core.y + atom.y, PLAYER.atomRadius), far = atom.x * atom.x + atom.y * atom.y;
      if (from && !(struck?.far >= far)) struck = { key: atom.key, from, far };
    }
    if (!struck) return;
    arena.hit = barEvery;
    emit('stir');
    strike(struck.key, { ...struck.from, type: 'stir bar', power: barPower });
  };

  // Move overlapping enemies apart and out of the molecule. Each correction is
  // applied at once, so later ones see it and crowds settle instead of shaking.
  const spacing = (a, b) => DATA.ENEMY_SPACING * (a.radius + b.radius) / (2 * DATA.ENEMY_RADIUS);
  const spread = () => {
    for (let pass = 0; pass < DATA.ENEMY_SPREAD.passes; pass++) {
      state.enemies.forEach((e, n) => {
        for (const { enemy } of within(e.x, e.y, DATA.ENEMY_SPACING * e.radius / DATA.ENEMY_RADIUS)) {
          if (enemy === e) continue;
          const now = hypot(e.x - enemy.x, e.y - enemy.y), gap = spacing(e, enemy) - now;
          if (gap <= 0) continue;
          const [ux, uy] = now > 1e-6 ? [(e.x - enemy.x) / now, (e.y - enemy.y) / now] : [cos(n), sin(n)];
          const share = enemy.radius * enemy.radius / (e.radius * e.radius + enemy.radius * enemy.radius); // the bigger one moves less
          e.x += ux * gap * share; e.y += uy * gap * share;
          enemy.x -= ux * gap * (1 - share); enemy.y -= uy * gap * (1 - share);
        }
      });
      if (state.dash.left > 0) continue;
      for (const atom of atoms) {
        const ax = state.core.x + atom.x, ay = state.core.y + atom.y;
        for (const { enemy } of within(ax, ay, PLAYER.atomRadius + DATA.ENEMY_RADIUS)) {
          if (ENEMIES[enemy.type]?.tunnels) continue; // it goes through
          const dx = enemy.x - ax, dy = enemy.y - ay, d = hypot(dx, dy) || 1, touching = PLAYER.atomRadius + enemy.radius - 0.5; // still counts as a touch
          if (d >= touching) continue;
          enemy.x = ax + dx / d * touching; enemy.y = ay + dy / d * touching;
        }
      }
    }
  };
  // Is another enemy directly in the way? Then wait instead of shoving.
  const blocked = (e, x, y) => within(e.x + x * DATA.ENEMY_SPACING / 2, e.y + y * DATA.ENEMY_SPACING / 2, DATA.ENEMY_SPACING).some(({ enemy }) => {
    const dx = enemy.x - e.x, dy = enemy.y - e.y, d = hypot(dx, dy);
    return enemy !== e && d > 0 && d < spacing(e, enemy) * 1.05 && (dx * x + dy * y) / d > DATA.ENEMY_SPREAD.blockedAhead;
  });

  // --- damage to the molecule ---
  // Effects marked `onMolecule` move with it
  const say = (text, x, y) => state.effects.push({ kind: 'text', text, x, y, onMolecule: true, age: 0, life: V.textSeconds });

  const loseShell = (text, safe, cause) => {
    state.core.shells--;
    state.safe = safe;
    say(text, 0, 0);
    emit('shell');
    if (state.core.shells <= 0) { state.mode = 'end'; state.lostTo = cause; emit('lose'); }
  };
  // Something hits the atom at `key`. The weakest bond between it and the core takes the damage.
  const strike = (key, from = null) => {
    if (state.mode !== 'fight' || state.safe > 0) return;
    state.sinceHit = 0;
    if (from) {
      const [x, y] = lattice.posOf(key), dx = state.core.x + x - from.x, dy = state.core.y + y - from.y, d = hypot(dx, dy) || 1;
      flash({ kind: 'hit', style: 'hostile', x: x - dx / d * PLAYER.atomRadius, y: y - dy / d * PLAYER.atomRadius, ux: dx / d, uy: dy / d, key, onMolecule: true, life: V.hit.seconds });
    }
    if (state.shield?.ready) {
      state.shield.ready = false;
      state.shieldLeft = SYNERGIES.zwitterion.every;
      state.effects.push({ kind: 'shield', onMolecule: true, age: 0 });
      emit('shield');
      return;
    }
    const path = lattice.pathToCore(state.mol, key);
    if (!path.length) { loseShell('−1 shell', DAMAGE.safeTime, from?.type); return; } // the core itself
    const { armor } = atoms.find((a) => a.key === key);
    const { bonds } = state.mol;
    // Ozone cuts C=C bonds first, and does so faster
    const cut = BOSSES[from?.type]?.doubleBondDamage, isDouble = (k) => bonds.get(k).order === 2 && k.split('|').every((site) => state.mol.atoms.get(site).el === 'C');
    const target = cut && path.find(isDouble);
    const weakest = target || path.reduce((best, k) => (bonds.get(k).hp < bonds.get(best).hp - 1e-9 ? k : best));
    bonds.get(weakest).hp -= DAMAGE.base * (1 + state.time / DAMAGE.growth) * endlessly('damage') * armor * (from?.power ?? 1) * (target ? cut : 1);
    state.effects.push({ kind: 'bond', key: weakest, onMolecule: true, age: 0, life: V.bondFlashSeconds });
    if (bonds.get(weakest).hp > 1e-9) { emit('hit'); return; }
    const bomb = [...state.mol.pieces].find(([id, p]) => p.fragment === 'peroxy' && p.bondKeys.includes(weakest) && lattice.intact(state.mol, id));
    const bombPower = bomb && kit.strength.get(bomb[0]);
    const [ax, ay] = lattice.posOf(key), { mol, salvage } = lattice.breakBond(state.mol, weakest);
    const exposed = state.repairs.length + state.tokens.length - DAMAGE.openBreaks; // from 0 on the core is exposed, however far away it is
    if (!salvage) state.repairs.push({ key: weakest, age: 0, wait: repairWait() });
    if (salvage) state.tokens.push({ salvage, x: state.core.x + ax, y: state.core.y + ay, age: 0, wait: repairWait(), ax, ay });
    const [start, to] = weakest.split('|').map(lattice.posOf), names = (salvage?.pieces || []).map((p) => DATA.CATALOG[p.fragment].name);
    const back = repairWait() < 2 * SALVAGE.wait ? '' : ` Back in ${Math.round(repairWait())} s`; // no longer what you are used to
    say((!salvage ? 'Ring broken!' : names.length > 1 ? `Lost ${names.length} pieces!` : `Lost ${names[0]}!`) + back, (start[0] + to[0]) / 2, (start[1] + to[1]) / 2);
    state.effects.push({ kind: 'burst', x: (start[0] + to[0]) / 2, y: (start[1] + to[1]) / 2, el: 'O', onMolecule: true, age: 0, life: V.burstSeconds });
    emit('break');
    adopt(mol);
    if (bomb) {
      const { damage, range } = EFFECTS.peroxy, x = state.core.x + (start[0] + to[0]) / 2, y = state.core.y + (start[1] + to[1]) / 2;
      state.effects.push({ kind: 'blast', x, y, radius: range, age: 0 });
      emit('blast');
      for (const { enemy } of within(x, y, range)) hurt(enemy, damage * bombPower, { style: 'blast', x, y });
    }
    state.safe = DAMAGE.safeTime;
    if (exposed >= 0) loseShell('Core exposed! −1 shell', DAMAGE.exposedSafe, 'exposed');
    else if (exposed === -1) say('Too many breaks: core exposed!', 0, 0);
  };
  const heal = () => {
    state.safe = Math.max(0, state.safe - dt);
    state.sinceHit += dt;
    state.shieldLeft = Math.max(0, state.shieldLeft - dt);
    if (state.shield && state.shieldLeft === 0) state.shield.ready = true;
    if (state.sinceHit <= DAMAGE.healDelay) return;
    for (const bond of state.mol.bonds.values()) bond.hp = Math.min(bond.maxHp, bond.hp + DAMAGE.healPerSecond * kit.heal * dt);
  };
  const holds = (salvage, key) => salvage.atoms.some((a) => lattice.siteKey(a.i, a.j, a.s) === key);
  const moveTokens = () => {
    for (const token of [...state.tokens]) {
      token.age += dt;
      if (token.age < token.wait || !flyIn(token, SALVAGE.speed, token.ax, token.ay)) continue;
      // Its neighbor may still be on the way back too
      if (token.age < token.wait + SALVAGE.giveUp && state.tokens.some((other) => other !== token && holds(other.salvage, token.salvage.host))) continue;
      state.tokens.splice(state.tokens.indexOf(token), 1);
      const mol = lattice.restore(state.mol, token.salvage, SALVAGE.bondHealth);
      if (mol) { adopt(mol); say('Snapped back', token.ax, token.ay); emit('snap'); }
      // Otherwise keep it for the next chest: one at a time, and only a larger one replaces it
      else if (!state.salvage || token.salvage.atoms.length > state.salvage.atoms.length) state.salvage = token.salvage;
    }
  };

  const mendRings = () => {
    for (const repair of [...state.repairs]) {
      repair.age += dt;
      const here = repair.key.split('|').every((key) => state.mol.atoms.has(key));
      if (repair.age < repair.wait || (!here && state.tokens.length)) continue; // its atoms may still be flying back
      state.repairs.splice(state.repairs.indexOf(repair), 1);
      const rings = state.mol.rings.size, mol = lattice.mend(state.mol, repair.key, SALVAGE.bondHealth);
      if (!mol) continue;
      adopt(mol);
      if (mol.rings.size > rings) {
        const [a, b] = repair.key.split('|').map(lattice.posOf), keys = [...mol.rings.values()].find((ring) => repair.key.split('|').every((key) => ring.includes(key)));
        say('Ring restored', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        state.effects.push({ kind: 'ring', keys, onMolecule: true, age: 0 });
        emit('snap');
      }
    }
  };

  // --- spatial grid over enemies ---
  const grid = new Map(), cell = DATA.GRID_CELL;
  const cellKey = (cx, cy) => cx * 1000003 + cy;
  const fillGrid = () => {
    grid.clear();
    for (const e of state.enemies) {
      const key = cellKey(Math.floor(e.x / cell), Math.floor(e.y / cell));
      if (grid.has(key)) grid.get(key).push(e); else grid.set(key, [e]);
    }
  };
  // Living enemies within `range` of a point. A big one counts from its edge, as if it were normal size.
  const within = (x, y, range) => {
    const found = [], reach = range + widest - DATA.ENEMY_RADIUS;
    for (let cx = Math.floor((x - reach) / cell); cx <= Math.floor((x + reach) / cell); cx++) {
      for (let cy = Math.floor((y - reach) / cell); cy <= Math.floor((y + reach) / cell); cy++) {
        for (const enemy of grid.get(cellKey(cx, cy)) || []) {
          const distance = hypot(enemy.x - x, enemy.y - y) - (enemy.radius - DATA.ENEMY_RADIUS);
          if (!enemy.dead && distance <= range) found.push({ enemy, distance });
        }
      }
    }
    return found;
  };
  const nearest = (x, y, range) =>
    within(x, y, range).reduce((best, item) => (!best || item.distance < best.distance ? item : best), null)?.enemy;

  // Living enemies touching a line of this length and width
  const alongLine = (x, y, ux, uy, length, width) => state.enemies.filter((e) => {
    const along = (e.x - x) * ux + (e.y - y) * uy, aside = Math.abs((e.x - x) * uy - (e.y - y) * ux);
    return !e.dead && along >= 0 && along <= length + e.radius && aside <= width / 2 + e.radius;
  }).map((enemy) => ({ enemy }));

  // --- attacks ---
  const shoot = (x, y, target, spec, damage, more = {}, turn = 0) => {
    const angle = atan2(target.y - y, target.x - x) + turn;
    state.shots.push({ x, y, vx: cos(angle) * spec.speed, vy: sin(angle) * spec.speed, speed: spec.speed, radius: spec.radius, life: spec.life, damage, ...more });
  };
  // How each fragment attacks from (x, y). False means nothing was in reach, so it stays ready.
  const sting = ({ piece, spec, damage }, x, y) => {
    const enemy = nearest(x, y, spec.range), count = spec.stingers || 1;
    if (!enemy) return false;
    fired('homing', piece.attachKey, x, y, enemy);
    for (let n = 0; n < count; n++) shoot(x, y, enemy, spec, damage, { style: 'homing', homing: true, straight: n ? 0.12 * n : 0 }, (n - (count - 1) / 2) * 0.7);
    return true;
  };
  const attacks = {
    amino: sting, pyridyl: sting, triazinyl: sting,
    hydroxyl: ({ piece, spec, damage }, x, y) => {
      const hits = within(x, y, spec.range).sort((a, b) => a.distance - b.distance).slice(0, spec.targets);
      if (hits.length) fired('zap', piece.attachKey, x, y, hits[0].enemy);
      for (const { enemy } of hits) {
        state.effects.push({ kind: 'zap', x, y, toX: enemy.x, toY: enemy.y, age: 0 });
        hurt(enemy, damage, { style: 'zap', x, y });
      }
      return hits.length > 0;
    },
    carboxyl: ({ piece, spec, damage }, x, y) => {
      const enemy = nearest(x, y, spec.reach);
      if (enemy) {
        fired('acid', piece.attachKey, x, y, enemy);
        flash({ kind: 'lob', x, y, toX: enemy.x, toY: enemy.y, life: V.lobSeconds });
        state.pools.push({ x: enemy.x, y: enemy.y, radius: spec.range, damage, age: 0, life: spec.lasts });
      }
      return Boolean(enemy);
    },
    nitro: ({ piece, spec, damage, burn }, x, y) => {
      const enemy = nearest(x, y, spec.range);
      if (enemy) fired('burn', piece.attachKey, x, y, enemy);
      if (enemy) shoot(x, y, enemy, spec, damage, { style: 'burn', burn: true, fire: { owner: piece.attachKey, rate: burn / spec.burnTime, left: spec.burnTime } });
      return Boolean(enemy);
    },
    azide: ({ piece, spec }, x, y) => {
      const target = toughest(x, y, spec.range);
      if (!target || state.aims.some((aim) => aim.key === piece.attachKey)) return Boolean(target);
      state.aims.push({ key: piece.attachKey, target, x, y, age: 0, life: spec.chargeTime });
      emit('aim', null, x - state.core.x);
      return true;
    },
    catechol: ({ piece, spec, strength }, x, y) => {
      const hits = within(x, y, spec.range).filter(({ enemy }) => !enemy.boss && enemy.rooted === 0).sort((a, b) => a.distance - b.distance).slice(0, spec.targets);
      if (hits.length) fired('grip', piece.attachKey, x, y, hits[0].enemy);
      for (const { enemy } of hits) {
        enemy.rooted = spec.rootTime * strength; enemy.push = null;
        state.effects.push({ kind: 'grip', x, y, toX: enemy.x, toY: enemy.y, age: 0 });
      }
      return hits.length > 0;
    },
  };
  // The toughest enemy in reach is worth the wait
  const toughest = (x, y, range) => within(x, y, range).reduce((best, { enemy }) => (!best || enemy.hp > best.hp ? enemy : best), null);
  const giga = ({ piece, damage }, x, y, target) => {
    const { reach, width, knockback } = EFFECTS.azide, d = hypot(target.x - x, target.y - y) || 1, ux = (target.x - x) / d, uy = (target.y - y) / d;
    fired('giga', piece.attachKey, x, y, target);
    flash({ kind: 'giga', x, y, toX: x + ux * reach, toY: y + uy * reach, life: V.gigaSeconds });
    for (const { enemy } of alongLine(x, y, ux, uy, reach, width)) {
      hurt(enemy, damage, { style: 'giga', x: enemy.x - ux, y: enemy.y - uy });
      pushAway(enemy, enemy.x - ux, enemy.y - uy, knockback);
    }
  };
  const moveAims = () => {
    state.aims = state.aims.filter((aim) => {
      const weapon = kit.weapons.find(({ piece }) => piece.attachKey === aim.key && piece.fragment === 'azide');
      if (!weapon) return false; // it broke off
      aim.x = state.core.x + weapon.x; aim.y = state.core.y + weapon.y; aim.age += dt;
      if (aim.target.dead || !state.enemies.includes(aim.target)) aim.target = toughest(aim.x, aim.y, EFFECTS.azide.range) || aim.target;
      if (aim.age < aim.life) return true;
      giga(weapon, aim.x, aim.y, aim.target);
      return false;
    });
  };
  // Cooldowns kept in a map; true when it is time to fire
  const ready = (cooldowns, id) => {
    const left = Math.max(0, (cooldowns.get(id) || 0) - dt);
    cooldowns.set(id, left);
    return left === 0;
  };
  const attack = () => {
    const { core } = state;
    for (const e of state.enemies) { e.marked = false; e.markBonus = 0; }
    for (const { x, y, range, bonus } of kit.marks) for (const { enemy } of within(core.x + x, core.y + y, range)) { enemy.marked = true; enemy.markBonus = Math.max(enemy.markBonus, bonus); }
    for (const { x, y, range, push } of kit.pushers) {
      for (const { enemy } of within(core.x + x, core.y + y, range)) {
        if (enemy.shoved > 0) continue;
        enemy.shoved = EFFECTS.cf3.pushEvery;
        pushAway(enemy, core.x + x, core.y + y, push);
        if (!state.effects.some((e) => e.kind === 'push' && e.x === core.x + x && e.y === core.y + y)) flash({ kind: 'push', x: core.x + x, y: core.y + y, radius: range });
      }
    }
    state.coreCooldown = Math.max(0, state.coreCooldown - dt);
    const target = state.coreCooldown === 0 && nearest(core.x, core.y, CORE_SHOT.range);
    if (target) {
      state.coreCooldown = kit.core.every;
      fired('core', '0,0,0', core.x, core.y, target);
      const { split, angle } = EFFECTS.vinyl, splits = (state.splitCharge += kit.splitShare) >= 1 - 1e-9;
      if (splits) state.splitCharge -= 1;
      for (let n = 0; n < (splits ? split : 1); n++) shoot(core.x, core.y, target, CORE_SHOT, kit.core.damage * (splits ? kit.splitDamage : 1), {}, splits ? (n - (split - 1) / 2) * angle : 0);
    }
    for (const weapon of kit.weapons) {
      weapon.piece.cooldown = Math.max(0, weapon.piece.cooldown - dt);
      if (weapon.piece.cooldown === 0 && attacks[weapon.fragment](weapon, core.x + weapon.x, core.y + weapon.y)) weapon.piece.cooldown = weapon.every;
    }
    let waves = 0;
    const waiting = new Set(), reached = new Set(), hitsOf = new Map(); // fused rings pulse as one
    for (const { id, group } of kit.rings) if (!ready(state.ringCooldowns, id)) waiting.add(group);
    for (const { id, group, x, y, range } of kit.rings) {
      if (waiting.has(group)) continue;
      hitsOf.set(id, within(core.x + x, core.y + y, range));
      if (hitsOf.get(id).length) reached.add(group);
    }
    for (const { id, group, x, y, damage, range, size, every } of kit.rings) {
      if (!reached.has(group)) continue;
      const hits = hitsOf.get(id);
      state.ringCooldowns.set(id, every);
      waves = Math.max(waves, size);
      state.effects.push({ kind: 'wave', x: core.x + x, y: core.y + y, radius: range, size, age: 0 });
      for (const { enemy } of hits) {
        hurt(enemy, damage, { style: 'wave', x: core.x + x, y: core.y + y });
        pushAway(enemy, core.x + x, core.y + y, SHOCKWAVE.knockback);
      }
    }
    if (waves) emit('wave', waves);
    for (const { id, x, y, ux, uy, damage, every } of kit.beams) {
      if (!ready(state.synergyCooldowns, id)) continue;
      const { length, width } = SYNERGIES.pushPull, bx = core.x + x, by = core.y + y;
      const hits = alongLine(bx, by, ux, uy, length, width);
      if (!hits.length) continue;
      state.synergyCooldowns.set(id, every);
      state.effects.push({ kind: 'beam', x: bx, y: by, toX: bx + ux * length, toY: by + uy * length, age: 0 });
      emit('fire', 'beam', x);
      for (const { enemy } of hits) hurt(enemy, damage, { style: 'beam', x: enemy.x - ux, y: enemy.y - uy });
    }
    if (kit.whip && ready(state.synergyCooldowns, 'whip')) {
      const { range, arc } = SYNERGIES.longChain, x = core.x + kit.whip.x, y = core.y + kit.whip.y, near = nearest(x, y, range);
      if (near) {
        const angle = atan2(near.y - y, near.x - x);
        state.synergyCooldowns.set('whip', kit.whip.every);
        state.effects.push({ kind: 'whip', x, y, angle, arc, radius: range, age: 0 });
        emit('fire', 'whip', kit.whip.x);
        for (const { enemy } of within(x, y, range)) {
          const off = atan2(enemy.y - y, enemy.x - x) - angle;
          if (cos(off) >= cos(arc / 2)) hurt(enemy, kit.whip.damage, { style: 'whip', x, y });
        }
      }
    }
  };
  // Fire everything once, on top of the normal rhythm
  const volley = () => {
    const { coreCooldown, ringCooldowns, synergyCooldowns } = state, waits = kit.weapons.map(({ piece }) => piece.cooldown);
    Object.assign(state, { coreCooldown: 0, ringCooldowns: new Map(), synergyCooldowns: new Map() });
    for (const { piece } of kit.weapons) piece.cooldown = 0;
    attack();
    Object.assign(state, { coreCooldown, ringCooldowns, synergyCooldowns });
    kit.weapons.forEach(({ piece }, n) => { piece.cooldown = waits[n]; });
  };
  const moveSatellites = () => {
    for (const satellite of state.satellites) {
      const spec = EFFECTS[satellite.kind];
      satellite.angle += spec.turn * dt;
      const ux = cos(satellite.angle), uy = sin(satellite.angle);
      let orbit = spec.orbit;
      if (satellite.kind === 'buckyball') for (const { x, y } of atoms) orbit = Math.max(orbit, x * ux + y * uy + spec.gap); // around the outline
      satellite.x = state.core.x + ux * orbit;
      satellite.y = state.core.y + uy * orbit;
      if (satellite.kind === 'buckyball') {
        satellite.radius = spec.radius * orbit / spec.orbit; // a wider way round, so a larger ball
        const damage = ballDamage(kit);
        for (const { enemy } of within(satellite.x, satellite.y, satellite.radius + DATA.ENEMY_RADIUS)) {
          if (enemy.orbitHit > 0) continue;
          enemy.orbitHit = spec.every;
          hurt(enemy, damage, { style: 'orbit', x: satellite.x, y: satellite.y });
        }
      } else if ((satellite.cooldown -= dt) <= 0) { // everything fires at once
        satellite.cooldown = spec.every;
        volley();
      }
    }
  };
  const burnAndDissolve = () => {
    for (const pool of state.pools) {
      pool.age += dt;
      for (const { enemy } of within(pool.x, pool.y, pool.radius)) hurt(enemy, pool.damage * dt, { quiet: true });
    }
    state.pools = state.pools.filter((pool) => pool.age < pool.life);
    for (const e of state.enemies) {
      e.burning = 0;
      for (const [owner, fire] of e.burns) {
        hurt(e, fire.rate * Math.min(dt, fire.left), { quiet: true });
        fire.left -= dt;
        if (fire.left <= 1e-9) e.burns.delete(owner); else e.burning = Math.max(e.burning, fire.left);
      }
    }
  };

  const moveShots = () => {
    for (const shot of state.shots) {
      shot.life -= dt;
      shot.straight = Math.max(0, (shot.straight || 0) - dt); // stingers fan out before they turn
      const target = shot.homing && shot.straight === 0 && nearest(shot.x, shot.y, EFFECTS.amino.range);
      if (target) {
        const dx = target.x - shot.x, dy = target.y - shot.y, d = hypot(dx, dy) || 1;
        shot.vx = dx / d * shot.speed; shot.vy = dy / d * shot.speed;
      }
      shot.x += shot.vx * dt; shot.y += shot.vy * dt;
      if (state.arena && hypot(shot.x - state.arena.x, shot.y - state.arena.y) > state.arena.radius) { shot.life = 0; continue; }
      if (shot.hostile) {
        const reach = shot.radius + PLAYER.atomRadius;
        const hit = state.dash.left === 0 && atoms.find((a) => hypot(state.core.x + a.x - shot.x, state.core.y + a.y - shot.y) <= reach);
        if (hit) { shot.life = 0; strike(hit.key, shot.from); }
      } else {
        const hit = nearest(shot.x, shot.y, shot.radius + DATA.ENEMY_RADIUS);
        if (hit) { hurt(hit, shot.damage, { style: shot.style, x: hit.x - shot.vx, y: hit.y - shot.vy }); if (shot.fire) hit.burns.set(shot.fire.owner, { ...shot.fire }); shot.life = 0; }
      }
    }
    state.shots = state.shots.filter((shot) => shot.life > 0);
  };

  // Enemies touching the molecule bounce off the atom they are closest to
  // Antimatter takes the whole atom, whatever its bonds. True when something was used up.
  const annihilate = (key, enemy) => {
    if (state.safe > 0) return false;
    if (key === '0,0,0' || state.shield?.ready) { strike(key, enemy); return true; }
    const [ax, ay] = lattice.posOf(key), { mol, salvages } = lattice.annihilate(state.mol, key);
    for (const salvage of salvages) state.tokens.push({ salvage, x: state.core.x + ax, y: state.core.y + ay, age: 0, wait: repairWait(), ax, ay });
    state.sinceHit = 0; state.safe = DAMAGE.safeTime;
    say('Atom annihilated!', ax, ay);
    flash({ kind: 'blast', x: state.core.x + ax, y: state.core.y + ay, radius: 60 });
    emit('annihilate', null, ax);
    adopt(mol);
    return true;
  };
  // A dash strikes everything in its way once
  const ram = () => {
    const { hit } = state.dash, damage = Math.max(DASH.damage, DASH.share * baseDps(kit));
    for (const atom of atoms) {
      const x = state.core.x + atom.x, y = state.core.y + atom.y;
      for (const { enemy } of within(x, y, PLAYER.atomRadius + DATA.ENEMY_RADIUS)) {
        if (hit.has(enemy) || ENEMIES[enemy.type]?.annihilates) continue;
        hit.add(enemy);
        pushAway(enemy, x - state.dash.x * DATA.ENEMY_RADIUS, y - state.dash.y * DATA.ENEMY_RADIUS, DASH.push); // forward and to the side
        hurt(enemy, damage, { style: 'dash', x, y });
        emit('ram', null, enemy.x - state.core.x);
      }
    }
  };
  const touch = () => {
    if (state.dash.left > 0) { ram(); return; }
    const closest = new Map();
    for (const atom of atoms) {
      for (const { enemy, distance } of within(state.core.x + atom.x, state.core.y + atom.y, PLAYER.atomRadius + DATA.ENEMY_RADIUS)) {
        if (ENEMIES[enemy.type]?.tunnels && atom.key !== '0,0,0') continue;
        if (enemy.hitCooldown === 0 && !(closest.get(enemy)?.distance <= distance)) closest.set(enemy, { atom, distance });
      }
    }
    for (const [enemy, { atom }] of closest) {
      enemy.hitCooldown = CONTACT.every;
      const chloro = atom.fragment === 'chloro' ? EFFECTS.chloro : null;
      pushAway(enemy, state.core.x + atom.x, state.core.y + atom.y, CONTACT.knockback * (chloro ? chloro.knockback : 1));
      if (chloro) hurt(enemy, chloro.damage * atom.strength, { style: 'spike', x: state.core.x + atom.x, y: state.core.y + atom.y });
      if (enemy.phase === 'charge') { // it glances off you
        const dx = enemy.x - state.core.x - atom.x, dy = enemy.y - state.core.y - atom.y, d = hypot(dx, dy) || 1;
        glance(enemy, { x: -dx / d, y: -dy / d });
      }
      const { tunnels, annihilates } = ENEMIES[enemy.type] || {}, spent = annihilates ? annihilate(atom.key, enemy) : tunnels;
      if (!annihilates) strike(atom.key, enemy);
      if (spent) { // used up, and worth nothing
        enemy.dead = true;
        flash({ kind: 'burst', x: enemy.x, y: enemy.y, el: enemy.el, radius: enemy.radius, foe: true, life: V.burstSeconds });
      }
    }
  };

  // --- electrons and chests ---
  const chestCost = (n) => {
    const { first, step, late, lateFrom } = DATA.CHEST_COST;
    return first + step * (n - 1) + late * Math.max(0, n - lateFrom);
  };
  const dropChest = (free, kind = 'beaker') => {
    const angle = random() * 2 * Math.PI, distance = random() * CHEST.landWithin;
    state.chests.push({ x: state.core.x + cos(angle) * distance, y: state.core.y + sin(angle) * distance, age: 0, flying: false, free, kind });
  };
  const collect = (electrons) => {
    state.electrons += electrons;
    while (state.electrons >= chestCost(state.chestIndex + 1)) {
      state.electrons -= chestCost(++state.chestIndex);
      dropChest(false);
    }
  };
  // Move toward the core, or a place on the molecule; true on arrival
  const flyIn = (thing, speed, atX = 0, atY = 0) => {
    const dx = state.core.x + atX - thing.x, dy = state.core.y + atY - thing.y, d = hypot(dx, dy), move = speed * dt;
    if (d <= move + PLAYER.atomRadius) return true;
    thing.x += dx / d * move; thing.y += dy / d * move;
    return false;
  };

  const shuffle = (list) => {
    for (let n = list.length - 1; n > 0; n--) { const m = Math.floor(random() * (n + 1)); [list[n], list[m]] = [list[m], list[n]]; }
    return list;
  };
  const isGood = (name) => !['Common', 'Uncommon'].includes(DATA.CATALOG[name].rarity);
  const available = (taken) => Object.keys(DATA.CATALOG).filter((name) => !taken.includes(name) && !state.satellites.some((s) => s.kind === name));
  const rollFragment = (kind, taken = [], rarity = null) => {
    const left = available(taken);
    for (;;) {
      let roll = random(), rolled = rarity;
      if (!rolled) for (const [name, chance] of Object.entries(DATA.CHEST_ODDS[kind])) { rolled = name; if ((roll -= chance) < 0) break; }
      const pool = left.filter((name) => DATA.CATALOG[name].rarity === rolled);
      if (pool.length) return pool[Math.floor(random() * pool.length)];
      rarity = null; // that rarity is used up, so roll again
    }
  };
  // Can this fragment go anywhere right now?
  const fitsNow = (name, mol = lattice.settle(lattice.clone(state.mol))) => // as build mode will see it
    Boolean(DATA.CATALOG[name].satellite) || lattice.slots(mol).some(({ key }) => lattice.fits(mol, key, name));
  let pityBefore = 0;
  const makeOffers = (kind) => {
    const mol = lattice.settle(lattice.clone(state.mol)), fits = (name) => fitsNow(name, mol);
    const count = CHEST.offers + state.conditions.reduce((sum, id) => sum + (DATA.CONDITIONS[id].offers || 0), 0), offers = [];
    while (offers.length < count) offers.push(rollFragment(kind, offers));
    pityBefore = state.pity;
    if (state.pity >= DATA.PITY && !offers.some(isGood)) offers[count - 1] = rollFragment(kind, offers, 'Rare');
    state.pity = offers.some(isGood) ? 0 : state.pity + 1;
    if (!offers.some(fits)) { // at least one must fit, unless nothing can
      const usable = shuffle(available(offers)).filter(fits), same = usable.find((name) => DATA.CATALOG[name].rarity === DATA.CATALOG[offers[0]].rarity);
      if (usable.length) offers[0] = same ?? usable[0];
    }
    return offers;
  };
  const openChest = (kind, free = false) => {
    state.mode = 'chest';
    state.chestKind = kind;
    state.offers = free ? [...DATA.FIRST_CHEST.offers] : makeOffers(kind);
    emit('open', kind);
  };
  const moveChests = () => {
    if (state.freeChestDue && state.time >= DATA.FIRST_CHEST.time) { state.freeChestDue = false; dropChest(true); }
    for (const chest of state.chests) {
      const landed = chest.age >= CHEST.landTime;
      chest.age += dt;
      if (!landed && chest.age >= CHEST.landTime) emit('land');
      if (chest.age < CHEST.landTime) continue;
      const distance = hypot(chest.x - state.core.x, chest.y - state.core.y);
      if (distance <= CHEST.flyWithin || chest.age >= CHEST.landTime + CHEST.waitAtMost) chest.flying = true;
      if (chest.flying && state.mode === 'fight' && flyIn(chest, CHEST.speed)) {
        chest.opened = true;
        openChest(chest.kind, chest.free);
      }
    }
    state.chests = state.chests.filter((chest) => !chest.opened);
  };

  // --- player actions ---
  const dash = () => {
    if (state.mode !== 'fight' || state.dash.cooldown > 0) return false;
    const distance = DASH.distance * state.view.short / DATA.FIGHT_VIEW.short;
    state.dash = { left: distance, distance, hit: new Set(), cooldown: DASH.recharge / condition('dash'), ...state.facing };
    flash({ kind: 'dash', x: state.core.x, y: state.core.y, ux: state.facing.x, uy: state.facing.y, radius: state.view.reach });
    emit('dash');
    return true;
  };
  const take = (n) => {
    if (state.mode !== 'chest' || !state.offers[n]) return false;
    if (DATA.CATALOG[state.offers[n]].satellite) {
      const kind = state.offers[n];
      state.satellites.push({ kind, angle: 0, x: state.core.x + EFFECTS[kind].orbit, y: state.core.y, cooldown: EFFECTS[kind].every });
      backToFight();
      return true;
    }
    state.mode = 'build';
    build.state.mol = state.mol;
    build.open(state.offers[n], state.salvage);
    return true;
  };
  const reroll = () => {
    if (state.mode !== 'chest' || state.rerolls === 0) return false;
    state.rerolls--;
    state.pity = pityBefore;
    state.offers = makeOffers(state.chestKind);
    return true;
  };
  const backToFight = () => {
    state.mode = 'fight';
    unspent = 0;
    for (const e of state.enemies) {
      if (hypot(e.x - state.core.x, e.y - state.core.y) <= RESUME.clearRadius) pushAway(e, state.core.x, state.core.y, RESUME.clearPush);
    }
    state.effects.push({ kind: 'wave', x: state.core.x, y: state.core.y, radius: RESUME.clearRadius, age: 0 });
  };
  const addCondition = (id) => {
    state.conditions.push(id);
    const { bondHealth } = DATA.CONDITIONS[id];
    adopt(bondHealth ? lattice.toughen(state.mol, bondHealth) : state.mol);
  };
  const chooseCondition = (n) => {
    if (state.mode !== 'condition' || !state.conditionOffers[n]) return false;
    addCondition(state.conditionOffers[n]);
    backToFight();
    return true;
  };
  const skip = () => {
    if (state.mode !== 'chest') return false;
    state.core.shells = Math.min(PLAYER.shells, state.core.shells + 1);
    backToFight();
    return true;
  };
  const resume = () => {
    if (state.mode !== 'build' || !build.canResume()) return false;
    adopt(build.state.mol);
    state.salvage = build.state.salvage;
    collect(build.state.electrons);
    const id = lattice.identify(state.mol);
    if (id && !state.formed.includes(id)) state.formed.push(id);
    backToFight();
    return true;
  };

  const movePlayer = () => {
    const { core, facing } = state, size = hypot(input.x, input.y);
    if (size > 0) { facing.x = input.x / size; facing.y = input.y / size; }
    state.dash.cooldown = Math.max(0, state.dash.cooldown - dt * (state.arena ? ARENA.dash : 1));
    if (state.dash.left > 0) {
      const move = Math.min(state.dash.left, state.dash.distance / DASH.time * dt);
      core.x += state.dash.x * move; core.y += state.dash.y * move;
      state.dash.left -= move;
      if (state.dash.left < 1e-9) { state.dash.left = 0; state.safe = Math.max(state.safe, DASH.safe); }
    } else if (size > 0) {
      core.x += facing.x * PLAYER.speed * condition('speed') * dt; core.y += facing.y * PLAYER.speed * condition('speed') * dt;
    }
  };

  // Everything the player does, so the leaderboard server can play the run again: [steps since the last entry, action, value],
  // or [steps, x, y] when the direction changes
  const log = [];
  let steps = 0, noted = 0, lastX = 0, lastY = 0;
  const note = (what, value) => { log.push([steps - noted, what, value ?? 0]); noted = steps; };
  const record = () => ({ seed, steps, log });
  const recorded = (owner, names) => {
    for (const name of names) {
      const act = owner[name];
      owner[name] = (value) => { const done = act(value); if (done !== false) note(name, value); return done; };
    }
  };

  const ageEffects = (seconds) => {
    for (const effect of state.effects) effect.age += seconds;
    state.effects = state.effects.filter((effect) => effect.age < (effect.life ?? V.effectSeconds));
  };
  // One fixed step
  const step = () => {
    if (state.mode !== 'fight') return;
    if (input.x !== lastX || input.y !== lastY) { lastX = input.x; lastY = input.y; note(lastX, lastY); }
    steps++;
    state.time += dt;
    movePlayer();
    runTimeline();
    if (state.arena) moveArena();
    if (state.spawning) spawnWave();
    state.enemies.forEach(moveEnemy);
    fillGrid();
    spread();
    if (state.arena) for (const e of state.enemies) keepIn(e, e, e.radius);
    fillGrid();
    heal();
    touch();
    moveAims();
    attack();
    moveSatellites();
    moveShots();
    burnAndDissolve();
    if (state.mode !== 'fight') return;
    bossEvents();
    state.enemies = state.enemies.filter((e) => !e.dead);
    movePowers();
    if (state.mode !== 'fight') return;
    const arrived = state.pellets.filter((pellet) => {
      pellet.pulled ||= closeTo(pellet, DATA.ELECTRON.pickup);
      pellet.arrived = pellet.pulled && flyIn(pellet, DATA.ELECTRON.speed);
      return pellet.arrived;
    });
    if (arrived.length) emit('electron');
    state.pellets = state.pellets.filter((pellet) => !pellet.arrived);
    if (arrived.length) collect(arrived.reduce((sum, pellet) => sum + pellet.value, 0));
    if (state.mode !== 'fight') return;
    moveTokens();
    mendRings();
    moveChests();
    ageEffects(dt);
  };

  // Real time to fixed steps
  const advance = (elapsed) => {
    if (state.mode === 'end') ageEffects(elapsed); // the last ones fade out
    if (state.mode !== 'fight') return;
    // Frames arrive a little early or late; without this some would move nothing and others twice as far.
    // ponytail: smooth at 60 Hz and its fractions; faster screens would need positions blended between steps
    const whole = Math.round(elapsed / dt) * dt;
    unspent += Math.min(Math.abs(elapsed - whole) < DATA.FRAME_SNAP ? whole : elapsed, DATA.MAX_FRAME);
    while (unspent >= dt - 1e-9 && state.mode === 'fight') { unspent -= dt; step(); }
  };

  adopt(build.state.mol);
  // Play on after a win
  const endless = () => {
    if (state.mode !== 'end' || !state.won || state.endlessFrom !== null) return false;
    state.endlessFrom = state.time; timeline.length = 0;
    state.mode = 'fight'; state.safe = 1;
    return true;
  };
  recorded(build, ['pickSalvage', 'tapSlot', 'rotate', 'attach', 'togglePrune', 'tapBond', 'undo']);
  Object.assign(api, { record, state, endless, input, build, step, advance, adopt, spawn, hurt, strike, chestCost, dps, loadout, dropChest, dropPower, openChest, rollFragment, fitsNow, addCondition, chooseCondition, dash, take, reroll, skip, resume });
  recorded(api, ['dash', 'take', 'reroll', 'skip', 'resume', 'chooseCondition', 'endless']);
  return api;
};

if (typeof module !== 'undefined') module.exports = createGame;
