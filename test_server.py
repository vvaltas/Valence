"""Run: python3 test_server.py   (set NODE as for server.py)"""
import json, os, re, shutil, subprocess, tempfile, threading, unittest, urllib.error, urllib.request, uuid

HERE, SPARE = os.path.dirname(os.path.abspath(__file__)), tempfile.mkdtemp()
os.environ['SCORES'] = os.path.join(SPARE, 'scores.db')
import server

# A copy of the game that is won and lost within seconds, so an endless run is quick to play
for file in os.listdir(HERE):
    if file.endswith(('.js', '.html', '.py')): shutil.copy(os.path.join(HERE, file), SPARE)
with open(os.path.join(SPARE, 'data.js'), 'a') as f:
    f.write("\nObject.assign(DATA.TIMELINE, { elites: [], miniBoss: 1e9, finalBoss: 0.5 }); Object.assign(DATA.BOSSES.ozone, { health: 0.001, seconds: 0 }); DATA.PLAYER.shells = 1; DATA.FIRST_CHEST.time = 1e9; DATA.CHEST.landTime = 1e9;\n")
server.HERE = SPARE
PLAY = """
const DATA = require('./data.js'), L = require('./lattice.js')(DATA), createBuild = require('./build.js'), createGame = require('./game.js');
const [seed, cheat] = process.argv.slice(2), g = createGame(DATA, L, createBuild(DATA, L), Number(seed));
for (let n = 0; n < 60 * 400; n++) { g.step(); if (g.state.mode === 'end' && !g.endless()) break; if (g.state.mode === 'chest') g.skip(); if (cheat) g.state.kills += 100; if (cheat === 'live' && n < 9000) g.state.core.shells = 9; }
console.log(JSON.stringify({ ...g.record(), kills: g.state.kills, ended: g.state.mode === 'end' && g.state.endlessFrom !== null }));
"""


def played(seed, cheat=''):
    out = json.loads(subprocess.run([server.NODE, '-', str(seed), cheat], input=PLAY, cwd=SPARE, capture_output=True, text=True, check=True).stdout)
    assert out.pop('ended'), 'the test run should reach endless and end there'
    return out.pop('kills'), {'id': str(uuid.uuid4()), 'name': 'Ann', **out}


