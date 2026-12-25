"""Valence with its global leaderboard: python3 server.py [port]

Serves the game and /scores on 127.0.0.1. Put a web server with HTTPS in front of it to go public.
Needs Node.js, or the program the NODE variable names: every run is played again here, and only that score counts.

The web server in front must pass on who is asking, or all players share one limit. Caddy does so by itself; nginx needs
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
Scores live in scores.db beside this file, or wherever the SCORES variable says.
"""
import base64, hashlib, ipaddress, json, os, re, shutil, sqlite3, subprocess, sys, threading, time, unicodedata
from contextlib import closing
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
NODE = os.environ.get('NODE') or 'node'
DB = os.environ.get('SCORES') or os.path.join(HERE, 'scores.db')
PAGES = {'/', '/index.html', '/data.js', '/lattice.js', '/build.js', '/game.js', '/view.js'}
SHOWN, KEPT, NAME, BODY = 10, 1000, 16, 3_000_000  # places shown, runs kept, letters in a name, bytes in a request
QUEUE, REPLAY = 60, 100  # seconds a run waits for its turn, seconds its replay may take
LIMITS = {'ask': (120, 60), 'replay': (12, 600)}  # most per visitor, within seconds; a replay is the costly one
turn = threading.Semaphore(2)  # replays at once


def database():
    db = sqlite3.connect(DB, timeout=10)
    db.execute('CREATE TABLE IF NOT EXISTS runs (n INTEGER PRIMARY KEY, id TEXT UNIQUE, seed INTEGER UNIQUE, name TEXT, kills INTEGER, time REAL, best TEXT)')
    return db


class Busy(Exception): pass


hits, hits_lock = {}, threading.Lock()


# ponytail: counted in memory, so a restart forgets. Enough for one server.
def allowed(who, kind):
    most, seconds = LIMITS[kind]
    now = time.monotonic()
    with hits_lock:
        if len(hits) > 10000:
            for key in [k for k, times in hits.items() if times[-1] < now - LIMITS[k[1]][1]]: del hits[key]
        recent = [t for t in hits.get((who, kind), ()) if t > now - seconds]
        if len(recent) >= most: return False
        hits[who, kind] = recent + [now]
        return True


def word_list():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'blocked.txt'), encoding='utf-8') as f:
        lines = [line.strip() for line in f if line.strip() and line[0] != '#']
    stretched = lambda words: '|'.join(''.join(re.escape(c) + '+' for c in word) for word in words) or '(?!)'  # wooord
    return (re.compile(stretched([w[1:] for w in lines if w[0] == '+'])), re.compile(stretched([w for w in lines if w[0] not in '+=']))
            , re.compile(f"\\b(?:{stretched([w[1:] for w in lines if w[0] == '='])})\\b"))


FINE, ANYWHERE, ALONE = word_list()
LOOKALIKE = str.maketrans('аеорсухкіѕ', 'aeopcyxkis')  # Cyrillic letters that look Latin
INSTEAD = str.maketrans('013457@$!', 'oieastasi')


# ponytail: a word list stops the obvious ones, and people will find ways around it. Add those to blocked.txt.
def blocked(name):
    plain = ''.join(c for c in unicodedata.normalize('NFKD', name.lower()) if not unicodedata.category(c).startswith('M')).translate(LOOKALIKE)
    for version in (plain, plain.translate(INSTEAD)):
        words = re.findall(r'[^\W_]+', version)
        if words and max(map(len, words)) <= 2: words = [''.join(words)]  # f u c k
        spaced = FINE.sub(' - ', ' '.join(words))
        if ANYWHERE.search(spaced) or ALONE.search(spaced): return True
    return False


def text(value, most):
    """Plain visible letters only: no control, direction or invisible characters, no towers of accents."""
    kept, accents = [], 0
    for c in unicodedata.normalize('NFC', value):
        accents = accents + 1 if unicodedata.category(c).startswith('M') else 0
        if c.isprintable() and accents <= 2: kept.append(c)
    return ''.join(kept).strip()[:most].strip()


# ponytail: a replay proves the inputs were played by the real rules, not that a person played them. Bots and slow motion still pass.
def replay(run):
    """The true score of a run, or ValueError when it does not play out as claimed."""
    asked = json.dumps({k: run.get(k) for k in ('seed', 'steps', 'log')})
    if type(run.get('seed')) is not int or not 0 <= run['seed'] < 2**31: raise ValueError('no seed')
    if not turn.acquire(timeout=QUEUE): raise Busy
    try: done = subprocess.run([NODE, '--max-old-space-size=512', os.path.join(HERE, 'replay.js')], input=asked.encode(), capture_output=True, timeout=REPLAY)
    except subprocess.TimeoutExpired: raise ValueError('took too long')
    finally: turn.release()
    if done.returncode: raise RuntimeError(done.stderr.decode(errors='replace')[-500:])
    score = json.loads(done.stdout)
    if score is None: raise ValueError('did not play out')
    return score


