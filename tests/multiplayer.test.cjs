// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// math-sprint online relay, finto Firebase semantica RTDB vera, diretto off.
// Due gare complete (60 s, clock performance.now x6 => ~10 s reali a gara)
// + rivincita doppio consenso (ospite accetta per primo) giocata fino in
// fondo, vincitore invertito. Vincitore risponde giusto a raffica da
// tastiera (domanda letta dal DOM), perdente 2 giuste + 1 sbagliata.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
let errCount = 0;
function logErr(s) { errCount++; if (logs.length < 25) logs.push(s); }

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 760 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    const orig = performance.now.bind(performance);
    performance.now = () => orig() * 6;   // gara 60 s -> ~10 s reali, countdown 3 s -> 0,5 s
    try { localStorage.setItem('math-sprint:muted', 'true'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logErr(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logErr(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');

  const dom = p => p.evaluate(() => ({
    overlay: !document.getElementById('overlay').classList.contains('hidden'),
    title: document.getElementById('ov-title').textContent,
    name: document.getElementById('ov-name').textContent,
    text: document.getElementById('ov-text').textContent,
    primary: document.getElementById('ov-primary').textContent,
    result: document.getElementById('result').textContent,
    time: document.getElementById('hud-time').textContent,
    question: (document.querySelector('.board .question') || {}).textContent || '',
    scoreYou: document.getElementById('score-you').textContent,
    scoreRival: document.getElementById('score-rival').textContent,
    stats: window.__pewplayNetStats ? window.__pewplayNetStats() : null,
    p0: window.__pewplayNetProbes && window.__pewplayNetProbes.p0 ? window.__pewplayNetProbes.p0() : null,
    p1: window.__pewplayNetProbes && window.__pewplayNetProbes.p1 ? window.__pewplayNetProbes.p1() : null,
  }));
  // stessa prima domanda su entrambi (setup in relay)
  let qh = '', qg = '';
  for (let i = 0; i < 80 && !(qh && qg); i++) {
    const [h, g] = await Promise.all([dom(host), dom(guest)]);
    qh = h.question; qg = g.question;
    if (!(qh && qg)) await sleep(150);
  }
  console.log('first question HOST', JSON.stringify(qh), 'GUEST', JSON.stringify(qg), 'errors', errCount);
  logs.slice(0, 5).forEach(l => console.log(l));
  const sameQ = !!qh && qh === qg;
  for (const p of [host, guest]) await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });

  function solve(q) {
    const m = q.match(/^(-?\d+)\s*([+\-−×÷])\s*(-?\d+)$/);
    if (!m) return null;
    const a = +m[1], b = +m[3];
    return m[2] === '+' ? a + b : m[2] === '×' ? a * b : m[2] === '÷' ? a / b : a - b;
  }
  async function answer(p, wrong) {
    const d = await dom(p);
    if (d.overlay || !d.question) return false;
    const ans = solve(d.question);
    if (ans == null || ans < 0) return false;
    let s = String(wrong ? ans + 1 : ans);
    if (wrong && s.length !== String(ans).length) s = String(ans).replace(/\d/g, dgt => String((+dgt + 1) % 10));
    for (const ch of s) await p.keyboard.press('Digit' + ch);
    return true;
  }

  async function playRace(label, winner) {
    const t0 = Date.now();
    const winnerPage = winner === 'host' ? host : guest;
    const loserPage = winner === 'host' ? guest : host;
    let loserDone = 0, winnerAnswers = 0, maxRivalSeen = 0;
    for (let i = 0; i < 400; i++) {
      const [h, g] = await Promise.all([dom(host), dom(guest)]);
      maxRivalSeen = Math.max(maxRivalSeen, +h.scoreRival || 0, +g.scoreRival || 0);
      if (h.overlay && g.overlay && /You win|Your rival wins|tie/.test(h.name) && /You win|Your rival wins|tie/.test(g.name)) {
        console.log(label, 'finished in', ((Date.now() - t0) / 1000).toFixed(1), 's winnerAnswers', winnerAnswers,
          'HOST', h.name, '|', h.text, '|', h.primary,
          ' GUEST', g.name, '|', g.text, '|', g.primary, 'maxRivalSeen', maxRivalSeen, 'errors', errCount);
        return { h, g, winnerAnswers, maxRivalSeen };
      }
      const running = !h.overlay && h.time !== '60s';
      if (running) {
        if (loserDone < 2) { if (await answer(loserPage, false)) loserDone++; }
        else if (loserDone === 2) { if (await answer(loserPage, true)) loserDone++; }
        if (await answer(winnerPage, false)) winnerAnswers++;
      }
      await sleep(220);
    }
    console.log(label, 'TIMEOUT', JSON.stringify(await dom(host)), JSON.stringify(await dom(guest)));
    return null;
  }

  const end1 = await playRace('race1', 'host');

  let rematchStarted = false, end2 = null, sameQ2 = false;
  if (end1) {
    await guest.click('#ov-primary');
    await sleep(900);
    const gWait = await dom(guest);
    console.log('rematch guest waiting:', gWait.overlay, '|', gWait.name, '|', gWait.primary, 'errors', errCount);
    await host.click('#ov-primary');
    for (const p of [host, guest]) await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    let q2h = '', q2g = '';
    for (let i = 0; i < 80 && !rematchStarted; i++) {
      const [h, g] = await Promise.all([dom(host), dom(guest)]);
      if (!h.overlay && !g.overlay) {
        rematchStarted = true;
        q2h = h.question; q2g = g.question;
      } else await sleep(150);
    }
    sameQ2 = !!q2h && q2h === q2g;
    console.log('rematch started:', rematchStarted, 'first question HOST', JSON.stringify(q2h), 'GUEST', JSON.stringify(q2g), 'errors', errCount);
    if (rematchStarted) end2 = await playRace('race2', 'guest');
  }

  const mirrored = (e, winner) => {
    if (!e) return false;
    const mh = e.h.text.match(/You: (\d+) points · (\d+) correct · (\d+)% accuracy\. Rival: (\d+) points · (\d+) correct · (\d+)%/);
    const mg = e.g.text.match(/You: (\d+) points · (\d+) correct · (\d+)% accuracy\. Rival: (\d+) points · (\d+) correct · (\d+)%/);
    if (!mh || !mg) return false;
    const h = mh.slice(1).map(Number), g = mg.slice(1).map(Number);
    // host [mine, rival] == guest [rival, mine]
    const scoreOk = h[0] === g[3] && h[1] === g[4] && h[2] === g[5] && h[3] === g[0] && h[4] === g[1] && h[5] === g[2];
    const winOk = winner === 'host'
      ? (e.h.name.startsWith('You win') && e.g.name === 'Your rival wins' && h[0] > h[3])
      : (e.h.name === 'Your rival wins' && e.g.name.startsWith('You win') && h[3] > h[0]);
    return scoreOk && winOk && e.winnerAnswers >= 5 && e.maxRivalSeen > 0;
  };
  const statsH = (await dom(host)).stats, statsG = (await dom(guest)).stats;
  console.log('stats HOST', JSON.stringify(statsH), 'GUEST', JSON.stringify(statsG));
  const ok = !!(sameQ && sameQ2 && end1 && end2 && rematchStarted && mirrored(end1, 'host') && mirrored(end2, 'guest')
    && statsH && statsG && statsH.direct === false && statsG.direct === false);
  console.log('complete:', ok, 'sameQ', sameQ, 'sameQ2', sameQ2, 'mirrored1', mirrored(end1, 'host'), 'mirrored2', mirrored(end2, 'guest'));
  console.log('ERRORS', errCount);
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(ok && errCount === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(2); });
