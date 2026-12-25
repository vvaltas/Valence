// Run with: node test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const DATA = require('./data.js');
const L = require('./lattice.js')(DATA);
const createBuild = require('./build.js');
const createGame = require('./game.js');

const CORE = '0,0,0';
const attach = (mol, slot, fragment, pick = 0) => {
  const poses = L.orientations(mol, slot, fragment);
  assert.ok(poses.length > pick, `${fragment} has no orientation ${pick} at ${slot}`);
  return L.place(mol, poses[pick]);
};
const lastPiece = (mol) => [...mol.pieces.values()].at(-1);
const core = () => L.createMolecule();
const snapshot = (mol) => structuredClone(mol);

// Small seeded generator so a failing random build can be replayed
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// --- grid ---
test('neighbors are mutual and one bond length apart', () => {
  for (const site of [[0, 0, 0], [2, -3, 1]]) {
    for (const n of L.neighbors(...site)) {
      const [ax, ay] = L.pos(...site), [bx, by] = L.pos(...n);
      assert.ok(Math.abs(Math.hypot(ax - bx, ay - by) - DATA.BOND_LENGTH) < 1e-9);
      assert.ok(L.neighbors(...n).some((m) => String(m) === String(site)));
    }
  }
});
test('snap inverts pos', () => {
  for (const site of [[0, 0, 0], [3, -2, 1], [-4, 5, 0]]) assert.deepEqual(L.snap(...L.pos(...site)), site);
});

// --- fragment table ---
const FORMULAS = {
  methyl: ['C₂H₆', 2], carboxyl: ['C₂H₄O₂', 1], isopropyl: ['C₄H₁₀', 4], phenyl: ['C₇H₈', 5],
  pyridyl: ['C₆H₇N', 4], triazinyl: ['C₄H₅N₃', 2], catechol: ['C₇H₈O₂', 5],
  naphthyl: ['C₁₁H₁₀', 7], pyrenyl: ['C₁₇H₁₂', 9],
};
for (const [fragment, [formula, open]] of Object.entries(FORMULAS)) {
  test(`${fragment} on the lone core gives ${formula} with ${open} open`, () => {
    for (const { key } of L.slots(core())) {
      for (const pose of L.orientations(core(), key, fragment)) {
        const mol = L.place(core(), pose);
        assert.equal(L.formula(mol), formula);
        assert.equal(L.openCount(mol, lastPiece(mol).atomKeys), open);
      }
    }
  });
}
test('open slots match the catalog for every fragment', () => {
  for (const [fragment, { open, satellite }] of Object.entries(DATA.CATALOG)) {
    if (satellite) continue;
    const mol = attach(core(), '0,0,1', fragment);
    assert.equal(L.openCount(mol, lastPiece(mol).atomKeys), open, fragment);
  }
});
test('CF₃ and NO₂ are one site but count every atom in the formula', () => {
  assert.equal(L.formula(attach(core(), '0,0,1', 'cf3')), 'C₂H₃F₃');
  assert.equal(L.formula(attach(core(), '0,0,1', 'nitro')), 'CH₃NO₂');
});

// --- orientations ---
test('orientations are distinct: 1 for methyl, 2 for carboxyl, 5 for pyridyl', () => {
  const count = (f) => L.orientations(core(), '0,0,1', f).length;
  assert.deepEqual(['methyl', 'carboxyl', 'pyridyl'].map(count), [1, 2, 5]);
});
test('an occupied site or a full host allows no placement', () => {
  const mol = attach(core(), '0,0,1', 'fluoro');
  assert.equal(L.orientations(mol, '0,0,1', 'methyl').length, 0);
  assert.equal(L.orientations(mol, '0,1,0', 'methyl').length, 0); // beside F only
});
test('a molecule can grow to 100 atoms', () => assert.equal(DATA.MAX_ATOMS, 100));
test('placement stops at the atom limit', () => {
  let mol = core();
  while (mol.atoms.size < DATA.MAX_ATOMS) mol = attach(mol, L.slots(mol)[0].key, 'methyl');
  assert.equal(L.slots(mol).length, 0);
  assert.equal(L.orientations(mol, '50,50,0', 'methyl').length, 0);
});

// --- rings ---
const hexKeys = (i, j) => L.hexagon(i, j).map(String);
const fillWithMethyls = (mol, keys) => {
  let left = keys.filter((k) => !mol.atoms.has(k));
  while (left.length) {
    const next = left.find((k) => L.orientations(mol, k, 'methyl').length);
    assert.ok(next, 'nothing placeable');
    mol = attach(mol, next, 'methyl');
    left = left.filter((k) => k !== next);
  }
  return mol;
};
test('five methyls around the core hexagon give C₆H₆ and one aromatic ring', () => {
  const mol = fillWithMethyls(core(), hexKeys(0, 0));
  assert.equal(L.formula(mol), 'C₆H₆');
  assert.equal(mol.rings.size, 1);
  assert.ok([...mol.bonds.values()].every((b) => b.order === 1.5 && b.hp === 5.18 && b.maxHp === 5.18));
});
test('three hexagons sharing one atom all count, whatever the order', () => {
  const trio = [[0, 0], [-1, 0], [0, -1]]; // the three around the core site
  assert.ok(trio.every(([i, j]) => hexKeys(i, j).includes(CORE)));
  for (const order of [[0, 1, 2], [2, 1, 0], [1, 0, 2]]) {
    let mol = core();
    for (const n of order) mol = fillWithMethyls(mol, hexKeys(...trio[n]));
    assert.equal(mol.atoms.size, 13);
    assert.equal(mol.rings.size, 3);
  }
});
test('pyrenyl keeps all four rings, because its bonds can alternate', () => {
  assert.equal(attach(core(), '0,0,1', 'pyrenyl').rings.size, 4);
});
test('naphthalene can be built by hand', () => {
  const mol = fillWithMethyls(fillWithMethyls(core(), hexKeys(0, 0)), hexKeys(0, -1));
  assert.equal(L.formula(mol), 'C₁₀H₈');
  assert.equal(mol.rings.size, 2);
});
test('a double bond pointing out of a ring relaxes when the ring closes', () => {
  const ring = hexKeys(0, 0);
  const pose = L.orientations(core(), '0,0,1', 'acyl')
    .find((p) => p.atoms.every((a) => a.el === 'C' || !ring.includes(a.key)));
  const mol = fillWithMethyls(L.place(core(), pose), ring);
  assert.ok(ring.every((k, n) => mol.bonds.has(L.bondKey(k, ring[(n + 1) % 6]))));
  assert.equal(mol.rings.size, 1);
  assert.ok([...mol.bonds.values()].every((b) => b.order !== 2)); // now a phenol
  assert.ok([...mol.pieces.keys()].every((id) => L.intact(mol, id)));
});
test('a ring nitrogen with a third neighbor blocks aromaticity', () => {
  let mol = attach(core(), '0,0,1', 'amino');
  const outside = L.neighbors(0, 0, 1).map(String).find((k) => !hexKeys(0, 0).includes(k));
  mol = fillWithMethyls(attach(mol, outside, 'methyl'), hexKeys(0, 0));
  assert.equal(mol.rings.size, 0);
});
test('a hand-built ring with a two-neighbor nitrogen is pyridine', () => {
  const mol = fillWithMethyls(attach(core(), '0,0,1', 'amino'), hexKeys(0, 0));
  assert.equal(L.formula(mol), 'C₅H₅N');
  assert.equal(mol.rings.size, 1);
});

// --- bonds ---
test('bond health follows the energy table', () => {
  const health = (f) => attach(core(), '0,0,1', f).bonds.get(L.bondKey(CORE, '0,0,1')).maxHp;
  assert.deepEqual(['methyl', 'amino', 'hydroxyl', 'fluoro', 'chloro', 'cf3', 'nitro'].map(health),
    [3.47, 3.05, 3.58, 4.85, 3.3, 3.47, 3.05]);
  const inner = (f) => { const m = attach(core(), '0,0,1', f); return m.bonds.get(lastPiece(m).bondKeys[0]).maxHp; };
  assert.deepEqual(['vinyl', 'acyl', 'peroxy', 'phenyl'].map(inner), [6.14, 7.45, 1.46, 5.18]);
});
test('neighbors without a free bond sit side by side', () => {
  const ring = hexKeys(0, 0);
  let mol = attach(core(), ring[1], 'methyl');
  mol = attach(mol, ring[5], 'methyl');
  mol = attach(mol, ring[2], 'fluoro');
  mol = attach(mol, ring[4], 'methyl');
  mol = attach(mol, ring[3], 'methyl');
  assert.ok(!mol.bonds.has(L.bondKey(ring[2], ring[3])));
  assert.ok(mol.bonds.has(L.bondKey(ring[3], ring[4])));
});

// --- prune ---
test('pruning removes everything beyond the bond', () => {
  const mol = attach(attach(core(), '0,0,1', 'methyl'), '0,1,0', 'phenyl');
  const cut = L.bondKey('0,0,1', '0,1,0');
  assert.equal(L.beyond(mol, cut).length, 6);
  const after = L.prune(mol, cut);
  assert.equal(L.formula(after), 'C₂H₆');
  assert.equal(after.rings.size, 0);
  assert.equal(after.pieces.size, mol.pieces.size - 1);
});
test('a ring bond cannot be pruned', () => {
  const mol = fillWithMethyls(core(), hexKeys(0, 0));
  for (const key of mol.bonds.keys()) {
    assert.equal(L.beyond(mol, key).length, 0);
    assert.equal(L.prune(mol, key), null);
  }
});

// --- synergies ---
const kinds = (mol) => [...new Set(L.synergies(mol).map((s) => s.kind))].sort();
const benzene = () => fillWithMethyls(core(), hexKeys(0, 0));
const outsideOf = (n) => {
  const ring = hexKeys(0, 0);
  return L.neighbors(...L.hexagon(0, 0)[n]).map(String).find((k) => !ring.includes(k));
};
test('push–pull works next to and opposite, never meta', () => {
  for (const [n, expected] of [[1, true], [2, false], [3, true]]) {
    const mol = attach(attach(benzene(), outsideOf(0), 'amino'), outsideOf(n), 'nitro');
    assert.equal(kinds(mol).includes('Push–pull'), expected, `distance ${n}`);
  }
});
test('conjugation needs an aromatic neighbor', () => {
  assert.deepEqual(kinds(attach(benzene(), outsideOf(0), 'methyl')), ['Conjugation']);
  assert.deepEqual(kinds(benzene()), []);
  assert.deepEqual(kinds(attach(core(), '0,0,1', 'methyl')), []);
});
test('zwitterion needs an amino and an intact carboxyl', () => {
  let mol = attach(attach(core(), '0,0,1', 'amino'), '0,-1,1', 'carboxyl');
  assert.deepEqual(kinds(mol), ['Zwitterion']);
  const oxygen = lastPiece(mol).atomKeys.find((k) => mol.atoms.get(k).el === 'O');
  mol = L.prune(mol, L.bondKey('0,-1,1', oxygen));
  assert.deepEqual(kinds(mol), []);
});
test('long chain needs five carbons outside rings', () => {
  let mol = core(), last = [0, 0, 0];
  for (let n = 2; n <= 5; n++) {
    // step in a straight zigzag so no ring forms
    const next = last[2] === 0 ? [last[0], last[1], 1] : [last[0], last[1] + 1, 0];
    mol = attach(mol, String(next), 'methyl');
    last = next;
    assert.equal(kinds(mol).includes('Long chain'), n === 5, `${n} carbons`);
  }
  assert.ok(!kinds(benzene()).includes('Long chain'));
});
test('naphthyl has fused rings', () => {
  assert.ok(kinds(attach(core(), '0,0,1', 'naphthyl')).includes('Fused rings'));
});

// --- invariants ---
test('300 random builds never break a structural rule', () => {
  const names = Object.keys(DATA.FRAGMENTS);
  for (let seed = 1; seed <= 300; seed++) {
    const rnd = seeded(seed), pick = (list) => list[Math.floor(rnd() * list.length)];
    let mol = core();
    for (let step = 0; step < 25; step++) {
      const slots = L.slots(mol);
      if (!slots.length || rnd() < 0.15) {
        const cuts = [...mol.bonds.keys()].filter((k) => L.beyond(mol, k).length);
        if (cuts.length) mol = L.prune(mol, pick(cuts));
      } else {
        const poses = L.orientations(mol, pick(slots).key, pick(names));
        if (poses.length) mol = L.place(mol, pick(poses));
      }
      const where = `seed ${seed} step ${step}`;
      assert.ok(mol.atoms.size <= DATA.MAX_ATOMS, where);
      for (const key of mol.atoms.keys()) assert.ok(L.free(mol, key) >= 0, `${where}: ${key} over capacity`);
      assert.equal(L.reachable(mol).size, mol.atoms.size, `${where}: detached atoms`);
    }
  }
});

