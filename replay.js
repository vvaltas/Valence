// Plays a recorded run again from its seed and inputs. Returns the game, or null unless it ends exactly where the run says.
// server.py runs this file: one run as JSON on stdin, the true score as JSON on stdout.
const replayRun = (DATA, lattice, createBuild, createGame, run) => {
  const MOST_STEPS = 60 * 60 * 90; // 90 minutes of play
  const ofGame = ['dash', 'take', 'reroll', 'skip', 'resume', 'chooseCondition', 'endless'];
  const ofBuild = ['pickSalvage', 'tapSlot', 'rotate', 'attach', 'togglePrune', 'tapBond', 'undo'];
  const site = /^-?\d+,-?\d+,-?\d+(\|-?\d+,-?\d+,-?\d+)?$/; // a place on the grid, or a bond between two
  try {
    const { seed, steps, log } = run;
    if (!Number.isInteger(seed) || !Number.isInteger(steps) || steps < 1 || steps > MOST_STEPS || !Array.isArray(log)) return null;
    const build = createBuild(DATA, lattice), game = createGame(DATA, lattice, build, seed);
    let done = 0;
    const play = (count) => {
      if (!Number.isInteger(count) || count < 0 || done + count > steps) throw new Error('bad step count');
      for (let n = 0; n < count; n++) { if (game.state.mode !== 'fight') throw new Error('not fighting'); game.step(); }
      done += count;
    };
    for (const [wait, what, value] of log) {
      play(wait);
      if (Number.isFinite(what) && Number.isFinite(value)) { game.input.x = what; game.input.y = value; continue; }
      if (!Number.isInteger(value) && !(typeof value === 'string' && site.test(value))) return null;
      const owner = ofGame.includes(what) ? game : ofBuild.includes(what) ? build : null;
      if (!owner || owner[what](value) === false) return null;
    }
    play(steps - done);
    return game.state.mode === 'end' ? game : null;
  } catch { return null; }
};

if (typeof module !== 'undefined') {
  module.exports = replayRun;
  if (require.main === module) {
    const [DATA, createLattice, createBuild, createGame] = ['data', 'lattice', 'build', 'game'].map((file) => require(`./${file}.js`));
    const lattice = createLattice(DATA), game = replayRun(DATA, lattice, createBuild, createGame, JSON.parse(require('node:fs').readFileSync(0, 'utf8')));
    if (!game || game.state.endlessFrom === null) console.log('null'); // only endless runs count
    else {
      const { kills, time, best, mol } = game.state, id = lattice.identify(best?.mol || mol);
      console.log(JSON.stringify({ kills, time, best: `${lattice.formula(best?.mol || mol)} ${id ? DATA.NOTEBOOK[id].name : ''}`.trim() }));
    }
  }
}
