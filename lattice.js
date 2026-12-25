// Structure rules: grid math, valence, poses, aromaticity, formulas, synergies.
// Pure functions of their arguments and the DATA passed in. No drawing.
// Browsers round sin, cos, atan2, hypot and powers differently in the last digit, and a replayed run would drift apart.
// These use only + - * / and sqrt, which are the same everywhere.
const exact = (() => {
  const { PI, LN2, LN10 } = Math, half = PI / 2;
  const series = (x, first, factor, terms) => { let sum = first, term = first; for (let n = 1; n <= terms; n++) sum += (term *= factor(n)); return sum; };
  const sin = (angle) => {
    let x = angle - Math.round(angle / (2 * PI)) * 2 * PI;
    if (x > half) x = PI - x; else if (x < -half) x = -PI - x;
    return series(x, x, (n) => -x * x / (2 * n * (2 * n + 1)), 11);
  };
  const cos = (angle) => sin(angle + half);
  const hypot = (x, y) => Math.sqrt(x * x + y * y);
  const atan = (slope) => { // slope from 0 to 1; halving the angle twice makes the series short
    let t = slope;
    for (let n = 0; n < 2; n++) t = t / (1 + Math.sqrt(1 + t * t));
    let sum = 0;
    for (let n = 12; n >= 0; n--) sum = 1 / (2 * n + 1) - t * t * sum;
    return 4 * t * sum;
  };
  const atan2 = (y, x) => {
    const a = Math.abs(x), b = Math.abs(y);
    if (a === 0 && b === 0) return 0;
    const up = b <= a ? atan(b / a) : half - atan(a / b), angle = x < 0 ? PI - up : up;
    return y < 0 ? -angle : angle;
  };
  const log = (value) => { // above 0
    let x = value, twos = 0;
    while (x > 1.5) { x /= 2; twos++; }
    while (x < 0.75) { x *= 2; twos--; }
    const t = (x - 1) / (x + 1);
    let sum = 0;
    for (let n = 13; n >= 0; n--) sum = 1 / (2 * n + 1) + t * t * sum;
    return 2 * t * sum + twos * LN2;
  };
  const exp = (x) => {
    const twos = Math.round(x / LN2), rest = x - twos * LN2;
    let out = series(1, 1, (n) => rest / n, 16);
    for (let n = 0; n < Math.abs(twos) && n < 1100; n++) out *= twos > 0 ? 2 : 0.5;
    return out;
  };
  const pow = (base, power) => { // base above 0
    if (!Number.isInteger(power) || Math.abs(power) > 64) return exp(power * log(base));
    let out = 1;
    for (let n = 0; n < Math.abs(power); n++) out *= base;
    return power < 0 ? 1 / out : out;
  };
  return { sin, cos, hypot, atan2, pow, log10: (x) => log(x) / LN10 };
})();

