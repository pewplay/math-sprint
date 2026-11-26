// ================================================================
//  MATH SPRINT — PewPlay
//  @bg #14122b
//  @accent #7c5cff
//  60 secondi di calcoli. Tastierino a schermo e tastiera. La risposta
//  si controlla da sola quando ha il numero giusto di cifre. Difficoltà
//  che cresce con la serie, moltiplicatore di combo.
// ================================================================
(function () {
  'use strict';
  const { clamp, rand, randInt, sfx, store } = PP;

  const GAME_ID = 'math-sprint';
  const MODES = ['+ −', '×', 'Mixed'];
  const ROUND = 60;

  let mode = 2;
  let q, input, timeLeft, score, right, wrong, combo, level, flash, flashCol, history, ended;
  let keys = [];

  function makeQ() {
    const L = level;
    const ops = mode === 0 ? ['+', '-'] : mode === 1 ? ['×'] : ['+', '-', '×', '÷'];
    const op = PP.pick(ops);
    let a, b, ans;
    const lo = 2 + L, hi = 9 + L * 6;
    if (op === '+') { a = randInt(lo, hi); b = randInt(lo, hi); ans = a + b; }
    if (op === '-') { a = randInt(lo, hi); b = randInt(1, a - 1 || 1); ans = a - b; }
    if (op === '×') { const m = Math.min(12, 5 + L); a = randInt(2, m); b = randInt(2, L > 4 ? 12 + L : 10); ans = a * b; }
    if (op === '÷') { b = randInt(2, Math.min(12, 5 + L)); ans = randInt(2, Math.min(12, 5 + L)); a = b * ans; }
    return { a, b, op, ans, t: 0 };
  }

  function start() {
    timeLeft = ROUND; score = 0; right = 0; wrong = 0; combo = 0; level = 1; input = ''; flash = 0; history = []; ended = false;
    q = makeQ();
  }

  function type(d) {
    if (ended) return;
    if (d === 'del') { input = input.slice(0, -1); sfx.tone(300, 0.03, 'square', 0.04); return; }
    if (d === 'skip') { combo = 0; history.push({ ...q, ok: false, given: '—' }); q = makeQ(); input = ''; sfx.tone(240, 0.06, 'sine', 0.06); return; }
    if (input.length >= 4) return;
    input += d;
    sfx.tone(500 + input.length * 60, 0.03, 'square', 0.05);
    const target = String(q.ans);
    if (input === target) good();
    else if (input.length >= target.length) bad();
  }
  function good() {
    right++; combo++;
    const mult = 1 + Math.min(4, Math.floor(combo / 3));
    const pts = (10 + level * 2) * mult;
    score += pts;
    history.push({ ...q, ok: true });
    flash = 0.35; flashCol = '#2fbf71';
    PP.floatText(`+${pts}${mult > 1 ? ` ×${mult}` : ''}`, PP.W / 2, PP.H * 0.2, '#7dffb0', 22);
    sfx.tone(700 + Math.min(combo, 10) * 40, 0.08, 'triangle', 0.12);
    if (combo % 4 === 0) level = Math.min(12, level + 1);
    q = makeQ(); input = '';
  }
  function bad() {
    wrong++; combo = 0; level = Math.max(1, level - 1);
    history.push({ ...q, ok: false, given: input });
    flash = 0.4; flashCol = '#e5484d'; PP.shake = 6;
    sfx.tone(200, 0.15, 'sawtooth', 0.08, 140);
    q = makeQ(); input = '';
  }

  function update(dt) {
    if (ended) return;
    timeLeft -= dt; flash = Math.max(0, flash - dt); q.t += dt;
    if (timeLeft <= 0) end();
  }
  function end() {
    ended = true; timeLeft = 0;
    const key = `best-${mode}`, b = store.get(key, 0), rec = score > b;
    if (rec) store.set(key, score);
    if (rec && score) { sfx.win(); PP.burst(PP.W / 2, PP.H / 2, ['#7c5cff', '#fff', '#ffcc4d'], 60, 420, 5, 1.3, 300); } else sfx.lose();
    const acc = right + wrong ? Math.round(right / (right + wrong) * 100) : 0;
    const misses = history.filter(h => !h.ok).slice(-3).map(h => `${h.a} ${h.op} ${h.b} = ${h.ans}`).join(' · ');
    PP.over(rec && score ? 'New record!' : "Time's up!", `${score} points · ${right} correct · ${acc}% accuracy\nBest (${MODES[mode]}): ${Math.max(b, score)}${misses ? `\nRemember: ${misses}` : ''}`);
  }

  // ── DISEGNO ─────────────────────────────────────
  function draw(ctx, W, H) {
    const g = ctx.createRadialGradient(W / 2, H * 0.3, 10, W / 2, H / 2, Math.max(W, H) * 0.8);
    g.addColorStop(0, '#2a2457'); g.addColorStop(1, '#0d0b1f');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (flash > 0) { ctx.fillStyle = flashCol; ctx.globalAlpha = flash * 0.5; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    if (PP.state === 'menu' || !q) { drawMenu(ctx, W, H); return; }
    const land = W > H * 1.2;
    // tempo e punteggio
    PP.text(`${score}`, 16, 30, 24, '#fff', 'left', 900);
    PP.text(`${right} ✓ · ${wrong} ✗${combo >= 3 ? ` · combo ×${1 + Math.min(4, Math.floor(combo / 3))}` : ''}`, 16, 54, 12, 'rgba(255,255,255,.7)', 'left', 700);
    const bw = Math.min(W - 40, 520), bx = W / 2 - bw / 2;
    PP.rr(bx, 72, bw, 10, 5); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fill();
    PP.rr(bx, 72, bw * clamp(timeLeft / ROUND, 0, 1), 10, 5); ctx.fillStyle = timeLeft < 10 ? '#ff6b6b' : '#7c5cff'; ctx.fill();
    PP.text(`${Math.ceil(timeLeft)}s`, W / 2, 98, 13, timeLeft < 10 ? '#ff6b6b' : 'rgba(255,255,255,.75)', 'center', 800);

    // domanda
    const qx = land ? W * 0.3 : W / 2, qy = land ? H * 0.45 : 100 + (H * 0.42 - 100) / 2 + 20;
    const size = clamp(Math.min(W, H) * (land ? 0.11 : 0.12), 34, 90);
    const pop = 1 + Math.max(0, 0.15 - q.t) * 2;
    ctx.save(); ctx.translate(qx, qy); ctx.scale(pop, pop);
    PP.text(`${q.a} ${q.op} ${q.b}`, 0, 0, size, '#fff', 'center', 900);
    ctx.restore();
    // risposta
    const aw = Math.min(260, land ? W * 0.3 : W * 0.6), ay = qy + size * 1.1;
    PP.rr(qx - aw / 2, ay - size * 0.45, aw, size * 0.9, 16); ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.fill();
    ctx.strokeStyle = 'rgba(124,92,255,.8)'; ctx.lineWidth = 3; ctx.stroke();
    PP.text(input || (Math.sin(PP.time * 6) > 0 ? '_' : ''), qx, ay + 2, size * 0.7, '#ffcc4d', 'center', 900);

    // tastierino
    keys = [];
    const kx0 = land ? W * 0.58 : 16, kw = land ? W * 0.38 : W - 32;
    const ky0 = land ? 120 : H * 0.42 + 70, kh = land ? H - 140 : H - (H * 0.42 + 70) - 16;
    const layout = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', '0', 'del'];
    const cw = (kw - 20) / 3, ch = Math.min(80, (kh - 30) / 4);
    layout.forEach((k, i) => {
      const x = kx0 + (i % 3) * (cw + 10), y = ky0 + Math.floor(i / 3) * (ch + 10);
      keys.push({ k, x, y, w: cw, h: ch });
      PP.rr(x, y, cw, ch, 14);
      ctx.fillStyle = k === 'skip' ? 'rgba(255,255,255,.06)' : k === 'del' ? 'rgba(229,72,77,.25)' : 'rgba(255,255,255,.12)'; ctx.fill();
      PP.text(k === 'del' ? '⌫' : k === 'skip' ? 'Skip' : k, x + cw / 2, y + ch / 2 + 1, k.length > 1 ? 15 : Math.min(30, ch * 0.45), k === 'skip' ? 'rgba(255,255,255,.6)' : '#fff', 'center', 800);
    });
    PP.drawFx();
  }
  function drawMenu(ctx, W, H) {
    const items = ['7 × 8', '45 + 27', '81 ÷ 9', '63 − 18', '12 × 12', '9 + 6'];
    items.forEach((t, i) => {
      const a = PP.time * 0.3 + i / items.length * Math.PI * 2;
      ctx.globalAlpha = 0.25;
      PP.text(t, W / 2 + Math.cos(a) * W * 0.38, H / 2 + Math.sin(a) * H * 0.38, 26 + (i % 3) * 8, '#b9a8ff', 'center', 900);
    });
    ctx.globalAlpha = 1;
  }

  function pointerDown(p) { for (const k of keys) if (p.x >= k.x && p.x <= k.x + k.w && p.y >= k.y && p.y <= k.y + k.h) { type(k.k); return; } }
  function keyDown(code) {
    const m = code.match(/^(Digit|Numpad)(\d)$/);
    if (m) type(m[2]);
    if (code === 'Backspace') type('del');
    if (code === 'KeyS') type('skip');
  }

  function demo(n) {
    mode = [2, 1, 2, 0][n];
    start();
    const qs = { 1: { a: 7, b: 8, op: '×', ans: 56 }, 2: { a: 84, b: 7, op: '÷', ans: 12 }, 3: { a: 46, b: 37, op: '+', ans: 83 } }[n];
    q = { ...qs, t: 1 };
    input = ['', '5', '1', ''][n];
    score = [0, 340, 780, 120][n]; right = [0, 14, 27, 6][n]; wrong = [0, 1, 2, 0][n]; combo = [0, 6, 9, 2][n]; timeLeft = [60, 38, 12, 51][n];
    if (n === 2) { flash = 0.2; flashCol = '#2fbf71'; PP.floatText('+56 ×4', PP.W / 2, PP.H * 0.2, '#7dffb0', 22); }
    PP.game.update = () => {};
  }

  function icon(c, S) {
    const g = c.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S * 0.7); g.addColorStop(0, '#3a2f80'); g.addColorStop(1, '#0d0b1f');
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    c.fillStyle = '#fff'; c.font = `900 ${S * 0.17}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('7×8', S / 2, S * 0.42);
    c.fillStyle = 'rgba(255,255,255,.12)'; c.beginPath(); c.roundRect(S * 0.3, S * 0.53, S * 0.4, S * 0.14, S * 0.03); c.fill();
    c.fillStyle = '#ffcc4d'; c.font = `900 ${S * 0.12}px system-ui, sans-serif`; c.fillText('56', S / 2, S * 0.605);
    c.strokeStyle = '#7c5cff'; c.lineWidth = S * 0.02; c.beginPath(); c.arc(S / 2, S / 2, S * 0.3, -Math.PI / 2, Math.PI * 0.9); c.stroke();
  }

  const realUpdate = update;
  PP.run({
    id: GAME_ID,
    title: 'Math Sprint',
    intro: 'Solve as many sums as you can in 60 seconds.\nType the answer: it is checked automatically. Streaks raise the difficulty and the combo.',
    choices: () => [{ label: 'Operations', options: MODES, value: mode, onChange: i => { mode = i; store.set('mode', i); PP.showMain(); } }],
    bestText: () => { const b = store.get(`best-${mode}`, 0); return b ? `Best (${MODES[mode]}): ${b}` : ''; },
    pauseText: () => `${score} points · ${Math.ceil(timeLeft)}s left`,
    init() { mode = store.get('mode', 2); },
    start() { PP.game.update = realUpdate; start(); },
    update, draw, pointerDown, keyDown, demo, icon,
  });
})();
