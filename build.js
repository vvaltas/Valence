// Build mode state: chosen fragment, preview, rotate, attach, prune and undo.
const createBuild = (DATA, lattice) => {
  const state = {
    mol: lattice.createMolecule(),
    electrons: 0,   // earned by pruning since this chest opened
    prunesLeft: DATA.PRUNES_PER_CHEST,
    fragment: null, // from the chest, waiting to be placed
    salvage: null,  // stored broken piece, free to place
    placingSalvage: false,
    slots: [],      // legal slot keys for the chosen fragment
    slot: null,     // slot being previewed
    poses: [], poseIndex: 0,
    pruning: false,
    prunable: [],   // bonds that detach something when cut
    history: [],
  };

  const piece = () => (state.placingSalvage ? state.salvage : state.fragment);
  const pose = () => state.poses[state.poseIndex] || null;
  const isFull = () => lattice.slots(state.mol).length === 0;

  const clearPreview = () => { state.slot = null; state.poses = []; state.poseIndex = 0; };

  const refresh = () => {
    clearPreview();
    state.slots = piece() === null ? [] : lattice.slots(state.mol).map((s) => s.key)
      .filter((key) => lattice.fits(state.mol, key, piece()));
    const cuttable = lattice.cuttable(state.mol);
    state.prunable = [...state.mol.bonds.keys()].filter((key) => cuttable.has(key));
    state.pruning = piece() !== null && isFull() && state.prunesLeft > 0;
  };

  const save = () => state.history.push({ mol: state.mol, electrons: state.electrons, prunesLeft: state.prunesLeft,
    fragment: state.fragment, salvage: state.salvage, placingSalvage: state.placingSalvage });

  const choose = (fragment) => { state.fragment = fragment; state.placingSalvage = false; refresh(); };

  // Switch between placing the salvaged piece and the chest's fragment
  const pickSalvage = () => {
    if (!state.salvage) return false;
    state.placingSalvage = !state.placingSalvage;
    refresh();
    return true;
  };

  // A chest's fragment arrives: one new prune, and undo cannot reach past here
  const open = (fragment, salvage = null) => {
    state.history = [];
    state.salvage = salvage;
    state.mol = lattice.settle(lattice.clone(state.mol)); // broken rings re-form
    state.electrons = 0;
    state.prunesLeft = DATA.PRUNES_PER_CHEST;
    choose(fragment);
  };

  // The fragment must be placed, unless it fits nowhere
  const canResume = () => state.fragment === null || (!state.placingSalvage && !state.slots.length);

  const tapSlot = (key) => {
    if (state.pruning || !state.slots.includes(key)) return false;
    if (state.slot === key) return true;
    state.slot = key;
    state.poses = lattice.orientations(state.mol, key, piece());
    state.poseIndex = 0;
    return true;
  };

  const rotate = () => { if (state.poses.length) state.poseIndex = (state.poseIndex + 1) % state.poses.length; };

  const attach = () => {
    if (!pose()) return false;
    save();
    state.mol = lattice.place(state.mol, pose());
    if (state.placingSalvage) { state.salvage = null; state.placingSalvage = false; } else state.fragment = null;
    refresh();
    return true;
  };

  const togglePrune = () => {
    if (!state.pruning && state.prunesLeft === 0) return false;
    const pruning = !state.pruning;
    clearPreview();
    state.pruning = pruning;
    return true;
  };

  // Returns false for a ring bond, which cannot be pruned
  const tapBond = (key) => {
    const after = state.pruning && lattice.prune(state.mol, key);
    if (!after) return false;
    save();
    state.electrons += lattice.beyond(state.mol, key).length * DATA.PRUNE_REFUND_PER_ATOM;
    state.mol = after;
    state.prunesLeft--;
    refresh();
    return true;
  };

  const undo = () => {
    const earlier = state.history.pop();
    if (!earlier) return false;
    Object.assign(state, earlier);
    refresh();
    return true;
  };

  // What the previewed placement would do; null without a preview
  const changes = () => {
    if (!pose()) return null;
    const before = state.mol, after = lattice.place(before, pose());
    const { atoms, bonds, host, attach: at } = pose();
    const hostBond = lattice.bondKey(atoms[at].key, host);
    const own = new Set([hostBond, ...bonds.map(([n, m]) => lattice.bondKey(atoms[n].key, atoms[m].key))]);
    const autoBonds = [...after.bonds.keys()].filter((key) => !before.bonds.has(key) && !own.has(key));
    const had = new Set(lattice.synergies(before).map((s) => s.id));
    return {
      after,
      autoBonds,
      newBonds: [hostBond, ...autoBonds], // links between the fragment and the molecule
      ringsClosed: [...after.rings].filter(([id]) => !before.rings.has(id)).map(([, ring]) => ring),
      synergies: lattice.synergies(after).filter((s) => !had.has(s.id)),
      openBefore: lattice.openCount(before),
      openAfter: after.atoms.size < DATA.MAX_ATOMS ? lattice.openCount(after) : 0,
    };
  };

  refresh();
  return { state, pose, isFull, choose, open, pickSalvage, canResume, tapSlot, rotate, attach, togglePrune, tapBond, undo, changes };
};

if (typeof module !== 'undefined') module.exports = createBuild;