// --- build mode ---
const newBuild = () => createBuild(DATA, L);
test('undo restores the exact earlier structure through attach and prune', () => {
  const b = newBuild(), before = [];
  const step = (act) => { before.push(snapshot([b.state.mol, b.state.electrons, b.state.prunesLeft])); act(); };
  const add = (f, slot) => step(() => { b.choose(f); assert.ok(b.tapSlot(slot)); assert.ok(b.attach()); });
  hexKeys(0, 0).slice(1).forEach((k) => add('methyl', k));
  add('phenyl', outsideOf(0));
  step(() => { b.togglePrune(); assert.equal(b.tapBond(L.bondKey(CORE, outsideOf(0))), true); });
  while (before.length) {
    assert.ok(b.undo());
    assert.deepEqual([b.state.mol, b.state.electrons, b.state.prunesLeft], before.pop());
  }
  assert.equal(b.undo(), false);
});
test('rotate visits every orientation then returns to the first', () => {
  const b = newBuild();
  b.choose('pyridyl'); b.tapSlot('0,0,1');
  const seen = new Set();
  for (let n = 0; n < 5; n++) { seen.add(JSON.stringify(b.pose())); b.rotate(); }
  assert.equal(seen.size, 5);
  assert.ok(seen.has(JSON.stringify(b.pose())));
  assert.equal(b.state.poseIndex, 0);
});
test('the preview changes nothing until Attach', () => {
  const b = newBuild(), before = snapshot(b.state.mol);
  b.choose('phenyl'); b.tapSlot('0,0,1'); b.rotate(); b.changes();
  assert.deepEqual(b.state.mol, before);
});
test('the preview reports the automatic bond and the ring about to close', () => {
  const b = newBuild(), ring = hexKeys(0, 0);
  for (const k of ring.slice(1, 5)) { b.choose('methyl'); b.tapSlot(k); b.attach(); }
  b.choose('methyl'); b.tapSlot(ring[5]);
  const c = b.changes();
  assert.equal(c.newBonds.length, 2);
  assert.equal(c.autoBonds.length, 1);
  assert.equal(c.ringsClosed.length, 1);
  assert.equal(c.openAfter, 6);
});
test('one prune per chest, paying 2 electrons per atom', () => {
  const b = newBuild();
  b.open('isopropyl'); b.tapSlot('0,0,1'); b.attach();
  b.togglePrune();
  assert.equal(b.tapBond(L.bondKey(CORE, '0,0,1')), true);
  assert.equal(b.state.electrons, 6);
  b.togglePrune();
  assert.equal(b.state.pruning, false);
  b.open('methyl');
  assert.equal(b.state.prunesLeft, 1);
  assert.equal(b.state.electrons, 0);
});
test('with no open slots, Prune is selected automatically', () => {
  const b = newBuild();
  for (const { key } of L.slots(core())) { b.open('fluoro'); b.tapSlot(key); b.attach(); }
  assert.equal(L.slots(b.state.mol).length, 0);
  assert.equal(b.state.pruning, false); // nothing left to place
  b.open('methyl');
  assert.equal(b.state.pruning, true);
});
test('build state lists the prunable bonds, so drawing never recomputes them', () => {
  const b = newBuild();
  assert.deepEqual(b.state.prunable, []);
  b.choose('phenyl'); b.tapSlot('0,0,1'); b.attach();
  assert.deepEqual(b.state.prunable, [L.bondKey(CORE, '0,0,1')]); // never the ring bonds
  b.undo();
  assert.deepEqual(b.state.prunable, []);
});
test('resume needs the fragment attached, and undo stops at the chest', () => {
  const b = newBuild();
  b.open('methyl');
  assert.equal(b.canResume(), false);
  b.tapSlot('0,0,1'); b.attach();
  assert.equal(b.canResume(), true);
  assert.equal(b.attach(), false); // one fragment per chest
  b.undo();
  assert.equal(b.state.fragment, 'methyl');
  b.tapSlot('0,0,1'); b.attach(); b.open('amino');
  assert.equal(b.undo(), false);
});

// --- fight loop ---
const newGame = (seed = 1) => createGame(DATA, L, newBuild(), seed);
const run = (g, seconds) => { for (let n = 0; n < Math.round(seconds / DATA.STEP) && g.state.mode === 'fight'; n++) g.step(); };
// A fight with nothing in it but what a test adds
const quiet = (mol) => {
  const g = newGame();
  g.state.spawning = false;
  g.state.freeChestDue = false;
  if (mol) g.adopt(mol);
  return g;
};
const fightUntil = (g, mode, seconds = 60) => { run(g, seconds); assert.equal(g.state.mode, mode); };
const finishBuild = (g, rnd = () => 0) => {
  const { build } = g, pick = (list) => list[Math.floor(rnd() * list.length)];
  if (build.state.pruning) assert.ok(build.tapBond(pick(build.state.prunable)));
  if (build.state.slots.length) { assert.ok(build.tapSlot(pick(build.state.slots))); assert.ok(build.attach()); }
  assert.ok(g.resume());
};
const near = (actual, expected, slack, what) => assert.ok(Math.abs(actual - expected) <= slack, `${what}: ${actual}, expected ${expected}`);
const fullMolecule = () => {
  let mol = core();
  while (mol.atoms.size < DATA.MAX_ATOMS) mol = attach(mol, L.slots(mol)[0].key, 'methyl');
  return mol;
};

test('speed is 148 with 1 atom and with a full molecule, also on diagonals', () => {
  for (const mol of [core(), fullMolecule()]) for (const [x, y] of [[1, 0], [1, 1]]) {
    const g = quiet(mol);
    g.input.x = x; g.input.y = y;
    run(g, 1);
    near(Math.hypot(g.state.core.x, g.state.core.y), 148, 0.01, 'distance');
  }
});
test('dash covers 170 units and recharges in 4 s', () => {
  const g = quiet();
  assert.equal(g.dash(), true);
  run(g, 0.5);
  near(Math.hypot(g.state.core.x, g.state.core.y), 170, 0.01, 'dash');
  assert.equal(g.dash(), false);
  run(g, 3.4);
  assert.equal(g.dash(), false);
  run(g, 0.2);
  assert.equal(g.dash(), true);
});
test('dashing passes through enemies', () => {
  const g = quiet(), e = g.spawn('carbon', 60, 0);
  g.input.x = 1; g.dash();
  run(g, 0.15);
  assert.equal(e.hitCooldown, 0);
});
test('the core shot fires every 0.55 s within 260 units, and methyl adds 12%', () => {
  const g = quiet(attach(core(), '0,0,1', 'methyl')), e = g.spawn('carbon', 200, 0);
  e.hp = 100; e.speed = 0;
  run(g, 3);
  const hits = (100 - e.hp) / (DATA.CORE_SHOT.damage * 1.12 * DATA.VARIETY);
  near(hits, Math.round(hits), 1e-6, 'whole hits');
  assert.ok(hits >= 4 && hits <= 6, `${hits} hits`);
  const far = quiet(), out = far.spawn('carbon', 280, 0);
  out.speed = 0;
  run(far, 2);
  assert.equal(out.hp, 3);
});
test('amino, hydroxyl and a hand-built ring all hurt enemies', () => {
  const damage = (mol, x, y) => {
    const g = quiet(mol), e = g.spawn('carbon', x, y);
    e.hp = 1000; e.speed = 0; g.state.coreCooldown = 1e9;
    for (let n = 0; n < 246; n++) { g.step(); Object.assign(e, { x, y, push: null }); } // 4.1 s, held in place
    return 1000 - e.hp;
  };
  assert.equal(damage(core(), 0, 90), 0);
  assert.ok(damage(attach(core(), '0,0,1', 'amino'), 0, 200) >= 4.5);
  near(damage(attach(core(), '0,0,1', 'hydroxyl'), 0, 90), 1.9 * 3 * DATA.VARIETY, 1e-6, 'zaps');
  near(damage(benzene(), 0, 120), DATA.SHOCKWAVE.damage * 3, 1e-6, 'shockwaves'); // at 0, 1.6 and 3.2 s
});
test('hydroxyl zaps at most four enemies', () => {
  const g = quiet(attach(core(), '0,0,1', 'hydroxyl'));
  g.state.coreCooldown = 1e9;
  const all = [0, 1, 2, 3, 4, 5].map((n) => Object.assign(g.spawn('carbon', n * 4 - 10, 90), { hp: 50, speed: 0 }));
  g.step();
  assert.equal(all.filter((e) => e.hp < 50).length, 4);
});
test('chloro hurts what touches it and knocks it back twice as far', () => {
  const push = (fragment) => {
    const g = quiet(attach(core(), '0,0,1', fragment)), e = g.spawn('carbon', 0, 56);
    e.hp = 100; e.speed = 0; g.state.coreCooldown = 1e9;
    run(g, 0.4);
    return { moved: e.y - 56, lost: 100 - e.hp };
  };
  const plain = push('fluoro'), chloro = push('chloro');
  assert.equal(plain.lost, 0);
  near(chloro.lost, 2 * DATA.VARIETY * L.risk(attach(core(), '0,0,1', 'chloro'), '0,0,1'), 1e-9, 'contact damage');
  near(chloro.moved / plain.moved, 2, 0.01, 'knockback ratio');
});
test('nitrogen stops at 170 and shoots; oxygen dashes', () => {
  const g = quiet(); g.state.coreCooldown = 1e9;
  const n = g.spawn('nitrogen', 300, 0);
  let shots = 0;
  for (let t = 0; t < 6 * 60; t++) { g.step(); shots = Math.max(shots, g.state.shots.length); }
  near(Math.hypot(n.x, n.y), 170, 2, 'nitrogen distance');
  assert.ok(shots >= 1);
  const h = quiet(); h.state.coreCooldown = 1e9;
  const o = h.spawn('oxygen', 500, 0);
  run(h, 2.6 * 2);
  assert.ok(500 - o.x > 48 * 5.2 * 1.3, 'dashes make it faster than walking');
});
test('electrons wait where they drop until an atom comes close, and chests cost 6, 8, 10…', () => {
  const g = quiet();
  assert.deepEqual([1, 2, 3].map(g.chestCost), [6, 8, 10]);
  assert.equal([1, 2, 3, 4, 5, 6, 7, 8].map(g.chestCost).reduce((a, b) => a + b), 104 + 6 * DATA.CHEST_COST.late);
  for (let n = 0; n < 6; n++) g.hurt(g.spawn('carbon', 900, n), 99);
  assert.equal(g.state.kills, 6);
  run(g, 3);
  assert.equal(g.state.pellets.length, 6); assert.equal(g.state.chestIndex, 0); // too far away
  g.state.core.x = 900 - DATA.ELECTRON.pickup + 5;
  fightUntil(g, 'chest', 10);
  assert.equal(g.state.electrons, 0);
  assert.equal(g.state.chestIndex, 1);
});
test('the first chest arrives at 0:12 with methyl, amino and hydroxyl', () => {
  const g = newGame();
  run(g, 11.9);
  assert.equal(g.state.chests.length, 0);
  fightUntil(g, 'chest', 5);
  assert.deepEqual(g.state.offers, ['methyl', 'amino', 'hydroxyl']);
});
test('a chest still reaches a player who keeps running away', () => {
  const g = quiet(); g.dropChest(false); g.input.x = 1;
  fightUntil(g, 'chest', 10);
});
test('reroll works once per run and skip restores one shell', () => {
  const g = quiet(); g.dropChest(false);
  fightUntil(g, 'chest');
  assert.equal(g.reroll(), true);
  assert.equal(new Set(g.state.offers).size, 3);
  assert.equal(g.reroll(), false);
  g.state.core.shells = 3;
  assert.equal(g.skip(), true);
  assert.deepEqual([g.state.core.shells, g.state.mode], [4, 'fight']);
});
test('resuming keeps the new piece, pays prune electrons and runs at full speed at once', () => {
  const g = quiet(attach(core(), '0,0,1', 'isopropyl')); g.dropChest(false);
  fightUntil(g, 'chest');
  const close = g.spawn('carbon', g.state.core.x + 60, g.state.core.y);
  g.take(0);
  g.build.togglePrune(); g.build.tapBond(L.bondKey(CORE, '0,0,1'));
  finishBuild(g);
  assert.equal(g.state.mol.atoms.size, 2);
  assert.equal(g.state.chestIndex, 1); // the 6 electrons buy the next chest at once
  g.state.chests.length = 0;
  const before = g.state.time, x = close.x;
  for (let n = 0; n < 48; n++) g.advance(1 / 60);
  near(g.state.time - before, 0.8, 0.03, 'full speed');
  assert.ok(close.x > x + 40, 'shockwave pushes enemies away');
});
test('the spawn mix is near 55/17/17/11 and never passes 120 alive', () => {
  const g = newGame(5), seen = {}; let total = 0;
  g.state.freeChestDue = false; g.state.time = 60;
  for (let n = 0; n < 200 * 60; n++) {
    g.state.time = 60; // between elites
    g.step();
    assert.ok(g.state.enemies.length <= 120);
    for (const e of g.state.enemies) { seen[e.type] = (seen[e.type] || 0) + 1; total++; }
    g.state.enemies.length = 0;
  }
  for (const [type, { share, most }] of Object.entries(DATA.ENEMIES)) if (!most) near(seen[type] / total, share, 0.05, type);
});
// Runs from enemies, takes random fragments and places them at random
const botRun = (seed, seconds) => {
  const g = newGame(seed), rnd = seeded(seed + 999);
  let chests = 0;
  for (let n = 0; n < seconds * 60; n++) {
    let x = 0, y = 0;
    for (const e of g.state.enemies) {
      const dx = g.state.core.x - e.x, dy = g.state.core.y - e.y, d = Math.hypot(dx, dy) || 1;
      if (d < 200) { x += dx / d / d; y += dy / d / d; }
    }
    g.input.x = x; g.input.y = y;
    g.step();
    if (g.state.mode === 'end') break;
    if (g.state.mode === 'condition') g.chooseCondition(Math.floor(rnd() * 3));
    if (g.state.mode === 'chest') {
      chests++;
      assert.equal(new Set(g.state.offers).size, g.state.offers.length);
      const fits = g.state.offers.some((f) => DATA.CATALOG[f].satellite || L.slots(g.state.mol).some((s) => L.orientations(g.state.mol, s.key, f).length));
      assert.ok(fits || !L.slots(g.state.mol).length, 'no legal offer');
      g.take(Math.floor(rnd() * 3));
      if (g.state.mode === 'build') finishBuild(g, rnd);
    }
  }
  return { mode: g.state.mode, chests, kills: g.state.kills, time: g.state.time, won: g.state.won, x: g.state.core.x, atoms: [...g.state.mol.atoms.keys()] };
};
test('bot: full runs always finish, and a seed replays exactly', () => {
  const results = [1, 2, 3, 4, 5].map((seed) => botRun(seed, 420));
  console.log('bot runs:', results.map((r) => `${r.mode === 'end' ? (r.won ? 'won' : 'died') : 'alive'} at ${Math.round(r.time)} s, ${r.kills} kills, ${r.chests} chests`).join('; '));
  for (const r of results) if (r.mode !== 'end') near(r.time, 420, 1, 'run finished'); // never stuck in a chest
  assert.deepEqual(botRun(1, 420), results[0]);
});

