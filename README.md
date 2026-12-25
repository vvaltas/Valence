# Valence

A survivors-style roguelike where you build a molecule, one fragment at a time. Plain HTML, CSS and JavaScript: no build step and nothing to install with npm or pip.

## Try it on your computer

You need Python 3.9 or newer and Node.js 20 or newer.

```bash
python3 server.py
```

Then open http://localhost:8391.

## What hosting needs

| | Game only | Game with the global leaderboard |
|---|---|---|
| Hosting | Any static host | A server where you can run programs, such as a VPS |
| Python | no | 3.9 or newer, standard library only |
| Node.js | no | 20 or newer, installed for the whole system |
| Memory | no | 1 GB free is comfortable: two runs are checked at once, each capped at 512 MB |
| Web server | the host's own | Caddy or nginx in front, for HTTPS |
| Storage | about 300 KB | the same, plus one small file for the scores (at most 1,000 runs) |

Players need a current browser. The fonts come from Google Fonts; without them the game falls back to other fonts.

## Game only

Upload these six files into one folder:

`index.html` `data.js` `lattice.js` `build.js` `game.js` `view.js`

Everything works except the leaderboard, which says it can't be reached.

## With the leaderboard

`server.py` serves the game and the scores. It plays every submitted run again with Node.js and only trusts that result, so the leaderboard can't run on a static host.

These steps are for a Linux server with systemd, and use `valence.example.com` as the address. Point that name at your server first (a DNS `A` record).

**1. Get the files**

```bash
sudo git clone https://github.com/vvaltas/Valence.git /opt/valence
```

While the repository is private, the server needs access to it: sign in with `gh auth login`, add a deploy key, or copy the folder over yourself.

**2. Keep it running.** Save this as `/etc/systemd/system/valence.service`:

```ini
[Unit]
Description=Valence
After=network.target

[Service]
ExecStart=/usr/bin/python3 /opt/valence/server.py 8391
Environment=NODE=/usr/bin/node
Environment=SCORES=/var/lib/valence/scores.db
DynamicUser=yes
StateDirectory=valence
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

If `which node` prints something else, use that path for `NODE`. A Node.js inside a home folder (nvm) won't work here.

```bash
sudo systemctl enable --now valence
```

**3. Put a web server in front.** `server.py` only listens to its own machine, on purpose. With Caddy, which also sets up HTTPS by itself:

```
valence.example.com {
    reverse_proxy 127.0.0.1:8391
}
```

With nginx, inside a `server` block that already has HTTPS:

```nginx
location / {
    proxy_pass http://127.0.0.1:8391;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 4m;
    proxy_read_timeout 180s;
}
```

All three extra nginx lines matter. Without the first, all players share one rate limit. Without the others, long runs are refused or time out.

If Cloudflare or another proxy sits in front of your web server, set that web server up to pass on the visitor's real address, or players will share rate limits.

**A folder instead of a subdomain**, such as `example.com/valence/`, works too. Strip the folder name before passing requests on, and keep the slash at the end of the address:

```
redir /valence /valence/
handle_path /valence/* {
    reverse_proxy 127.0.0.1:8391
}
```

## Looking after it

- **Back up** `/var/lib/valence/scores.db`. It is the whole leaderboard.
- **Update** with `sudo git -C /opt/valence pull`, then `sudo systemctl restart valence`. Runs started on the old version may be refused if the rules changed.
- **After changing a `.js` file**, raise the `?v=` number in `index.html`, so browsers fetch the new one.
- **Blocked names** are listed in `blocked.txt`. Restart after changing it.
- **Game balance** is all in `data.js`. Limits for the leaderboard are at the top of `server.py`.

## Tests

```bash
node test.js
```

```bash
python3 test_server.py
```