class Scores(unittest.TestCase):
    def setUp(self):
        server.hits.clear()
        if os.path.exists(server.DB): os.remove(server.DB)

    @classmethod
    def setUpClass(cls):
        cls.web = server.make(0)
        cls.url = f'http://127.0.0.1:{cls.web.server_port}/'
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.web.shutdown(); cls.web.server_close()

    def call(self, path, body=None, via=None):
        data = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(self.url + path, data, {'X-Forwarded-For': via} if via else {})) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            with e: return e.code, b'', e.headers

    def board(self): return json.loads(self.call('scores')[1])

    def test_scores_come_from_the_replay(self):
        kills, run = played(1)
        status, text, _ = self.call('scores', {**run, 'kills': 99999, 'time': 1, 'best': 'Gold'})
        self.assertEqual((status, json.loads(text)['place']), (200, 1))
        row = self.board()[0]
        self.assertEqual((row['kills'], row['name']), (kills, 'Ann')); self.assertGreater(row['time'], 1); self.assertNotEqual(row['best'], 'Gold')
        self.assertNotIn(run['id'], json.dumps(row))  # whoever knows the id can rename the run
        # the same run again changes its name only, also without its inputs
        self.assertEqual(self.call('scores', {'id': run['id'], 'name': 'Zoe', 'kills': 5})[0], 200)
        self.assertEqual([(r['name'], r['kills']) for r in self.board()], [('Zoe', kills)])
        # someone else's run cannot be sent again as your own
        self.assertEqual(self.call('scores', {**run, 'id': str(uuid.uuid4())})[0], 400)
        self.assertEqual(len(self.board()), 1)

    def test_refuses_cheats(self):
        kills, honest = played(2)
        edited, run = played(2, 'kills')
        self.assertGreater(edited, kills)
        self.assertEqual(self.call('scores', run)[0], 200); self.assertEqual(self.board()[0]['kills'], kills)  # added kills are ignored
        for bad in (played(3, 'live')[1], {**honest, 'seed': 4}, {**honest, 'steps': honest['steps'] + 1}, {**honest, 'log': []}, {**honest, 'log': [[0, 'hurt', 0]]}, {**honest, 'log': 5}, {**honest, 'seed': None}):
            self.assertEqual(self.call('scores', {**bad, 'id': str(uuid.uuid4())})[0], 400)
        self.assertEqual(len(self.board()), 1)

    def test_refuses_junk(self):
        for bad in (b'{', b'[]', b'\xff', b'', b'[' * 100000, b'{"id": 5}', b'{"id": null, "name": "x"}', json.dumps({'id': 'x', 'name': 'x'}).encode(), json.dumps({'id': str(uuid.uuid4()), 'name': ['x']}).encode(), json.dumps({'id': str(uuid.uuid4()), 'name': 'x'}).encode()):
            self.assertEqual(self.call('scores', bad)[0], 400, bad[:40])

    def test_names_are_only_ever_text(self):
        _, run = played(5); self.call('scores', run)
        for name, kept in {"'); DROP TABLE runs;--": "'); DROP TABLE r", '<script>alert(1)</script>': '<script>alert(1)', '<img src=x onerror=alert(1)>': '<img src=x onerr', '\u202egnp.exe': 'gnp.exe', 'a\u200b\x00\r\nSet-Cookie: x': 'aSet-Cookie: x', '\ud800': '', '${7*7}{{7*7}}': '${7*7}{{7*7}}', 'Zoë 李': 'Zoë 李', 'Z' + '\u0301' * 30: 'Ź\u0301\u0301'}.items():
            self.assertEqual(self.call('scores', {'id': run['id'], 'name': name})[0], 200, ascii(name))
            self.assertEqual(self.board()[0]['name'], kept)
        self.assertEqual(self.call('scores')[2]['Content-Type'], 'application/json'); self.assertEqual(self.call('scores')[2]['X-Content-Type-Options'], 'nosniff')

    def test_limits_each_visitor(self):
        most = server.LIMITS['replay'][0]
        fake = lambda: {'id': str(uuid.uuid4()), 'name': 'x', 'seed': 1, 'steps': 5, 'log': []}
        self.assertEqual([self.call('scores', fake(), '9.9.9.9, 1.1.1.1')[0] for _ in range(most + 1)], [400] * most + [429])
        self.assertEqual(self.call('scores', fake(), '8.8.8.8, 1.1.1.1')[0], 429)  # only the last address is from our own web server
        self.assertEqual(self.call('scores', fake(), '2.2.2.2')[0], 400)  # someone else is not affected
        self.assertEqual(self.call('scores', None, '1.1.1.1')[0], 200)  # and the board still opens
        most = server.LIMITS['ask'][0]
        codes = [self.call('scores', None, f'2001:db8:1:2::{n:x}')[0] for n in range(most + 1)]  # one home has many IPv6 addresses
        self.assertEqual(codes, [200] * most + [429])
        for key in server.hits: server.hits[key] = [t - 10000 for t in server.hits[key]]
        self.assertEqual(self.call('scores', None, '2001:db8:1:2::1')[0], 200)  # it wears off

    def test_filters_names(self):
        for name in ('fuck', 'FuCk you', 'xXfuckerXx', 'fuuuuck', 'f.u.c.k', 'f u c k', 'fu_ck', 'sh1t', '$h!t', 'ｆｕｃｋ', 'fück', 'fu\u0441k', 'Hitler', 'h1tl3r88', 'cock', 'nazi', 'ann 1488', 'a$$hole'):
            self.assertTrue(server.blocked(name), name)
        for name in ('', 'Ann', 'Yoshitaka', 'Yoshito', 'Ishita', 'Kinoshita', 'Shiitake', 'Push It', 'Scunthorpe', 'Hancock', 'Cassandra', 'Assassin', 'Niger', 'Dick', 'Siriporn', 'Grape', 'Document', 'Zoë 李', 'Дмитрий', 'Titan', 'Hi!', 'C6H6', 'Pussycat', 'Raccoon', 'Spicy'):
            self.assertFalse(server.blocked(name), name)
        _, run = played(6)
        self.assertEqual(json.loads(self.call('scores', {**run, 'name': 'sh1t'})[1]), {'n': 1, 'place': 1, 'named': False})  # the score still counts
        self.assertEqual(self.board()[0]['name'], '')
        self.assertTrue(json.loads(self.call('scores', {'id': run['id'], 'name': 'Bob'})[1])['named'])
        with server.closing(server.database()) as db, db: db.execute("UPDATE runs SET name = 'hitler'")  # from before the word was listed
        self.assertEqual(self.board()[0]['name'], '')

    def test_page_runs_only_its_own_scripts(self):
        _, page, headers = self.call(''); policy = headers['Content-Security-Policy']
        self.assertIn("default-src 'none'", policy); self.assertNotIn("'unsafe-inline'", re.search('script-src[^;]*', policy)[0]); self.assertIn("'sha256-", policy)

    def test_serves_only_the_game(self):
        for path in ('', 'index.html?ring', 'game.js?v=7'): self.assertEqual(self.call(path)[0], 200, path)
        for path in ('server.py', 'replay.js', 'scores.db', 'test.js', '.claude/launch.json', '../', '%2e%2e/', 'x/../server.py', '//server.py'): self.assertEqual(self.call(path)[0], 404, path)


unittest.main()