// --- damage and salvage ---
const zigzag = ['0,0,1', '0,1,0', '0,1,1', '0,2,0']; // straight down from the core
const chainOf = (...fragments) => fragments.reduce((mol, f, n) => attach(mol, zigzag[n], f), core());
const hpOf = (mol, a, b) => mol.bonds.get(L.bondKey(a, b)).hp;

test('the path to the core lists bonds from the hit inward', () => {
  const mol = chainOf('methyl', 'methyl', 'methyl');
  assert.deepEqual(L.pathToCore(mol, zigzag[2]), [L.bondKey(zigzag[1], zigzag[2]), L.bondKey(zigzag[0], zigzag[1]), L.bondKey(CORE, zigzag[0])]);
  assert.deepEqual(L.pathToCore(mol, CORE), []);
});
test('the weakest bond between the hit and the core takes the damage', () => {
  const g = quiet(chainOf('methyl', 'amino', 'methyl')); // C–C, C–N, N–C
  g.strike(zigzag[2]);
  near(hpOf(g.state.mol, zigzag[1], zigzag[2]), 2.05, 1e-9, 'tie goes to the bond nearest the hit');
  near(hpOf(g.state.mol, zigzag[0], zigzag[1]), 3.05, 1e-9, 'other C–N');
  near(hpOf(g.state.mol, CORE, zigzag[0]), 3.47, 1e-9, 'C–C');
  g.strike(zigzag[0]);
  near(hpOf(g.state.mol, CORE, zigzag[0]), 2.47, 1e-9, 'only the path counts');
});
test('stable bonds last longer: O–O breaks in 2 hits, C–C in 4, C=C in 7', () => {
  const hits = (fragment) => {
    const g = quiet(attach(core(), '0,0,1', fragment)), piece = lastPiece(g.state.mol), [a, b] = piece.bondKeys[0].split('|');
    const outer = a === piece.attachKey ? b : a, size = g.state.mol.atoms.size;
    g.state.mol.bonds.get(L.bondKey(CORE, '0,0,1')).hp = 1e9; // isolate the inner bond
    let n = 0;
    while (g.state.mol.atoms.size === size) { g.state.safe = 0; g.strike(outer); n++; }
    return n;
  };
  assert.deepEqual(['peroxy', 'isopropyl', 'vinyl'].map(hits), [2, 4, 7]);
});
test('damage grows with time and fluoro halves it', () => {
  const g = quiet(attach(core(), '0,0,1', 'fluoro'));
  g.state.time = DATA.DAMAGE.growth; // damage has doubled
  g.strike('0,0,1');
  near(hpOf(g.state.mol, CORE, '0,0,1'), 4.85 - 1, 1e-9, 'fluoro bond');
});
test('hitting the core costs a shell, then 0.6 s of safety; the fifth ends the run', () => {
  const g = quiet();
  g.strike(CORE); g.strike(CORE);
  assert.equal(g.state.core.shells, 4);
  run(g, 0.7);
  g.strike(CORE);
  assert.equal(g.state.core.shells, 3);
  for (let n = 0; n < 3; n++) { g.state.safe = 0; g.strike(CORE); }
  assert.equal(g.state.mode, 'end');
});
test('enemies and nitrogen shots really hurt; dashing avoids it', () => {
  const g = quiet(), e = g.spawn('carbon', 20, 0);
  e.hp = 100;
  g.dash(); g.step();
  assert.equal(g.state.core.shells, 5);
  const h = quiet(), f = h.spawn('carbon', 20, 0);
  f.hp = 100; h.step();
  assert.equal(h.state.core.shells, 4);
  const n = quiet(), s = n.spawn('nitrogen', 170, 0);
  s.hp = 1e6;
  run(n, 5.5);
  assert.equal(n.state.core.shells, 4);
});
test('bonds heal 0.3 per second, starting 2 s after a hit', () => {
  const g = quiet(attach(core(), '0,0,1', 'methyl'));
  g.strike('0,0,1');
  run(g, 1.9);
  near(hpOf(g.state.mol, CORE, '0,0,1'), 2.47, 1e-9, 'no healing yet');
  run(g, 1.1);
  near(hpOf(g.state.mol, CORE, '0,0,1'), 2.77, 0.01, 'one second of healing');
  run(g, 20);
  assert.equal(hpOf(g.state.mol, CORE, '0,0,1'), 3.47);
});
const snapTime = DATA.SALVAGE.wait + 1;
test('a broken piece snaps back where it was, with the broken bond at half health', () => {
  const g = quiet(chainOf('methyl', 'phenyl')), broken = L.bondKey(zigzag[0], zigzag[1]);
  const whole = [...g.state.mol.atoms.keys()].sort();
  g.state.mol.bonds.get(broken).hp = 0.5;
  g.strike(zigzag[1]);
  assert.equal(L.formula(g.state.mol), 'C₂H₆');
  run(g, DATA.SALVAGE.wait - 0.1);
  assert.equal(g.state.mol.atoms.size, 2);
  run(g, 1.1);
  assert.deepEqual([...g.state.mol.atoms.keys()].sort(), whole);
  assert.equal(g.state.mol.rings.size, 1);
  near(g.state.mol.bonds.get(broken).hp, 3.47 / 2, 0.35, 'half health, plus a little healing');
  assert.equal(g.state.tokens.length, 0);
  assert.equal(g.state.salvage, null);
});
test('a piece waits for the piece it was attached to', () => {
  const g = quiet(chainOf('methyl', 'methyl', 'amino'));
  const snap = (a, b) => { g.state.safe = 0; g.state.mol.bonds.get(L.bondKey(a, b)).hp = 0.1; g.strike(b); };
  snap(zigzag[1], zigzag[2]); run(g, 1); snap(CORE, zigzag[0]);
  assert.equal(g.state.mol.atoms.size, 1);
  run(g, snapTime + 1);
  assert.equal(g.state.mol.atoms.size, 4);
});
test('a piece whose place was taken is stored for the next chest', () => {
  const g = quiet(attach(core(), '0,0,1', 'phenyl'));
  g.state.mol.bonds.get(L.bondKey(CORE, '0,0,1')).hp = 0.1;
  g.strike('0,0,1');
  g.adopt(attach(core(), '0,0,1', 'methyl'));
  run(g, snapTime);
  assert.equal(g.state.salvage.atoms.length, 6);
});
test('a larger salvaged piece replaces a smaller one, never the reverse', () => {
  const g = quiet();
  const drop = (fragment) => {
    g.adopt(attach(core(), '0,0,1', fragment));
    g.state.mol.bonds.get(L.bondKey(CORE, '0,0,1')).hp = 0.1; g.state.safe = 0;
    g.strike('0,0,1'); g.adopt(attach(core(), '0,0,1', 'chloro')); run(g, snapTime); // its place is taken
    return g.state.salvage.atoms.length;
  };
  assert.deepEqual(['methyl', 'isopropyl', 'amino'].map(drop), [1, 3, 3]);
});
test('a broken ring bond ends aromaticity, and the ring re-forms in the next build mode', () => {
  const g = quiet(benzene()), ring = hexKeys(0, 0);
  g.state.mol.bonds.get(L.bondKey(ring[1], ring[2])).hp = 0.1;
  g.strike(ring[2]);
  assert.equal(g.state.mol.atoms.size, 6);
  assert.equal(g.state.mol.rings.size, 0);
  assert.equal(g.state.tokens.length, 0);
  assert.ok([...g.state.mol.bonds.values()].every((b) => b.order === 1 && b.hp <= b.maxHp));
  g.dropChest(false); fightUntil(g, 'chest'); g.take(0);
  assert.equal(g.build.state.mol.rings.size, 1);
});
test('breaking a bond in naphthyl leaves the other ring aromatic', () => {
  const mol = attach(core(), '0,0,1', 'naphthyl');
  const [, far] = [...mol.rings.values()], other = [...mol.rings.values()][0];
  const n = far.findIndex((k, m) => !(other.includes(k) && other.includes(far[(m + 1) % 6])));
  const after = L.breakBond(mol, L.bondKey(far[n], far[(n + 1) % 6])).mol;
  assert.equal(after.rings.size, 1);
  assert.equal(after.atoms.size, 11);
});
const breakAt = (mol, a, b) => L.breakBond(mol, L.bondKey(a, b));
test('salvage re-attaches whole, by any free atom, with its effect working', () => {
  const { mol, salvage } = breakAt(chainOf('methyl', 'phenyl'), zigzag[0], zigzag[1]);
  const poses = L.orientations(mol, zigzag[1], salvage);
  assert.equal(poses.length, 1); // a loose phenyl is symmetrical
  for (const pose of poses) {
    const after = L.place(mol, pose), id = [...after.pieces].find(([, p]) => p.fragment === 'phenyl')[0];
    assert.equal(L.formula(after), 'C₈H₁₀');
    assert.equal(after.rings.size, 1);
    assert.ok(L.intact(after, id));
  }
});
test('a loose isopropyl can attach by its middle or by either end', () => {
  const { mol, salvage } = breakAt(attach(core(), '0,0,1', 'isopropyl'), CORE, '0,0,1');
  // middle: 1; an end: the middle carbon on 2 sites, then the other end on 2
  assert.equal(L.orientations(mol, '0,0,1', salvage).length, 1 + 2 * 2);
});
test('of two identical-looking orientations, the one that repairs the fragment is offered', () => {
  // Break one ring open twice so half a phenyl comes loose, then put it back
  const whole = attach(core(), '0,0,1', 'phenyl'), [id, piece] = [...whole.pieces].at(-1);
  const ring = [...whole.rings.values()][0], start = ring.indexOf(piece.attachKey), at = (n) => ring[(start + n) % 6];
  const once = breakAt(whole, at(1), at(2)).mol, { mol, salvage } = breakAt(once, at(4), at(5));
  assert.equal(salvage.atoms.length, 3);
  const repaired = L.orientations(mol, at(2), salvage).map((pose) => L.place(mol, pose)).filter((m) => m.rings.size === 1);
  assert.ok(repaired.length > 0);
  assert.ok(repaired.every((m) => L.intact(m, id)));
});
test('part of a fragment works again only when put back where it was', () => {
  const whole = attach(core(), '0,0,1', 'isopropyl'), [id, piece] = [...whole.pieces].at(-1);
  const tip = piece.atomKeys[1], { mol, salvage } = breakAt(whole, piece.attachKey, tip);
  assert.equal(L.intact(mol, id), false);
  assert.equal(L.intact(L.place(mol, L.orientations(mol, tip, salvage)[0]), id), true);
  const elsewhere = L.neighborKeys(CORE).find((k) => !mol.atoms.has(k));
  assert.equal(L.intact(L.place(mol, L.orientations(mol, elsewhere, salvage)[0]), id), false);
});
test('salvage can be placed before or after the fragment, and undone', () => {
  const { salvage } = breakAt(attach(core(), '0,0,1', 'phenyl'), CORE, '0,0,1');
  const b = newBuild();
  b.open('methyl', salvage);
  assert.ok(b.pickSalvage()); assert.ok(b.tapSlot('0,0,1')); assert.ok(b.attach());
  assert.equal(b.state.salvage, null);
  assert.equal(b.canResume(), false); // the methyl still waits
  assert.ok(b.undo());
  assert.equal(b.state.salvage, salvage);
  if (b.state.placingSalvage) b.pickSalvage();
  b.tapSlot('0,0,1'); b.attach();
  assert.equal(b.canResume(), true); // salvage may stay stored
  assert.ok(b.pickSalvage()); assert.ok(b.tapSlot('0,1,0')); assert.ok(b.attach());
  assert.equal(L.formula(b.state.mol), 'C₈H₁₀');
});
test('300 random break and repair sequences never break a structural rule', () => {
  const names = Object.keys(DATA.FRAGMENTS);
  for (let seed = 1; seed <= 300; seed++) {
    const rnd = seeded(seed), pick = (list) => list[Math.floor(rnd() * list.length)];
    let mol = core(), salvage = null;
    for (let step = 0; step < 20; step++) {
      const bonds = [...mol.bonds.keys()];
      if (bonds.length > 4 && rnd() < 0.5) {
        const size = mol.atoms.size, result = L.breakBond(mol, pick(bonds));
        assert.equal(result.mol.atoms.size + (result.salvage?.atoms.length || 0), size);
        mol = result.mol; salvage = result.salvage || salvage;
      } else {
        mol = L.settle(L.clone(mol));
        const slots = L.slots(mol), piece = salvage && rnd() < 0.5 ? salvage : pick(names);
        const poses = slots.length ? L.orientations(mol, pick(slots).key, piece) : [];
        if (poses.length) { mol = L.place(mol, pick(poses)); if (piece === salvage) salvage = null; }
      }
      const where = `seed ${seed} step ${step}`;
      for (const key of mol.atoms.keys()) assert.ok(L.free(mol, key) >= 0, `${where}: over capacity`);
      assert.equal(L.reachable(mol).size, mol.atoms.size, `${where}: detached atoms`);
      for (const atom of mol.atoms.values()) assert.ok(mol.pieces.has(atom.pieceId), `${where}: orphan atom`);
      for (const ring of mol.rings.values()) assert.ok(ring.every((k, n) => mol.bonds.get(L.bondKey(k, ring[(n + 1) % 6]))?.order === 1.5), where);
    }
  }
});

