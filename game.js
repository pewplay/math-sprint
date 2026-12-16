/* Math Sprint by PewPlay — original code, art and sounds.
   Solo sprint is the original game: 60 seconds, adaptive difficulty,
   combo multiplier, answers checked automatically as you type.
   Races (vs Computer, 2 players split screen, Online) run on the very
   same questions from a common seed: question n is generated from
   seed+n, so both sides always face identical sums with the same
   difficulty ramp; most points in 60 seconds wins.
   Online is real time: pewplay-net.js carries score/progress, your own
   runner and score move in the same frame as the keypress, the rival
   runner is extrapolated by velocity x message age (capped), and the
   host arbitrates the final result from both scores. */
(function () {
  'use strict';

  var OPS_NAMES = ['+ −', '× tables', 'Mixed'];
  var LEVEL_NAMES = ['Easy', 'Normal', 'Hard'];
  var ROUND_MS = 60000;
  /* CPU answer time / error chance per level (calibrated in simulation:
     mean scores about 280 / 550 / 880 in Mixed, 2000 races each) */
  var CPU_TIME = [4.2, 3.1, 2.45];
  var CPU_ERR = [0.15, 0.09, 0.06];

  /* ---------- storage: old keys kept, same formats ---------- */
  function sget(key, fb) {
    try {
      var v = localStorage.getItem('math-sprint:' + key);
      return v === null ? fb : JSON.parse(v);
    } catch (e) { return fb; }
  }
  function sset(key, v) {
    try { localStorage.setItem('math-sprint:' + key, JSON.stringify(v)); } catch (e) {}
  }
  var ops = sget('mode', 2) | 0;
  var level = sget('level', 1) | 0;
  var muted = !!sget('muted', false);
  if (ops < 0 || ops > 2) ops = 2;
  if (level < 0 || level > 2) level = 1;

  /* ---------- dom ---------- */
  function $(id) { return document.getElementById(id); }
  var hud = $('hud'), stage = $('stage'), startScr = $('start'), overlay = $('overlay');
  var hudMode = $('hud-mode'), hudSub = $('hud-sub'), hudTime = $('hud-time'), hudScore = $('hud-score');
  var pingEl = $('ping'), pingMs = $('ping-ms'), btnFs = $('btn-fullscreen');
  var track = $('track'), boardsEl = $('boards'), resultEl = $('result'), hintEl = $('hint');
  var timefill = $('timefill'), countdownEl = $('countdown');
  var runnerYou = $('runner-you'), runnerRival = $('runner-rival');
  var nameYou = $('name-you'), nameRival = $('name-rival');
  var scoreYou = $('score-you'), scoreRival = $('score-rival');
  var ovTitle = $('ov-title'), ovName = $('ov-name'), ovText = $('ov-text');
  var ovPrimary = $('ov-primary'), ovSecondary = $('ov-secondary');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var AC = null;
  function beep(freq, dur, type, vol, when) {
    if (muted) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var t = AC.currentTime + (when || 0);
      var o = AC.createOscillator(), g = AC.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.05, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(AC.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  }
  function sndKey(n) { beep(500 + n * 60, 0.03, 'square', 0.04); }
  function sndGood(combo) { beep(700 + Math.min(combo, 10) * 40, 0.08, 'triangle', 0.1); }
  function sndBad() { beep(200, 0.15, 'sawtooth', 0.07); }
  function sndCount(go) { beep(go ? 990 : 440, go ? 0.3 : 0.12, 'sine', 0.06); }
  function sndEnd(win) {
    (win ? [659, 880, 1174] : [392, 330, 262]).forEach(function (f, i) { beep(f, 0.22, 'triangle', 0.055, i * 0.13); });
  }

  /* ---------- questions: original generator ---------- */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeQ(rand, opsIdx, L) {
    function ri(lo, hi) { return lo + Math.floor(rand() * (hi - lo + 1)); }
    var list = opsIdx === 0 ? ['+', '-'] : opsIdx === 1 ? ['×'] : ['+', '-', '×', '÷'];
    var op = list[Math.floor(rand() * list.length)];
    var a, b, ans;
    var lo = 2 + L, hi = 9 + L * 6;
    if (op === '+') { a = ri(lo, hi); b = ri(lo, hi); ans = a + b; }
    else if (op === '-') { a = ri(lo, hi); b = ri(1, Math.max(1, a - 1)); ans = a - b; }
    else if (op === '×') { var m = Math.min(12, 5 + L); a = ri(2, m); b = ri(2, L > 4 ? 12 + L : 10); ans = a * b; }
    else { b = ri(2, Math.min(12, 5 + L)); ans = ri(2, Math.min(12, 5 + L)); a = b * ans; }
    return { a: a, b: b, op: op === '-' ? '−' : op, ans: ans };
  }
  /* race question n: identical for both sides, same difficulty ramp */
  function raceQ(seed, opsIdx, idx) {
    var L = Math.min(12, 1 + Math.floor(idx / 4));
    var q = makeQ(mulberry32((seed ^ Math.imul(idx + 1, 2654435761)) >>> 0), opsIdx, L);
    q.level = L;
    return q;
  }
  function pointsFor(L, combo) {
    var mult = 1 + Math.min(4, Math.floor(combo / 3));
    return { pts: (10 + L * 2) * mult, mult: mult };
  }

  /* ---------- state ---------- */
  var R = null;        /* current run */
  var room = null, net = null;
  var paused = false;
  var overlayAction = null;

  function newPlayer(name, cls) {
    return {
      name: name, cls: cls, idx: 0, input: '', q: null,
      score: 0, right: 0, wrong: 0, combo: 0, level: 1, history: [],
      els: null
    };
  }
  function buildBoard(p, pi) {
    var board = document.createElement('div');
    board.className = 'board ' + p.cls;
    board.innerHTML =
      '<div class="board-head"><span class="b-name"></span><span class="b-stat"></span><span class="b-score">0</span></div>' +
      '<div class="question" aria-live="off"></div>' +
      '<div class="answer"><span class="a-text"></span><span class="caret">_</span></div>' +
      '<div class="feedback" aria-live="polite"></div>' +
      '<div class="keypad"></div>';
    var pad = board.querySelector('.keypad');
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', '0', 'del'].forEach(function (k) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key' + (k === 'skip' ? ' skip' : k === 'del' ? ' del' : '');
      btn.textContent = k === 'del' ? '⌫' : k === 'skip' ? 'Skip' : k;
      btn.setAttribute('aria-label', k === 'del' ? 'Delete digit' : k === 'skip' ? 'Skip problem' : 'Digit ' + k);
      btn.dataset.key = k;
      var lastPointer = 0;
      btn.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        lastPointer = performance.now();
        typeDigit(pi, k);
      });
      btn.addEventListener('click', function () {
        if (performance.now() - lastPointer > 500) typeDigit(pi, k);
        btn.blur();
      });
      pad.appendChild(btn);
    });
    p.els = {
      board: board,
      name: board.querySelector('.b-name'),
      stat: board.querySelector('.b-stat'),
      score: board.querySelector('.b-score'),
      question: board.querySelector('.question'),
      answer: board.querySelector('.a-text'),
      caret: board.querySelector('.caret'),
      feedback: board.querySelector('.feedback')
    };
    p.els.name.textContent = p.name;
    return board;
  }
  function showPlayer(p) {
    if (!p.els) return;
    p.els.question.textContent = p.q ? (p.q.a + ' ' + p.q.op + ' ' + p.q.b) : '';
    p.els.answer.textContent = p.input;
    p.els.caret.style.display = p.input ? 'none' : '';
    p.els.score.textContent = p.score;
    var mult = 1 + Math.min(4, Math.floor(p.combo / 3));
    p.els.stat.textContent = p.right + ' ✓ · ' + p.wrong + ' ✗' + (mult > 1 ? ' · combo ×' + mult : '');
  }
  function feedback(p, text, ok) {
    if (!p.els) return;
    p.els.feedback.textContent = text;
    p.els.feedback.className = 'feedback ' + (ok ? 'ok' : 'no');
    p.els.board.classList.remove('good', 'bad');
    void p.els.board.offsetWidth;
    if (!reduced || ok) p.els.board.classList.add(ok ? 'good' : 'bad');
  }
  function nextQuestion(p) {
    if (R.mode === 'solo') p.q = makeQ(Math.random, R.ops, p.level);
    else p.q = raceQ(R.seed, R.ops, p.idx);
    p.input = '';
    showPlayer(p);
  }

  function elapsed() {
    if (!R) return 0;
    if (R.phase === 'run') return performance.now() - R.startAt - R.pausedTotal;
    return R.frozen || 0;
  }
  function accOf(p) { var n = p.right + p.wrong; return n ? p.right / n : 1; }

  function showStage(modeLabel, race, youLabel, rivalLabel) {
    startScr.classList.add('hidden');
    overlay.classList.add('hidden');
    stage.classList.remove('hidden');
    hud.classList.remove('hidden');
    hudMode.textContent = modeLabel;
    hudSub.textContent = race ? 'Same questions · 60 seconds' : '60 seconds · combo streaks';
    track.classList.toggle('hidden', !race);
    if (race) { nameYou.textContent = youLabel; nameRival.textContent = rivalLabel; }
    pingEl.classList.toggle('hidden', !(R && R.mode === 'online'));
  }
  function openMenu() {
    paused = false;
    leaveOnline();
    R = null;
    stage.classList.add('hidden');
    hud.classList.add('hidden');
    pingEl.classList.add('hidden');
    overlay.classList.add('hidden');
    startScr.classList.remove('hidden');
    updateRecord();
  }
  function updateRecord() {
    var bits = [];
    var b = sget('best-' + ops, 0);
    if (b) bits.push('Best (' + OPS_NAMES[ops] + '): ' + b);
    var w = sget('wins', 0);
    if (w) bits.push(w + ' race' + (w === 1 ? '' : 's') + ' won');
    $('record').textContent = bits.length ? bits.join(' · ') : 'Your records will live here.';
  }
  function showOverlay(eyebrow, name, text, primaryLabel, action) {
    ovTitle.textContent = eyebrow;
    ovName.textContent = name;
    ovText.textContent = text;
    ovPrimary.textContent = primaryLabel;
    ovSecondary.textContent = 'Main menu';
    overlayAction = action;
    overlay.classList.remove('hidden');
    ovPrimary.focus();
  }
  ovPrimary.addEventListener('click', function () { if (overlayAction) overlayAction(); });
  ovSecondary.addEventListener('click', openMenu);

  /* ---------- run setup ---------- */
  function newRun(mode, opsIdx, seed) {
    R = {
      mode: mode, ops: opsIdx, seed: seed || 0,
      phase: 'count', startAt: 0, pausedTotal: 0, pauseStart: 0, frozen: 0,
      players: [], cpu: null,
      rivalRight: 0, rivalScore: 0, rivalVel: 0, rivalAge: 0, rivalAt: 0, rivalShown: 0,
      velWindow: [], lastSample: -1,
      finSent: false, myFin: null, oppFin: null, resultShown: false,
      againMe: false, againPeer: false, graceTimer: 0, waitShown: false, goSent: false
    };
    boardsEl.innerHTML = '';
    boardsEl.className = mode === 'duo' ? 'duo' : '';
    resultEl.textContent = '';
    if (mode === 'duo') {
      R.players = [newPlayer('● Player 1', 'p1'), newPlayer('■ Player 2', 'p2')];
    } else {
      R.players = [newPlayer(mode === 'solo' ? '● You' : '● You', 'p1')];
    }
    R.players.forEach(function (p, i) {
      boardsEl.appendChild(buildBoard(p, i));
      nextQuestion(p);
    });
    if (mode === 'cpu') {
      R.cpu = { idx: 0, score: 0, right: 0, wrong: 0, combo: 0, nextAt: 0 };
    }
    drawLanes();
    updateHud();
  }
  function countdown(ms, done) {
    R.phase = 'count';
    countdownEl.classList.remove('hidden');
    track.classList.remove('hidden');
    var t0 = performance.now();
    (function tick() {
      if (!R || R.phase !== 'count') { countdownEl.classList.add('hidden'); return; }
      var left = ms - (performance.now() - t0);
      if (left <= 0) {
        countdownEl.textContent = 'GO!';
        sndCount(true);
        setTimeout(function () { countdownEl.classList.add('hidden'); }, 450);
        done();
        return;
      }
      var n = Math.ceil(left / (ms / 3));
      if (countdownEl.textContent !== String(n)) { countdownEl.textContent = n; sndCount(false); }
      requestAnimationFrame(tick);
    })();
  }
  function beginRun() {
    R.phase = 'run';
    R.startAt = performance.now();
    R.pausedTotal = 0;
    if (R.cpu) R.cpu.nextAt = cpuAnswerMs(raceQ(R.seed, R.ops, 0));
    sset('played', (sget('played', 0) | 0) + 1);
  }
  function startSolo() {
    newRun('solo', ops, 0);
    showStage('Solo · ' + OPS_NAMES[ops], false);
    hintEl.textContent = 'Type the answer — it is checked automatically. S skips, Esc pauses, red button is fullscreen.';
    beginRun();
  }
  function startCpu() {
    newRun('cpu', ops, (Math.random() * 0x7fffffff) | 0);
    showStage('vs Computer · ' + LEVEL_NAMES[level] + ' · ' + OPS_NAMES[ops], true,
      '● You', '■ Bot ' + LEVEL_NAMES[level]);
    hintEl.textContent = 'Same questions as the bot. Most points in 60 seconds wins!';
    countdown(1950, beginRun);
  }
  function startDuo() {
    newRun('duo', ops, (Math.random() * 0x7fffffff) | 0);
    showStage('2 players · ' + OPS_NAMES[ops], true, '● Player 1', '■ Player 2');
    hintEl.textContent = 'Same questions on both keypads. Player 1: numpad · Player 2: number row.';
    countdown(1950, beginRun);
  }

  /* ---------- typing ---------- */
  function typeDigit(pi, d) {
    if (!R || paused || R.phase !== 'run') return;
    if (!overlay.classList.contains('hidden')) return;
    var p = R.players[pi];
    if (!p || !p.q) return;
    if (d === 'del') { p.input = p.input.slice(0, -1); beep(300, 0.03, 'square', 0.035); showPlayer(p); return; }
    if (d === 'skip') {
      p.combo = 0;
      p.history.push({ q: p.q, ok: false });
      feedback(p, 'Skipped: ' + p.q.a + ' ' + p.q.op + ' ' + p.q.b + ' = ' + p.q.ans, false);
      beep(240, 0.06, 'sine', 0.05);
      p.idx++;
      nextQuestion(p);
      return;
    }
    if (p.input.length >= 4) return;
    p.input += d;
    sndKey(p.input.length);
    var target = String(p.q.ans);
    if (p.input === target) good(p);
    else if (p.input.length >= target.length) bad(p);
    else showPlayer(p);
  }
  function good(p) {
    p.right++;
    p.combo++;
    var L = R.mode === 'solo' ? p.level : p.q.level;
    var got = pointsFor(L, p.combo);
    p.score += got.pts;
    p.history.push({ q: p.q, ok: true });
    feedback(p, '+' + got.pts + (got.mult > 1 ? ' ×' + got.mult : '') + ' ✓', true);
    sndGood(p.combo);
    if (R.mode === 'solo' && p.combo % 4 === 0) p.level = Math.min(12, p.level + 1);
    p.idx++;
    nextQuestion(p);          /* own score/lane move in the same frame */
    drawLanes();
    updateHud();
  }
  function bad(p) {
    p.wrong++;
    p.combo = 0;
    if (R.mode === 'solo') p.level = Math.max(1, p.level - 1);
    p.history.push({ q: p.q, ok: false, given: p.input });
    feedback(p, '✗ ' + p.q.a + ' ' + p.q.op + ' ' + p.q.b + ' = ' + p.q.ans, false);
    sndBad();
    p.idx++;
    nextQuestion(p);
    drawLanes();
    updateHud();
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && fsElement()) return; /* Esc leaves fullscreen, no pause */
    if (e.key === 'Escape' || e.code === 'KeyP') {
      if (R && (R.phase === 'run' || R.phase === 'count')) { togglePause(); e.preventDefault(); }
      return;
    }
    if (e.code === 'KeyM') { toggleSound(); return; }
    if (!R || R.phase !== 'run' || paused) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var numpad = /^Numpad(\d)$/.exec(e.code);
    var digit = /^Digit(\d)$/.exec(e.code);
    if (R.mode === 'duo') {
      if (numpad) { typeDigit(0, numpad[1]); e.preventDefault(); }
      else if (digit) { typeDigit(1, digit[1]); e.preventDefault(); }
      else if (e.code === 'NumpadDecimal') { typeDigit(0, 'del'); e.preventDefault(); }
      else if (e.code === 'Backspace') { typeDigit(1, 'del'); e.preventDefault(); }
      else if (e.code === 'NumpadAdd') { typeDigit(0, 'skip'); e.preventDefault(); }
      else if (e.code === 'KeyS') { typeDigit(1, 'skip'); e.preventDefault(); }
    } else {
      if (numpad) { typeDigit(0, numpad[1]); e.preventDefault(); }
      else if (digit) { typeDigit(0, digit[1]); e.preventDefault(); }
      else if (e.code === 'Backspace') { typeDigit(0, 'del'); e.preventDefault(); }
      else if (e.code === 'KeyS') { typeDigit(0, 'skip'); e.preventDefault(); }
    }
  });

  /* ---------- cpu rival ---------- */
  function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5; }
  function cpuAnswerMs(q) {
    var opF = q.op === '×' ? 1.15 : q.op === '÷' ? 1.25 : 0.9;
    var base = CPU_TIME[level] * opF * (1 + q.level * 0.04);
    return Math.max(500, base * Math.exp(gauss() * 0.38) * 1000);
  }
  function cpuStep(ms) {
    var c = R.cpu;
    while (ms >= c.nextAt && ms < ROUND_MS) {
      var q = raceQ(R.seed, R.ops, c.idx);
      if (Math.random() < CPU_ERR[level] + q.level * 0.004) {
        c.wrong++;
        c.combo = 0;
      } else {
        c.right++;
        c.combo++;
        c.score += pointsFor(q.level, c.combo).pts;
      }
      c.idx++;
      c.nextAt += cpuAnswerMs(raceQ(R.seed, R.ops, c.idx));
    }
  }

  /* ---------- lanes / hud ---------- */
  function laneX(right) {
    var lane = runnerYou.parentElement;
    var w = lane.clientWidth - 68;
    return 34 + w * Math.max(0, Math.min(1, right / 30));
  }
  function drawLanes() {
    if (!R || track.classList.contains('hidden')) return;
    var you = R.mode === 'duo' ? R.players[0] : R.players[0];
    var rivalRight = R.mode === 'duo' ? R.players[1].right
      : R.mode === 'cpu' ? (R.cpu ? R.cpu.right : 0)
      : R.rivalShown;
    var rivalScore = R.mode === 'duo' ? R.players[1].score
      : R.mode === 'cpu' ? (R.cpu ? R.cpu.score : 0)
      : R.rivalScore;
    runnerYou.style.left = laneX(you.right) + 'px';
    runnerRival.style.left = laneX(rivalRight) + 'px';
    scoreYou.textContent = you.score;
    scoreRival.textContent = rivalScore;
  }
  function updateHud() {
    if (!R) return;
    var left = Math.max(0, ROUND_MS - elapsed());
    hudTime.textContent = Math.ceil(left / 1000) + 's';
    hudTime.classList.toggle('low', left < 10000 && R.phase === 'run');
    timefill.style.width = (left / ROUND_MS * 100) + '%';
    timefill.classList.toggle('low', left < 10000);
    /* mini ping bottom-left, online only, short text */
    var showPing = R.mode === 'online' && net && net.stats;
    pingEl.classList.toggle('hidden', !showPing);
    if (showPing) {
      var ms = net.stats().rtt;
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 100 ? '' : ms <= 200 ? 'warn' : 'bad';
    }
    var p = R.players[0];
    hudScore.textContent = R.mode === 'duo'
      ? '● ' + R.players[0].score + ' · ■ ' + R.players[1].score
      : p.score + ' pts · ' + p.right + ' ✓';
  }

  /* ---------- finishing ---------- */
  function statsLine(p) {
    return p.score + ' points · ' + p.right + ' correct · ' +
      Math.round(accOf(p) * 100) + '% accuracy';
  }
  function finishRun() {
    R.frozen = ROUND_MS;
    if (R.mode === 'solo') {
      R.phase = 'done';
      var p = R.players[0];
      var key = 'best-' + R.ops, b = sget(key, 0) | 0, rec = p.score > b;
      if (rec) sset(key, p.score);
      sndEnd(rec && p.score > 0);
      var misses = p.history.filter(function (h) { return !h.ok; }).slice(-3)
        .map(function (h) { return h.q.a + ' ' + h.q.op + ' ' + h.q.b + ' = ' + h.q.ans; }).join(' · ');
      showOverlay('Solo · ' + OPS_NAMES[R.ops],
        rec && p.score ? 'New record! 🏆' : "Time's up!",
        statsLine(p) + '. Best (' + OPS_NAMES[R.ops] + '): ' + Math.max(b, p.score) + '.' +
        (misses ? ' Remember: ' + misses + '.' : ''),
        'Play again', startSolo);
    } else if (R.mode === 'cpu') {
      R.phase = 'done';
      var me = R.players[0], c = R.cpu;
      var win = me.score > c.score ? 1 : me.score < c.score ? -1
        : me.right !== c.right ? (me.right > c.right ? 1 : -1)
        : accOf(me) !== accOf(c) ? (accOf(me) > accOf(c) ? 1 : -1) : 0;
      if (win > 0) sset('wins', (sget('wins', 0) | 0) + 1);
      sndEnd(win >= 0);
      showOverlay('vs Computer · ' + LEVEL_NAMES[level] + ' · ' + OPS_NAMES[R.ops],
        win > 0 ? 'You win! 🏆' : win < 0 ? 'The bot wins' : "It's a tie!",
        'You: ' + statsLine(me) + '. Bot: ' + c.score + ' points · ' + c.right +
        ' correct · ' + Math.round(accOf(c) * 100) + '% accuracy.',
        'Race again', startCpu);
    } else if (R.mode === 'duo') {
      R.phase = 'done';
      var p1 = R.players[0], p2 = R.players[1];
      var w = p1.score > p2.score ? 1 : p1.score < p2.score ? 2
        : p1.right !== p2.right ? (p1.right > p2.right ? 1 : 2)
        : accOf(p1) !== accOf(p2) ? (accOf(p1) > accOf(p2) ? 1 : 2) : 0;
      sndEnd(true);
      showOverlay('2 players · ' + OPS_NAMES[R.ops],
        w === 0 ? "It's a tie!" : 'Player ' + w + ' wins! 🏆',
        'Player 1: ' + statsLine(p1) + '. Player 2: ' + statsLine(p2) + '.',
        'Race again', startDuo);
    } else if (R.mode === 'online') {
      R.phase = 'wait';
      var mine = R.players[0];
      R.myFin = { s: mine.score, r: mine.right, w: mine.wrong };
      resultEl.textContent = "Time's up! You scored " + mine.score + ' — waiting for the final result…';
      if (net && !R.finSent) {
        R.finSent = true;
        net.event('fin', R.myFin);
      }
      if (room && room.isHost) hostMaybeResult();
    }
  }

  /* ---------- pause ---------- */
  function togglePause() {
    if (!R) return;
    if (!overlay.classList.contains('hidden')) {
      if (paused) resumeRun();
      return;
    }
    if (R.mode === 'online') {
      showOverlay('Online race', 'Paused view',
        'The clock keeps running online — your rival is still answering!',
        'Back to the race', function () { overlay.classList.add('hidden'); });
      return;
    }
    paused = true;
    R.pauseStart = performance.now();
    showOverlay('Paused', 'Take a breath',
      'The clock is frozen at ' + Math.ceil(Math.max(0, ROUND_MS - elapsed()) / 1000) +
      's. Resume when you are ready.',
      'Resume', resumeRun);
  }
  function resumeRun() {
    if (!paused) { overlay.classList.add('hidden'); return; }
    paused = false;
    if (R) R.pausedTotal += performance.now() - R.pauseStart;
    overlay.classList.add('hidden');
  }
  $('btn-pause').addEventListener('click', togglePause);

  /* ---------- online ---------- */
  function leaveOnline() {
    if (net) { try { net.destroy(); } catch (e) {} net = null; }
    if (room) { try { room.leave(); } catch (e) {} room = null; }
  }
  function myVelocity() {
    if (!R || R.phase !== 'run') return 0;
    var now = elapsed();
    var w = R.velWindow;
    while (w.length && now - w[0][0] > 4000) w.shift();
    if (w.length < 2) return 0;
    var dt = (now - w[0][0]) / 1000;
    return dt > 0.4 ? (R.players[0].right - w[0][1]) / dt : 0;
  }
  function startOnline(r) {
    room = r;
    newRun('online', ops, 0);
    showStage('Online · ' + OPS_NAMES[ops], true, '● You', '■ Rival');
    resultEl.textContent = 'Connected! Setting up the race…';
    hintEl.textContent = 'Same questions as your rival. Most points in 60 seconds wins!';
    net = window.PewPlayNet.create(room, {
      rate: 20, rateRelay: 10,
      getState: function () {
        var p = R ? R.players[0] : null;
        return p ? { s: p.score, r: p.right, v: Math.round(myVelocity() * 100) / 100 }
                 : { s: 0, r: 0, v: 0 };
      },
      onState: function (p, age) {
        if (!R || !p) return;
        R.rivalScore = Math.max(R.rivalScore, p.s | 0);
        R.rivalRight = Math.max(R.rivalRight, p.r | 0);
        R.rivalVel = p.v || 0;
        R.rivalAge = age;
        R.rivalAt = performance.now();
        if (R.waitShown) { R.waitShown = false; overlay.classList.add('hidden'); }
      },
      onEvent: onNetEvent
    });
    net.probe('p0', function () { return [room && room.isHost ? R.players[0].right : R.rivalShown, 0]; });
    net.probe('p1', function () { return [room && room.isHost ? R.rivalShown : R.players[0].right, 0]; });
    net.probe('ball', function () { return [room && room.isHost ? R.players[0].right : R.rivalShown, 0]; });
    room.on('player-left', function () {
      if (R && R.mode === 'online' && !R.resultShown) {
        R.phase = 'done';
        showOverlay('Online race', 'Your rival left', 'The match ended early. Head back and find a new rival!',
          'Main menu', openMenu);
      }
    });
    room.on('closed', function () {
      if (R && R.mode === 'online' && !R.resultShown) {
        R.phase = 'done';
        showOverlay('Online race', 'Match closed', 'The host closed the match.',
          'Main menu', openMenu);
      }
    });
    if (room.isHost) setTimeout(function () { hostSetup(); }, 500);
  }
  function hostSetup() {
    if (!room || !room.isHost || !R) return;
    var seed = (Math.random() * 0x7fffffff) | 0;
    R.againMe = R.againPeer = false;
    setupRaceOnline(ops, seed);
    net.event('setup', { ops: ops, seed: seed });
    setTimeout(function () { if (R && R.phase === 'count' && !R.goSent) hostGo(); }, 2500);
  }
  function setupRaceOnline(opsIdx, seed) {
    var keepAgain = R && { me: R.againMe, peer: R.againPeer };
    newRun('online', opsIdx, seed);
    if (keepAgain) { R.againMe = keepAgain.me; R.againPeer = keepAgain.peer; }
    showStage('Online · ' + OPS_NAMES[opsIdx], true, '● You', '■ Rival');
    resultEl.textContent = 'Get ready…';
    drawLanes();
  }
  function hostGo() {
    if (!R || R.goSent) return;
    R.goSent = true;
    net.event('go', {});
    countdown(3000, beginRun);
  }
  function onNetEvent(type, d, age) {
    if (!R || R.mode !== 'online') return;
    if (type === 'setup' && room && !room.isHost) {
      setupRaceOnline(d.ops | 0, d.seed | 0);
      net.event('ack', {});
    } else if (type === 'ack' && room && room.isHost) {
      hostGo();
    } else if (type === 'go' && room && !room.isHost) {
      countdown(Math.max(600, 3000 - age), beginRun);
    } else if (type === 'fin') {
      R.oppFin = d;
      if (room && room.isHost) hostMaybeResult();
    } else if (type === 'result') {
      showOnlineResult(d);
    } else if (type === 'again') {
      R.againPeer = true;
      if (room && room.isHost && R.againMe) hostSetup();
      else if (R.resultShown) resultEl.textContent = 'Your rival wants a rematch!';
    }
  }
  function compareFin(a, b) {
    if (a.s !== b.s) return a.s > b.s ? 0 : 1;
    if (a.r !== b.r) return a.r > b.r ? 0 : 1;
    var aa = a.r + a.w ? a.r / (a.r + a.w) : 1;
    var bb = b.r + b.w ? b.r / (b.r + b.w) : 1;
    return aa === bb ? -1 : aa > bb ? 0 : 1;
  }
  function hostMaybeResult() {
    if (!room || !room.isHost || !R || R.resultShown) return;
    var mine = R.myFin, opp = R.oppFin;
    if (mine && opp) {
      var res = { win: compareFin(mine, opp), fins: [mine, opp] };
      net.event('result', res);
      showOnlineResult(res);
    } else if ((mine || opp) && !R.graceTimer) {
      R.graceTimer = setTimeout(function () {
        if (!R || R.resultShown) return;
        var m2 = R.myFin, o2 = R.oppFin;
        var res2 = {
          win: m2 && o2 ? compareFin(m2, o2) : m2 ? 0 : 1,
          fins: [m2 || { s: -1, r: 0, w: 0 }, o2 || { s: -1, r: 0, w: 0 }]
        };
        net.event('result', res2);
        showOnlineResult(res2);
      }, 6000);
    }
  }
  function showOnlineResult(res) {
    if (!R || R.resultShown) return;
    R.resultShown = true;
    if (R.graceTimer) { clearTimeout(R.graceTimer); R.graceTimer = 0; }
    var mySlot = room && room.isHost ? 0 : 1;
    var win = res.win === mySlot, tie = res.win === -1;
    R.phase = 'done';
    if (win) sset('wins', (sget('wins', 0) | 0) + 1);
    sndEnd(win || tie);
    function line(slot, label) {
      var f = res.fins[slot];
      return f.s < 0 ? label + ': did not finish'
        : label + ': ' + f.s + ' points · ' + f.r + ' correct · ' +
          Math.round((f.r + f.w ? f.r / (f.r + f.w) : 1) * 100) + '% accuracy';
    }
    showOverlay('Online · ' + OPS_NAMES[R.ops],
      tie ? "It's a tie!" : win ? 'You win! 🏆' : 'Your rival wins',
      line(mySlot, 'You') + '. ' + line(1 - mySlot, 'Rival') + '.',
      'Rematch', function () {
        R.againMe = true;
        ovPrimary.textContent = 'Waiting for rival…';
        if (net) net.event('again', {});
        if (room && room.isHost && R.againPeer) hostSetup();
      });
  }

  /* ---------- main loop ---------- */
  var lastFrame = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    if (net && R && R.mode === 'online') net.frame(dt);
    if (!R || paused) return;
    if (R.phase !== 'run' && R.phase !== 'wait') return;
    var ms = elapsed();
    if (R.phase === 'run' && ms - R.lastSample >= 250) {
      R.lastSample = ms;
      R.velWindow.push([ms, R.players[0].right]);
    }
    if (R.mode === 'cpu' && R.cpu && R.phase === 'run') cpuStep(ms);
    if (R.mode === 'online') {
      var age = R.rivalAge + (R.rivalAt ? now - R.rivalAt : 0);
      var shown = net ? net.extrapolate(R.rivalRight, R.rivalVel, age, 100) : R.rivalRight;
      R.rivalShown = Math.max(R.rivalShown, shown);
      var silence = net ? net.silence() : 0;
      if (silence > 15000 && !R.resultShown && R.phase !== 'done') {
        R.phase = 'done';
        showOverlay('Online race', 'Connection lost', 'No word from your rival for 15 seconds, so the match ended.',
          'Main menu', openMenu);
      } else if (silence > 4000 && !R.resultShown && !R.waitShown && R.phase === 'run') {
        R.waitShown = true;
        showOverlay('Online race', 'Waiting for your rival…',
          'The connection went quiet. The clock is still running.',
          'Keep waiting', function () { R.waitShown = false; overlay.classList.add('hidden'); });
      }
    }
    drawLanes();
    updateHud();
    if (R.phase === 'run' && ms >= ROUND_MS) finishRun();
  }
  requestAnimationFrame(frame);

  /* ---------- demo positions for screenshots ---------- */
  function demo(n) {
    if (n === 1) {
      newRun('solo', 2, 0);
      showStage('Solo · Mixed', false);
      var p = R.players[0];
      p.q = { a: 7, b: 8, op: '×', ans: 56 }; p.input = '5';
      p.score = 340; p.right = 14; p.wrong = 1; p.combo = 6;
      feedback(p, '+56 ×4 ✓', true);
      showPlayer(p);
      R.frozen = 22000;
    } else if (n === 2) {
      newRun('cpu', 2, 12345);
      showStage('vs Computer · Normal · Mixed', true, '● You', '■ Bot Normal');
      var me = R.players[0];
      me.idx = 16; me.score = 780; me.right = 15; me.wrong = 1; me.combo = 9;
      nextQuestion(me);
      R.cpu.right = 13; R.cpu.score = 640; R.cpu.wrong = 2;
      R.frozen = 38000;
      drawLanes();
    } else {
      newRun('duo', 2, 999);
      showStage('2 players · Mixed', true, '● Player 1', '■ Player 2');
      R.players[0].idx = 9; R.players[0].score = 420; R.players[0].right = 8; R.players[0].combo = 5;
      R.players[1].idx = 8; R.players[1].score = 360; R.players[1].right = 7; R.players[1].wrong = 1;
      nextQuestion(R.players[0]);
      nextQuestion(R.players[1]);
      R.frozen = 30000;
      drawLanes();
    }
    R.phase = 'demo';
    updateHud();
  }

  /* ---------- start screen wiring ---------- */
  function syncSegs() {
    document.querySelectorAll('.seg-btn.ops').forEach(function (b) {
      b.setAttribute('aria-pressed', String(+b.dataset.ops === ops));
    });
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      b.setAttribute('aria-pressed', String(+b.dataset.level === level));
    });
  }
  document.querySelectorAll('.seg-btn.ops').forEach(function (b) {
    b.addEventListener('click', function () { ops = +b.dataset.ops; sset('mode', ops); syncSegs(); updateRecord(); });
  });
  document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
    b.addEventListener('click', function () { level = +b.dataset.level; sset('level', level); syncSegs(); });
  });
  $('btn-solo').addEventListener('click', startSolo);
  $('btn-cpu').addEventListener('click', startCpu);
  $('btn-duo').addEventListener('click', startDuo);
  $('btn-online').addEventListener('click', function () {
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({
      game: 'math-sprint', max: 2, title: 'Play online', gameTitle: 'Math Sprint',
      onReady: startOnline, onCancel: openMenu
    });
  });
  /* fullscreen: red button inside the game, menu included.
     iPhone Safari has no element fullscreen: the button stays hidden.
     If the request is refused (iframe without allowfullscreen) it hides. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function () {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
      btnFs.blur();
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  function toggleSound() {
    muted = !muted;
    sset('muted', muted);
    syncSound();
    if (!muted) sndGood(5);
  }
  soundBtn.addEventListener('click', toggleSound);

  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenAt = performance.now();
      if (R && R.phase === 'run' && R.mode !== 'online' && !paused) togglePause();
    } else if (hiddenAt && performance.now() - hiddenAt > 15000 && room) openMenu();
    hiddenAt = 0;
  });
  window.addEventListener('pagehide', function () { if (room) { try { room.leave(); } catch (e) {} } });
  window.addEventListener('resize', drawLanes);

  syncSegs();
  syncSound();
  updateRecord();
  var demoMatch = /[?&]demo=([123])/.exec(location.search);
  if (demoMatch) demo(+demoMatch[1]);
})();