class Handler(SimpleHTTPRequestHandler):
    timeout = 10

    def __init__(self, *args): super().__init__(*args, directory=HERE)

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        if urlsplit(self.path).path in ('/', '/index.html'):  # only our own scripts run, whatever text ends up on the page
            with open(os.path.join(HERE, 'index.html'), encoding='utf-8') as f: inline = re.findall('<script>(.*?)</script>', f.read(), re.S)
            hashes = ' '.join(f"'sha256-{base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()}'" for code in inline)
            self.send_header('Content-Security-Policy', f"default-src 'none'; script-src 'self' {hashes}; style-src 'unsafe-inline' https://fonts.googleapis.com; "
                             "font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
        super().end_headers()

    def reply(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        for header in (('Content-Type', 'application/json'), ('Cache-Control', 'no-store'), ('Content-Length', str(len(body)))): self.send_header(*header)
        self.end_headers()
        self.wfile.write(body)

    def send_head(self):  # only the game's own files, never this one or the scores
        if urlsplit(self.path).path not in PAGES: return self.send_error(404)
        return super().send_head()

    def visitor(self):  # we only listen to this machine, so the last address was added by our own web server
        try: who = ipaddress.ip_address((self.headers.get('X-Forwarded-For') or self.client_address[0]).split(',')[-1].strip())
        except ValueError: return self.client_address[0]
        return str(who if who.version == 4 else ipaddress.ip_network((int(who), 64), strict=False))

    def do_GET(self):
        if urlsplit(self.path).path != '/scores': return super().do_GET()
        if not allowed(self.visitor(), 'ask'): return self.reply({'error': 'too many requests'}, 429)
        with closing(database()) as db:
            rows = db.execute('SELECT n, name, kills, time, best FROM runs ORDER BY kills DESC, n LIMIT ?', (SHOWN,)).fetchall()
        self.reply([dict(zip(('n', 'name', 'kills', 'time', 'best'), (n, '' if blocked(name) else name, *rest))) for n, name, *rest in rows])

    def do_POST(self):
        if self.path != '/scores': return self.send_error(404)
        if not allowed(self.visitor(), 'ask'): return self.reply({'error': 'too many requests'}, 429)
        try:
            size = int(self.headers.get('Content-Length', ''))
            if not 0 < size <= BODY: raise ValueError('wrong size')
            run = json.loads(self.rfile.read(size))
            if type(run) is not dict or type(run.get('id')) is not str or type(run.get('name')) is not str: raise ValueError('not a run')
            key, name = run['id'], text(run['name'], NAME)
            if not re.fullmatch('[0-9a-f-]{36}', key): raise ValueError('wrong id')
            named = not blocked(name)
            if not named: name = ''
            with closing(database()) as db, db: known = db.execute('UPDATE runs SET name = ? WHERE id = ?', (name, key)).rowcount
            if not known and not allowed(self.visitor(), 'replay'): return self.reply({'error': 'too many runs'}, 429)
            score = None if known else replay(run)
            with closing(database()) as db, db:
                if score: db.execute('INSERT INTO runs (id, seed, name, kills, time, best) VALUES (?, ?, ?, ?, ?, ?)', (key, run['seed'], name, score['kills'], score['time'], score['best']))
                answer = {**self.place(db, key), 'named': named}
        except (ValueError, RecursionError, sqlite3.IntegrityError): return self.reply({'error': 'not a valid run'}, 400)
        except Busy: return self.reply({'error': 'busy, try again later'}, 503)
        self.reply(answer)

    def place(self, db, key):
        n, kills = db.execute('SELECT n, kills FROM runs WHERE id = ?', (key,)).fetchone()
        place = db.execute('SELECT count(*) FROM runs WHERE kills > ? OR (kills = ? AND n <= ?)', (kills, kills, n)).fetchone()[0]
        db.execute('DELETE FROM runs WHERE n NOT IN (SELECT n FROM runs ORDER BY kills DESC, n LIMIT ?)', (KEPT,))
        return {'n': n, 'place': place}


def make(port): return ThreadingHTTPServer(('127.0.0.1', port), Handler)


if __name__ == '__main__':
    if not shutil.which(NODE): sys.exit(f'{NODE} not found. Install Node.js, or name it in the NODE variable.')
    make(int(sys.argv[1]) if len(sys.argv) > 1 else 8391).serve_forever()