// --- crowding ---
test('120 enemies neither stack, shake, nor enter the molecule', () => {
  const g = quiet(), { state } = g; state.coreCooldown = 1e9;
  for (let n = 0; n < 120; n++) g.spawn('carbon', (250 + n * 2) * Math.cos(n * 2.4), (250 + n * 2) * Math.sin(n * 2.4)).hp = 1e6;
  let flips = 0, steps = 0, last = new Map();
  for (let t = 0; t < 15 * 60; t++) {
    state.safe = 1e9;
    const before = state.enemies.map((e) => [e.x, e.y]);
    g.step();
    const moves = new Map();
    state.enemies.forEach((e, n) => {
      const move = [e.x - before[n][0], e.y - before[n][1]], old = last.get(e);
      moves.set(e, move);
      if (t < 600 || e.push) return;
      steps++;
      if (old && old[0] * move[0] + old[1] * move[1] < -0.05) flips++;
      assert.ok(Math.hypot(e.x, e.y) > 20, 'inside the core');
    });
    last = moves;
  }
  assert.ok(flips / steps < 0.03, `${(100 * flips / steps).toFixed(1)}% of moves reverse`);
  const gaps = state.enemies.map((a) => Math.min(...state.enemies.filter((b) => b !== a).map((b) => Math.hypot(a.x - b.x, a.y - b.y))));
  assert.ok(Math.min(...gaps) > 22, `closest pair ${Math.min(...gaps)}`);
});

// --- ring repair and crowd control ---
const breakRing = (g, a, b) => { g.state.safe = 0; g.state.mol.bonds.get(L.bondKey(a, b)).hp = 0.1; g.strike(b); };
test('a broken ring mends itself in the fight, without healing its other bonds', () => {
  const g = quiet(benzene()), ring = hexKeys(0, 0);
  g.state.mol.bonds.get(L.bondKey(ring[3], ring[4])).hp = 1;
  breakRing(g, ring[1], ring[2]);
  assert.equal(g.state.mol.rings.size, 0);
  run(g, DATA.SALVAGE.wait - 0.1);
  assert.equal(g.state.mol.rings.size, 0);
  run(g, 0.2);
  assert.equal(g.state.mol.rings.size, 1);
  near(hpOf(g.state.mol, ring[1], ring[2]), 5.18 / 2, 0.3, 'mended bond');
  assert.ok(hpOf(g.state.mol, ring[3], ring[4]) < 3, 'no free full heal');
  assert.equal(L.formula(g.state.mol), 'C₆H₆');
});
test('a ring broken twice comes back whole', () => {
  const g = quiet(benzene()), ring = hexKeys(0, 0);
  breakRing(g, ring[1], ring[2]);
  run(g, 1);
  breakRing(g, ring[4], ring[3]);
  assert.ok(g.state.mol.atoms.size < 6);
  run(g, DATA.SALVAGE.wait + 2);
  assert.equal(L.formula(g.state.mol), 'C₆H₆');
  assert.equal(g.state.mol.rings.size, 1);
  assert.equal(g.state.repairs.length, 0);
});
test('shockwaves push the crowd away from the ring', () => {
  const g = quiet(benzene()), e = g.spawn('carbon', 0, 130);
  e.hp = 1000; e.speed = 0; g.state.coreCooldown = 1e9;
  run(g, 0.5);
  assert.ok(e.y > 130 + DATA.SHOCKWAVE.knockback * 0.8, `moved to ${e.y}`);
});

// --- fused rings ---
const acene = (rings) => {
  let mol = core();
  for (let n = 0; n < rings; n++) mol = fillWithMethyls(mol, hexKeys(n, 0));
  return mol;
};
test('benzene, naphthalene and anthracene can be built by hand', () => {
  assert.deepEqual([1, 2, 3].map((n) => L.formula(acene(n))), ['C₆H₆', 'C₁₀H₈', 'C₁₄H₁₀']);
  assert.deepEqual([1, 2, 3].map((n) => acene(n).rings.size), [1, 2, 3]);
});
test('every fused ring multiplies the damage of the whole group', () => {
  const { damage, fusedDamage, fusedRadius, range } = DATA.SHOCKWAVE;
  const waves = (n) => L.ringPower(acene(n)).map((w) => [w.size, w.damage, w.range]).sort((a, b) => a[2] - b[2]);
  const wide = (shared) => range * (1 + fusedRadius * shared);
  assert.deepEqual(waves(1), [[1, damage, range]]);
  assert.deepEqual(waves(2), Array(2).fill([2, damage * fusedDamage, wide(1)]));
  assert.deepEqual(waves(3), [[3, damage * fusedDamage ** 2, wide(1)], [3, damage * fusedDamage ** 2, wide(1)], [3, damage * fusedDamage ** 2, wide(2)]]);
});
test('rings joined by a single bond do not count as fused', () => {
  const mol = attach(benzene(), outsideOf(0), 'phenyl');
  assert.deepEqual(L.ringPower(mol).map((w) => w.size), [1, 1]);
});
test('the fight uses the fused power', () => {
  const lost = (n) => {
    const g = quiet(acene(n)), e = g.spawn('carbon', 28, 130);
    e.hp = 1e6; e.speed = 0; g.state.coreCooldown = 1e9;
    g.step();
    return 1e6 - e.hp;
  };
  const { damage, fusedDamage } = DATA.SHOCKWAVE;
  near(lost(1), damage, 1e-6, 'one'); near(lost(2), 2 * damage * fusedDamage, 1e-6, 'two'); near(lost(3), 3 * damage * fusedDamage ** 2, 1e-6, 'three');
});

// --- unstable bonds and DPS ---
test('pieces behind weaker bonds are stronger; C–C gives nothing', () => {
  assert.equal(L.risk(chainOf('methyl', 'methyl'), zigzag[1]), 1);
  assert.equal(L.risk(attach(core(), '0,0,1', 'peroxy'), '0,0,1'), 1);
  const behind = chainOf('hydroxyl', 'hydroxyl', 'amino');
  near(L.risk(behind, zigzag[1]), 1 + DATA.RISK.bonus, 1e-9, 'O–O');
  near(L.risk(behind, zigzag[2]), 1 + DATA.RISK.bonus, 1e-9, 'beyond O–O');
  const mild = L.risk(chainOf('amino'), zigzag[0]);
  assert.ok(mild > 1 && mild < 1.5, `C–N ${mild}`);
});
test('the DPS estimate matches the damage one enemy really takes', () => {
  for (const mol of [core(), chainOf('methyl'), chainOf('amino'), chainOf('hydroxyl', 'hydroxyl'), chainOf('nitro'), benzene(), acene(2), attach(core(), '0,0,1', 'triazinyl')]) {
    const g = quiet(mol), e = g.spawn('carbon', 0, 90);
    e.hp = 1e7; e.speed = 0;
    const steps = 60 * 60;
    for (let n = 0; n < steps; n++) { g.step(); Object.assign(e, { x: 0, y: 72, push: null }); g.state.core.shells = 5; g.state.safe = 1; }
    const measured = (1e7 - e.hp) / 60;
    near(g.dps() / measured, 1, 0.12, `${L.formula(mol)} estimate ${g.dps()} measured ${measured}`);
  }
});
test('dps can preview another structure without changing the game', () => {
  const g = quiet(core()), before = g.dps();
  assert.ok(g.dps(chainOf('amino')) > before);
  assert.equal(g.dps(), before);
});

// --- full catalog ---
const target = (g, x, y, hp = 1000) => { const e = g.spawn('carbon', x, y); e.hp = e.maxHp = hp; e.speed = 0; return e; };
const hush = (g) => { g.state.coreCooldown = 1e9; return g; };
test('vinyl splits every fourth core shot into three', () => {
  const g = quiet(attach(core(), '0,0,1', 'vinyl'));
  target(g, 200, 0);
  const sizes = [];
  for (let n = 0; n < 8; n++) { g.state.coreCooldown = 0; g.state.shots.length = 0; g.step(); sizes.push(g.state.shots.length); }
  assert.deepEqual(sizes, [1, 1, 1, 3, 1, 1, 1, 3]);
});
test('acyl marks enemies near it, and they take 20% more damage', () => {
  const g = hush(quiet(attach(core(), '0,0,1', 'acyl'))), close = target(g, 0, 90), far = target(g, 0, 300);
  g.step();
  g.hurt(close, 10); g.hurt(far, 10);
  near(1000 - close.hp, 12, 1e-9, 'marked'); near(1000 - far.hp, 10, 1e-9, 'unmarked');
});
test('carboxyl leaves an acid pool that hurts over time', () => {
  const g = hush(quiet(attach(core(), '0,0,1', 'carboxyl'))), e = target(g, 0, 120);
  run(g, 2.9);
  assert.equal(g.state.pools.length, 1);
  near(1000 - e.hp, 1.2 * 2.9 * DATA.VARIETY, 0.1, 'acid');
});
test('peroxy explodes when its O–O bond breaks, and not when another bond does', () => {
  const at = (a, b) => {
    const g = hush(quiet(attach(core(), '0,0,1', 'peroxy'))), e = target(g, 0, 110);
    const [o1, o2] = lastPiece(g.state.mol).atomKeys, pick = { host: [CORE, o1], own: [o1, o2] }[a];
    g.state.mol.bonds.get(L.bondKey(...pick)).hp = 0.01;
    g.step();
    g.strike(o2);
    return 1000 - e.hp;
  };
  assert.ok(at('own') >= 8); assert.equal(at('host'), 0);
});
test('amide makes bonds heal 60% faster', () => {
  const healed = (fragment) => {
    const g = hush(quiet(attach(core(), '0,0,1', fragment))), bond = [...g.state.mol.bonds.values()][0];
    bond.hp = 0.1; g.state.sinceHit = 10; run(g, 1);
    return bond.hp - 0.1;
  };
  near(healed('amide') / healed('acyl'), 1.6, 0.01, 'ratio');
});
test('trifluoromethyl takes a quarter of the damage and pushes enemies away', () => {
  const g = hush(quiet(attach(core(), '0,0,1', 'cf3'))), e = target(g, 0, 85);
  const bond = [...g.state.mol.bonds.values()][0];
  g.state.time = 0; g.strike('0,0,1');
  near(bond.maxHp - bond.hp, 0.25, 0.01, 'armor');
  run(g, 0.5);
  assert.ok(e.y > 95, `pushed to ${e.y}`);
});
test('nitro shots burn for 3 more damage over 3 s', () => {
  const g = hush(quiet(attach(core(), '0,0,1', 'nitro'))), e = target(g, 0, 200);
  while (e.hp === 1000) g.step();
  const risky = DATA.VARIETY * L.risk(g.state.mol, '0,0,1');
  near(1000 - e.hp, 2 * risky, 0.1, 'impact');
  for (const w of g.state.mol.pieces.values()) w.cooldown = 1e9;
  run(g, 3.2);
  near(1000 - e.hp, 5 * risky, 0.1, 'with burn');
});
test('catechol roots two enemies for 1.5 s', () => {
  const g = hush(quiet(attach(core(), '0,0,1', 'catechol')));
  g.state.ringCooldowns.set([...g.state.mol.rings.keys()][0], 1e9);
  const all = [120, 135, 150].map((x) => { const e = target(g, x, 60 + (x - 120) * 3); e.speed = 50; return e; });
  g.step();
  assert.equal(all.filter((e) => e.rooted > 0).length, 2);
  const rooted = all.find((e) => e.rooted > 0), x = rooted.x;
  run(g, 1);
  near(rooted.x, x, 0.5, 'held in place');
});
test('satellites skip build mode, orbit, hurt, and are offered only once', () => {
  const g = hush(quiet(core())); target(g, 130, 0); 
  g.state.mode = 'chest'; g.state.offers = ['buckyball', 'methyl', 'amino'];
  assert.ok(g.take(0));
  assert.equal(g.state.mode, 'fight');
  assert.equal(g.state.satellites.length, 1);
  const before = g.state.enemies[0].hp;
  g.state.enemies[0].push = null;
  for (let n = 0; n < 200; n++) { g.step(); Object.assign(g.state.enemies[0], { x: 130, y: 0, push: null }); }
  assert.ok(g.state.enemies[0].hp <= before - 4);
  near(Math.hypot(g.state.satellites[0].x - g.state.core.x, g.state.satellites[0].y - g.state.core.y), 130, 1e-6, 'orbit');
  const seen = new Set();
  for (let n = 0; n < 400; n++) { g.state.mode = 'fight'; g.openChest('crystal'); g.state.offers.forEach((f) => seen.add(f)); }
  assert.ok(!seen.has('buckyball') && seen.has('ferrocene'));
});

