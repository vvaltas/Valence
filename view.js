// Canvas drawing, camera and sound. Reads the game's state, never changes it.
const createView = (DATA, lattice, canvas) => {
  const V = DATA.VIEW, ctx = canvas.getContext('2d', { alpha: false }), TAU = 2 * Math.PI;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const camera = { x: 0, y: 0, scale: 0 };
  let width = 0, height = 0, lastTime = 0;

  let ratio = 1, quality = 1, slow = 0, counted = 0; // ratio: canvas pixels per screen unit
  const resize = () => {
    width = canvas.clientWidth; height = canvas.clientHeight;
    const full = Math.min(devicePixelRatio || 1, Math.sqrt(V.sharp.mostPixels / Math.max(1, width * height)));
    ratio = Math.min(full, Math.max(V.sharp.least, full * quality));
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.reset?.(); // whatever the last frame left behind, such as see-through paint, must not reach this one
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  };

  // Told how long every frame took. A computer that cannot keep up gets fewer pixels to draw.
  const pace = (seconds) => {
    if (seconds > 0.4) return; // the page was hidden
    counted++; slow += seconds > V.sharp.slowFrame;
    if (counted < V.sharp.frames) return;
    if (slow / counted > V.sharp.share && ratio > V.sharp.least) quality *= V.sharp.step;
    counted = slow = 0;
  };

  const places = new Map();
  const at = (key) => { // lattice.posOf, remembered
    let place = places.get(key);
    if (!place) places.set(key, place = lattice.posOf(key));
    return place;
  };
  const ends = (bond) => bond.split('|').map(at);
  const middle = (keys) => keys.map(at).reduce(([x, y], p) => [x + p[0] / keys.length, y + p[1] / keys.length], [0, 0]);

  // Scale and center that fit these sites into w × h
  const fit = (keys, w, h, maxScale, margin = V.fitMargin) => {
    const points = keys.map(at);
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return {
      x: (left + right) / 2, y: (top + bottom) / 2,
      scale: Math.min(maxScale, w / (right - left + 2*margin), h / (bottom - top + 2*margin)),
    };
  };
  const moveCamera = (target, elapsed) => {
    const ease = still.matches || camera.scale === 0 ? 1 : 1 - Math.exp(-Math.max(0, elapsed) / V.cameraSeconds);
    for (const k of ['x', 'y', 'scale']) camera[k] += (target[k] - camera[k]) * ease;
  };

  const toScreen = (key) => {
    const [x, y] = at(key);
    return [width / 2 + (x - camera.x) * camera.scale, height / 2 + (y - camera.y) * camera.scale];
  };
  const bondMiddle = (key) => {
    const [[ax, ay], [bx, by]] = key.split('|').map(toScreen);
    return [(ax + bx) / 2, (ay + by) / 2];
  };
  // The nearest target to a tap: items are { x, y, ... } in screen pixels
  const nearest = (x, y, items) => {
    let best = null, bestDistance = Math.max(V.tapRadius, V.atomRadius * camera.scale);
    for (const item of items) {
      const distance = Math.hypot(item.x - x, item.y - y);
      if (distance <= bestDistance) { bestDistance = distance; best = item; }
    }
    return best;
  };

  // --- small drawing helpers ---
  const mix = (from, to, part) => {
    const a = parseInt(from.slice(1), 16), b = parseInt(to.slice(1), 16);
    return `#${[16, 8, 0].map((n) => Math.round((a >> n & 255) * (1 - part) + (b >> n & 255) * part).toString(16).padStart(2, '0')).join('')}`;
  };
  const disc = (c, x, y, r, color) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = color; c.fill(); };
  const hoop = (c, x, y, r, w, color) => { c.beginPath(); c.arc(x, y, Math.max(0, r), 0, TAU); c.lineWidth = w; c.strokeStyle = color; c.stroke(); };
  const line = (c, ax, ay, bx, by, w, color) => {
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by);
    c.lineWidth = w; c.strokeStyle = color; c.lineCap = 'round'; c.stroke();
  };
  const shape = (c, points, fill, w = 0, color = V.ink) => {
    c.beginPath(); for (const [x, y] of points) c.lineTo(x, y); c.closePath();
    if (w) { c.lineWidth = w; c.lineJoin = 'round'; c.strokeStyle = color; c.stroke(); }
    if (fill) { c.fillStyle = fill; c.fill(); }
  };
  const write = (c, text, x, y, size, color = V.paper) => {
    c.font = `800 ${size}px ${V.font}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = color; c.fillText(text, x, y);
  };
  // Points on a circle, alternating between the given distances
  const star = (count, ...reaches) => Array.from({ length: count * reaches.length }, (_, n) => {
    const angle = n * TAU / (count * reaches.length), reach = reaches[n % reaches.length];
    return [Math.cos(angle) * reach, Math.sin(angle) * reach];
  });

  // --- sprites: pictures painted once per zoom level, then stamped ---
  const sprites = new Map();
  let level = 1; // pixels per world unit
  canvas.addEventListener('contextrestored', () => { sprites.clear(); ground = null; }); // the graphics card was reset
  const setLevel = (scale, pixels = ratio) => { level = 2 ** (Math.ceil(Math.log2(scale * pixels) * V.spriteSteps) / V.spriteSteps); };
  document.fonts?.addEventListener('loadingdone', () => sprites.clear()); // letters painted before the font arrived
  const sprite = (name, half, paint) => {
    const id = `${name}@${level}`;
    let image = sprites.get(id);
    if (image) return image;
    if (sprites.size >= V.maxSprites) sprites.clear();
    image = document.createElement('canvas');
    image.width = image.height = Math.ceil(2 * half * level);
    const c = image.getContext('2d');
    c.scale(image.width / (2 * half), image.width / (2 * half)); c.translate(half, half);
    paint(c);
    sprites.set(id, image);
    return image;
  };
  const stamp = (c, name, half, paint, x, y, scale = 1, angle = 0) => {
    const image = sprite(name, half, paint), size = half * scale;
    if (!angle) { c.drawImage(image, x - size, y - size, 2 * size, 2 * size); return; }
    c.save(); c.translate(x, y); c.rotate(angle);
    c.drawImage(image, -size, -size, 2 * size, 2 * size);
    c.restore();
  };

  // Soft light around a point. Light adds up, so crossing attacks get brighter instead of hiding each other.
  const glow = (c, x, y, r, color, strength = 1) => {
    if (strength <= 0.01) return;
    const before = c.globalAlpha;
    c.globalCompositeOperation = 'lighter'; c.globalAlpha = before * Math.min(1, strength);
    stamp(c, `glow ${color}`, 32, (s) => {
      const light = s.createRadialGradient(0, 0, 0, 0, 0, 32);
      light.addColorStop(0, `${color}c0`); light.addColorStop(0.35, `${color}50`); light.addColorStop(1, `${color}00`);
      disc(s, 0, 0, 32, light);
    }, x, y, r / 32);
    c.globalCompositeOperation = 'source-over'; c.globalAlpha = before;
  };

  // A glossy plastic ball around the origin
  const paintBall = (c, r, color, outline = V.outline, edge = V.ink) => {
    const shade = c.createRadialGradient(-r*0.35, -r*0.45, r*0.05, 0, 0, r);
    shade.addColorStop(0, mix(color, '#ffffff', 0.42)); shade.addColorStop(0.5, color); shade.addColorStop(1, mix(color, '#000000', 0.28));
    disc(c, 0, 0, r - outline / 2, shade);
    c.beginPath(); c.arc(0, 0, r * 0.8, 0.35, 1.7); c.lineWidth = r * 0.09; c.lineCap = 'round'; c.strokeStyle = 'rgba(255,255,255,.28)'; c.stroke();
    hoop(c, 0, 0, r - outline / 2, outline, edge);
    c.beginPath(); c.ellipse(-r*0.36, -r*0.56, r*0.34, r*0.17, -0.55, 0, TAU);
    c.fillStyle = 'rgba(255,255,255,.75)'; c.fill();
  };
  const paintAngryEyes = (c, r, y = -r*0.12) => {
    for (const side of [-1, 1]) {
      const x = side * r * 0.4, size = r * 0.32, cut = side > 0 ? [-1.0, 3.35] : [-0.21, 4.14]; // flat slanted top
      c.beginPath(); c.arc(x, y, size, ...cut); c.closePath();
      c.fillStyle = '#fff'; c.fill(); c.lineWidth = r * 0.09; c.lineJoin = 'round'; c.strokeStyle = V.ink; c.stroke();
      disc(c, x - side*r*0.06, y + r*0.09, r * 0.13, V.ink);
    }
  };

  // --- pieces of a molecule, in world units on context c ---
  // Healthy bonds are dark; damage turns them red, quickly so a first hit shows
  const bondColor = (bond) => mix(V.bondHurt, V.ink, Math.min(1, Math.max(0, bond.hp / bond.maxHp)) ** 3);
  const drawBond = (c, key, order, dashed, color = V.ink) => {
    const [[ax, ay], [bx, by]] = ends(key);
    const nx = -(by - ay) / DATA.BOND_LENGTH, ny = (bx - ax) / DATA.BOND_LENGTH;
    const rod = (shift, w) => {
      line(c, ax + nx*shift, ay + ny*shift, bx + nx*shift, by + ny*shift, w, color);
      const shine = shift - Math.sign(ny - nx || 1) * w * 0.2;
      line(c, ax + nx*shine, ay + ny*shine, bx + nx*shine, by + ny*shine, w * 0.22, V.bondShine);
    };
    if (order === 2) { rod(V.doubleGap, V.doubleWidth); rod(-V.doubleGap, V.doubleWidth); return; }
    if (!dashed) { rod(0, V.bondWidth); return; }
    c.setLineDash([1, V.bondWidth * 1.4]);
    line(c, ax, ay, bx, by, V.bondWidth * 0.8, color);
    c.setLineDash([]);
  };
  // `charge` (0 to 1) fills the ring until its next shockwave
  const drawRing = (c, ring, charge = 0, filled = false) => {
    const [x, y] = middle(ring), r = DATA.BOND_LENGTH * V.ringInset;
    if (!filled) shape(c, ring.map(at), V.paper);
    if (charge > 0) disc(c, x, y, r * charge, V.charge);
    hoop(c, x, y, r, V.doubleWidth, V.ink);
    if (charge >= 1) glow(c, x, y, r * V.glow, V.charge, 0.8);
  };
  // The core looks where it is going and blinks now and then
  const drawCoreFace = (c, x, y, r, look, lost) => {
    const shut = !still.matches && lastTime % V.blink.every < V.blink.seconds;
    for (const side of [-1, 1]) {
      const ex = x + side*r*0.38, ey = y - r*0.15;
      if (lost) { for (const slant of [-1, 1]) line(c, ex - r*0.17, ey - slant*r*0.17, ex + r*0.17, ey + slant*r*0.17, r*0.12, '#fff'); continue; }
      if (shut) { line(c, ex - r*0.22, ey, ex + r*0.22, ey, r*0.12, '#fff'); continue; }
      disc(c, ex, ey, r*0.31, '#fff');
      disc(c, ex + look.x*r*0.12, ey + look.y*r*0.12, r*0.17, V.ink);
      disc(c, ex + look.x*r*0.12 - r*0.05, ey + look.y*r*0.12 - r*0.06, r*0.055, '#fff');
    }
  };
  const ahead = { x: 0, y: 0.3 };
  const kicks = new Map(); // atoms thrown back by firing or by a blow, for this frame
  const drawAtom = (c, key, el, isCore, scale = 1, look = ahead, lost = false) => {
    let [x, y] = at(key);
    const r = V.atomRadius, kick = kicks.get(key);
    if (kick) { x += kick.x; y += kick.y; scale *= kick.scale; }
    stamp(c, `atom ${el} ${isCore}`, r + 1, (s) => {
      paintBall(s, r, V.atomColors[el]);
      const label = V.atomLabels[el] || el;
      write(s, label, 0, isCore ? r*0.56 : r*0.08, isCore || label.length > 1 ? V.smallLabelSize : V.labelSize);
    }, x, y, scale);
    if (isCore) drawCoreFace(c, x, y, r * scale, look, lost);
  };
  // A white edge around the whole molecule keeps it readable in a crowd
  const halos = new WeakMap();
  const drawHalo = (c, mol, grow, color = V.paper) => {
    let halo = halos.get(mol);
    if (halo?.size !== mol.atoms.size + mol.bonds.size) {
      halo = { size: mol.atoms.size + mol.bonds.size, rods: new Path2D(), dots: new Path2D() };
      for (const key of mol.bonds.keys()) { const [a, b] = ends(key); halo.rods.moveTo(...a); halo.rods.lineTo(...b); }
      for (const key of mol.atoms.keys()) { const [x, y] = at(key); halo.dots.moveTo(x + V.atomRadius, y); halo.dots.arc(x, y, V.atomRadius, 0, TAU); }
      halos.set(mol, halo);
    }
    c.strokeStyle = c.fillStyle = color; c.lineCap = 'round';
    c.lineWidth = V.bondWidth + 2 * grow; c.stroke(halo.rods);
    c.lineWidth = 2 * grow; c.stroke(halo.dots); c.fill(halo.dots);
  };
  // Halo, ring floors and healthy bonds only change with the molecule, so they are painted once
  const bodies = new WeakMap();
  const drawBody = (mol, grow) => {
    const id = `${mol.atoms.size + mol.bonds.size} ${level}`;
    let kept = bodies.get(mol);
    if (kept?.id !== id) bodies.set(mol, kept = { id, pictures: new Map() });
    let body = kept.pictures.get(grow);
    if (!body) {
      const points = [...mol.atoms.keys()].map(at), edge = V.atomRadius + grow + 2, xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
      const x = Math.min(...xs) - edge, y = Math.min(...ys) - edge, w = Math.max(...xs) + edge - x, h = Math.max(...ys) + edge - y;
      const picture = document.createElement('canvas'), c = picture.getContext('2d');
      picture.width = Math.ceil(w * level); picture.height = Math.ceil(h * level);
      c.scale(picture.width / w, picture.height / h); c.translate(-x, -y);
      drawHalo(c, mol, grow);
      for (const ring of mol.rings.values()) shape(c, ring.map(at), V.paper);
      for (const [key, bond] of mol.bonds) drawBond(c, key, bond.order);
      kept.pictures.set(grow, body = { picture, x, y, w, h });
    }
    ctx.drawImage(body.picture, body.x, body.y, body.w, body.h);
  };
  const drawMol = (c, mol, { halo = V.halo, bounce, look, lost, charges } = {}) => {
    if (c === ctx && halo) {
      drawBody(mol, halo);
      for (const [id, ring] of mol.rings) drawRing(c, ring, charges?.(id), true);
      for (const [key, bond] of mol.bonds) if (bond.hp < bond.maxHp) drawBond(c, key, bond.order, false, bondColor(bond));
    } else {
      if (halo) drawHalo(c, mol, halo);
      for (const [id, ring] of mol.rings) drawRing(c, ring, charges?.(id));
      for (const [key, bond] of mol.bonds) drawBond(c, key, bond.order, false, bondColor(bond));
    }
    for (const [key, atom] of mol.atoms) drawAtom(c, key, atom.el, atom.pieceId === 0, bounce ? bounce(key) : 1, look, lost);
  };

  // Crystals under a polarizing microscope: hexagons cut into six facets, painted once and repeated
  let ground = null;
  const paintGround = () => {
    const R = V.hexagonRadius, columns = 4, rows = 4, w = R * Math.sqrt(3) * columns, h = R * 1.5 * rows;
    const picture = document.createElement('canvas'), c = picture.getContext('2d');
    picture.width = Math.round(w * ratio); picture.height = Math.round(h * ratio);
    c.scale(picture.width / w, picture.height / h);
    c.fillStyle = V.ground; c.fillRect(0, 0, w, h);
    const chance = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
    for (let row = -1; row <= rows; row++) for (let col = -1; col <= columns; col++) {
      const x = (col + (((row % 2) + 2) % 2) / 2) * w / columns, y = row * h / rows, id = (((row + rows) % rows) * columns + ((col + columns) % columns)) * 6;
      for (let n = 0; n < 6; n++) {
        const roll = chance(id + n), corner = (k) => [x + R * Math.sin(k * TAU / 6), y + R * Math.cos(k * TAU / 6)];
        const color = roll < V.glintShare ? V.glints[Math.floor(roll / V.glintShare * V.glints.length)] : V.facets[Math.floor(chance(id + n + 0.5) * V.facets.length)];
        shape(c, [[x, y], corner(n), corner(n + 1)], color, 0.6, color);
      }
    }
    return { pattern: ctx.createPattern(picture, 'repeat'), w: picture.width, h: picture.height, ratio };
  };
  const drawGround = (time, offsetX = 0, offsetY = 0) => {
    if (ground?.ratio !== ratio) ground = paintGround();
    const drift = still.matches ? 0 : time * V.hexagonDrift, wrap = (n, size) => ((n % size) + size) % size;
    ground.pattern.setTransform(new DOMMatrix([1, 0, 0, 1, wrap(offsetX * ratio, ground.w), wrap((offsetY + drift) * ratio, ground.h)]));
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = V.ground; ctx.fillRect(0, 0, canvas.width, canvas.height); // covers the last frame even if the picture is lost
    ctx.fillStyle = ground.pattern; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  };

  const drawBar = (c, x, y, w, h, part, color) => {
    c.fillStyle = V.ink; c.fillRect(x - w/2 - 1.5, y - h/2 - 1.5, w + 3, h + 3);
    c.fillStyle = V.paper; c.fillRect(x - w/2, y - h/2, w, h);
    c.fillStyle = color; c.fillRect(x - w/2, y - h/2, w * Math.min(1, Math.max(0, part)), h);
  };
  // A small bar beside every damaged bond: how much is left before it breaks
  const drawHealthBars = (c, mol) => {
    for (const [key, bond] of mol.bonds) {
      if (bond.hp >= bond.maxHp - 0.01) continue;
      const [x, y] = middle(key.split('|'));
      drawBar(c, x, y, V.healthBar.width, V.healthBar.height, bond.hp / bond.maxHp, V.bondHurt);
    }
  };

  let shakeSize = 0, shakeUntil = 0;
  const shakeBy = (size) => {
    if (!size || still.matches || (lastTime < shakeUntil && size < shakeSize)) return;
    shakeSize = size; shakeUntil = lastTime + V.shake.seconds;
  };
  const shake = (kind, detail) => shakeBy(V.shake.by[detail] || V.shake.by[kind]);
  // Center the camera on context ctx, in world units
  const enterWorld = (x = camera.x, y = camera.y, scale = camera.scale) => {
    setLevel(scale);
    ctx.translate(width / 2, height / 2); ctx.scale(scale, scale); ctx.translate(-x, -y);
  };

  // --- celebrating an attached piece, in build mode ---
  let party = null;
  const celebrate = ({ attached = [], rings = [], synergies = [] }) => { party = { attached, rings, synergies, start: lastTime, far: null }; };
  // Bonds between each atom and the new ones, so the bounce travels outward
  const stepsFrom = (mol, keys) => {
    const far = new Map(keys.map((key) => [key, 0]));
    for (const [key, steps] of far) {
      for (const n of lattice.neighborKeys(key)) if (!far.has(n) && mol.bonds.has(lattice.bondKey(key, n))) far.set(n, steps + 1);
    }
    return far;
  };
  const bounceAt = (time) => (key) => {
    const { size, wait, fade, speed, reach } = V.party.bounce, steps = party.far.get(key), t = time - party.start - steps * wait;
    return steps === undefined || t < 0 ? 1 : 1 + size * reach ** steps * Math.exp(-t * fade) * Math.sin(t * speed);
  };
  // White flash over a ring, then its outline growing outward
  const drawRingFlash = (c, keys, part) => {
    const [x, y] = middle(keys), points = keys.map(at), grow = still.matches ? 0.12 : 0.9 * (1 - (1 - part) ** 3);
    c.globalAlpha = 1 - part;
    if (!still.matches) shape(c, points, '#fff', 6, '#fff');
    const outline = points.map(([px, py]) => [x + (px - x) * (1 + grow), y + (py - y) * (1 + grow)]);
    shape(c, outline, null, 9 * (1 - part * 0.6), V.waveColors[1]);
    shape(c, outline, null, 5 * (1 - part * 0.6), '#fff');
    c.globalAlpha = 1;
  };
  // A line drawn along the atoms, reaching the last one when part is 1
  const drawTrace = (c, keys, part, color) => {
    const points = keys.map(at), whole = part * (points.length - 1), done = Math.min(points.length - 2, Math.floor(whole));
    if (points.length < 2) return;
    const [ax, ay] = points[done], [bx, by] = points[done + 1], rest = whole - done;
    const path = [...points.slice(0, done + 1), [ax + (bx - ax) * rest, ay + (by - ay) * rest]];
    c.lineCap = c.lineJoin = 'round';
    for (const [w, style] of [[V.party.traceWidth + 5, V.ink], [V.party.traceWidth, color], [V.party.traceWidth * 0.35, '#fff']]) {
      c.beginPath(); for (const [x, y] of path) c.lineTo(x, y);
      c.lineWidth = w; c.strokeStyle = style; c.stroke();
    }
  };
  const drawParty = (c, mol, time) => {
    const t = time - party.start, here = (keys) => keys.every((key) => mol.atoms.has(key));
    for (const ring of party.rings) if (here(ring) && t < V.party.ringSeconds) drawRingFlash(c, ring, t / V.party.ringSeconds);
    party.synergies.forEach(({ kind, atoms }, n) => {
      const part = (t - n * V.party.traceWait) / V.party.traceSeconds;
      if (part <= 0 || !here(atoms)) return;
      c.globalAlpha = Math.min(1, Math.max(0, (V.party.seconds - t) / V.party.fadeSeconds));
      drawTrace(c, atoms, still.matches ? 1 : Math.min(1, part), V.synergyColors[kind] || V.gold);
      c.globalAlpha = 1;
    });
  };

  // --- one frame of build mode ---
  const draw = (state, pose, changes, time) => {
    resize();
    if (!width || !height) return;
    const { mol } = state;
    moveCamera(fit([...mol.atoms.keys(), ...(pose ? pose.atoms.map((a) => a.key) : [])], width, height, V.maxScale), time - lastTime);
    lastTime = time;
    if (party && (time - party.start > V.party.seconds || !party.attached.every((key) => mol.atoms.has(key)))) party = null;
    if (party) party.far ??= stepsFrom(mol, party.attached);
    drawGround(time);
    kicks.clear();

    ctx.save();
    enterWorld();
    const pulse = still.matches ? 0.5 : 0.5 + 0.5 * Math.sin(time * TAU / V.slotPulseSeconds);

    drawHalo(ctx, mol, V.halo);
    if (changes) {
      ctx.globalAlpha = V.previewAlpha;
      for (const ring of changes.ringsClosed) drawRing(ctx, ring);
      ctx.globalAlpha = 1;
    }
    if (!state.pruning) {
      for (const key of state.slots) {
        if (pose && pose.atoms.some((a) => a.key === key)) continue;
        const [x, y] = at(key);
        disc(ctx, x, y, V.slotRadius + 2 + 4 * pulse, 'rgba(181,155,255,.35)');
        disc(ctx, x, y, V.slotRadius, V.paper);
        hoop(ctx, x, y, V.slotRadius, V.outline, V.ink);
        line(ctx, x - 3, y, x + 3, y, 2, V.ink); line(ctx, x, y - 3, x, y + 3, 2, V.ink);
      }
    }
    if (pose) {
      const auto = new Set(changes.autoBonds);
      ctx.globalAlpha = V.previewAlpha;
      for (const [key, bond] of changes.after.bonds) if (!mol.bonds.has(key)) drawBond(ctx, key, bond.order, auto.has(key));
      ctx.globalAlpha = 1;
    }
    drawMol(ctx, mol, { halo: 0, bounce: party && !still.matches ? bounceAt(time) : null });
    if (pose) {
      ctx.globalAlpha = V.previewAlpha;
      for (const { key, el } of pose.atoms) drawAtom(ctx, key, el, false);
      ctx.globalAlpha = 1;
    }
    if (!pose && !state.pruning) drawHealthBars(ctx, mol);
    if (party) drawParty(ctx, mol, time);
    if (state.pruning) {
      for (const key of state.prunable) {
        const [x, y] = middle(key.split('|')), r = 2.6;
        disc(ctx, x, y, V.slotRadius * 0.75 + pulse, '#fff');
        hoop(ctx, x, y, V.slotRadius * 0.75 + pulse, 1.5, V.atomColors.O);
        line(ctx, x - r, y - r, x + r, y + r, 2, V.atomColors.O);
        line(ctx, x - r, y + r, x + r, y - r, 2, V.atomColors.O);
      }
    }
    ctx.restore();
  };

  // --- enemies ---
  const bossOf = (e) => DATA.BOSSES[e.type];
  const skinOf = (el) => V.enemyColors[el] || V.enemyColors.C;
  const elOf = (e) => e.el || (DATA.ENEMIES[e.type] || bossOf(e)).el;
  const radiusOf = (e) => e.radius || bossOf(e)?.radius || DATA.ENEMY_RADIUS * (e.elite ? DATA.ELITE.size : 1);
  // A radical is a shard of crystal: every spike has a lit and a dark side
  const paintSpikes = (c, r, color, count, reach, edge) => {
    const points = star(count, r * reach, r * 0.74), light = mix(color, '#ffffff', 0.38), dark = mix(color, V.ink, 0.18);
    if (edge) shape(c, points, null, V.outline * 2 + V.eliteEdge * 2, edge);
    shape(c, points, color, V.outline * 2.6);
    points.forEach(([x, y], n) => { if (n % 2 === 0) for (const [step, side] of [[-1, light], [1, dark]]) shape(c, [[0, 0], [x, y], points[(n + step + points.length) % points.length]], side); });
  };
  const paintEnemy = (c, r, el, color, edge) => {
    disc(c, 0, 0, r * 0.8, mix(color, V.ink, 0.72));
    if (edge) hoop(c, 0, 0, r * 0.8, V.eliteEdge * 0.8, edge);
    paintAngryEyes(c, r * 0.92, -r * 0.06);
    write(c, el, 0, r * 0.5, r * 0.5, mix(color, '#ffffff', 0.55));
  };
  const paintMouth = (c, r, y) => {
    const teeth = 5, w = r * 0.5, h = r * 0.13;
    const top = Array.from({ length: teeth + 1 }, (_, n) => [-w + 2 * w * n / teeth, y + (n % 2 ? h : -h)]);
    const bottom = top.map(([x, ty], n) => [x, ty + (n % teeth ? r * 0.2 : r * 0.04)]).reverse();
    shape(c, [...top, ...bottom], '#fff', r * 0.09);
  };
  const paintChlorine = (c, r, color) => {
    paintBall(c, r, color, V.outline * 2);
    paintAngryEyes(c, r, -r * 0.2);
    paintMouth(c, r, r * 0.27);
    write(c, 'Cl', 0, r * 0.74, r * 0.3);
  };
  // Ozone: three joined oxygens, the middle one with the face
  const OZONE = [[-0.62, 0.36, 0.5], [0.62, 0.36, 0.5], [0, -0.26, 0.62]]; // x, y, size; shares of its radius
  const paintOzone = (c, r, color) => {
    const [left, right, top] = OZONE.map(([x, y, size]) => [x * r, y * r, size * r]);
    for (const side of [left, right]) for (const [w, style] of [[r * 0.36, V.ink], [r * 0.24, '#fff']]) line(c, side[0], side[1], top[0], top[1], w, style);
    for (const [x, y, size] of [left, right, top]) {
      c.save(); c.translate(x, y);
      paintBall(c, size, color, V.outline * 2);
      if (size === top[2]) { paintAngryEyes(c, size, -size * 0.24); paintMouth(c, size, size * 0.2); }
      write(c, 'O', 0, size === top[2] ? size * 0.68 : size * 0.05, size === top[2] ? size * 0.4 : size * 0.95);
      c.restore();
    }
  };
  const paintFlame = (c, r, lean) => {
    for (const [size, color] of [[1, V.fire[0]], [0.62, V.fire[1]], [0.32, '#fff']]) {
      const w = r * 0.62 * size, h = r * 1.25 * size;
      c.beginPath(); c.moveTo(lean * w * 0.7, -h);
      c.bezierCurveTo(w * 0.5, -h * 0.5, w, -h * 0.2, w * 0.8, h * 0.1);
      c.bezierCurveTo(w * 0.6, h * 0.45, -w * 0.6, h * 0.45, -w * 0.8, h * 0.1);
      c.bezierCurveTo(-w, -h * 0.25, -w * 0.3, -h * 0.4, lean * w * 0.7, -h);
      if (size === 1) { c.lineWidth = 2.5; c.strokeStyle = V.ink; c.stroke(); }
      c.fillStyle = color; c.fill();
    }
  };
  const drawStatus = (c, e, r) => {
    if (e.rooted > 0) stamp(c, `rooted ${r}`, r * 1.6, (s) => { // clamped to the ground
      hoop(s, 0, 0, r * 1.2, r * 0.34, V.ink); hoop(s, 0, 0, r * 1.2, r * 0.16, V.rootColor);
      for (const [x, y] of star(4, r * 1.2)) { disc(s, x, y, r * 0.24, V.ink); disc(s, x, y, r * 0.13, '#fff'); }
    }, e.x, e.y);
    if (e.burning > 0) {
      const lean = still.matches || Math.floor(e.age / V.flameSeconds) % 2 ? 1 : -1;
      stamp(c, `flame ${r} ${lean}`, r * 1.4, (s) => paintFlame(s, r, lean), e.x, e.y - r * 0.95);
    }
    if (e.marked) {
      const y = e.y - r * 1.5 - (e.elite || e.boss ? 14 : 0);
      stamp(c, 'marked', 12, (s) => shape(s, [[-6, -5], [6, -5], [0, 5]], V.hostile, 5, '#fff'), e.x, y);
    }
  };
  const drawEnemy = (c, e) => {
    const el = elOf(e), r = radiusOf(e), boss = !!bossOf(e), color = skinOf(el);
    const edge = e.elite ? V.gold : null, hurt = !still.matches && e.sinceHurt < V.flashSeconds;
    const swell = hurt ? 1 + V.hurtSwell / (boss ? 3 : 1) : 1, turn = still.matches ? 0 : e.age;
    const skin = hurt ? mix(color, '#ffffff', boss ? 0.35 : 0.85) : color; // a boss is hit all the time, so it only lightens
    const id = `${el} ${r} ${!!edge} ${hurt}`, back = still.matches || !(e.sinceHurt < V.recoil.seconds) ? 0 : V.recoil.by * (1 - e.sinceHurt / V.recoil.seconds) / (boss ? 2 : 1);
    const x = e.x + (e.hitX || 0) * back + (e.warn > 0 && !still.matches ? 2 * Math.sin(e.age * 80) : 0), y = e.y + (e.hitY || 0) * back;
    const rush = e.charge || (e.phase === 'charge' && e.aim);
    if (rush) line(c, x - rush.x * r * 2.4, y - rush.y * r * 2.4, x, y, r * 1.3, `${color}88`);
    if (e.type === 'hydrogen') { // a bare hot point in two rings; nothing else looks like it
      const beat = still.matches ? 0 : Math.sin(e.age * 9);
      glow(c, x, y, r * 3.4, color, 0.9);
      stamp(c, `hunter ${r} ${hurt}`, r * 1.2, (s) => { disc(s, 0, 0, r * 0.95, V.ink); paintBall(s, r * 0.8, skin, 1.2); paintAngryEyes(s, r * 0.8, -r * 0.1); write(s, 'H', 0, r * 0.42, r * 0.5); }, x, y, swell);
      for (const n of [0, 1]) { c.beginPath(); c.ellipse(x, y, r * (1.7 + 0.12 * beat), r * 0.6, turn * 2.2 + n * TAU / 4, 0, TAU); c.lineWidth = 2; c.strokeStyle = n ? '#ffffff' : color; c.stroke(); }
      return;
    }
    if (e.type === 'antimatter') { // a hole with a burning rim: matter turned inside out
      const beat = still.matches ? 0 : Math.sin(e.age * 6);
      glow(c, x, y, r * (3.6 + 0.4 * beat), color, 1);
      stamp(c, `antimatter ${r} ${hurt}`, r * 1.8, (s) => { shape(s, star(9, r * 1.6, r * 1.05), '#ffffff', 3, color); disc(s, 0, 0, r, hurt ? '#ffffff' : '#000000'); write(s, 'e⁺', 0, 1, r * 1.05, hurt ? '#000000' : '#ffffff'); }, x, y, swell * (1 + 0.06 * beat));
      hoop(c, x, y, r * (2.3 - (still.matches ? 0 : (e.age * 0.9 % 1) * 1.1)), 1.5, '#ffffff'); // everything falls in
      return;
    }
    if (e.type === 'ozone') {
      OZONE.forEach(([ox, oy, size], n) => stamp(c, `o3 spikes ${r} ${n > 1} ${hurt}`, r * size * 1.6,
        (s) => paintSpikes(s, r * size, skin, 10, 1.42), x + ox * r, y + oy * r, swell, turn * (n % 2 ? -0.5 : 0.5)));
      stamp(c, `o3 ${r} ${hurt}`, r * 1.25, (s) => paintOzone(s, r, skin), x, y, swell);
    } else if (boss) {
      stamp(c, `boss back ${id}`, r * 1.75, (s) => paintSpikes(s, r, mix(skin, V.ink, 0.5), 9, 1.62), x, y, swell, -turn * 0.35);
      stamp(c, `boss spikes ${id}`, r * 1.5, (s) => paintSpikes(s, r, skin, 14, 1.34), x, y, swell, turn * 0.5);
      stamp(c, `boss ${id}`, r * 1.1, (s) => paintChlorine(s, r, skin), x, y, swell);
    } else {
      // One picture for each small turn of the spikes; after one spike's width it looks the same again
      const spikes = V.spikes[el] || 8, spin = Math.floor(turn * spikes / TAU * V.spinSteps) % V.spinSteps;
      stamp(c, `enemy ${id} ${spin}`, r * 1.75, (s) => {
        s.save(); s.rotate(spin / V.spinSteps * TAU / spikes); paintSpikes(s, r, skin, spikes, 1.5, edge); s.restore();
        paintEnemy(s, r, el, skin, edge);
      }, x, y, swell);
    }
    if (!boss) { // the lone electron that makes it a radical
      const angle = turn * -2.4 + r, reach = r * V.orbiter;
      stamp(c, `lone ${el}`, 5, (s) => { disc(s, 0, 0, 3.6, V.ink); disc(s, 0, 0, 2.3, mix(color, '#ffffff', 0.6)); }, x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, e.elite ? 1.6 : 1);
    }
    if (e.rooted > 0 || e.burning > 0 || e.marked) drawStatus(c, e, r);
    if (e.elite || boss) drawBar(c, e.x, e.y - r * 1.5 - 4, r * 1.7, boss ? 7 : 5, e.hp / e.maxHp, boss ? V.hostile : V.gold);
  };
  // What a boss is about to do: a lane it will charge along, or a ring of shots.
  // The shape fills up until it happens.
  const drawWarning = (c, e, arena) => {
    const spec = bossOf(e), r = radiusOf(e);
    if (!spec) return;
    const move = DATA.BOSS_MOVES[e.move], full = move.warn, ready = Math.min(1, Math.max(0, 1 - e.warn / full));
    const arrow = (px, w) => {
      c.beginPath(); c.moveTo(px - w*0.6, -w); c.lineTo(px, 0); c.lineTo(px - w*0.6, w);
      c.lineWidth = 6; c.lineJoin = c.lineCap = 'round'; c.strokeStyle = '#fff'; c.stroke();
    };
    c.save(); c.translate(e.x, e.y);
    if (e.move !== 'charge') {
      const reach = r * V.burstWarning;
      c.globalAlpha = 0.25; disc(c, 0, 0, reach, V.hostile); c.globalAlpha = 0.4; disc(c, 0, 0, reach * ready, V.hostile);
      c.globalAlpha = 1; hoop(c, 0, 0, reach, 3, V.hostile);
      for (let n = 0; n < 10; n++) { arrow(reach * 0.93, 7); c.rotate(TAU / 10); }
    } else {
      const { x, y } = e.aim, dx = arena ? e.x - arena.x : 0, dy = arena ? e.y - arena.y : 0, along = dx * x + dy * y;
      const wall = arena ? Math.sqrt(Math.max(0, along * along + arena.radius ** 2 - dx * dx - dy * dy)) - along : Infinity; // it turns at the glass
      const long = Math.min(wall, r + e.speed * move.faster * move.seconds);
      c.rotate(Math.atan2(y, x)); c.fillStyle = V.hostile;
      c.globalAlpha = 0.25; c.fillRect(0, -r, long, 2 * r); c.globalAlpha = 0.4; c.fillRect(0, -r, long * ready, 2 * r);
      c.globalAlpha = 1; c.lineWidth = 3; c.strokeStyle = V.hostile; c.strokeRect(0, -r, long, 2 * r);
      for (let px = r * 1.9; px < long; px += r * 1.1) arrow(px, r * 0.5);
    }
    c.restore();
  };

  // --- things around the molecule ---
  const paintBuckyball = (c, r) => { // white seams: a pentagon and the hexagons around it
    const w = r * 0.1, rim = (angle) => [Math.cos(angle) * r * 0.86, Math.sin(angle) * r * 0.86];
    shape(c, star(5, r * 0.36), V.ink, w, '#fff');
    for (let n = 0; n < 5; n++) {
      const angle = n * TAU / 5, [ox, oy] = [Math.cos(angle) * r * 0.66, Math.sin(angle) * r * 0.66];
      line(c, ox * 0.55, oy * 0.55, ox, oy, w, '#fff');
      for (const side of [-1, 1]) line(c, ox, oy, ...rim(angle + side * TAU / 14), w, '#fff');
      line(c, ...rim(angle + TAU / 14), ...rim(angle + TAU / 5 - TAU / 14), w, '#fff');
    }
  };
  const paintFerrocene = (c, r) => { // iron between two five-rings
    const plate = (y) => star(5, 1).map(([px, py]) => [py * r, y + px * r * 0.36]);
    for (const y of [-r * 0.72, r * 0.72]) shape(c, plate(y), '#fff', r * 0.65, '#fff');
    for (const y of [-r * 0.72, r * 0.72]) for (const [px, py] of plate(y)) line(c, 0, 0, px, py, r * 0.07, V.ink);
    for (const y of [r * 0.72, -r * 0.72]) {
      shape(c, plate(y), '#fff', r * 0.2);
      for (const [px, py] of plate(y)) disc(c, px, py, r * 0.17, V.ink);
    }
    paintBall(c, r * 0.5, V.iron);
    write(c, 'Fe', 0, r * 0.06, r * 0.46);
  };
  const drawSatellite = (c, kind, x, y, time, radius = DATA.EFFECTS[kind].radius) => {
    const r = Math.round(radius);
    if (kind === 'buckyball') {
      stamp(c, `buckyball ${r}`, r + 4, (s) => { disc(s, 0, 0, r + 3, '#fff'); paintBall(s, r, V.buckyball); }, x, y);
      stamp(c, `buckyball lines ${r}`, r, (s) => paintBuckyball(s, r), x, y, 1, still.matches ? 0.3 : time * 1.5);
    } else stamp(c, 'ferrocene', r * 1.5, (s) => paintFerrocene(s, r), x, y);
  };

  const drawPool = (c, { x, y, radius, age, life }) => {
    const wobble = still.matches ? 0 : age, size = radius * Math.min(1, 0.4 + age * 4);
    c.globalAlpha = Math.max(0, Math.min(1, (life - age) * 2)) * V.poolAlpha;
    c.beginPath();
    for (let n = 0; n < 24; n++) {
      const angle = n * TAU / 24, reach = size * (0.95 + 0.05 * Math.sin(n * TAU / 6 + wobble * 3));
      c.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
    }
    c.closePath(); c.fillStyle = V.acid[0]; c.fill(); c.lineWidth = 4; c.strokeStyle = V.acid[1]; c.stroke();
    for (let n = 0; n < 7; n++) {
      const beat = still.matches ? 0.5 : (age * 0.9 + n * 0.37) % 1, angle = n * 2.4, reach = size * (0.2 + 0.09 * n);
      hoop(c, x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, 2 + 6 * beat, 2 * (1 - beat) + 0.5, V.acid[2]);
    }
    c.globalAlpha = 1;
  };

  // Beaker, flask or crystal, about 30 units tall
  const CHEST_ART = {
    beaker: (c, color) => {
      shape(c, [[-12, -13], [12, -13], [11, 13], [-11, 13]], '#fff', 5);
      shape(c, [[-11.4, -2], [11.4, -2], [11, 13], [-11, 13]], color);
      line(c, -14, -14, 14, -14, 5, V.ink); line(c, -13, -14, 13, -14, 2, '#fff');
      for (const y of [-6, 1, 7]) line(c, 5, y, 10, y, 1.6, V.ink);
      for (const [x, y, r] of [[-5, 7, 2.4], [0, 2, 1.8], [-3, -7, 1.6]]) disc(c, x, y, r, y < -2 ? color : '#fff');
      line(c, -8, -9, -8, 9, 2, 'rgba(255,255,255,.8)');
    },
    flask: (c, color) => {
      shape(c, [[-5, -14], [5, -14], [5, -5], [15, 13], [-15, 13], [-5, -5]], '#fff', 5);
      shape(c, [[-7.3, 0], [7.3, 0], [15, 13], [-15, 13]], color);
      shape(c, [[-6, -19], [6, -19], [4.5, -12], [-4.5, -12]], V.cork, 4);
      for (const [x, y, r] of [[-5, 8, 2.4], [3, 4, 1.8], [7, 10, 2]]) disc(c, x, y, r, '#fff');
      line(c, -3, -8, -9, 6, 2, 'rgba(255,255,255,.8)');
    },
    crystal: (c, color) => {
      const shard = (x, w, top, bottom, tilt) => {
        c.save(); c.translate(x, 0); c.rotate(tilt);
        shape(c, [[0, top], [w, top + w], [w, bottom], [-w, bottom], [-w, top + w]], color, 5);
        shape(c, [[0, top], [0, bottom], [-w, bottom], [-w, top + w]], mix(color, '#ffffff', 0.5));
        shape(c, [[0, top], [w * 0.35, top + w], [-w * 0.35, top + w]], '#fff');
        c.restore();
      };
      shard(-9, 5, -8, 13, -0.35); shard(9, 5, -10, 13, 0.35); shard(0, 7, -20, 14, 0);
    },
  };
  const drawChestIcon = (c, kind, x, y, scale) => stamp(c, `chest ${kind}`, 25, (s) => CHEST_ART[kind](s, V.chestColors[kind]), x, y, scale);
  const drawChest = (c, { x, y, age, kind = 'beaker', flying }, time) => {
    const color = V.chestColors[kind], size = V.chestSize[kind], R = 26 * size;
    const fall = Math.min(1, age / DATA.CHEST.landTime), since = age - DATA.CHEST.landTime;
    const rings = (r, w, edge) => { hoop(c, x, y + 8, r, w + 4, edge); hoop(c, x, y + 8, r, w, '#fff'); };
    if (since < 0) { // a target that closes as the chest comes down
      disc(c, x, y + 8, R * fall, V.shadow);
      rings(still.matches ? R : R * (2.4 - 1.4 * fall), 2.5, V.ink);
    } else {
      if (since < V.landSeconds) {
        const part = since / V.landSeconds;
        c.globalAlpha = 1 - part; rings(still.matches ? R * 1.6 : R * (1 + 2 * Math.sqrt(part)), 5 * (1 - part) + 1, color); c.globalAlpha = 1;
      }
      const glow = still.matches ? 0.5 : 0.5 + 0.5 * Math.sin(time * 4);
      disc(c, x, y, R + 4 * glow, 'rgba(255,255,255,.5)'); hoop(c, x, y, R + 4 * glow, 3, color);
    }
    if (still.matches) { if (since >= 0) drawChestIcon(c, kind, x, y, size); return; }
    const bob = since < 0 || flying ? 0 : 2 * Math.sin(time * 5);
    drawChestIcon(c, kind, x, y - (1 - fall ** 2) * V.dropHeight + bob, size);
  };

  // --- powerups ---
  const POWER_ART = {
    magnet: (c, r, color) => { // a horseshoe
      for (const [w, style] of [[r * 0.62, V.ink], [r * 0.38, color]]) { c.beginPath(); c.moveTo(-r * 0.42, -r * 0.5); c.lineTo(-r * 0.42, r * 0.05); c.arc(0, r * 0.05, r * 0.42, TAU / 2, 0, true); c.lineTo(r * 0.42, -r * 0.5); c.lineWidth = w; c.lineCap = 'butt'; c.lineJoin = 'round'; c.strokeStyle = style; c.stroke(); }
      for (const x of [-r * 0.42, r * 0.42]) { c.fillStyle = V.paper; c.fillRect(x - r * 0.19, -r * 0.62, r * 0.38, r * 0.26); }
    },
    flash: (c, r, color) => shape(c, star(8, r * 0.78, r * 0.3), color, 2.5),
    catalyst: (c, r, color) => { for (const x of [-r * 0.32, r * 0.22]) shape(c, [[x - r * 0.28, -r * 0.52], [x + r * 0.32, 0], [x - r * 0.28, r * 0.52], [x - r * 0.02, 0]], color, 2.5); },
    freeze: (c, r, color) => {
      for (const [w, style] of [[r * 0.32, V.ink], [r * 0.15, color]]) for (let n = 0; n < 3; n++) {
        const a = n * TAU / 6, x = Math.cos(a) * r * 0.7, y = Math.sin(a) * r * 0.7;
        line(c, -x, -y, x, y, w, style);
        for (const side of [-0.9, 0.9]) for (const end of [0, TAU / 2]) {
          const bx = Math.cos(a + end) * r * 0.38, by = Math.sin(a + end) * r * 0.38;
          line(c, bx, by, bx + Math.cos(a + end + side) * r * 0.26, by + Math.sin(a + end + side) * r * 0.26, w * 0.8, style);
        }
      }
    },
    repair: (c, r, color) => { for (const [w, style] of [[r * 0.62, V.ink], [r * 0.36, color]]) { line(c, -r * 0.42, 0, r * 0.42, 0, w, style); line(c, 0, -r * 0.42, 0, r * 0.42, w, style); } },
  };
  const drawPower = (c, { kind, x, y, age }, time) => {
    const r = V.powerSize, color = V.powerColors[kind], left = DATA.POWER_DROPS.lasts - age, beat = still.matches ? 0 : Math.sin(time * 5);
    if (left < V.powerBlink && !still.matches && Math.floor(left * 6) % 2) return;
    glow(c, x, y, r * (3.6 + 0.4 * beat), color, 1);
    stamp(c, `power ${kind}`, r + 4, (s) => {
      shape(s, star(6, r), V.ground, 7, V.ink); shape(s, star(6, r), V.ground, 3.5, V.gold);
      POWER_ART[kind](s, r * 0.82, color);
    }, x, y + (still.matches ? 0 : 2.5 * beat), 1 + 0.06 * beat);
  };

  // --- shots ---
  const trails = new WeakMap(); // where each shot has just been, so curved flight leaves a curved ribbon
  const drawShot = (c, shot, time) => {
    const { x, y, vx, vy, radius } = shot, angle = Math.atan2(vy, vx);
    if (shot.hostile) { // unlike anything else on screen, so it is easy to dodge
      glow(c, x, y, radius * V.glow * 1.2, V.hostile, 0.8);
      stamp(c, `hostile ${radius}`, radius + 5, (s) => {
        disc(s, 0, 0, radius + 4, V.ink); disc(s, 0, 0, radius + 2.4, V.hostile); disc(s, 0, 0, radius * 0.72, '#ffffff'); disc(s, 0, 0, radius * 0.34, V.hostile);
      }, x, y, still.matches ? 1 : 1 + 0.12 * Math.sin(time * 14));
      return;
    }
    const style = shot.style || 'core', color = V.styles[style], long = V.shotLength[style] || 0.03;
    if (style !== 'core' && !still.matches) {
      const trail = trails.get(shot) || [];
      trail.push([x, y]); if (trail.length > V.trail) trail.shift();
      trails.set(shot, trail);
      for (let n = 1; n < trail.length; n++) { c.globalAlpha = 0.65 * n / trail.length; line(c, ...trail[n - 1], ...trail[n], radius * 1.3 * n / trail.length, color); }
      c.globalAlpha = 1;
    }
    glow(c, x, y, radius * V.glow * 1.5, color, 0.9);
    if (style === 'core') { // a bright bolt
      line(c, x - vx * long, y - vy * long, x, y, radius * 1.5, `${V.styles.wave}99`);
      line(c, x - vx * long * 0.6, y - vy * long * 0.6, x, y, radius, '#ffffff');
    } else if (style === 'burn') stamp(c, `burn ${radius}`, radius * 3, (s) => paintFlame(s, radius * 1.7, 0), x, y, 1, angle - TAU / 4);
    else stamp(c, `dart ${style} ${radius}`, radius * 2.2, (s) => { // a stinger, pointing where it flies
      shape(s, [[radius * 1.9, 0], [-radius * 1.1, radius], [-radius * 0.5, 0], [-radius * 1.1, -radius]], color, 2.5);
      shape(s, [[radius * 1.5, 0], [-radius * 0.5, 0], [-radius * 0.9, -radius * 0.7]], '#ffffff');
    }, x, y, 1, angle);
  };

  // --- effects ---
  const easeOut = (part) => 1 - (1 - part) ** 3;
  const partOf = (effect) => Math.min(1, effect.age / (effect.life ?? V.effectSeconds));
  const waveColor = (size) => V.waveColors[Math.min(V.waveColors.length, size) - 1];
  // Light on the ground; overlapping waves share it so they never hide the fight
  const drawWaveLight = (c, effect, waves) => {
    const { x, y, radius, size = 1 } = effect, part = partOf(effect), reach = Math.max(1, radius * (still.matches ? 1 : easeOut(part))), color = waveColor(size);
    const light = c.createRadialGradient(x, y, reach * 0.35, x, y, reach);
    light.addColorStop(0, `${color}00`); light.addColorStop(0.7, `${color}40`); light.addColorStop(1, color);
    c.globalAlpha = (1 - part) * Math.min(V.wave.maxLight, V.wave.light * (1 + V.wave.sizeLight * (size - 1))) / Math.sqrt(waves);
    disc(c, x, y, reach, light);
    c.globalAlpha = 1;
  };
  // Trace the outer edge of overlapping circles, so fused rings make one big wave
  const traceEdge = (c, circles, share) => {
    c.beginPath();
    for (const circle of circles) {
      const reach = circle.reach * share, others = circles.filter((other) => other !== circle);
      let last = null;
      for (let n = 0; n <= V.wave.steps; n++) {
        const angle = n * TAU / V.wave.steps, x = circle.x + Math.cos(angle) * reach, y = circle.y + Math.sin(angle) * reach;
        const open = !others.some((other) => Math.hypot(x - other.x, y - other.y) < other.reach * share - 0.01);
        if (last && (open || last.open)) { if (!last.drawn) c.moveTo(last.x, last.y); c.lineTo(x, y); }
        last = { x, y, open, drawn: last && (open || last.open) };
      }
    }
  };
  const drawWaveEdge = (c, group) => { // waves of one fused group, sent out together
    const { size = 1 } = group[0], part = partOf(group[0]), fade = 1 - part, color = waveColor(size);
    const circles = group.map(({ x, y, radius }) => ({ x, y, reach: radius * (still.matches ? 1 : easeOut(part)) }));
    const w = V.wave.width * Math.min(V.wave.maxWidth, 1 + V.wave.sizeWidth * (size - 1)) * (0.35 + 0.65 * fade);
    const stroke = (thick, style) => { c.lineWidth = thick; c.strokeStyle = style; c.lineCap = c.lineJoin = 'round'; c.stroke(); };
    c.globalAlpha = fade;
    for (let n = Math.min(size - 1, V.wave.echoes); n > 0; n--) { traceEdge(c, circles, 1 - n * V.wave.echoGap); stroke(w * 0.6, V.spectrum[(n - 1) % V.spectrum.length]); }
    if (size > 1 && !still.matches) { // rays thrown outward by fused rings
      const x = circles.reduce((sum, o) => sum + o.x, 0) / circles.length, y = circles.reduce((sum, o) => sum + o.y, 0) / circles.length;
      c.beginPath();
      for (let n = 0; n < V.wave.rays; n++) {
        const ux = Math.cos(n * TAU / V.wave.rays), uy = Math.sin(n * TAU / V.wave.rays), long = V.wave.rayLength * Math.min(4, size) * fade;
        const edge = Math.max(...circles.map((o) => { // from the middle out through this circle
          const along = (o.x - x) * ux + (o.y - y) * uy, side = (o.x - x) * uy - (o.y - y) * ux;
          return along + Math.sqrt(Math.max(0, o.reach ** 2 - side ** 2));
        })) + w;
        c.moveTo(x + ux * edge, y + uy * edge); c.lineTo(x + ux * (edge + long), y + uy * (edge + long));
      }
      stroke(5 * fade + 1, color);
    }
    traceEdge(c, circles, 1); stroke(w + V.wave.edge, color); stroke(w * 0.6, '#ffffff');
    c.globalAlpha = 1;
  };
  // Atoms jump back when they fire and when they are struck
  const readKicks = (effects) => {
    kicks.clear();
    if (still.matches) return;
    for (const { kind, key, ux, uy, age, life } of effects) {
      if (!key || (kind !== 'fire' && kind !== 'hit')) continue;
      const left = (1 - Math.min(1, age / life)) ** 2, way = kind === 'fire' ? -1 : 1, was = kicks.get(key) || { x: 0, y: 0, scale: 1 };
      kicks.set(key, { x: was.x + way * ux * V.kick.back * left, y: was.y + way * uy * V.kick.back * left, scale: Math.max(was.scale, kind === 'fire' ? 1 + V.kick.swell * left : 1) });
    }
  };
  const DRAW_EFFECT = {
    // The atom that fired lights up toward its target
    fire: (c, { style, key, ux, uy }, part) => {
      const [x, y] = at(key), color = V.styles[style], r = V.atomRadius, px = x + ux * r, py = y + uy * r, out = r * (1.6 - part);
      c.globalAlpha = 1;
      glow(c, px, py, r * V.glow * (1 - part * 0.5), color, 1.2 * (1 - part));
      c.globalAlpha = 1 - part;
      shape(c, [[px + ux * out, py + uy * out], [px - uy * r * 0.55, py + ux * r * 0.55], [px - ux * r * 0.3, py - uy * r * 0.3], [px + uy * r * 0.55, py - ux * r * 0.55]], '#ffffff', 2, color);
    },
    // Sparks thrown on in the direction of the hit
    hit: (c, { style, x, y, ux, uy }, part) => {
      const color = V.styles[style] || V.styles.core, fade = 1 - part, angle = Math.atan2(uy, ux), out = still.matches ? 0.5 : easeOut(part);
      c.globalAlpha = 1; glow(c, x, y, 26 * (0.6 + 0.4 * fade), color, fade);
      c.globalAlpha = fade;
      if (part < 0.4) disc(c, x, y, 8 * (1 - part * 2), '#ffffff');
      for (let n = 0; n < V.sparks; n++) {
        const a = angle + (n / (V.sparks - 1) - 0.5) * 2.3, far = V.sparkReach * out * (n % 2 ? 0.75 : 1), near = far * 0.55;
        line(c, x + Math.cos(a) * near, y + Math.sin(a) * near, x + Math.cos(a) * far, y + Math.sin(a) * far, 3.4 * fade + 0.4, n % 2 ? '#ffffff' : color);
      }
    },
    number: (c, { style, amount, x, y, fresh = 0, age }, part) => {
      const size = Math.min(V.numberSize.max, V.numberSize.min + V.numberSize.grow * Math.log10(1 + amount)), pop = still.matches ? 1 : 1 + 0.5 * Math.max(0, 1 - (age - fresh) / 0.12);
      const text = amount < 10 ? String(Number(amount.toFixed(1))) : amount < 10000 ? String(Math.round(amount)) : amount.toLocaleString('en', { notation: 'compact', maximumSignificantDigits: 3 });
      c.globalAlpha = Math.min(1, 2.5 * (1 - part));
      c.font = `400 ${size * pop}px ${V.titleFont}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      const top = y - 8 - (still.matches ? 0 : 26 * easeOut(part));
      c.lineWidth = 4.5; c.lineJoin = 'round'; c.strokeStyle = V.ink; c.strokeText(text, x, top);
      c.fillStyle = V.styles[style] || V.paper; c.fillText(text, x, top);
    },
    zap: (c, { x, y, toX, toY, age }, part) => { // a crooked bolt with a fork
      const dx = toX - x, dy = toY - y, points = [[x, y]], kinks = 5, flicker = still.matches ? 0 : Math.floor(age * 30);
      for (let n = 1; n < kinks; n++) {
        const side = Math.sin((n + flicker) * 12.9 + toX) * 0.2;
        points.push([x + dx * n / kinks - dy * side, y + dy * n / kinks + dx * side]);
      }
      points.push([toX, toY]);
      const fork = [points[2], [points[2][0] + dx * 0.25 - dy * 0.3, points[2][1] + dy * 0.25 + dx * 0.3]];
      const fade = Math.max(0, 1 - part * 1.5);
      if (!fade) return;
      c.globalAlpha = fade; glow(c, toX, toY, 34, V.styles.zap, 1);
      c.lineJoin = c.lineCap = 'round';
      for (const [w, color] of [[10, `${V.styles.zap}44`], [5, V.styles.zap], [2.2, '#ffffff']]) {
        c.lineWidth = w; c.strokeStyle = color;
        c.beginPath(); c.moveTo(...points[0]); for (const p of points) c.lineTo(...p); c.moveTo(...fork[0]); c.lineTo(...fork[1]); c.stroke();
      }
    },
    lob: (c, { x, y, toX, toY }, part) => { // the drop that becomes a pool
      const t = Math.min(1, part * 1.2), px = x + (toX - x) * t, py = y + (toY - y) * t - Math.sin(t * Math.PI) * 40;
      c.globalAlpha = 1; glow(c, px, py, 22, V.styles.acid, 1);
      disc(c, px, py, 8, V.acid[1]); disc(c, px - 2, py - 2.5, 2.6, '#ffffff');
    },
    // The giga shot: a white column that thins out, with rings where it broke through the air
    giga: (c, { x, y, toX, toY }, part) => {
      const d = Math.hypot(toX - x, toY - y), ux = (toX - x) / d, uy = (toY - y) / d, fade = (1 - part) ** 2, thick = DATA.EFFECTS.azide.width * 1.5 * (still.matches ? 1 : fade);
      c.globalAlpha = 1; glow(c, x, y, 150, V.styles.zap, fade);
      c.globalAlpha = Math.min(1, 2 * fade);
      line(c, x, y, toX, toY, thick * 2.4 + 2, `${V.styles.wave}55`); line(c, x, y, toX, toY, thick * 1.5 + 1, V.styles.zap); line(c, x, y, toX, toY, thick, '#ffffff');
      c.globalAlpha = 1 - part;
      for (let n = 1; n <= 4; n++) {
        const reach = (14 + 34 * (still.matches ? 0.5 : easeOut(part))) * (1.2 - n * 0.16), px = x + ux * n * 95, py = y + uy * n * 95;
        c.beginPath(); c.ellipse(px, py, reach * 0.3, reach, Math.atan2(uy, ux), 0, TAU); c.lineWidth = 4 * (1 - part) + 0.5; c.strokeStyle = V.styles.zap; c.stroke();
      }
    },
    power: (c, { power, x, y }, part) => {
      const color = V.powerColors[power], wide = power === 'repair' || power === 'catalyst' ? 160 : 620;
      c.globalAlpha = 1; glow(c, x, y, wide * 0.8, color, 1 - part);
      c.globalAlpha = 1 - part;
      for (const lag of [0, 0.12]) hoop(c, x, y, wide * easeOut(Math.max(0, part - lag)), 12 * (1 - part) + 1, lag ? '#ffffff' : color);
    },
    push: (c, { x, y, radius }, part) => { c.globalAlpha = 0.8 * (1 - part); hoop(c, x, y, radius * easeOut(part), 5 * (1 - part) + 1, V.styles.push); },
    // An enemy breaks into its own shards, thrown the way it was hit
    burst: (c, { x, y, el, foe, ux = 0, uy = 0, radius = DATA.ENEMY_RADIUS }, part) => {
      const size = radius / DATA.ENEMY_RADIUS, count = size > 1.5 ? V.shards * 2 : V.shards, spread = still.matches ? 0.5 : easeOut(part), color = foe ? skinOf(el) : V.atomColors[el];
      c.globalAlpha = 1; glow(c, x, y, radius * 3.4 * (1 - part * 0.4), color, 1 - part);
      c.globalAlpha = Math.min(1, 1.6 * (1 - part));
      if (!still.matches && part < 0.16) disc(c, x, y, radius * (1.25 - part * 3), '#ffffff');
      if (size > 1.5 && part < 0.6) hoop(c, x, y, (12 + 26 * spread) * size, (4 * (1 - part / 0.6)) * size + 0.3, mix(color, '#ffffff', 0.5));
      for (let n = 0; n < count; n++) {
        const angle = n * TAU / count + x, reach = (6 + (n % 2 ? 40 : 26) * spread) * Math.sqrt(size), drift = 34 * spread;
        stamp(c, `shard ${color}`, 9, (s) => { shape(s, [[8, 0], [-5, 4.5], [-3, -4.5]], color, 2); shape(s, [[8, 0], [-4, 0], [-3, -4.5]], mix(color, '#ffffff', 0.4)); },
          x + Math.cos(angle) * reach + ux * drift, y + Math.sin(angle) * reach + uy * drift, (1 - part * 0.75) * Math.sqrt(size), angle + part * (n % 2 ? 7 : -7));
      }
    },
    bond: (c, { key }) => { const [[ax, ay], [bx, by]] = ends(key); line(c, ax, ay, bx, by, V.bondWidth * 2.4, still.matches ? V.bondHurt : '#ffffff'); glow(c, (ax + bx) / 2, (ay + by) / 2, 40, V.hostile, 1); },
    text: (c, { text, x, y }, part) => {
      const top = y - 22 - (still.matches ? 0 : 22 * easeOut(part)), size = V.textSize * (still.matches ? 1 : 1 + 0.35 * Math.max(0, 1 - part * 8));
      c.globalAlpha = Math.min(1, 2 * (1 - part));
      c.font = `400 ${size}px ${V.titleFont}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 5; c.lineJoin = 'round'; c.strokeStyle = V.ink; c.strokeText(text, x, top);
      c.fillStyle = V.paper; c.fillText(text, x, top);
    },
    beam: (c, { x, y, toX, toY }, part) => { // from the donor out through the acceptor
      const color = c.createLinearGradient(x, y, toX, toY), thick = DATA.SYNERGIES.pushPull.width * (still.matches ? 1 : 1 - part * part);
      color.addColorStop(0, V.styles.homing); color.addColorStop(1, V.styles.wave);
      c.globalAlpha = 1 - part * part;
      line(c, x, y, toX, toY, thick + 14, `${V.styles.beam}40`); line(c, x, y, toX, toY, thick, color); line(c, x, y, toX, toY, thick * 0.45, '#ffffff');
      disc(c, x, y, thick * 0.9, '#fff');
    },
    whip: (c, { x, y, angle, arc, radius }, part) => { // a crescent that sweeps through the arc
      const sweep = still.matches ? 1 : Math.min(1, part * 2), from = angle - arc / 2, turn = arc * sweep, steps = 16, points = [];
      for (let n = 0; n <= steps; n++) points.push([from + turn * n / steps, radius]);
      for (let n = steps; n >= 0; n--) points.push([from + turn * n / steps, radius * (1 - 0.3 * n / steps)]);
      c.globalAlpha = 1 - part ** 2;
      shape(c, points.map(([a, reach]) => [x + Math.cos(a) * reach, y + Math.sin(a) * reach]), V.styles.whip, 5, V.styles.beam);
      line(c, x, y, x + Math.cos(from + turn) * radius * 0.8, y + Math.sin(from + turn) * radius * 0.8, 4, '#ffffff');
    },
    blast: (c, { x, y, radius }, part) => {
      const reach = Math.max(1, radius * (still.matches ? 1 : easeOut(Math.min(1, part * 1.3)))), fire = c.createRadialGradient(0, 0, 0, 0, 0, reach);
      fire.addColorStop(0, '#ffffff'); fire.addColorStop(0.45, V.styles.whip); fire.addColorStop(1, V.styles.wave);
      c.globalAlpha = 0.85 * (1 - part);
      c.save(); c.translate(x, y); shape(c, star(14, reach * 1.08, reach * 0.86), fire, 6 * (1 - part) + 1); c.restore();
      hoop(c, x, y, reach, 7 * (1 - part) + 1, '#ffffff'); glow(c, x, y, reach * 1.4, V.styles.wave, 1 - part);
    },
    grip: (c, { x, y, toX, toY }, part) => { // a chain that closes on its target
      const reach = still.matches ? 1 : Math.min(1, part * 4), hx = x + (toX - x) * reach, hy = y + (toY - y) * reach;
      c.globalAlpha = Math.min(1, 2 * (1 - part));
      line(c, x, y, hx, hy, 8, V.ink);
      c.setLineDash([1, 9]); line(c, x, y, hx, hy, 4.5, V.rootColor); c.setLineDash([]);
      const angle = Math.atan2(toY - y, toX - x), open = 1.1 - 0.7 * reach;
      for (const [w, color] of [[8, V.ink], [4, V.rootColor]]) for (const side of [-1, 1]) {
        c.beginPath(); c.arc(hx, hy, 19, angle + side * open, angle + side * 2.7, side < 0);
        c.lineWidth = w; c.lineCap = 'round'; c.strokeStyle = color; c.stroke();
      }
    },
    shatter: (c, { x, y, radius }, part) => { // the glass flies apart
      if (!radius) return;
      const out = still.matches ? 0 : easeOut(part);
      hoop(c, x, y, radius * (1 + 0.1 * out), 14 * (1 - part), V.arena.glass);
      for (let n = 0; n < 40; n++) {
        const a = n * TAU / 40, reach = radius * (1 + (0.08 + (n * 7 % 5) * 0.07) * out), size = 9 + n * 5 % 14, turn = a + part * (n % 2 ? 5 : -5), px = x + Math.cos(a) * reach, py = y + Math.sin(a) * reach;
        shape(c, [0, 2.2, 4].map((k) => [px + Math.cos(turn + k) * size, py + Math.sin(turn + k) * size]), n % 3 ? V.arena.glass : '#ffffff');
      }
    },
    // A dash takes off: a ring left behind and streaks along the way
    dash: (c, { x, y, ux, uy, radius }, part) => {
      if (still.matches) return;
      const out = easeOut(part), size = radius + 12;
      hoop(c, x, y, size * (0.5 + 0.7 * out), 9 * (1 - part) + 0.5, V.dash.color);
      for (let n = 0; n < V.dash.lines; n++) {
        const side = ((n + 0.5) / V.dash.lines * 2 - 1) * size, from = size * (0.2 + 2.2 * out) - Math.abs(side) * 0.6 - (n % 3) * 18, long = size * (1.1 - part);
        line(c, x + ux * from - uy * side, y + uy * from + ux * side, x + ux * (from + long) - uy * side, y + uy * (from + long) + ux * side, 3.5 * (1 - part) + 0.5, n % 2 ? '#ffffff' : V.dash.color);
      }
    },
    ring: (c, { keys }, part) => drawRingFlash(c, keys, part),
    shield: (c, effect, part) => {
      const { x, y, radius } = shieldAt;
      for (const [w, color] of [[10, V.shieldColor], [5, '#fff']]) hoop(c, x, y, radius * (still.matches ? 1 : 1 + 0.35 * easeOut(part)), w * (1 - part) + 1, color);
    },
  };
  // A giga shot charging: the sight line narrows, brackets close on the target, light gathers at the atom
  const drawAim = (c, { x, y, target, age, life }) => {
    const part = Math.min(1, age / life), r = radiusOf(target), color = V.styles.zap, blink = part > 0.75 && !still.matches && Math.floor(age * 24) % 2;
    c.globalAlpha = 0.2 + 0.5 * part;
    line(c, x, y, target.x, target.y, 14 * (1 - part) + 1.5, blink ? '#ffffff' : color);
    c.globalAlpha = 1;
    const reach = r * (still.matches ? 1.7 : 3.2 - 1.5 * part), turn = still.matches ? 0 : (1 - part) * 1.6;
    for (let n = 0; n < 4; n++) {
      const a = n * TAU / 4 + TAU / 8 + turn;
      for (const [w, style] of [[7, V.ink], [3.5, blink ? '#ffffff' : color]]) { c.beginPath(); c.arc(target.x, target.y, reach, a - 0.36, a + 0.36); c.lineWidth = w; c.lineCap = 'round'; c.strokeStyle = style; c.stroke(); }
    }
    glow(c, x, y, 20 + 60 * part, color, 0.4 + part);
    if (!still.matches) hoop(c, x, y, 44 * (1 - (part * 3) % 1) + 6, 2.5, color);
  };
  const drawEffect = (c, effect) => {
    const part = partOf(effect);
    c.globalAlpha = 1 - part;
    DRAW_EFFECT[effect.kind]?.(c, effect, part);
    c.globalAlpha = 1;
  };

  // The circle around the whole molecule, worked out when it changes
  let shieldAt = { x: 0, y: 0, radius: 40, mol: null };
  const placeShield = (mol) => {
    if (shieldAt.mol === mol) return;
    const keys = [...mol.atoms.keys()], { x, y } = fit(keys, 1, 1, 1);
    shieldAt = { x, y, mol, radius: V.shieldGap + Math.max(...keys.map((key) => Math.hypot(at(key)[0] - x, at(key)[1] - y))) };
  };
  const drawShield = (c, { ready }) => {
    const { x, y, radius } = shieldAt;
    if (!ready) { // charging again
      c.globalAlpha = 0.5; c.setLineDash([4, 12]); hoop(c, x, y, radius, 2, V.shieldColor); c.setLineDash([]); c.globalAlpha = 1;
      return;
    }
    disc(c, x, y, radius, V.shieldFill);
    hoop(c, x, y, radius, 6, V.shieldColor); hoop(c, x, y, radius, 2.5, '#fff');
    c.beginPath(); c.arc(x, y, radius - 7, 3.6, 4.5); c.lineWidth = 5; c.lineCap = 'round'; c.strokeStyle = 'rgba(255,255,255,.9)'; c.stroke();
  };

  // A pointer at the screen's edge toward something out of view, x and y in screen pixels
  const drawArrow = ([x, y], color, icon) => {
    const { margin: m, radius: r } = V.arrow;
    if (x > 0 && x < width && y > 0 && y < height) return;
    const dx = x - width / 2, dy = y - height / 2, share = Math.min((width / 2 - m) / Math.abs(dx || 1e-9), (height / 2 - m) / Math.abs(dy || 1e-9));
    ctx.save(); ctx.translate(width / 2 + dx * share, height / 2 + dy * share);
    ctx.save(); ctx.rotate(Math.atan2(dy, dx)); shape(ctx, [[r * 1.65, 0], [r * 0.75, -r * 0.75], [r * 0.75, r * 0.75]], color, 5); ctx.restore();
    disc(ctx, 0, 0, r, V.paper); hoop(ctx, 0, 0, r, 3, V.ink);
    icon(r);
    ctx.restore();
  };
  // Red around the screen just after a bond or shell is lost
  const drawHurtEdge = (fade) => {
    const edge = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.4, width / 2, height / 2, Math.hypot(width, height) / 2);
    edge.addColorStop(0, `${V.hostile}00`); edge.addColorStop(1, V.hostile);
    ctx.globalAlpha = V.hurtEdge.alpha * fade;
    ctx.fillStyle = edge; ctx.fillRect(0, 0, width, height); ctx.globalAlpha = 1;
  };
  const drawStick = (stick) => {
    const d = Math.hypot(stick.dx, stick.dy) || 1, reach = Math.min(d, V.joystickRadius);
    ctx.globalAlpha = 0.35;
    disc(ctx, stick.x, stick.y, V.joystickRadius, V.styles.wave);
    disc(ctx, stick.x + stick.dx / d * reach, stick.y + stick.dy / d * reach, V.joystickRadius / 2, V.paper);
    ctx.globalAlpha = 1;
  };
  const drawToken = (c, { x, y, salvage, age, wait }) => {
    disc(c, x, y, 17.5, V.ink); disc(c, x, y, 15.5, '#fff');
    c.beginPath(); c.arc(x, y, 13, -TAU / 4, -TAU / 4 + TAU * Math.min(1, age / wait)); // full when it flies back
    c.lineWidth = 3; c.lineCap = 'butt'; c.strokeStyle = V.atomColors.O; c.stroke();
    write(c, salvage.atoms.length, x, y + 1, V.labelSize * 1.3, V.ink);
  };
  const drawElectron = (c, { x, y }) => stamp(c, 'electron', 8, (s) => {
    disc(s, 0, 0, 6, V.ink); paintBall(s, 5, V.electron, 0.8); line(s, -2, 0, 2, 0, 1.6, V.ink);
  }, x, y);

  // --- one frame of the fight ---
  // The camera stays in molecule coordinates, so build mode zooms in smoothly
  // The vial a boss seals you in: dark outside, tinted liquid stirred inside, marks around the glass
  const drawVial = (c, { x, y, radius, angle, age }, far) => {
    const { liquid, glass, outside, ticks, swirls } = V.arena;
    c.globalAlpha = outside; c.fillStyle = V.ink; c.beginPath(); c.arc(x, y, radius, 0, TAU); c.arc(x, y, radius + far, 0, TAU, true); c.fill();
    c.globalAlpha = 0.35; disc(c, x, y, radius, liquid);
    c.lineCap = 'round'; c.strokeStyle = glass; c.lineWidth = 3; c.globalAlpha = 0.09;
    c.beginPath();
    for (let n = 0; n < swirls; n++) { // the vortex
      const turn = n * TAU / swirls + (still.matches ? 0 : angle * 0.6);
      for (let k = 0; k <= 24; k++) { const r = radius * (0.12 + 0.8 * k / 24), a = turn - k / 24 * 2.4; c[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r); }
    }
    c.stroke();
    c.globalAlpha = 0.5; c.lineWidth = 2; c.beginPath();
    for (let n = 0; n < ticks; n++) { const a = n * TAU / ticks, ux = Math.cos(a), uy = Math.sin(a), long = n % 4 ? 8 : 18; c.moveTo(x + ux * (radius - 8), y + uy * (radius - 8)); c.lineTo(x + ux * (radius - 8 - long), y + uy * (radius - 8 - long)); }
    c.stroke();
    c.globalAlpha = 1; hoop(c, x, y, radius + 9, 22, V.ink);
    c.globalAlpha = 0.45; hoop(c, x, y, radius + 9, 17, glass);
    c.globalAlpha = 0.95; hoop(c, x, y, radius + 3, 3, '#ffffff');
    c.lineWidth = 6; c.strokeStyle = '#ffffff';
    for (const from of [3.5, 0.4]) { c.beginPath(); c.arc(x, y, radius + 11, from, from + 0.7); c.stroke(); }
    c.globalAlpha = 1;
  };
  // A white magnetic bar. It fades in as a warning before it starts to turn.
  const drawStirBar = (c, { x, y, radius, angle, age, spin, reach: arenaReach }, size) => {
    const { bar, barWidth, barAfter } = DATA.ARENA, reach = arenaReach ?? Math.min(radius * bar, radius - size - DATA.ARENA.gap), ready = Math.min(1, age / barAfter);
    c.save(); c.translate(x, y);
    if (ready < 1) { c.globalAlpha = 0.5; c.setLineDash([6, 12]); hoop(c, 0, 0, reach + barWidth, 3, V.hostile); c.setLineDash([]); }
    else if (!still.matches) for (let n = 6; n > 0; n--) { // where it has just been
      c.save(); c.rotate(angle - Math.sign(spin) * n * 0.045); c.globalAlpha = 0.1; line(c, -reach, 0, reach, 0, 2 * barWidth, '#ffffff'); c.restore();
    }
    c.rotate(angle); c.globalAlpha = 0.25 + 0.75 * ready ** 3;
    line(c, -reach, 0, reach, 0, 2 * barWidth + 5, ready < 1 ? V.hostile : V.ink); line(c, -reach, 0, reach, 0, 2 * barWidth, '#f3f1fa');
    line(c, -reach, -barWidth * 0.45, reach, -barWidth * 0.45, 4, '#ffffff'); line(c, -reach, barWidth * 0.6, reach, barWidth * 0.6, 4, '#bdb4d4');
    line(c, 0, -barWidth, 0, barWidth, 9, '#d9d3ea');
    c.restore(); c.globalAlpha = 1;
  };

  // The run is lost: the molecule comes apart from the outside in, then the core bursts
  let death = null;
  const drawDeath = (mol, age, look, reach) => {
    const { tremble, spread, pop, fly, flySeconds } = V.death, far = Math.max(1, ...[...mol.atoms.keys()].map((key) => Math.hypot(...at(key))));
    const leaves = (key) => tremble + (1 - Math.hypot(...at(key)) / far) * spread, moving = !still.matches;
    for (const [key, bond] of mol.bonds) {
      const [a, b] = key.split('|');
      if (age >= Math.min(leaves(a), leaves(b))) continue;
      const [[ax, ay], [bx, by]] = ends(key);
      line(ctx, ax, ay, bx, by, V.bondWidth + 2 * V.halo, V.paper); drawBond(ctx, key, bond.order, false, V.bondHurt);
    }
    for (const [key, atom] of mol.atoms) {
      const isCore = atom.pieceId === 0, [x, y] = at(key), d = Math.hypot(x, y) || 1, gone = isCore ? 0 : Math.max(0, age - leaves(key)) / flySeconds;
      if (gone >= 1 || (isCore && age >= pop)) continue;
      const out = moving ? fly * easeOut(gone) : 0, rattle = moving && !gone ? 1.8 * Math.min(1, age / tremble) : 0, swell = isCore && moving ? 1 + 0.35 * (age / pop) ** 3 : 1 - gone * 0.5;
      const kick = { x: x / d * out + rattle * Math.sin(age * 70 + x), y: y / d * out + rattle * Math.cos(age * 63 + y), scale: swell };
      kicks.set(key, kick);
      ctx.globalAlpha = 1 - gone;
      disc(ctx, x + kick.x, y + kick.y, (V.atomRadius + V.halo) * swell, V.paper);
      drawAtom(ctx, key, atom.el, isCore, 1, look, isCore);
    }
    ctx.globalAlpha = 1;
    const after = (age - pop) / flySeconds;
    if (after >= 0 && after < 1) {
      DRAW_EFFECT.burst(ctx, { x: 0, y: 0, el: 'C', radius: DATA.ENEMY_RADIUS * 3 }, after);
      ctx.globalAlpha = 1 - after;
      for (const [share, w, color] of [[1, 16, V.hostile], [0.8, 7, '#ffffff'], [0.55, 4, V.waveColors[0]]]) hoop(ctx, 0, 0, reach * share * (moving ? easeOut(after) : 0.5), w * (1 - after) + 1, color);
      ctx.globalAlpha = 1;
    }
  };

  let trail = [], lagX = 0, lagY = 0, before = null;
  const drawFight = (state, stick, time) => {
    resize();
    if (!width || !height) return;
    const { core, mol, view, enemies, effects, facing, dash } = state;
    moveCamera({ x: view.x, y: view.y, scale: Math.min(width, height) / view.short / (state.arena ? V.arena.zoom : 1) }, time - lastTime);
    const passed = Math.max(0, time - lastTime), lost = state.mode === 'end' && core.shells <= 0;
    lastTime = time;
    if (!lost) death = null; else death ??= { start: time, burst: false };
    // In a dash the molecule shoots ahead, and the camera catches up
    const keep = Math.exp(-passed * V.dash.catchUp);
    lagX *= keep; lagY *= keep;
    if (dash.left > 0 && before?.state === state && !still.matches) { lagX -= (core.x - before.x) * V.dash.lag; lagY -= (core.y - before.y) * V.dash.lag; }
    before = { state, x: core.x, y: core.y };
    placeShield(mol);
    readKicks(effects);

    const midX = core.x + camera.x + lagX, midY = core.y + camera.y + lagY, reachX = width / 2 / camera.scale, reachY = height / 2 / camera.scale;
    const inView = ({ x, y }, r) => Math.abs(x - midX) < reachX + r && Math.abs(y - midY) < reachY + r;
    const waves = effects.filter((e) => e.kind === 'wave'), isBig = (e) => e.elite || e.boss;
    for (const { size = 1, age } of waves) if (size > 1 && age < V.wave.shakeWithin) shakeBy(Math.min(V.wave.maxShake, V.wave.shake * (size - 1)));

    if (death && !death.burst && time - death.start >= V.death.pop) { death.burst = true; shakeBy(V.death.shake); }

    // The ground moves along, and slowly enough to see: a molecule jumping on still ground looks like two frames at once
    const size = time < shakeUntil ? shakeSize * (shakeUntil - time) / V.shake.seconds : 0;
    const shakeX = size * Math.sin(time * V.shake.speed) - lagX * camera.scale, shakeY = size * Math.cos(time * V.shake.speed * 0.8) - lagY * camera.scale;
    drawGround(0, shakeX - core.x * camera.scale, shakeY - core.y * camera.scale);
    ctx.save(); ctx.translate(shakeX, shakeY);
    enterWorld();
    ctx.save(); ctx.translate(-core.x, -core.y);
    const together = new Map(); // fused rings make one wave
    for (const wave of waves) { const id = `${wave.size} ${wave.age.toFixed(3)}`; if (together.has(id)) together.get(id).push(wave); else together.set(id, [wave]); }
    if (state.arena) drawVial(ctx, state.arena, Math.hypot(reachX, reachY) * 3);
    for (const pool of state.pools) drawPool(ctx, pool);
    for (const group of together.values()) { // one light for the whole group
      const x = group.reduce((sum, w) => sum + w.x, 0) / group.length, y = group.reduce((sum, w) => sum + w.y, 0) / group.length;
      drawWaveLight(ctx, { ...group[0], x, y, radius: Math.max(...group.map((w) => w.radius + Math.hypot(w.x - x, w.y - y))) }, together.size);
    }
    for (const e of enemies) if (e.warn > 0) drawWarning(ctx, e, state.arena);
    if (state.arena) drawStirBar(ctx, state.arena, state.view.size);
    for (const pellet of state.pellets) if (inView(pellet, 8)) drawElectron(ctx, pellet);
    for (const e of enemies) if (!isBig(e) && e.type !== 'hydrogen' && inView(e, 30)) drawEnemy(ctx, e);
    for (const e of enemies) if (isBig(e) && inView(e, 2 * radiusOf(e))) drawEnemy(ctx, e);
    if (state.frozen > 0) for (const e of enemies) if (!e.boss && inView(e, 30)) { // a block of ice
      const r = radiusOf(e);
      ctx.globalAlpha = 0.6 * Math.min(1, state.frozen * 2);
      stamp(ctx, `ice ${r}`, r * 1.8, (s) => { shape(s, star(6, r * 1.6), `${V.iceColor}88`, 3, '#ffffff'); line(s, -r * 0.8, -r * 0.5, -r * 0.1, -r * 1.1, 2.5, '#ffffff'); }, e.x, e.y);
      ctx.globalAlpha = 1;
    }
    for (const power of state.powers) drawPower(ctx, power, time);
    for (const group of together.values()) drawWaveEdge(ctx, group);
    for (const effect of effects) if (!effect.onMolecule && effect.kind !== 'wave' && effect.kind !== 'number') drawEffect(ctx, effect);
    for (const chest of state.chests) drawChest(ctx, chest, time);
    for (const { kind, x, y, radius } of state.satellites) drawSatellite(ctx, kind, x, y, time, radius);
    trail = trail.filter((ghost) => ghost.mol === mol && time - ghost.time < V.dash.fade);
    for (const ghost of trail) {
      ctx.save(); ctx.translate(ghost.x, ghost.y);
      ctx.globalAlpha = 0.4 * (1 - (time - ghost.time) / V.dash.fade); drawHalo(ctx, mol, 0, V.dash.color); ctx.restore();
    }
    if (dash.left > 0 && !still.matches) trail.push({ mol, x: core.x, y: core.y, time });
    ctx.restore();

    if (death) {
      const age = time - death.start;
      ctx.globalAlpha = V.death.dim * Math.min(1, age / V.death.tremble); ctx.fillStyle = V.ink;
      ctx.fillRect(camera.x + lagX - reachX * 1.2, camera.y + lagY - reachY * 1.2, reachX * 2.4, reachY * 2.4);
      ctx.globalAlpha = 1;
      drawDeath(mol, age, facing, Math.hypot(reachX, reachY));
      ctx.restore();
      if (!still.matches) drawHurtEdge(1 - Math.min(1, age / V.death.seconds));
      return;
    }
    if (state.shield) drawShield(ctx, state.shield);
    // The edge is wider while nothing can hurt the molecule
    ctx.save();
    if (dash.left > 0 && !still.matches) { // stretched along the way
      const angle = Math.atan2(dash.y, dash.x);
      ctx.rotate(angle); ctx.scale(V.dash.stretch, 1 / V.dash.stretch); ctx.rotate(-angle);
    }
    drawMol(ctx, mol, { halo: state.safe > 0 || dash.left > 0 ? V.safeHalo : V.halo, look: facing,
      charges: (id) => 1 - Math.min(1, (state.ringCooldowns.get(id) || 0) / DATA.SHOCKWAVE.every) });
    ctx.restore();
    for (const e of enemies) if (e.type === 'hydrogen' && inView(e, 40)) { // heading for the core, right through everything
      const x = e.x - core.x, y = e.y - core.y;
      ctx.setLineDash([3, 9]); ctx.lineDashOffset = still.matches ? 0 : -time * 40; line(ctx, x, y, 0, 0, 2.5, V.enemyColors.H); ctx.setLineDash([]); ctx.lineDashOffset = 0;
      drawEnemy(ctx, { ...e, x, y });
    }
    for (const { key } of state.repairs) { // broken ring bonds, waiting to mend
      if (key.split('|').every((site) => mol.atoms.has(site))) drawBond(ctx, key, 1, true, V.bondHurt);
    }
    for (const effect of effects) if (effect.kind === 'bond') drawEffect(ctx, effect);
    drawHealthBars(ctx, mol);

    ctx.translate(-core.x, -core.y);
    for (const token of state.tokens) drawToken(ctx, token);
    for (const hostile of [false, true]) for (const shot of state.shots) if (!!shot.hostile === hostile && inView(shot, 20)) drawShot(ctx, shot, time);
    for (const aim of state.aims) drawAim(ctx, aim);
    for (const effect of effects) if (effect.kind === 'number') drawEffect(ctx, effect);
    ctx.translate(core.x, core.y);
    for (const effect of effects) if (effect.onMolecule && effect.kind !== 'bond') drawEffect(ctx, effect);
    ctx.restore();

    if (state.safe > 0 && state.sinceHit < V.hurtEdge.seconds && !still.matches) drawHurtEdge(1 - state.sinceHit / V.hurtEdge.seconds);
    const screen = ({ x, y }) => [width / 2 + (x - midX) * camera.scale, height / 2 + (y - midY) * camera.scale];
    for (const chest of state.chests) {
      const { kind = 'beaker' } = chest;
      drawArrow(screen(chest), V.chestColors[kind], (r) => drawChestIcon(ctx, kind, 0, 0, r / 27));
    }
    for (const { kind, x, y } of state.powers) drawArrow(screen({ x, y }), V.powerColors[kind], (r) => { ctx.scale(0.8, 0.8); POWER_ART[kind](ctx, r, V.powerColors[kind]); });
    for (const e of enemies) if (e.type === 'hydrogen') drawArrow(screen(e), V.enemyColors.H, (r) => write(ctx, 'H', 0, 1, r * 1.3, V.ink));
    for (const e of enemies) if (e.type === 'antimatter') drawArrow(screen(e), V.enemyColors['e⁺'], (r) => write(ctx, 'e⁺', 0, 1, r * 1.1, V.ink));
    for (const e of enemies) if (e.boss) drawArrow(screen(e), V.hostile, (r) => write(ctx, '!', 0, 1, r * 1.5, V.hostile));
    if (stick) drawStick(stick);
  };

  // --- still pictures and the start screen ---
  const prepare = (target, w, h) => {
    const ratio = devicePixelRatio || 1, c = target.getContext('2d');
    target.width = Math.round(w * ratio); target.height = Math.round(h * ratio);
    target.style.width = `${w}px`; target.style.height = `${h}px`;
    c.scale(ratio, ratio); c.translate(w / 2, h / 2);
    return c;
  };
  const drawMolecule = (target, mol, w, h) => {
    const c = prepare(target, w, h), view = fit([...mol.atoms.keys()], w, h, V.maxScale, V.pictureMargin);
    kicks.clear(); setLevel(view.scale, devicePixelRatio || 1); c.scale(view.scale, view.scale); c.translate(-view.x, -view.y);
    drawMol(c, mol);
  };
  // A small drawing of a fragment, with a stub where it bonds
  const drawThumb = (target, name, size = V.thumbSize) => {
    const c = prepare(target, size, size);
    if (DATA.CATALOG[name].satellite) {
      const scale = size / 2 / (DATA.EFFECTS[name].radius * V.satelliteThumb);
      setLevel(scale, devicePixelRatio || 1); c.scale(scale, scale); drawSatellite(c, name, 0, 0, 0.2);
      return;
    }
    const mol = lattice.place(lattice.createMolecule(), lattice.orientations(lattice.createMolecule(), '0,-1,1', name)[0]);
    const atoms = [...mol.atoms].filter(([, atom]) => atom.pieceId !== 0);
    const view = fit(atoms.map(([key]) => key), size, size, V.thumbMaxScale, V.thumbMargin);
    setLevel(view.scale, devicePixelRatio || 1); c.scale(view.scale, view.scale); c.translate(-view.x, -view.y);
    kicks.clear();
    for (const ring of mol.rings.values()) drawRing(c, ring);
    for (const [key, bond] of mol.bonds) drawBond(c, key, bond.order);
    for (const [key, atom] of atoms) drawAtom(c, key, atom.el, false);
  };

  let idleMol = null;
  const drawIdle = (time) => {
    resize();
    if (!width || !height) return;
    lastTime = time; kicks.clear();
    const { pieces, enemies, y: high, short, bob } = V.idle, move = still.matches ? 0 : time;
    idleMol ??= pieces.reduce((mol, [name, slot]) => { const [pose] = lattice.orientations(mol, slot, name); return pose ? lattice.place(mol, pose) : mol; }, lattice.createMolecule());
    drawGround(time);
    const scale = Math.min(width, height) / short, w = width / scale + 80, h = height / scale + 80, wrap = (n, size) => ((n % size) + size) % size;
    ctx.save();
    enterWorld(0, 0, scale);
    for (const { type, x, y, vx, vy } of enemies) {
      drawEnemy(ctx, { type, x: wrap(x * w + vx * move, w) - w / 2, y: wrap(y * h + vy * move, h) - h / 2, age: move * 0.6, sinceHurt: Infinity });
    }
    const center = fit([...idleMol.atoms.keys()], 1, 1, 1);
    ctx.translate(-center.x, (high - 0.5) * height / scale - center.y + (still.matches ? 0 : bob * Math.sin(time * 1.4)));
    drawMol(ctx, idleMol, { look: still.matches ? ahead : { x: Math.sin(time * 0.7), y: Math.cos(time * 0.45) * 0.6 } });
    ctx.restore();
  };

  return { pace, draw, drawFight, shake, drawThumb, drawMolecule, drawIdle, celebrate, toScreen, bondMiddle, nearest };
};

// Generated sound and music; silent until the player's first tap or key
const createSound = (DATA) => {
  const { SOUNDS, SOUND, SCALE, MUSIC } = DATA, quiet = 0.0001;
  let audio = null, out = null, room = null, noise = null, songs = null, songTone = null, on = true, musicOn = true;
  let playing = 0, streak = 0, lastKill = -Infinity, step = 0, nextStep = 0, tone = 0, playingBoss = null;
  const last = {};
  const pitchOf = (n) => SCALE.root * 2 ** (Math.floor(n / SCALE.steps.length) + SCALE.steps[n % SCALE.steps.length] / 12);
  const start = () => {
    if (!audio) {
      audio = new AudioContext();
      const { sampleRate: rate } = audio, gain = (value, to) => { const node = audio.createGain(); node.gain.value = value; node.connect(to); return node; };
      const limiter = audio.createDynamicsCompressor(); // many sounds at once stay gentle
      limiter.threshold.value = -14; limiter.ratio.value = 8; limiter.attack.value = 0.003; limiter.release.value = 0.18;
      limiter.connect(audio.destination);
      out = gain(SOUND.volume, limiter);
      noise = audio.createBuffer(1, rate, rate);
      noise.getChannelData(0).forEach((_, n, all) => { all[n] = Math.random() * 2 - 1; });
      const echo = audio.createBuffer(2, rate * SOUND.room.seconds, rate), convolver = audio.createConvolver(), soft = audio.createBiquadFilter();
      for (const side of [0, 1]) echo.getChannelData(side).forEach((_, n, all) => { all[n] = (Math.random() * 2 - 1) * (1 - n / all.length) ** SOUND.room.decay; });
      convolver.buffer = echo; soft.type = 'lowpass'; soft.frequency.value = SOUND.room.tone;
      room = gain(1, convolver); convolver.connect(soft).connect(out);
      songTone = audio.createBiquadFilter(); songTone.type = 'lowpass'; songTone.frequency.value = MUSIC.calmTone; songTone.connect(limiter);
      songs = gain(musicOn ? MUSIC.volume : 0, songTone);
    }
    if (audio.state === 'suspended') audio.resume();
  };

  // One voice, starting at `at`. `to` is where it goes and `pitch` moves it up or down.
  const voice = (v, at, to, pitch = 1) => {
    const volume = audio.createGain(), { seconds, loud } = v, end = at + seconds, stops = [];
    volume.gain.setValueAtTime(quiet, at);
    if (v.swell) volume.gain.exponentialRampToValueAtTime(loud, at + seconds * 0.9);
    else volume.gain.exponentialRampToValueAtTime(loud, at + (v.attack || 0.004)); // no click
    volume.gain.exponentialRampToValueAtTime(quiet, end);
    const tone = (from, till, wave) => {
      const node = audio.createOscillator();
      node.type = wave; node.frequency.setValueAtTime(from * pitch, at);
      if (till !== from) node.frequency.exponentialRampToValueAtTime(till * pitch, end);
      stops.push(node);
      return node;
    };
    if (v.air) {
      const source = audio.createBufferSource(), filter = audio.createBiquadFilter();
      source.buffer = noise; source.loop = true; filter.type = 'bandpass'; filter.Q.value = v.sharp || 1;
      filter.frequency.setValueAtTime(v.air[0], at); filter.frequency.exponentialRampToValueAtTime(v.air[1], end);
      source.connect(filter).connect(volume); stops.push(source);
    } else if (v.glass) { // one tone shaking another makes the glassy overtones, which fade first
      const hz = v.hz || pitchOf(v.step), carrier = tone(hz, hz, 'sine'), shaker = tone(hz * (v.ring || 3), hz * (v.ring || 3), 'sine'), depth = audio.createGain();
      depth.gain.setValueAtTime(hz * pitch * (v.bite || 1), at); depth.gain.exponentialRampToValueAtTime(quiet, at + seconds * 0.5);
      shaker.connect(depth).connect(carrier.frequency); carrier.connect(volume);
    } else tone(...v.body, v.wave).connect(volume);
    volume.connect(to);
    let send = null;
    if (v.room) { send = audio.createGain(); send.gain.value = v.room; volume.connect(send).connect(room); }
    playing++;
    stops[0].onended = () => { playing--; volume.disconnect(); send?.disconnect(); };
    for (const node of stops) { node.start(at, ...(v.air ? [Math.random() * 0.5] : [])); node.stop(end + 0.02); }
  };

  // `detail` picks a version: which attack fired, the size of a kill, or how many rings are fused. `x` is where, left to right.
  const play = (kind, detail, x = 0) => {
    const name = SOUNDS[`${kind} ${detail}`] ? `${kind} ${detail}` : kind, sound = SOUNDS[name];
    if (!sound || !on || !audio) return;
    const now = audio.currentTime;
    if (now - (last[name] ?? -1) < sound.gap || (playing > SOUND.mostVoices && !sound.duck)) return;
    last[name] = now;
    let pitch = kind === 'wave' ? SOUND.deeper ** Math.min(3, (detail || 1) - 1) : kind === 'fire' ? 0.95 + Math.random() * 0.1 : 1, climb = 0;
    if (sound.climb) {
      streak = now - lastKill > SOUND.climbReset ? 0 : Math.min(sound.climb, streak + 1);
      lastKill = now; climb = streak;
    }
    const side = audio.createStereoPanner();
    side.pan.value = Math.max(-0.8, Math.min(0.8, x / SOUND.pan)); side.connect(out);
    for (const v of sound.voices) voice({ ...v, loud: v.loud * (sound.level || 1), step: v.glass ? v.step + climb : 0 }, now + (v.wait || 0), side, pitch);
    if (sound.duck && musicOn) { // the music steps back for big moments
      songs.gain.cancelScheduledValues(now); songs.gain.setTargetAtTime(MUSIC.volume * MUSIC.duckTo, now, 0.03);
      songs.gain.setTargetAtTime(MUSIC.volume, now + sound.duck, 0.4);
    }
  };

  // --- music, written a moment ahead, sixteen steps to a bar ---
  const hz = (half, octave = 0) => SCALE.root * 2 ** (half / 12 + octave);
  const writeStep = (at, n, intensity) => {
    const { layers } = MUSIC, bar = Math.floor(n / 16), beat = n % 16, chord = MUSIC.chords[bar % 4];
    const has = (layer) => intensity >= layers[layer], long = 240 / MUSIC.beatsPerMinute;
    if (beat === 0) for (const [k, half] of chord.entries()) for (const off of [0.997, 1.003]) voice({ body: [hz(half) * off, hz(half) * off], wave: 'triangle', seconds: long * 1.25, attack: long * 0.35, loud: 0.05 - k * 0.006, room: 0.3 }, at, songs);
    if ((has('busy') ? MUSIC.bellBusy : MUSIC.bell)[beat]) {
      const half = chord[(beat * 3 + bar * 5) % chord.length];
      voice({ glass: true, hz: hz(half, 1 + (beat % 5 === 0)), ring: 3.01, bite: 0.9, seconds: 0.7, loud: 0.05 + 0.03 * intensity, room: 0.5 }, at, songs);
    }
    if (has('bass') && (has('busy') ? MUSIC.bassBusy : MUSIC.bass)[beat]) voice({ body: [hz(chord[0], -1), hz(chord[0], -1)], wave: 'triangle', seconds: 0.26, loud: 0.24 }, at, songs);
    if (has('kick') && beat % 4 === 0) voice({ body: [130, 44], wave: 'sine', seconds: 0.2, loud: 0.42 }, at, songs);
    if (has('hat') && beat % 4 === 2) voice({ air: [8500, 7000], seconds: 0.05, loud: 0.09 }, at, songs);
    if (has('busy') && beat % 8 === 4) voice({ air: [2200, 1500], seconds: 0.14, loud: 0.16, room: 0.3 }, at, songs);
  };
  // A boss has its own track: galloping bass, drums on every beat, stabs, then a melody over it
  const writeBossStep = (at, n, kind) => {
    const { roots, bass, stab, chord, lead, final } = MUSIC.boss, bar = Math.floor(n / 16), beat = n % 16, root = roots[bar % 4], say = (v) => voice({ ...v, loud: v.loud * MUSIC.boss.level }, at, songs);
    const low = hz(root + bass[beat], -2), note = lead[bar % 4][beat];
    say({ body: [low * 2, low * 2], wave: 'sawtooth', seconds: 0.12, loud: beat % 4 ? 0.12 : 0.18 }); say({ body: [low, low], wave: 'sine', seconds: 0.13, loud: 0.2 });
    if (beat % 4 === 0) say({ body: [170, 40], wave: 'sine', seconds: 0.22, loud: 0.6 });
    if (beat % 8 === 4 || (bar % 4 === 3 && beat > 11)) { say({ air: [2600, 1300], seconds: 0.17, loud: 0.34, sharp: 0.6, room: 0.3 }); say({ body: [240, 150], wave: 'triangle', seconds: 0.09, loud: 0.2 }); }
    if (beat % 2 === 0) say({ air: [9500, 8000], seconds: 0.035, loud: beat % 4 ? 0.14 : 0.07 });
    if (n % 64 === 0) say({ air: [9000, 3000], seconds: 1.2, loud: 0.2, sharp: 0.4, room: 0.5 });
    if (stab[beat]) for (const half of chord) say({ body: [hz(root + half), hz(root + half)], wave: 'sawtooth', seconds: 0.15, loud: 0.05, room: 0.3 });
    if (note !== null && (kind === final || bar >= 4)) for (const off of [0.995, 1.005]) say({ body: [hz(note) * off, hz(note) * off], wave: 'square', seconds: 0.26, loud: 0.05, room: 0.35 });
  };
  // Called every frame: `fighting` opens the music up, menus muffle it, and after a loss it is silent
  const music = ({ time = 0, crowd = 0, boss = null, fighting = false, lost = false }) => {
    if (lost) step = 0;
    if (lost || !audio || !musicOn || audio.state !== 'running') return;
    const { intensity: I } = MUSIC, now = audio.currentTime, length = 15 / (boss ? MUSIC.boss : MUSIC).beatsPerMinute;
    const intensity = Math.min(1, I.time * Math.min(1, time / I.timeFull) + I.crowd * Math.min(1, crowd / I.crowdFull)), wanted = fighting ? MUSIC.openTone : MUSIC.calmTone;
    if (wanted !== tone) { tone = wanted; songTone.frequency.setTargetAtTime(tone, now, 0.25); }
    if (boss !== playingBoss) { playingBoss = boss; step = 0; }
    if (nextStep < now) nextStep = now + 0.05;
    while (nextStep < now + MUSIC.ahead) { if (boss) writeBossStep(nextStep, step++, boss); else writeStep(nextStep, step++, intensity); nextStep += length; }
  };
  const toggleMusic = () => {
    musicOn = !musicOn;
    if (songs) { songs.gain.cancelScheduledValues(audio.currentTime); songs.gain.setTargetAtTime(musicOn ? MUSIC.volume : 0, audio.currentTime, 0.05); }
    return musicOn;
  };
  return { start, play, music, toggle: () => (on = !on), toggleMusic };
};