const createLattice = (DATA) => {
  const L = DATA.BOND_LENGTH;
  const AROMATIC = 1.5; // bond order marking an aromatic bond

  // --- grid ---
  const pos = (i, j, s) => [Math.sqrt(3)*L*i + Math.sqrt(3)/2*L*j, 1.5*L*j + L*s];

  const neighbors = (i, j, s) => s === 0
    ? [[i, j, 1], [i, j-1, 1], [i+1, j-1, 1]]
    : [[i, j, 0], [i, j+1, 0], [i-1, j+1, 0]];

  // The six sites of hexagon (i, j), in ring order
  const hexagon = (i, j) => [
    [i, j, 0], [i, j, 1], [i, j+1, 0],
    [i+1, j, 1], [i+1, j, 0], [i+1, j-1, 1]];

  const siteKey = (i, j, s) => `${i},${j},${s}`;
  const parse = (key) => key.split(',').map(Number);
  const posOf = (key) => pos(...parse(key));
  const neighborsOf = new Map(); // the grid never changes, so each site is worked out once
  const neighborKeys = (key) => {
    let found = neighborsOf.get(key);
    if (!found) neighborsOf.set(key, found = Object.freeze(neighbors(...parse(key)).map((n) => siteKey(...n))));
    return found;
  };
  const hexagonKeys = (i, j) => hexagon(i, j).map((n) => siteKey(...n));
  const bondKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  // Nearest site to a point
  const snap = (x, y) => {
    let best = null, bestDistance = Infinity;
    for (const s of [0, 1]) {
      const j = Math.round((y - L*s) / (1.5*L));
      const i = Math.round((x - Math.sqrt(3)/2*L*j) / (Math.sqrt(3)*L));
      const [px, py] = pos(i, j, s), distance = exact.hypot(px - x, py - y);
      if (distance < bestDistance) { bestDistance = distance; best = [i + 0, j + 0, s]; } // + 0 clears negative zero
    }
    return best;
  };

  // Squared distance from the core, rounded so equal distances compare equal
  const nearCore = (keys) => {
    let x = 0, y = 0;
    for (const key of keys) { const p = posOf(key); x += p[0]; y += p[1]; }
    return Math.round((x*x + y*y) / (keys.length * keys.length) * 1000);
  };
  const byNearCore = (keysOf) => (a, b) =>
    nearCore(keysOf(a)) - nearCore(keysOf(b)) || (String(a) < String(b) ? -1 : 1);

  // --- molecule ---
  const createMolecule = () => ({
    atoms: new Map([['0,0,0', { el: 'C', i: 0, j: 0, s: 0, pieceId: 0, aromatic: false }]]),
    bonds: new Map(),
    pieces: new Map([[0, { fragment: 'core', attachKey: '0,0,0', atomKeys: ['0,0,0'], bondKeys: [], cooldown: 0 }]]),
    rings: new Map(), // "i,j" -> the six site keys of an aromatic hexagon
    nextPieceId: 1,
  });

  const clone = (mol) => ({
    atoms: new Map([...mol.atoms].map(([k, a]) => [k, { ...a }])),
    bonds: new Map([...mol.bonds].map(([k, b]) => [k, { ...b }])),
    pieces: new Map([...mol.pieces].map(([k, p]) => [k, { ...p, atomKeys: [...p.atomKeys], bondKeys: [...p.bondKeys] }])),
    rings: new Map([...mol.rings].map(([k, r]) => [k, [...r]])),
    nextPieceId: mol.nextPieceId, toughness: mol.toughness,
  });

  const bondedKeys = (mol, key) => neighborKeys(key).filter((n) => mol.bonds.has(bondKey(key, n)));

  // Free bonds: a double bond uses two, and an aromatic atom one extra for the ring
  const free = (mol, key) => {
    const atom = mol.atoms.get(key);
    let used = atom.aromatic ? 1 : 0;
    for (const n of bondedKeys(mol, key)) used += mol.bonds.get(bondKey(key, n)).order === 2 ? 2 : 1;
    return DATA.CAPACITY[atom.el] - used;
  };

  const maxHealth = (elA, elB, order) => {
    if (order === AROMATIC) return DATA.BOND_ENERGY.aromatic / DATA.ENERGY_PER_HEALTH;
    const [a, b] = [elA, elB].map((el) => DATA.BONDS_LIKE[el] || el), sign = order === 2 ? '=' : '-';
    const energy = DATA.BOND_ENERGY[a + sign + b] ?? DATA.BOND_ENERGY[b + sign + a];
    return energy === undefined ? DATA.DEFAULT_BOND_HEALTH : energy / DATA.ENERGY_PER_HEALTH;
  };
  const setBond = (mol, a, b, order) => {
    const hp = maxHealth(mol.atoms.get(a).el, mol.atoms.get(b).el, order) * (mol.toughness || 1);
    const [first, second] = a < b ? [a, b] : [b, a];
    mol.bonds.set(bondKey(a, b), { a: first, b: second, order, hp, maxHp: hp });
  };

  // Every site still connected to the core, optionally pretending one bond is gone
  const reachable = (mol, withoutBond) => {
    const seen = new Set(['0,0,0']), stack = ['0,0,0'];
    while (stack.length) {
      const key = stack.pop();
      for (const n of bondedKeys(mol, key)) {
        if (!seen.has(n) && bondKey(key, n) !== withoutBond) { seen.add(n); stack.push(n); }
      }
    }
    return seen;
  };

  // Size of the largest one-to-one matching from `left` into their `options`
  const matchCount = (left, options) => {
    const owner = new Map();
    const assign = (item, tried) => {
      for (const option of options(item)) {
        if (tried.has(option)) continue;
        tried.add(option);
        if (!owner.has(option) || assign(owner.get(option), tried)) { owner.set(option, item); return true; }
      }
      return false;
    };
    return left.filter((item) => assign(item, new Set())).length;
  };

  // --- aromaticity ---
  // Any closed hexagon of carbon counts, also in fused shapes that real electrons could not manage: a closed ring that
  // does nothing feels broken. A nitrogen has no bond to spare for the ring if it holds a third neighbor.
  const canBeAromatic = (mol, ring) => ring.every((key, n) => {
    const el = mol.atoms.get(key)?.el;
    return mol.bonds.has(bondKey(key, ring[(n + 1) % 6])) && (el === 'C' || (el === 'N' && bondedKeys(mol, key).length === 2));
  });

  const markAromatic = (mol, id, ring) => {
    mol.rings.set(id, ring);
    for (const key of ring) {
      mol.atoms.get(key).aromatic = true;
      // The ring needs the bond that a double bond pointing outward was using
      for (const n of bondedKeys(mol, key)) if (!ring.includes(n) && mol.bonds.get(bondKey(key, n)).order === 2) setBond(mol, key, n, 1);
    }
    ring.forEach((key, n) => setBond(mol, key, ring[(n + 1) % 6], AROMATIC));
  };

  // Mark every hexagon that can be aromatic, nearest to the core first. A new ring
  // heals its bonds fully, unless `keepDamage`, which keeps each bond's share of health.
  const closeRings = (mol, keepDamage = false) => {
    const candidates = new Map();
    for (const { i, j } of mol.atoms.values()) {
      for (const [a, b] of [[i, j], [i, j-1], [i-1, j], [i-1, j+1]]) {
        const id = `${a},${b}`;
        if (!mol.rings.has(id)) candidates.set(id, hexagonKeys(a, b));
      }
    }
    let open = [...candidates].filter(([, ring]) => ring.every((key) => mol.atoms.has(key)))
      .sort(byNearCore(([, ring]) => ring));
    // Closing one ring can make a neighbor possible, so repeat until nothing changes
    for (let changed = true; changed;) {
      changed = false;
      open = open.filter(([id, ring]) => {
        if (!canBeAromatic(mol, ring)) return true;
        const shares = new Map(ring.map((key, n) => bondKey(key, ring[(n + 1) % 6])).map((key) => [key, mol.bonds.get(key).hp / mol.bonds.get(key).maxHp]));
        markAromatic(mol, id, ring);
        if (keepDamage) for (const [key, share] of shares) mol.bonds.get(key).hp *= share;
        changed = true;
        return false;
      });
    }
    return mol;
  };

  // Steps 2 and 3 of the order of operations after any build change
  const settle = (mol) => {
    const pairs = [];
    for (const key of mol.atoms.keys()) {
      for (const n of neighborKeys(key)) {
        if (key < n && mol.atoms.has(n) && !mol.bonds.has(bondKey(key, n))) pairs.push([key, n]);
      }
    }
    pairs.sort(byNearCore((pair) => pair));
    for (const [a, b] of pairs) if (free(mol, a) > 0 && free(mol, b) > 0) setBond(mol, a, b, 1);

    return closeRings(mol);
  };

  // --- fragments and poses ---
  // All versions of a fragment as { atoms: [{ el, i, j, s }], bonds: [[n, m, order]], rings }
  const shapes = (name) => {
    const fragment = typeof name === 'string' ? DATA.FRAGMENTS[name] : name;
    return (fragment.variants || [[]]).map((variant) => {
      const sites = new Map([['0,0,0', null]]); // attaching atom always comes first
      const rings = (fragment.rings || []).map(([i, j]) => hexagonKeys(i, j));
      for (const ring of rings) for (const key of ring) sites.set(key, 'C');
      const listed = [...(fragment.atoms || []), ...variant];
      for (const [el, ...site] of listed) sites.set(siteKey(...site), el);
      const keys = [...sites.keys()], order = new Map();
      for (const [a, b] of fragment.double || []) {
        order.set(bondKey(...[a, b].map((n) => siteKey(...fragment.atoms[n].slice(1)))), 2);
      }
      for (const ring of rings) ring.forEach((key, n) => order.set(bondKey(key, ring[(n + 1) % 6]), AROMATIC));
      const bonds = [];
      keys.forEach((key, n) => neighborKeys(key).forEach((other) => {
        const m = keys.indexOf(other);
        if (m > n) bonds.push([n, m, order.get(bondKey(key, other)) || 1]);
      }));
      return {
        atoms: keys.map((key) => { const [i, j, s] = parse(key); return { el: sites.get(key), i, j, s }; }),
        bonds,
        rings: rings.map((ring) => ring.map((key) => keys.indexOf(key))),
        attach: [{ n: 0, facing: [0, 0, 1] }],
      };
    });
  };

  // A salvaged piece as a shape: any atom with a free bond can attach, facing any empty side
  const salvageShape = (salvage) => {
    const sites = new Set(salvage.atoms.map((a) => siteKey(a.i, a.j, a.s))), used = salvage.atoms.map((a) => (a.aromatic ? 1 : 0));
    for (const [n, m, order] of salvage.bonds) for (const end of [n, m]) used[end] += order === 2 ? 2 : 1;
    const attach = salvage.atoms.flatMap((a, n) => (used[n] >= DATA.CAPACITY[a.el] ? [] : neighbors(a.i, a.j, a.s)
      .filter((site) => !sites.has(siteKey(...site))).map((facing) => ({ n, facing }))));
    return { ...salvage, attach };
  };

  // One shape turned so `facing` points at `host`; null if it does not fit
  const poseAt = (mol, slot, host, shape, { n, facing }, mirrored) => {
    const from = shape.atoms[n], [ax, ay] = pos(from.i, from.j, from.s), [fx, fy] = pos(...facing);
    const [sx, sy] = posOf(slot), [hx, hy] = posOf(host);
    const ux = (fx - ax) / L, uy = (fy - ay) / L, vx = (hx - sx) / L, vy = (hy - sy) / L;
    const atoms = [];
    for (const { el, i, j, s, pieceId } of shape.atoms) {
      const [px, py] = pos(i, j, s), dx = px - ax, dy = py - ay;
      const along = dx*ux + dy*uy, across = (dy*ux - dx*uy) * (mirrored ? -1 : 1);
      const key = siteKey(...snap(sx + along*vx - across*vy, sy + along*vy + across*vx));
      if (mol.atoms.has(key)) return null;
      atoms.push({ el, key, pieceId });
    }
    return { atoms, bonds: shape.bonds, rings: shape.rings, pieces: shape.pieces, attach: n, host };
  };

  // All legal poses on a slot, one at a time. `piece` is a fragment name or a salvaged piece.
  const poses = function* (mol, slot, piece) {
    if (mol.atoms.has(slot)) return;
    const hosts = neighborKeys(slot).filter((key) => mol.atoms.has(key) && free(mol, key) > 0);
    if (!hosts.length) return;
    const isFragment = typeof piece === 'string';
    for (const shape of isFragment ? shapes(piece) : [salvageShape(piece)]) {
      if (mol.atoms.size + shape.atoms.length > DATA.MAX_ATOMS) continue;
      for (const host of hosts) for (const attach of shape.attach) for (const mirrored of [false, true]) {
        const pose = poseAt(mol, slot, host, shape, attach, mirrored);
        if (pose) { if (isFragment) pose.fragment = piece; yield pose; }
      }
    }
  };
  const fits = (mol, slot, piece) => !poses(mol, slot, piece).next().done;

  // Would the molecule come out the same? Used to drop duplicate orientations.
  const signature = (mol) =>
    [...mol.atoms].map(([k, a]) => k + a.el).sort().join() + '/' +
    [...mol.bonds].map(([k, b]) => k + b.order).sort().join();

  // Every distinct legal way to put `piece` on the empty site `slot`
  const orientations = (mol, slot, piece) => {
    const found = new Map();
    for (const pose of poses(mol, slot, piece)) {
      const after = place(mol, pose), id = signature(after);
      const working = [...after.pieces.keys()].filter((p) => intact(after, p)).length;
      if (!(found.get(id)?.working >= working)) found.set(id, { pose, working });
    }
    return [...found.values()].map((f) => f.pose);
  };

  // `settled` is false in the fight, where nothing else may bond
  const place = (before, pose, settled = true) => {
    const mol = clone(before), newId = pose.fragment ? mol.nextPieceId++ : null;
    const keys = pose.atoms.map((a) => a.key);
    for (const { el, key, pieceId } of pose.atoms) {
      const [i, j, s] = parse(key);
      mol.atoms.set(key, { el, i, j, s, pieceId: pose.fragment ? newId : pieceId, aromatic: false });
    }
    for (const [n, m, order] of pose.bonds) setBond(mol, keys[n], keys[m], order);
    for (const ring of pose.rings) {
      const sites = ring.map((n) => keys[n]);
      markAromatic(mol, ringId(sites), sites);
    }
    // Salvaged bonds keep the health they broke off with
    for (const [n, m, , hp] of pose.bonds) if (hp !== undefined) mol.bonds.get(bondKey(keys[n], keys[m])).hp = hp;
    setBond(mol, keys[pose.attach], pose.host, 1);
    if (pose.fragment) {
      mol.pieces.set(newId, {
        fragment: pose.fragment, attachKey: keys[0], atomKeys: keys,
        bondKeys: pose.bonds.map(([n, m]) => bondKey(keys[n], keys[m])), cooldown: 0,
      });
    } else {
      // A piece still partly on the molecule keeps its record, so putting the
      // rest back in the same place makes it whole again
      const at = (n) => (n < 0 ? 'lost' : keys[n]);
      for (const { id, record, fragment, attach, atoms, bonds } of pose.pieces) {
        if (pose.inPlace) { // back where it was, so its first record holds again
          mol.pieces.set(id, { ...record, atomKeys: [...record.atomKeys], bondKeys: [...record.bondKeys], cooldown: 0 });
          continue;
        }
        if (mol.pieces.has(id)) continue;
        mol.pieces.set(id, {
          fragment, attachKey: at(attach), atomKeys: atoms.map(at),
          bondKeys: bonds.map(([n, m]) => (n < 0 || m < 0 ? 'lost' : bondKey(at(n), at(m)))), cooldown: 0,
        });
      }
    }
    return settled ? settle(mol) : mol;
  };
  // The hexagon (i, j) that owns these six sites
  const ringId = (sites) => {
    const inRing = new Set(sites);
    for (const key of sites) {
      const [i, j, s] = parse(key);
      if (s === 0 && hexagonKeys(i, j).every((k) => inRing.has(k))) return `${i},${j}`;
    }
  };

  // --- slots ---
  // Empty sites next to an atom with a free bond
  const slots = (mol) => {
    const found = new Set();
    if (mol.atoms.size < DATA.MAX_ATOMS) {
      for (const key of mol.atoms.keys()) {
        if (free(mol, key) > 0) for (const n of neighborKeys(key)) if (!mol.atoms.has(n)) found.add(n);
      }
    }
    return [...found].map((key) => ({ key }));
  };

  // How many new pieces these atoms can hold at once
  const openCount = (mol, keys = [...mol.atoms.keys()]) => {
    const ends = keys.flatMap((key) => Array.from({ length: free(mol, key) }, () => key));
    return matchCount(ends, (key) => neighborKeys(key).filter((n) => !mol.atoms.has(n)));
  };

  // --- prune ---
  // Sites that fall off when this bond goes; empty for a bond inside a ring
  // Every bond that holds something on, found in one walk: no other way leads back past it. The rest are ring bonds.
  const cuttable = (mol) => {
    const order = new Map(), found = new Set();
    const walk = (key, from) => {
      order.set(key, order.size);
      let earliest = order.get(key);
      for (const n of bondedKeys(mol, key)) {
        if (n === from) continue;
        const seen = order.has(n), back = seen ? order.get(n) : walk(n, key);
        if (!seen && back > order.get(key)) found.add(bondKey(key, n));
        earliest = Math.min(earliest, back);
      }
      return earliest;
    };
    walk('0,0,0', null);
    return found;
  };
  const beyond = (mol, key) => {
    const kept = reachable(mol, key);
    return [...mol.atoms.keys()].filter((site) => !kept.has(site));
  };

  // Remove these sites and everything that referred to them
  const detach = (mol, lost) => {
    for (const site of lost) mol.atoms.delete(site);
    for (const [id, bond] of mol.bonds) if (!mol.atoms.has(bond.a) || !mol.atoms.has(bond.b)) mol.bonds.delete(id);
    for (const [id, ring] of mol.rings) if (!ring.every((site) => mol.atoms.has(site))) mol.rings.delete(id);
    const alive = new Set([...mol.atoms.values()].map((a) => a.pieceId));
    for (const id of mol.pieces.keys()) if (!alive.has(id)) mol.pieces.delete(id);
    return mol;
  };

  const prune = (before, key) => {
    const lost = beyond(before, key);
    return lost.length ? settle(detach(clone(before), lost)) : null;
  };

  // --- breaking ---
  // Bonds on the shortest path from a site to the core, starting at the site
  const pathToCore = (mol, from) => {
    const cameFrom = new Map([[from, null]]), queue = [from];
    for (const key of queue) {
      if (key === '0,0,0') break;
      for (const n of bondedKeys(mol, key)) if (!cameFrom.has(n)) { cameFrom.set(n, key); queue.push(n); }
    }
    const path = [];
    for (let key = '0,0,0'; cameFrom.get(key); key = cameFrom.get(key)) path.unshift(bondKey(key, cameFrom.get(key)));
    return path;
  };

  // The part of a molecule on these sites, as numbered atoms that can be placed again
  const cutOut = (mol, sites) => {
    const number = new Map(sites.map((key, n) => [key, n]));
    const at = (key) => number.get(key) ?? -1, ids = new Set(sites.map((key) => mol.atoms.get(key).pieceId));
    return {
      atoms: sites.map((key) => ({ ...mol.atoms.get(key) })),
      bonds: [...mol.bonds.values()].filter((b) => number.has(b.a) && number.has(b.b)).map((b) => [at(b.a), at(b.b), b.order, b.hp]),
      rings: [...mol.rings.values()].filter((ring) => ring.every((key) => number.has(key))).map((ring) => ring.map(at)),
      pieces: [...ids].map((id) => {
        const piece = mol.pieces.get(id), own = (key) => (mol.atoms.get(key)?.pieceId === id ? at(key) : -1);
        return { id, record: piece, fragment: piece.fragment, attach: own(piece.attachKey), atoms: piece.atomKeys.map(own),
          bonds: piece.bondKeys.map((key) => (mol.bonds.has(key) ? key.split('|').map(own) : [-1, -1])) };
      }),
    };
  };

  // Rings through a broken bond stop being aromatic
  const dropBrokenRings = (mol) => {
    const sides = (ring) => ring.map((key, n) => bondKey(key, ring[(n + 1) % 6]));
    for (const [id, ring] of mol.rings) if (!sides(ring).every((key) => mol.bonds.has(key))) mol.rings.delete(id);
    const kept = new Set([...mol.rings.values()].flatMap(sides)), members = new Set([...mol.rings.values()].flat());
    for (const [key, bond] of mol.bonds) {
      if (bond.order !== AROMATIC || kept.has(key)) continue;
      const { hp } = bond;
      setBond(mol, bond.a, bond.b, 1);
      const now = mol.bonds.get(key);
      now.hp = Math.min(hp, now.maxHp);
    }
    for (const [key, atom] of mol.atoms) atom.aromatic = members.has(key);
  };

  // Break one bond in the fight. Nothing re-forms until the next build mode.
  // Remove one atom for good. Whatever it was holding on comes loose, in as many parts as it falls into.
  const annihilate = (before, key) => {
    const mol = clone(before), next = [...mol.bonds.values()].filter((b) => b.a === key || b.b === key).map((b) => (b.a === key ? b.b : b.a));
    detach(mol, [key]);
    dropBrokenRings(mol);
    const lost = beyond(mol, null), left = new Set(lost), salvages = [];
    for (const start of next) {
      if (!left.has(start)) continue;
      const part = new Set([start]);
      for (const site of part) for (const { a, b } of mol.bonds.values()) if (a === site || b === site) part.add(a === site ? b : a);
      for (const site of part) left.delete(site);
      salvages.push(Object.assign(cutOut(mol, [...part]), { outer: 0, host: key }));
    }
    return { mol: detach(mol, lost), salvages };
  };
  const breakBond = (before, key) => {
    const mol = clone(before);
    mol.bonds.delete(key);
    dropBrokenRings(mol);
    const lost = beyond(mol, null), salvage = lost.length ? cutOut(mol, lost) : null;
    if (salvage) {
      const [a, b] = key.split('|'), outer = lost.includes(a) ? a : b;
      Object.assign(salvage, { outer: lost.indexOf(outer), host: outer === a ? b : a });
    }
    return { mol: detach(mol, lost), salvage };
  };

  // Put a broken piece back exactly where it was; null if that is impossible now
  const restore = (mol, salvage, healthShare) => {
    const atoms = salvage.atoms.map((a) => ({ el: a.el, key: siteKey(a.i, a.j, a.s), pieceId: a.pieceId }));
    const { host, outer } = salvage;
    if (!mol.atoms.has(host) || free(mol, host) < 1 || atoms.some((a) => mol.atoms.has(a.key))) return null;
    if (mol.atoms.size + atoms.length > DATA.MAX_ATOMS) return null;
    const after = place(mol, { ...salvage, atoms, attach: outer, host, inPlace: true }, false);
    after.bonds.get(bondKey(host, atoms[outer].key)).hp *= healthShare;
    return closeRings(after, true);
  };

  // Put back one broken bond between two atoms that are both still here; null if impossible
  const mend = (before, key, healthShare) => {
    const [a, b] = key.split('|');
    if (!before.atoms.has(a) || !before.atoms.has(b) || before.bonds.has(key)) return null;
    if (free(before, a) < 1 || free(before, b) < 1) return null;
    const mol = clone(before);
    setBond(mol, a, b, 1);
    mol.bonds.get(key).hp *= healthShare;
    return closeRings(mol, true);
  };

  // A piece works only while every atom and bond it came with is present
  const intact = (mol, id) => {
    const piece = mol.pieces.get(id);
    return piece.atomKeys.every((key) => mol.atoms.get(key)?.pieceId === id) &&
      piece.bondKeys.every((key) => mol.bonds.has(key));
  };

  // The shockwave of every aromatic ring. Fused rings share bonds and strengthen each other.
  const ringPower = (mol) => {
    const { damage, range, fusedDamage, fusedFull, fusedMore, fusedRadius } = DATA.SHOCKWAVE;
    const strength = (size) => exact.pow(fusedDamage, Math.min(size, fusedFull) - 1) * (1 + fusedMore * Math.max(0, size - fusedFull)); // of a whole fused group
    const rings = [...mol.rings];
    const fused = rings.map(([, a]) => rings.map((_, n) => n).filter((n) => rings[n][1] !== a && rings[n][1].filter((key) => a.includes(key)).length === 2));
    return rings.map(([id, ring], start) => {
      const group = new Set([start]);
      for (const n of group) for (const m of fused[n]) group.add(m);
      const points = ring.map(posOf);
      return {
        id, group: Math.min(...group), size: group.size, strength: strength(group.size), damage: damage * strength(group.size), range: range * (1 + fusedRadius * fused[start].length),
        x: points.reduce((sum, p) => sum + p[0], 0) / 6, y: points.reduce((sum, p) => sum + p[1], 0) / 6,
      };
    });
  };

  // Damage multiplier for whatever sits at `key`: the weaker the weakest bond
  // between it and the core, the higher
  const risk = (mol, key) => {
    const { bonus, from, to } = DATA.RISK, health = (pair) => DATA.BOND_ENERGY[pair] / DATA.ENERGY_PER_HEALTH;
    const weakest = Math.min(...pathToCore(mol, key).map((k) => mol.bonds.get(k).maxHp / (mol.toughness || 1)));
    return 1 + bonus * Math.min(1, Math.max(0, (health(from) - weakest) / (health(from) - health(to))));
  };

  // All bonds, now and later, get `factor` times the health
  const toughen = (before, factor) => {
    const mol = clone(before);
    mol.toughness = (mol.toughness || 1) * factor;
    for (const bond of mol.bonds.values()) { bond.hp *= factor; bond.maxHp *= factor; }
    return mol;
  };

  // --- notebook ---
  // A notebook entry as a molecule to draw or compare
  const fromShape = (entry) => {
    const mol = createMolecule(), [shape] = shapes(entry), keys = shape.atoms.map(({ i, j, s }) => siteKey(i, j, s));
    mol.atoms.clear(); mol.pieces.clear();
    shape.atoms.forEach(({ el, i, j, s }, n) => mol.atoms.set(keys[n], { el, i, j, s, pieceId: 1, aromatic: false }));
    for (const [n, m, order] of shape.bonds) setBond(mol, keys[n], keys[m], order);
    for (const ring of shape.rings) { const sites = ring.map((n) => keys[n]); markAromatic(mol, ringId(sites), sites); }
    return mol;
  };
  const hash = (text) => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
  // The same for any two molecules with the same structure, wherever they sit on the grid.
  // Each round mixes every atom's label with its neighbors' labels.
  const fingerprint = (mol) => {
    let labels = new Map([...mol.atoms].map(([key, { el }]) => [key, hash(el)]));
    for (let round = 0; round < 8; round++) {
      labels = new Map([...labels].map(([key, label]) => [key, hash(`${label}:` +
        bondedKeys(mol, key).map((n) => `${mol.bonds.get(bondKey(key, n)).order}${labels.get(n)}`).sort().join())]));
    }
    return [...labels.values()].sort().join();
  };
  let known = null;
  const identify = (mol) => {
    known ??= new Map(Object.entries(DATA.NOTEBOOK).map(([id, entry]) => [fingerprint(fromShape(entry)), id]));
    return known.get(fingerprint(mol)) ?? null;
  };

  // --- formula ---
  const formula = (mol) => {
    const count = {};
    const add = (el, n) => { if (n) count[el] = (count[el] || 0) + n; };
    for (const [key, { el }] of mol.atoms) {
      for (const [part, n] of Object.entries(DATA.COMPOSITION[el] || { [el]: 1 })) add(part, n);
      add('H', free(mol, key));
    }
    const order = ['C', 'H', ...Object.keys(count).filter((el) => el !== 'C' && el !== 'H').sort()];
    return order.filter((el) => count[el])
      .map((el) => el + (count[el] > 1 ? [...String(count[el])].map((d) => '₀₁₂₃₄₅₆₇₈₉'[d]).join('') : '')).join('');
  };

  // --- synergies ---
  // Read from the finished structure: [{ id, kind, atoms }]
  const synergies = (mol) => {
    const found = [];
    const pieces = [...mol.pieces].filter(([id, p]) => p.fragment !== 'core' && intact(mol, id));

    for (const [id, piece] of pieces) {
      const link = piece.atomKeys.flatMap((key) => bondedKeys(mol, key).map((n) => [key, n])).find(([key, n]) =>
        mol.atoms.get(n).pieceId !== id && mol.atoms.get(n).aromatic &&
        mol.bonds.get(bondKey(key, n)).order !== AROMATIC);
      if (link) found.push({ id: `conjugation ${id}`, kind: 'Conjugation', piece: id, atoms: link });
    }

    for (const [ringKey, ring] of mol.rings) {
      const holders = (names) => pieces.filter(([, p]) => names.includes(p.fragment)).flatMap(([id, p]) =>
        ring.flatMap((site, n) => {
          const bond = ring.includes(p.attachKey) ? null : mol.bonds.get(bondKey(site, p.attachKey));
          return bond ? [{ id, n, key: p.attachKey }] : [];
        }));
      for (const donor of holders(DATA.DONORS)) for (const acceptor of holders(DATA.ACCEPTORS)) {
        const steps = Math.abs(donor.n - acceptor.n), distance = Math.min(steps, 6 - steps);
        if (DATA.PUSH_PULL_DISTANCES.includes(distance)) {
          found.push({ id: `push-pull ${ringKey} ${donor.id} ${acceptor.id}`, kind: 'Push–pull', opposite: distance === 3,
            atoms: [donor.key, ring[donor.n], ring[acceptor.n], acceptor.key] });
        }
      }
    }

    const amino = pieces.find(([, p]) => p.fragment === 'amino'), carboxyl = pieces.find(([, p]) => p.fragment === 'carboxyl');
    if (amino && carboxyl) found.push({ id: 'zwitterion', kind: 'Zwitterion', atoms: [amino[1].attachKey, carboxyl[1].attachKey] });

    // Carbons in a ring cannot join a chain
    const holding = cuttable(mol), inRing = new Set([...mol.bonds].filter(([key]) => !holding.has(key)).flatMap(([, b]) => [b.a, b.b]));
    const chainable = (key) => mol.atoms.get(key).el === 'C' && !inRing.has(key);
    const longest = (key, from) => [key, ...bondedKeys(mol, key).filter((n) => n !== from && chainable(n))
      .map((n) => longest(n, key)).reduce((a, b) => (b.length > a.length ? b : a), [])];
    const chain = [...mol.atoms.keys()].filter(chainable).map((key) => longest(key)).reduce((a, b) => (b.length > a.length ? b : a), []);
    if (chain.length >= DATA.LONG_CHAIN_CARBONS) found.push({ id: 'long chain', kind: 'Long chain', atoms: chain });

    const rings = [...mol.rings];
    rings.forEach(([idA, a], n) => rings.slice(n + 1).forEach(([idB, b]) => {
      const shared = a.filter((key) => b.includes(key));
      if (shared.length === 2) found.push({ id: `fused ${idA} ${idB}`, kind: 'Fused rings', atoms: shared });
    }));
    return found;
  };

  return {
    AROMATIC, pos, neighbors, hexagon, siteKey, posOf, neighborKeys, bondKey, snap,
    createMolecule, clone, settle, free, reachable, fits, orientations, place, slots, openCount,
    beyond, cuttable, prune, exact, pathToCore, breakBond, annihilate, restore, mend, intact, ringPower, risk, toughen, fromShape, identify, formula, synergies,
  };
};

if (typeof module !== 'undefined') module.exports = createLattice;