// --- synergies in the fight ---
test('conjugation strengthens a fragment on a ring by 30%', () => {
  const site = outsideOf(1);
  const mol = attach(benzene(), site, 'hydroxyl');
  near(quiet().loadout(mol).weapons[0].total / 1.5, 1.9 / 1.5 * 1.3 * DATA.VARIETY, 0.01, 'hydroxyl on a ring');
});
test('push–pull fires a beam through the donor and acceptor', () => {
  const near1 = attach(attach(benzene(), outsideOf(1), 'hydroxyl'), outsideOf(4), 'nitro');
  const g = hush(quiet(near1));
  for (const p of g.state.mol.pieces.values()) p.cooldown = 1e9;
  for (const id of g.state.mol.rings.keys()) g.state.ringCooldowns.set(id, 1e9);
  const [ax, ay] = L.posOf(outsideOf(1)), [bx, by] = L.posOf(outsideOf(4)), d = Math.hypot(bx - ax, by - ay);
  const e = target(g, bx + (bx - ax) / d * 100, by + (by - ay) / d * 100), aside = target(g, bx - (by - ay) / d * 200, by + (bx - ax) / d * 200);
  g.step();
  near(1000 - e.hp, 10 * 1.3 * DATA.VARIETY ** 2, 1e-6, 'opposite doubles it'); assert.equal(aside.hp, 1000);
});
test('zwitterion absorbs one hit every 12 s', () => {
  const g = quiet(chainOf('amino', 'methyl', 'carboxyl')), total = () => [...g.state.mol.bonds.values()].reduce((s, b) => s + b.hp, 0), full = total();
  assert.deepEqual(g.state.shield, { ready: true });
  g.strike(zigzag[0]); assert.equal(total(), full); assert.equal(g.state.shield.ready, false);
  g.strike(zigzag[0]); assert.ok(total() < full);
  run(g, 12.1); assert.equal(g.state.shield.ready, true);
});
test('a long chain whips enemies nearby', () => {
  const g = hush(quiet(chainOf('methyl', 'methyl', 'methyl', 'methyl'))), [x, y] = L.posOf(zigzag[3]), e = target(g, x + 60, y);
  g.step();
  assert.equal(g.state.mol.atoms.size, 5);
  near(1000 - e.hp, 2.5 * DATA.VARIETY, 1e-6, 'whip');
});

// --- chests ---
test('rarity odds match the tables within 2 points', () => {
  const g = newGame(3);
  for (const [kind, odds] of Object.entries(DATA.CHEST_ODDS)) {
    const seen = {}; let total = 0;
    for (let n = 0; n < 4000; n++) { g.state.pity = 0; g.openChest(kind); const { rarity } = DATA.CATALOG[g.rollFragment(kind)]; seen[rarity] = (seen[rarity] || 0) + 1; total++; assert.equal(new Set(g.state.offers).size, 3); g.state.mode = 'fight'; }
    for (const [rarity, share] of Object.entries(odds)) near((seen[rarity] || 0) / total, share, 0.02, `${kind} ${rarity}`);
  }
});
test('after four chests without a Rare, the next has one', () => {
  const g = newGame(4), good = (f) => !['Common', 'Uncommon'].includes(DATA.CATALOG[f].rarity);
  let dry = 0;
  for (let n = 0; n < 2000; n++) {
    g.openChest('beaker');
    const lucky = g.state.offers.some(good);
    if (dry === 4) assert.ok(lucky, 'pity');
    dry = lucky ? 0 : dry + 1;
    g.state.mode = 'fight';
  }
});

// --- elites, bosses, conditions ---
const calm = (seed = 1) => { const g = newGame(seed); g.state.freeChestDue = false; return g; };
const until = (g, done, seconds) => { for (let n = 0; n < seconds * 60 && !done(); n++) { g.state.core.shells = 5; g.state.safe = 1; if (g.state.mode !== 'fight') return; g.step(); } };
test('elites arrive on schedule, ten times tougher, and drop a flask chest', () => {
  const g = calm(); g.state.time = 49.9; g.state.spawning = false;
  run(g, 0.3);
  const e = g.state.enemies.find((x) => x.elite);
  assert.ok(e); near(e.radius, DATA.ENEMY_RADIUS * 2, 1e-9, 'size');
  near(e.maxHp / (DATA.ENEMIES[e.type].health * (1 + g.state.time / DATA.ENEMY_HEALTH_GROWTH)), 10, 0.1, 'health');
  g.hurt(e, 1e9);
  assert.equal(g.state.chests.at(-1).kind, 'flask');
});
test('chlorine comes at 2:30, stops normal spawning, then offers a condition and a crystal chest', () => {
  const g = calm(); g.state.time = 149; g.state.spawning = true;
  until(g, () => g.state.boss, 5);
  assert.equal(g.state.boss.type, 'chlorine');
  g.state.enemies = [g.state.boss];
  until(g, () => false, 6.5);
  assert.ok(g.state.enemies.length <= 1 + 2 * DATA.BOSS_SPAWN.count, `${g.state.enemies.length} alive`);
  g.state.mode = 'fight'; g.hurt(g.state.boss, 1e9); g.step();
  assert.equal(g.state.boss, null);
  assert.equal(g.state.mode, 'condition');
  assert.equal(new Set(g.state.conditionOffers).size, 3);
  assert.equal(g.state.rerolls, DATA.REROLLS + 1);
  assert.ok(g.chooseCondition(0));
  assert.equal(g.state.conditions.length, 1);
  assert.equal(g.state.mode, 'fight');
  assert.ok(g.state.chests.some((c) => c.kind === 'crystal'));
});
test('ozone splits into three elites at half health, and killing it wins', () => {
  const g = calm(); g.state.time = 299.9;
  until(g, () => g.state.boss, 5);
  const boss = g.state.boss;
  assert.equal(boss.type, 'ozone');
  g.hurt(boss, boss.maxHp * 0.6); g.step();
  assert.equal(g.state.enemies.filter((e) => e.elite && e.type === 'oxygen').length, 3);
  assert.equal(g.state.mode, 'fight');
  g.hurt(boss, 1e9);
  g.step();
  assert.equal(g.state.mode, 'end'); assert.equal(g.state.won, true);
  assert.equal(g.state.enemies.length, 0, 'the rest pop too');
});
test('ozone hurts C=C bonds three times as much', () => {
  const g = quiet(attach(core(), '0,0,1', 'vinyl')), [near1, far] = lastPiece(g.state.mol).atomKeys, bonds = g.state.mol.bonds;
  bonds.get(L.bondKey(CORE, near1)).hp = 100; // so the double bond is the weakest
  const hp = bonds.get(L.bondKey(near1, far)).hp;
  g.strike(far, { type: 'ozone', power: 1 });
  near(hp - bonds.get(L.bondKey(near1, far)).hp, 3, 0.01, 'damage');
});
test('losing says so, and the best molecule is remembered', () => {
  const g = quiet(benzene());
  g.state.core.shells = 1; g.strike(CORE);
  assert.equal(g.state.mode, 'end'); assert.equal(g.state.won, false);
  assert.equal(L.formula(g.state.best.mol), 'C₆H₆');
});
test('each reaction condition does what it says', () => {
  const withCondition = (id, mol = benzene()) => { const g = quiet(mol); g.addCondition(id); return g; };
  const plain = quiet(benzene());
  near(withCondition('reflux').dps() / plain.dps(), 1.25, 1e-6, 'reflux');
  near([...withCondition('inert').state.mol.bonds.values()][0].maxHp, 5.18 * 1.4, 1e-6, 'inert');
  const amino = (g) => g.loadout(g.state.mol).weapons[0].total;
  near(amino(withCondition('polar', chainOf('amino'))) / amino(quiet(chainOf('amino'))), 1.4, 1e-6, 'polar');
  assert.ok(withCondition('uv').dps() > plain.dps());
  const more = withCondition('excess'); more.openChest('beaker'); assert.equal(more.state.offers.length, 4);
  const quick = withCondition('viscosity'); quick.input.x = 1; run(quick, 1); near(quick.state.core.x, 148 * 1.15, 0.01, 'speed');
});
test('inert atmosphere covers bonds made later, and undoing them', () => {
  const g = quiet(core()); g.addCondition('inert');
  g.state.mode = 'chest'; g.state.offers = ['methyl']; g.take(0); finishBuild(g);
  near([...g.state.mol.bonds.values()][0].maxHp, 3.47 * 1.4, 1e-6, 'new bond');
});

// --- notebook ---
test('every notebook molecule is recognised, and only as itself', () => {
  for (const [id, entry] of Object.entries(DATA.NOTEBOOK)) assert.equal(L.identify(L.fromShape(entry)), id);
  assert.equal(L.identify(core()), null);
  assert.equal(L.identify(attach(attach(benzene(), outsideOf(1), 'amino'), outsideOf(3), 'nitro')), null, 'meta');
  assert.equal(L.identify(attach(attach(benzene(), outsideOf(1), 'amino'), outsideOf(4), 'nitro')), 'paraNitroaniline');
  assert.equal(L.identify(chainOf('methyl')), 'ethane');
});
test('forming a notebook molecule is remembered when the build ends', () => {
  const g = quiet(core());
  g.state.mode = 'chest'; g.state.offers = ['methyl']; g.take(0); finishBuild(g);
  assert.deepEqual(g.state.formed, ['ethane']);
});

// --- review findings ---
test('a fragment that breaks in two steps works again once both parts are back', () => {
  const g = quiet(attach(core(), '0,0,1', 'isopropyl')), [middle, end] = lastPiece(g.state.mol).atomKeys, before = g.dps();
  const snapBond = (a, b, hit) => { g.state.safe = 0; g.state.mol.bonds.get(L.bondKey(a, b)).hp = 0.01; g.strike(hit); };
  snapBond(middle, end, end);
  run(g, 0.7);
  snapBond(CORE, middle, middle);
  run(g, DATA.SALVAGE.wait + 3);
  assert.equal(L.formula(g.state.mol), 'C₄H₁₀');
  near(g.dps(), before, 1e-9, 'dps');
});
test('ferrocene really adds a volley: the DPS estimate holds', () => {
  for (const mol of [chainOf('amino'), chainOf('nitro'), attach(core(), '0,0,1', 'phenyl')]) {
    const g = quiet(mol), e = g.spawn('carbon', 0, 72);
    g.state.satellites.push({ kind: 'ferrocene', angle: 0, x: 0, y: 0, cooldown: 5 });
    e.hp = 1e7; e.speed = 0;
    for (let n = 0; n < 60 * 60; n++) { g.step(); Object.assign(e, { x: 0, y: 72, push: null }); g.state.safe = 1; }
    near(g.dps() / ((1e7 - e.hp) / 60), 1, 0.12, L.formula(mol));
  }
});
test('ozone waits until chlorine is dead', () => {
  const g = calm(); g.state.time = 149.9;
  until(g, () => g.state.boss, 2);
  g.state.boss.hp = g.state.boss.maxHp = 1e9;
  g.state.time = 299.9;
  g.state.electrons = 0; until(g, () => g.state.time > 303, 5);
  assert.equal(g.state.boss.type, 'chlorine');
  assert.equal(g.state.enemies.filter((e) => e.boss).length, 1);
  g.hurt(g.state.boss, 1e12); g.step();
  assert.equal(g.state.mode, 'condition');
  g.chooseCondition(0); g.state.chests.length = 0; g.state.pellets.length = 0; g.step();
  assert.equal(g.state.boss.type, 'ozone');
});
test('ozone goes for a C=C bond on the path, but not C=O', () => {
  const lost = (fragment) => {
    const g = quiet(attach(core(), '0,0,1', fragment)), [a, b] = lastPiece(g.state.mol).atomKeys, bond = g.state.mol.bonds.get(L.bondKey(a, b));
    g.strike(b, { type: 'ozone', power: 1 });
    return bond.maxHp - bond.hp;
  };
  near(lost('vinyl'), 3, 0.01, 'C=C'); assert.equal(lost('acyl'), 0);
});
test('every vinyl adds something, and the estimate counts marks', () => {
  const mols = [core()]; for (let n = 0; n < 4; n++) mols.push(attach(mols.at(-1), L.slots(mols.at(-1)).find((s) => L.fits(mols.at(-1), s.key, 'vinyl')).key, 'vinyl'));
  const all = mols.map((mol) => quiet(mol).dps());
  for (let n = 1; n < all.length; n++) assert.ok(all[n] > all[n - 1] + 0.1, all.join());
  near(quiet(attach(core(), '0,0,1', 'acyl')).dps() / quiet(core()).dps(), 1.2 * DATA.VARIETY, 1e-9, 'acyl');
});
test('pieces never wait for each other forever', () => {
  const g = quiet(chainOf('methyl')), piece = (host) => ({ atoms: [{ el: 'C', i: 5, j: 5, s: 0, pieceId: 9 }], bonds: [], rings: [], pieces: [], outer: 0, host });
  const token = (salvage) => ({ salvage, x: 0, y: 0, ax: 0, ay: 0, age: 0, wait: DATA.SALVAGE.wait });
  const a = piece('6,6,0'), b = piece('5,5,0'); b.atoms = [{ el: 'C', i: 6, j: 6, s: 0, pieceId: 8 }];
  g.state.tokens.push(token(a), token(b));
  run(g, DATA.SALVAGE.wait + DATA.SALVAGE.giveUp + 1);
  assert.equal(g.state.tokens.length, 0);
});

// --- pacing ---
test('chests start cheap and get dearer after the fifth', () => {
  const g = newGame(), { first, step, late, lateFrom } = DATA.CHEST_COST;
  assert.deepEqual([1, 2, 5].map(g.chestCost), [first, first + step, first + 4 * step]);
  assert.equal(g.chestCost(lateFrom + 2), first + step * (lateFrom + 1) + 2 * late);
});
test('bosses speed up, so running away never lasts', () => {
  const g = calm(), boss = g.spawn('ozone', 5000, 0), moved = () => { const x = boss.x; boss.phase = 'chase'; boss.phaseLeft = 9; g.state.view.short = 1e5; g.state.spawning = false; g.step(); return x - boss.x; };
  const slow = moved(); boss.age = DATA.BOSS_HURRY;
  near(moved() / slow, 2, 0.02, 'speed ratio');
});

// --- large molecules ---
test('cuttable finds exactly the bonds that hold something on', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const rnd = seeded(seed), pick = (list) => list[Math.floor(rnd() * list.length)];
    let mol = core();
    for (let n = 0; n < 40 && mol.atoms.size < DATA.MAX_ATOMS; n++) {
      const slots = L.slots(mol);
      if (!slots.length) break;
      const poses = L.orientations(mol, pick(slots).key, pick(['phenyl', 'methyl', 'vinyl', 'isopropyl', 'amino']));
      if (poses.length) mol = L.place(mol, pick(poses));
    }
    const slow = [...mol.bonds.keys()].filter((key) => L.beyond(mol, key).length);
    assert.deepEqual([...L.cuttable(mol)].sort(), slow.sort(), `seed ${seed}`);
  }
});
test('the view keeps room around a large molecule without shrinking it to dots', () => {
  const { moleculeShare, margin } = DATA.FIGHT_VIEW;
  const g = quiet(fullMolecule()), xs = [...g.state.mol.atoms.keys()].map(L.posOf), wide = (n) => Math.max(...xs.map((p) => p[n])) - Math.min(...xs.map((p) => p[n]));
  const size = Math.max(wide(0), wide(1)) + 2 * DATA.PLAYER.atomRadius;
  assert.ok(size / moleculeShare > size + 2 * margin, 'large enough to matter');
  near(g.state.view.short, size + 2 * margin, 0.01, 'short side');
});

// --- attacks tell the view and the sound what happened ---
const effectsOf = (g, kind) => g.state.effects.filter((e) => e.kind === kind);
const still = (g, type, x, y) => { const e = g.spawn(type, x, y); e.speed = 0; e.hp = e.maxHp = 1e4; return e; };
test('each attack shows which atom fired, and toward what', () => {
  const g = quiet(attach(core(), '0,0,1', 'hydroxyl')), heard = [];
  g.onEvent = (kind, detail) => kind === 'fire' && heard.push(detail);
  const [x, y] = L.posOf('0,0,1'); still(g, 'carbon', x + 40, y);
  g.step();
  const zap = effectsOf(g, 'fire').find((e) => e.style === 'zap'), shot = effectsOf(g, 'fire').find((e) => e.style === 'core');
  assert.equal(zap.key, '0,0,1'); near(zap.ux, 1, 1e-9, 'direction');
  assert.equal(shot.key, CORE);
  assert.deepEqual(heard.sort(), ['core', 'zap']);
});
test('a hit reports its style, direction and damage; quick hits share one number', () => {
  const g = quiet(), e = still(g, 'carbon', 100, 0);
  g.hurt(e, 2, { style: 'core', x: 0, y: 0 }); g.hurt(e, 3, { style: 'core', x: 0, y: 0 });
  const [hit] = effectsOf(g, 'hit'), numbers = effectsOf(g, 'number');
  assert.equal(hit.style, 'core'); near(hit.ux, 1, 1e-9, 'direction');
  assert.equal(numbers.length, 1); assert.equal(numbers[0].amount, 5);
  near(e.hitX, 1, 1e-9, 'recoil');
});
test('damage over time shows no numbers, and a crowd cannot flood the screen with effects', () => {
  const g = quiet(), one = still(g, 'carbon', 100, 0);
  g.hurt(one, 1, { quiet: true });
  assert.equal(effectsOf(g, 'number').length + effectsOf(g, 'hit').length, 0);
  for (let n = 0; n < 100; n++) g.hurt(still(g, 'carbon', 100 + n, 50), 1, { style: 'wave', x: 0, y: 0 });
  assert.equal(effectsOf(g, 'number').length, DATA.VIEW.number.most);
  assert.equal(effectsOf(g, 'hit').length, DATA.VIEW.hit.most);
});
test('a struck atom shows where the blow came from', () => {
  const g = quiet(attach(core(), '0,0,1', 'methyl')), e = still(g, 'carbon', 0, 300);
  g.strike('0,0,1', e);
  const [hit] = effectsOf(g, 'hit');
  assert.equal(hit.style, 'hostile'); assert.ok(hit.onMolecule && hit.uy < 0);
});

// --- azide, the giga shot ---
const sniper = () => { const g = quiet(attach(core(), '0,0,1', 'azide')); g.state.coreCooldown = 1e9; return g; };
test('azide locks on, charges, then pierces everything in line', () => {
  const g = sniper(), { damage, chargeTime } = DATA.EFFECTS.azide, [x, y] = L.posOf('0,0,1'), heard = [];
  g.onEvent = (kind, detail) => (kind === 'aim' || detail === 'giga') && heard.push(kind);
  const near1 = still(g, 'carbon', x + 200, y), far = still(g, 'carbon', x + 400, y), aside = still(g, 'carbon', x + 200, y + 120);
  far.hp = far.maxHp = 5e4; // the toughest is the target
  g.step();
  assert.equal(g.state.aims.length, 1); assert.equal(g.state.aims[0].target, far); assert.equal(near1.hp, 1e4);
  run(g, chargeTime + 0.05);
  const hit = near1.maxHp - near1.hp;
  assert.ok(hit >= damage && hit <= 2 * damage, `${hit}`); // an N–N or C–N bond adds risk
  near(far.maxHp - far.hp, hit, 1e-6, 'same damage'); assert.equal(aside.hp, 1e4);
  assert.deepEqual(heard, ['aim', 'fire']);
  assert.equal(g.state.aims.length, 0);
});
test('losing the azide while it charges cancels the shot', () => {
  const g = sniper(), e = still(g, 'carbon', 300, 0);
  g.step(); g.adopt(core()); run(g, 2);
  assert.equal(e.hp, 1e4); assert.equal(g.state.aims.length, 0);
});
test('azide keeps aiming when its target dies, and DPS counts it', () => {
  const g = sniper(), a = still(g, 'carbon', 300, 0), b = still(g, 'carbon', 0, 300); a.hp = a.maxHp = 5e4;
  g.step(); a.dead = true; run(g, DATA.EFFECTS.azide.chargeTime + 0.05);
  assert.ok(b.hp < 1e4);
  assert.ok(g.dps() > DATA.EFFECTS.azide.damage / DATA.EFFECTS.azide.every);
});

// --- hydrogen, the core hunter ---
test('hydrogen slips through the molecule and takes a shell from the core', () => {
  const g = quiet(attach(attach(core(), '0,0,1', 'phenyl'), '0,-1,1', 'methyl')); g.state.coreCooldown = 1e9; for (const id of g.state.mol.rings.keys()) g.state.ringCooldowns.set(id, 1e9);
  const e = g.spawn('hydrogen', 0, 200), bonds = [...g.state.mol.bonds.values()].map((b) => b.hp);
  for (let n = 0; n < 600 && !e.dead; n++) g.step();
  assert.equal(g.state.core.shells, DATA.PLAYER.shells - 1);
  assert.ok(e.dead); assert.equal(g.state.pellets.length, 0); // it is used up and drops nothing
  assert.deepEqual([...g.state.mol.bonds.values()].map((b) => b.hp), bonds);
});
test('a few hydrogens at most are alive at once', () => {
  const g = calm(); g.state.time = 200; let most = 0;
  for (let n = 0; n < 60 * 40; n++) { g.state.core.shells = 5; g.state.safe = 1; g.state.coreCooldown = 1; if (g.state.mode !== 'fight') break; g.step(); most = Math.max(most, g.state.enemies.filter((e) => e.type === 'hydrogen').length); }
  assert.ok(most >= 1 && most <= DATA.ENEMIES.hydrogen.most, `${most}`);
});

// --- powerups ---
const give = (g, kind) => { g.dropPower(kind, g.state.core.x, g.state.core.y); g.step(); };
test('powerups drop from kills now and then, wait, and disappear', () => {
  const g = quiet(); let drops = 0;
  for (let n = 0; n < 3000; n++) { g.state.powerWait = 0; g.hurt(g.spawn('carbon', 900, 0), 99); drops += g.state.powers.length; g.state.powers.length = 0; }
  near(drops / 3000, DATA.POWER_DROPS.chance, 0.01, 'chance');
  g.dropPower('magnet', 900, 0); run(g, DATA.POWER_DROPS.lasts - 0.1); assert.equal(g.state.powers.length, 1);
  run(g, 0.3); assert.equal(g.state.powers.length, 0);
});
test('magnet pulls in every electron', () => {
  const g = quiet(); for (let n = 0; n < 5; n++) g.state.pellets.push({ x: 700, y: n * 40, value: 1 });
  give(g, 'magnet'); run(g, 2);
  assert.equal(g.state.pellets.length, 0); assert.equal(g.state.electrons, 5);
});
test('flash kills everything small on screen and wounds the big ones', () => {
  const g = quiet(), small = still(g, 'carbon', 150, 0), far = still(g, 'carbon', 650, 0), elite = g.spawn('oxygen', -200, 0, true); elite.hp = elite.maxHp = 500;
  give(g, 'flash');
  assert.ok(small.dead); assert.ok(!far.dead); near(elite.hp, 500 * (1 - DATA.POWERS.flash.bigShare), 2, 'elite');
});
test('catalyst doubles the rate of fire for a while', () => {
  const g = quiet(), before = g.dps();
  give(g, 'catalyst'); near(g.dps(), before * DATA.POWERS.catalyst.rate, 1e-6, 'boosted');
  run(g, DATA.POWERS.catalyst.seconds + 0.1); near(g.dps(), before, 1e-6, 'back to normal');
});
test('freeze stops enemies, and repair mends bonds and returns a shell', () => {
  const g = quiet(attach(core(), '0,0,1', 'methyl')), e = g.spawn('carbon', 250, 0); e.hp = 1e4;
  give(g, 'freeze'); const x = e.x; run(g, 1); assert.equal(e.x, x);
  const [bond] = g.state.mol.bonds.values(); bond.hp = 0.1; g.state.core.shells = 2;
  give(g, 'repair'); assert.equal([...g.state.mol.bonds.values()][0].hp, bond.maxHp); assert.equal(g.state.core.shells, 3);
});

test('every setting the page asks for exists', () => {
  const read = (file) => require('node:fs').readFileSync(`${__dirname}/${file}`, 'utf8'), page = read('index.html');
  for (const [all, name] of page.matchAll(/\bUI\.(\w+)/g)) assert.ok(name in DATA.UI, all);
  for (const file of ['index.html', 'view.js', 'game.js', 'build.js', 'lattice.js']) for (const [all, name] of read(file).matchAll(/\bDATA\.([A-Z_]+)\b/g)) assert.ok(name in DATA, `${file}: ${all}`);
  for (const file of ['view.js', 'game.js']) for (const [all, name] of read(file).matchAll(/\bV\.(\w+)/g)) assert.ok(name in DATA.VIEW, `${file}: ${all}`);
});

// --- strength that grows, but not without end ---
const sheet = (count) => { // rings fused into one patch around the core
  let mol = core(), rings = 0;
  const middles = [];
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) middles.push([q, r]);
  middles.sort((a, b) => a[0] ** 2 + a[1] ** 2 + a[0] * a[1] - (b[0] ** 2 + b[1] ** 2 + b[0] * b[1]));
  for (const [q, r] of middles) {
    if (rings === count) break;
    let next = mol; const open = new Set(L.hexagon(q, r).map(String).filter((key) => !mol.atoms.has(key)));
    while (open.size) {
      const key = [...open].find((site) => L.fits(next, site, 'methyl')), way = key && L.orientations(next, key, 'methyl')[0];
      if (!way) break;
      next = L.place(next, way); open.delete(key);
    }
    if (!open.size) { mol = next; rings++; }
  }
  return mol;
};
test('fused rings multiply up to a point, then each adds a fixed amount', () => {
  const { damage, fusedDamage, fusedFull, fusedMore } = DATA.SHOCKWAVE, power = L.ringPower(sheet(12)), { size } = power[0];
  assert.ok(size > fusedFull + 2, `${size} rings`);
  near(power[0].damage, damage * fusedDamage ** (fusedFull - 1) * (1 + fusedMore * (size - fusedFull)), 1e-6, 'damage');
  assert.ok(quiet(sheet(19)).dps() < 1e5);
});
test('a fused group pulses together, even when only one ring has an enemy in reach', () => {
  const g = quiet(sheet(9)), size = g.state.mol.rings.size, reach = Math.max(...L.ringPower(g.state.mol).map((r) => r.x + r.range));
  g.state.coreCooldown = 1e9;
  still(g, 'carbon', reach - 3, 0); g.step();
  const waves = g.state.effects.filter((e) => e.kind === 'wave');
  assert.equal(waves.length, L.ringPower(g.state.mol)[0].size); assert.ok(size > 2);
});
test('new enemies and bosses get tougher with your power, but slower than you do', () => {
  const weak = quiet(), strong = quiet(sheet(7)), { from, share, bossShare } = DATA.RUBBER_BAND;
  const ratio = (type) => strong.spawn(type, 900, 0).maxHp / weak.spawn(type, 900, 0).maxHp, more = strong.dps() / from;
  assert.ok(weak.dps() < from);
  near(ratio('carbon'), more ** share, 1e-6, 'carbon'); near(ratio('chlorine'), Math.max(more ** bossShare, DATA.BOSSES.chlorine.seconds * strong.dps() / DATA.BOSSES.chlorine.health), 1e-6, 'chlorine');
  assert.ok(share < 1 && bossShare < 1);
  const before = strong.spawn('carbon', 900, 0).maxHp; strong.dropPower('catalyst', 0, 0); strong.step();
  assert.ok(strong.state.boost > 0); near(strong.spawn('carbon', 900, 0).maxHp, before, before * 0.01, 'a powerup does not make them tougher');
});
test('strong builds meet more elites, which drop no chest; ordinary builds do not', () => {
  const crowd = (mol) => {
    const g = calm(5); g.adopt(mol); g.state.time = 200; const seen = new Set();
    for (let n = 0; n < 60 * 30 && g.state.mode === 'fight'; n++) {
      g.state.core.shells = 5; g.state.electrons = 0; g.state.safe = 1; g.state.enemies.forEach((e) => seen.add(e)); g.step();
    }
    return { g, all: [...seen].filter((e) => !e.boss), extra: [...seen].filter((e) => e.common) };
  };
  const strong = crowd(sheet(26)), plain = crowd(core());
  assert.equal(plain.extra.length, 0);
  assert.ok(strong.extra.length / strong.all.length > 0.1, `${strong.extra.length} of ${strong.all.length}`);
  assert.ok(strong.extra.every((e) => e.elite));
  const g = quiet(), e = g.spawn('carbon', 900, 0, true); e.common = true; g.hurt(e, 1e9);
  assert.equal(g.state.chests.length, 0); assert.equal(g.state.powers.length, 0); assert.equal(g.state.pellets.length, 1);
});
test('uneven frame times on a 60 Hz screen still move you the same distance every frame', () => {
  const g = quiet(); g.input.x = 1; const moves = new Set();
  for (let n = 0; n < 300; n++) { const { x } = g.state.core; g.advance([0.016, 0.017, 0.0181, 0.0155, 0.01667][n % 5]); moves.add((g.state.core.x - x).toFixed(6)); }
  assert.equal(moves.size, 1, [...moves].join(' '));
});

// --- antimatter ---
test('antimatter removes the atom it touches, uses itself up, and leaves the rest', () => {
  const g = quiet(attach(attach(core(), '0,0,1', 'phenyl'), '0,-1,1', 'methyl')), before = g.state.mol.atoms.size; g.state.coreCooldown = 1e9; for (const id of g.state.mol.rings.keys()) g.state.ringCooldowns.set(id, 1e9);
  const tip = [...g.state.mol.atoms.keys()].map((key) => [key, ...L.posOf(key)]).sort((a, b) => Math.hypot(b[1], b[2]) - Math.hypot(a[1], a[2]))[0], d = Math.hypot(tip[1], tip[2]);
  const e = g.spawn('antimatter', tip[1] * (1 + 60 / d), tip[2] * (1 + 60 / d));
  for (let n = 0; n < 300 && !e.dead; n++) g.step();
  assert.ok(e.dead); assert.equal(g.state.mol.atoms.size, before - 1); assert.ok(!g.state.mol.atoms.has(tip[0]));
  assert.equal(g.state.core.shells, DATA.PLAYER.shells); assert.equal(g.state.pellets.length, 0);
});
test('removing an atom in the middle keeps every other atom as salvage', () => {
  const mol = sheet(9), whole = mol.atoms.size;
  for (const key of mol.atoms.keys()) {
    if (key === '0,0,0') continue;
    const { mol: left, salvages } = L.annihilate(mol, key);
    assert.equal(left.atoms.size + salvages.reduce((n, s) => n + s.atoms.length, 0), whole - 1, key);
    assert.equal(mol.atoms.size, whole);
    for (const ring of left.rings.values()) assert.ok(ring.every((k) => left.atoms.has(k)));
  }
});
test('antimatter on the bare core costs one shell, and a dash avoids it', () => {
  const g = quiet(); g.state.coreCooldown = 1e9;
  g.state.dash.left = 1000; g.state.dash.x = g.state.dash.y = 0; const e = g.spawn('antimatter', 5, 0); g.step();
  assert.equal(g.state.core.shells, DATA.PLAYER.shells); assert.ok(!e.dead);
  g.state.dash.left = 0; g.step(); assert.equal(g.state.core.shells, DATA.PLAYER.shells - 1); assert.ok(e.dead);
});

// --- endless mode ---
const winRun = () => { const g = quiet(); g.state.time = 299.99; g.step(); g.step(); g.state.boss.split = true; g.hurt(g.state.boss, 1e12); g.hurt(g.state.boss, 1e12); g.step(); return g; };
test('after a win the run can go on, with bosses that keep coming', () => {
  const g = winRun(); assert.equal(g.state.mode, 'end'); assert.ok(g.state.won);
  assert.ok(g.endless()); assert.equal(g.state.mode, 'fight'); assert.ok(!g.endless());
  const seen = [];
  for (let n = 0; n < 60 * 60 * 14 && seen.length < 8; n++) {
    g.state.core.shells = 5; g.state.safe = 1; g.state.electrons = 0; g.state.chests.length = 0;
    if (g.state.mode === 'condition') g.chooseCondition(0);
    if (g.state.boss) { seen.push(g.state.boss.type); g.state.boss.split = true; g.hurt(g.state.boss, 1e15); }
    g.step(); assert.notEqual(g.state.mode, 'end');
  }
  assert.deepEqual(seen.slice(0, 4), ['chlorine', 'ozone', 'chlorine', 'ozone']); assert.equal(seen.length, 8); // also when no condition is left to offer
});
test('endless enemies get tougher every minute, and a lost run cannot continue', () => {
  const g = winRun(); g.endless(); const { from, time } = { from: g.state.endlessFrom, time: g.state.time }; assert.equal(from, time);
  const plain = quiet(); plain.state.time = g.state.time = from + 120;
  near(g.spawn('carbon', 900, 0).maxHp / plain.spawn('carbon', 900, 0).maxHp, DATA.ENDLESS.health ** 2, 1e-6, 'health');
  g.state.core.shells = 1; g.state.safe = 0; g.strike('0,0,0'); assert.equal(g.state.mode, 'end'); assert.ok(!g.endless());
  const lost = quiet(); lost.state.core.shells = 1; lost.strike('0,0,0'); assert.ok(!lost.endless());
});

// --- replay: the leaderboard server plays a run again from its inputs ---
const replayRun = require('./replay.js');
const inputs = (g) => JSON.parse(JSON.stringify(g.record()));
const recorded = (seed = 7) => { // plays with everything a player can press
  const b = createBuild(DATA, L), g = createGame(DATA, L, b, seed);
  for (let n = 0; n < 60 * 240 && g.state.mode !== 'end'; n++) {
    if (n % 40 === 0) { g.input.x = [0, 1, -1, 0.3][n / 40 % 4]; g.input.y = [1, 0, 0.7, -1][n / 40 % 4]; }
    if (n % 300 === 0) g.dash();
    g.step();
    if (g.state.mode === 'chest') { if (g.state.rerolls && n % 2) g.reroll(); if (g.state.chestIndex % 4 === 3) g.skip(); else g.take(0); }
    if (g.state.mode === 'build') {
      if (b.state.slots.length) { b.tapSlot(b.state.slots[0]); b.rotate(); b.attach(); b.undo(); b.tapSlot(b.state.slots.at(-1)); b.attach(); }
      if (b.state.fragment) { if (!b.state.pruning) b.togglePrune(); if (b.state.prunable[0]) b.tapBond(b.state.prunable[0]); if (b.state.slots.length) { b.tapSlot(b.state.slots[0]); b.attach(); } }
      assert.ok(g.resume());
    }
    if (g.state.mode === 'condition') g.chooseCondition(0);
  }
  return g;
};
test('a run plays out the same again from its seed and inputs', () => {
  const g = recorded(), again = replayRun(DATA, L, createBuild, createGame, inputs(g)).state;
  assert.equal(g.state.mode, 'end'); assert.ok(g.state.best.mol.atoms.size > 1);
  assert.deepEqual([again.mode, again.time, again.kills, again.core, L.formula(again.best.mol)], [g.state.mode, g.state.time, g.state.kills, g.state.core, L.formula(g.state.best.mol)]);
});
test('a changed game does not replay to the same end', () => {
  const g = createGame(DATA, L, createBuild(DATA, L), 7); 
  for (let n = 0; n < 60 * 240 && g.state.mode !== 'end'; n++) { if (n < 6000) g.state.core.shells = 9; g.step(); // edited in the browser
    if (g.state.mode === 'chest') g.skip(); }
  assert.equal(replayRun(DATA, L, createBuild, createGame, inputs(g)), null);
});
test('a replay refuses anything that is not a player input', () => {
  const run = inputs(recorded()), play = (log, steps = run.steps) => replayRun(DATA, L, createBuild, createGame, { seed: run.seed, steps, log });
  for (const entry of [[0, 'hurt', 0], [0, 'adopt', 0], [0, 'constructor', 0], [0, '__proto__', 0], [0, 'take', 'length'], [0, 'take', '__proto__'], [0, 'tapSlot', {}], [-5, 1, 0], [0.5, 1, 0], [0, 1e999, 0], [0, null, 0], null, 'dash', []]) assert.equal(play([entry, ...run.log]), null, JSON.stringify(entry));
  for (const steps of [0, -1, 1e12, NaN, '5', run.steps - 1, run.steps + 1]) assert.equal(play(run.log, steps), null);
  for (const junk of [null, 5, [], {}, { seed: 'x', steps: 5, log: [] }, { seed: 1, steps: 5, log: 'dash' }]) assert.equal(replayRun(DATA, L, createBuild, createGame, junk), null);
});
test('the simulation only uses maths that every browser rounds the same way', () => {
  for (const file of ['game.js', 'lattice.js', 'build.js']) assert.doesNotMatch(require('node:fs').readFileSync(`${__dirname}/${file}`, 'utf8'), /Math\.(?!abs|floor|ceil|round|min|max|sqrt|imul|sign|trunc|PI)\w+|\*\*|Date|Intl|\bMath\[/, file);
  const { sin, cos, atan2, hypot, log10, pow } = L.exact;
  for (let n = -400; n <= 400; n++) {
    const a = n * 0.173, b = 3 - n * 0.031;
    near(sin(a), Math.sin(a), 1e-12, 'sin'); near(cos(a), Math.cos(a), 1e-12, 'cos'); near(atan2(a, b), Math.atan2(a, b), 1e-12, 'atan2'); near(hypot(a, b), Math.hypot(a, b), 1e-9, 'hypot');
    const p = Math.abs(a) * 40 + 0.001; near(log10(p), Math.log10(p), 1e-12, 'log10'); near(pow(p, 0.83) / p ** 0.83, 1, 1e-12, 'pow');
  }
  for (const [y, x] of [[0, 0], [0, -1], [1, 0], [-1, 0], [0, 1]]) near(atan2(y, x), Math.atan2(y, x), 1e-12, 'axis');
  assert.equal(pow(3, 2), 9); assert.equal(pow(1.5, 0), 1); near(pow(1e6, 2.5), 1e15, 1e4, 'large'); assert.equal(log10(1), 0);
});

test('every closed ring of six carbons gives its boost, whatever it is built from', () => {
  let seed = 5, rings = 0; const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const all = Object.keys(DATA.FRAGMENTS), pool = [...all, ...all.map(() => 'methyl')];
  for (let run = 0; run < 250; run++) {
    let mol = core();
    for (let n = 0; n < 16; n++) {
      const name = pool[Math.floor(random() * pool.length)], poses = L.slots(mol).flatMap(({ key }) => L.orientations(mol, key, name));
      if (poses.length) mol = L.place(mol, poses[Math.floor(random() * poses.length)]);
    }
    for (const { i, j } of mol.atoms.values()) for (const [a, b] of [[i, j], [i, j-1], [i-1, j], [i-1, j+1]]) {
      const ring = hexKeys(a, b);
      if (!ring.every((k, n) => mol.atoms.get(k)?.el === 'C' && mol.bonds.has(L.bondKey(k, ring[(n + 1) % 6])))) continue;
      rings++; assert.ok(mol.rings.has(`${a},${b}`), `ring ${a},${b} in run ${run}`);
    }
    for (const key of mol.atoms.keys()) assert.ok(L.free(mol, key) >= 0, 'no atom has too many bonds');
    assert.equal(L.ringPower(mol).length, mol.rings.size);
  }
  assert.ok(rings > 500);
});

test('broken pieces and rings stay off longer the further endless mode goes', () => {
  const away = (minutes, mol, site) => { // seconds until it is whole again
    const g = quiet(mol), size = mol.atoms.size, rings = mol.rings.size; g.state.coreCooldown = 1e9;
    g.state.time = 400; if (minutes !== null) g.state.endlessFrom = 400 - minutes * 60;
    g.state.enemies.length = 0; g.strike(site);
    if (g.state.mol.atoms.size === size && g.state.mol.rings.size === rings) { g.state.safe = 0; g.strike(site); }
    for (let n = 0; n < 60 * 120; n++) { g.step(); if (g.state.mol.atoms.size === size && g.state.mol.rings.size === rings) return g.state.time - 400; }
    return Infinity;
  };
  const chain = () => { const mol = attach(core(), '0,0,1', 'hydroxyl'); for (const b of mol.bonds.values()) b.hp = 0.1; return mol; };
  const ring = () => { const mol = sheet(1); for (const b of mol.bonds.values()) b.hp = 0.1; return mol; };
  for (const [make, site] of [[chain, '0,0,1'], [ring, [...sheet(1).atoms.keys()].at(-1)]]) {
    const normal = away(null, make(), site), start = away(0, make(), site), later = away(4, make(), site), late = away(7, make(), site);
    assert.ok(normal < 5 && Math.abs(start - normal) < 0.3, `${normal} ${start}`);
    assert.ok(later > 2.5 * normal && late > 2 * later && late < 60, `${normal} ${later} ${late}`);
  }
});
test('buckyball circles just outside the molecule, whatever its shape, and hits harder as you grow', () => {
  const gap = (mol) => { // how far outside the outline it passes
    const g = quiet(mol); g.state.coreCooldown = 1e9; g.state.satellites.push({ kind: 'buckyball', angle: 0, x: 130, y: 0, cooldown: 0 });
    let least = Infinity, most = 0;
    for (let n = 0; n < 200; n++) { g.step(); const s = g.state.satellites[0], d = Math.min(...[...mol.atoms.keys()].map(L.posOf).map(([x, y]) => Math.hypot(g.state.core.x + x - s.x, g.state.core.y + y - s.y))); least = Math.min(least, d); most = Math.max(most, d); }
    return [least, most];
  };
  const line = chainOf(...zigzag.map(() => 'methyl'));
  for (const mol of [sheet(12), line]) assert.ok(gap(mol)[0] >= DATA.EFFECTS.buckyball.gap - 1, `${gap(mol)}`);
  assert.ok(gap(sheet(12))[1] < 2.5 * DATA.EFFECTS.buckyball.gap);
  const hit = (mol) => { const g = quiet(mol); g.state.coreCooldown = 1e9; g.state.satellites.push({ kind: 'buckyball', angle: 0, x: 0, y: 0, cooldown: 0 }); for (const id of mol.rings.keys()) g.state.ringCooldowns.set(id, 1e9);
    g.step(); const s = g.state.satellites[0], e = g.spawn('carbon', s.x, s.y); e.hp = e.maxHp = 1e12; g.step(); return 1e12 - e.hp; };
  near(hit(core()), DATA.EFFECTS.buckyball.damage, 0.01, 'small');
  near(hit(sheet(6)) / (DATA.EFFECTS.buckyball.share * quiet(sheet(6)).dps()), 1, 0.01, 'large');
});
test('a big molecule repairs more slowly than a small one', () => {
  const wait = (rings) => {
    const g = quiet(sheet(rings)); g.state.coreCooldown = 1e9; g.state.enemies.length = 0;
    for (const b of g.state.mol.bonds.values()) b.hp = 0.1;
    g.strike([...g.state.mol.atoms.keys()].at(-1));
    return [...g.state.repairs, ...g.state.tokens][0].wait;
  };
  assert.equal(wait(1), DATA.SALVAGE.wait);
  assert.ok(wait(22) > 1.5 * wait(1), `${wait(22)}`);
});
test('with too many breaks open at once, further breaks cost shells', () => {
  const g = quiet(sheet(12)), s = g.state, full = s.core.shells, { openBreaks } = DATA.DAMAGE;
  const breakOne = () => {
    const open = s.repairs.length + s.tokens.length;
    for (let n = 0; n < 5 && s.repairs.length + s.tokens.length === open; n++) {
      for (const b of s.mol.bonds.values()) b.hp = 0.1;
      s.safe = 0; g.strike([...s.mol.atoms.keys()].at(-1));
    }
  };
  for (let n = 0; n < openBreaks; n++) breakOne();
  assert.equal(s.core.shells, full);
  breakOne(); assert.equal(s.core.shells, full - 1); assert.ok(s.safe >= DATA.DAMAGE.exposedSafe - 1e-9);
  for (let n = 1; n < full; n++) breakOne();
  assert.equal(s.mode, 'end');
  const calm = quiet(sheet(12)); calm.state.repairs.length = 0; calm.state.tokens.length = 0;
  for (const b of calm.state.mol.bonds.values()) b.hp = 0.1;
  calm.strike([...calm.state.mol.atoms.keys()].at(-1)); assert.equal(calm.state.core.shells, full);
});
test('a dash damages each enemy it passes once and throws it aside, but not antimatter', () => {
  const g = quiet(), e = g.spawn('carbon', 60, 0), anti = g.spawn('antimatter', 80, 5); e.hp = e.maxHp = 1000; e.speed = anti.speed = 0;
  g.input.x = 1; g.state.coreCooldown = 1e9; g.dash(); run(g, 0.15);
  near(1000 - e.hp, Math.max(DATA.DASH.damage, DATA.DASH.share * g.dps()), 0.01, 'one hit'); assert.ok(e.push.left > 0 || Math.hypot(e.x - 60, e.y) > 5);
  assert.equal(anti.hp, anti.maxHp);
});
test('a dash goes further with a molecule that fills more of the view', () => {
  const g = quiet(sheet(22)); g.input.x = 1; g.dash(); g.input.x = 0; run(g, 0.5);
  near(g.state.core.x, DATA.DASH.distance * g.state.view.short / DATA.FIGHT_VIEW.short, 0.01, 'distance'); assert.ok(g.state.core.x > 200);
});
test('a lost run says what ended it', () => {
  const g = quiet(); g.state.core.shells = 1; g.strike('0,0,0', g.spawn('oxygen', 20, 0)); assert.equal(g.state.lostTo, 'oxygen');
});
const sealed = (rings = 1) => { const g = quiet(sheet(rings)); g.state.time = 149.99; run(g, 0.1); assert.ok(g.state.arena); g.state.core.shells = 1e6; return g; };
test('a boss seals you in a vial that nothing leaves until it dies', () => {
  const g = sealed(3), s = g.state, inside = (x, y, r) => Math.hypot(x - s.arena.x, y - s.arena.y) <= s.arena.radius - r + 1;
  for (let n = 0; n < 60 * 12 && s.arena; n++) {
    g.input.x = 1; if (n % 40 === 0) g.dash(); s.mode = 'fight'; s.boss.hp = s.boss.maxHp = 1e12; g.step();
    for (const a of s.mol.atoms.values()) { const [x, y] = L.posOf(L.siteKey(a.i, a.j, a.s)); assert.ok(inside(s.core.x + x, s.core.y + y, DATA.PLAYER.atomRadius), `atom out at ${n}`); }
    for (const e of s.enemies) assert.ok(inside(e.x, e.y, e.radius), `${e.type} out at ${n}`);
  }
  assert.ok(s.boss); s.boss.split = true; g.hurt(s.boss, 1e15); g.step(); assert.equal(s.arena, null); assert.equal(s.shots.filter((shot) => shot.hostile).length, 0);
});
test('the stir bar strikes what it sweeps, but not during a dash', () => {
  const g = sealed(), s = g.state; run(g, DATA.ARENA.barAfter + 0.2);
  const hits = (dashing) => { let n = 0; g.onEvent = (kind) => { if (kind === 'hit' || kind === 'break' || kind === 'shell') n++; };
    s.enemies = [s.boss]; s.boss.x = s.arena.x + s.arena.radius * 0.9; s.boss.rooted = 1e9; s.shots = []; s.safe = 0; s.arena.hit = 0; s.dash.left = dashing ? 1e-6 : 0; s.dash.x = s.dash.y = 0; s.dash.distance = 0;
    s.core.x = s.arena.x + Math.cos(s.arena.angle) * 100; s.core.y = s.arena.y + Math.sin(s.arena.angle) * 100; g.step(); return n; };
  assert.equal(hits(true), 0); assert.ok(hits(false) >= 1);
});
test('chlorine bounces off the glass and leaves shots behind; ozone fires dense patterns', () => {
  const g = sealed(), s = g.state, b = s.boss; let turned = 0, most = 0, aim = null;
  for (let n = 0; n < 60 * 15; n++) { s.mode = 'fight'; s.safe = 1; Object.assign(s.dash, { left: 999, x: 0, y: 0 }); s.core.x = s.arena.x + 280; b.hp = b.maxHp = 1e12; g.step(); if (b.phase === 'charge' && aim && (aim.x !== b.aim.x)) turned++; aim = b.phase === 'charge' ? { ...b.aim } : null; most = Math.max(most, s.shots.filter((q) => q.hostile).length); }
  assert.ok(turned >= 1, 'bounce'); assert.ok(most >= 20, `${most}`);
  const o = quiet(); o.state.time = 299.99; run(o, 0.1); most = 0; const seen = new Set();
  for (let n = 0; n < 60 * 20; n++) { o.state.mode = 'fight'; o.state.safe = 1; o.state.boss.hp = o.state.boss.maxHp = 1e12; o.step(); seen.add(o.state.boss.move); most = Math.max(most, o.state.shots.filter((q) => q.hostile).length); }
  assert.ok(most >= 50, `${most}`); assert.ok(seen.size >= 4, [...seen].join());
});
test('dashes come back faster inside the vial', () => {
  const g = sealed(); g.dash(); run(g, DATA.DASH.recharge / DATA.ARENA.dash + 0.05); g.state.mode = 'fight'; assert.equal(g.dash(), true);
});
test('a boss drops one Repair when it falls below half health', () => {
  const g = sealed(), s = g.state, count = () => s.powers.filter((p) => p.kind === 'repair').length; s.boss.hp = s.boss.maxHp = 1e6; g.input.x = 0; s.powers = [];
  g.hurt(s.boss, 4e5); g.step(); assert.equal(count(), 0); s.boss.x = s.arena.x + 300; g.hurt(s.boss, 2e5); g.step(); assert.equal(count(), 1); g.step(); assert.equal(count(), 1);
});
test('nothing but fusing and conditions makes a shockwave stronger', () => {
  const g = quiet(), plain = g.loadout(sheet(2)).rings.map((r) => r.damage), mol = sheet(2), site = L.slots(mol)[0].key;
  for (const name of ['amino', 'nitro', 'peroxy']) assert.deepEqual(g.loadout(attach(mol, site, name)).rings.map((r) => r.damage), plain, name);
  const behind = attach(attach(core(), '0,0,1', 'peroxy'), L.slots(attach(core(), '0,0,1', 'peroxy')).at(-1).key, 'phenyl');
  near(g.loadout(behind).rings[0].damage, DATA.SHOCKWAVE.damage, 1e-9, 'behind O–O');
});
test('each kind of piece strengthens every attack but shockwaves, and a second of a kind adds nothing', () => {
  const g = quiet(), v = (mol) => g.loadout(mol).variety, one = attach(core(), '0,0,1', 'amino'), add = (mol, name) => attach(mol, L.slots(mol).find((s) => L.fits(mol, s.key, name)).key, name);
  assert.equal(v(core()), 1); near(v(one), DATA.VARIETY, 1e-9, 'one'); near(v(add(one, 'amino')), DATA.VARIETY, 1e-9, 'same'); near(v(add(one, 'hydroxyl')), DATA.VARIETY ** 2, 1e-9, 'two');
});
test('a piece on a larger ring system hits harder', () => {
  const g = quiet(), hit = (rings) => { const mol = sheet(rings), s = L.slots(mol).find((q) => L.fits(mol, q.key, 'amino')); const set = g.loadout(attach(mol, s.key, 'amino')); return set.weapons[0].damage; };
  assert.ok(hit(4) > 3 * hit(1) && hit(9) > 1.3 * hit(4), `${hit(1)} ${hit(4)} ${hit(9)}`);
});
test('a boss lasts a while even against a huge molecule, which also gets room beside the stir bar', () => {
  const g = quiet(sheet(22)); g.state.time = 149.99; run(g, 0.1); const s = g.state;
  assert.ok(s.boss.maxHp >= DATA.BOSSES.chlorine.seconds * g.dps() * 0.999);
  s.core.shells = 1e6; run(g, DATA.ARENA.barAfter + 0.2); assert.ok(s.arena.radius - s.arena.reach >= s.view.size, `${s.arena.radius} ${s.arena.reach} ${s.view.size}`);
});
