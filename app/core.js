// 정말바이러스아닙니다 — 프로그램 본체 (core.js) · 자동 업데이트로 바뀔 수 있는 부분
module.exports = function startCore(ctx) {
const { app, BrowserWindow, shell, powerMonitor, Menu, ipcMain, session, Tray, nativeImage, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const https = require('https');

// ── 자동 업데이트 (화면 파일만 GitHub 에서 새로 받아 온다) ──────────────────
const BUNDLED_VER = ctx.bundledVer;
const curFile = () => path.join(app.getPath('userData'), 'current.json');
const cfgFile = () => path.join(app.getPath('userData'), 'update.json');
const DEFAULT_REPO = 'myaj3828-png/notavirus';
function readCfg() { let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')) || {}; } catch (e) {} if (!c.repo) c.repo = DEFAULT_REPO; return c; }
function localVer() { try { return Number(JSON.parse(fs.readFileSync(curFile(), 'utf8')).v) || 0; } catch (e) { return 0; } }
function curVer() { return Math.max(BUNDLED_VER, localVer()); }
function entryFile() { return path.join(ctx.dir, 'index.html'); }
function get(url, hops = 0, extra) {
  return new Promise((ok, no) => {
    https.get(url, { headers: Object.assign({ 'User-Agent': 'notavirus-updater', 'Cache-Control': 'no-cache' }, extra || {}) }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && hops < 5) { r.resume(); get(r.headers.location, hops + 1, extra).then(ok, no); return; }
      if (r.statusCode !== 200) { r.resume(); no(new Error('HTTP ' + r.statusCode)); return; }
      const parts = []; r.on('data', (c) => parts.push(c)); r.on('end', () => ok(Buffer.concat(parts)));
    }).on('error', no);
  });
}
function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }
// 지금 화면에 떠 있는 버전 (다운로드만 받고 아직 재시작 안 했으면 curVer 보다 작다)
const runVer = (() => { try { return Number(JSON.parse(fs.readFileSync(path.join(ctx.dir, 'version.json'), 'utf8')).v) || BUNDLED_VER; } catch (e) { return BUNDLED_VER; } })();
// GitHub API 로 바로 받기 (raw 주소는 캐시 때문에 몇 분 늦게 바뀜) → 막히면 raw 로
async function fetchRepo(repo, file) {
  try { return await get(`https://api.github.com/repos/${repo}/contents/${file}?ref=main&t=${Date.now()}`, 0, { Accept: 'application/vnd.github.raw' }); }
  catch (e) { return await get(`https://raw.githubusercontent.com/${repo}/main/${file}?t=${Date.now()}`); }
}
let checking = false, lastCheck = 0, lastNag = 0;
function nagReady() { if (curVer() > runVer && Date.now() - lastNag > 60 * 60 * 1000) { lastNag = Date.now(); send('update-status', { state: 'ready', v: curVer() }); return true; } return false; }
async function checkUpdate(manual) {
  lastCheck = Date.now();
  const repo = readCfg().repo;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) { if (manual) send('update-status', { state: 'norepo' }); return; }
  if (checking) return; checking = true;
  try {
    const meta = JSON.parse((await fetchRepo(repo, 'version.json')).toString('utf8'));
    const v = meta.v;
    if (!(Number(v) > curVer())) { if (manual && curVer() > runVer) { lastNag = Date.now(); send('update-status', { state: 'ready', v: curVer() }); } else if (!nagReady()) send('update-status', { state: 'latest', v: curVer(), manual: !!manual }); return; }
    const names = (Array.isArray(meta.files) ? meta.files : ['index.html']).filter((n) => ['index.html', 'core.js', 'preload.js'].includes(n));
    const got = {};
    for (const n of names) got[n] = await fetchRepo(repo, 'app/' + n);
    if (got['index.html'] && (got['index.html'].length < 2000 || !got['index.html'].toString('utf8', 0, 300).includes('<!DOCTYPE html>'))) throw new Error('받은 화면 파일이 이상해요');
    for (const n of ['core.js', 'preload.js']) if (got[n] && got[n].length < 200) throw new Error('받은 ' + n + ' 파일이 이상해요');
    // 빠진 파일은 지금 쓰는 것을 그대로 옮겨 담는다 (세 파일이 늘 한 묶음)
    for (const n of ['index.html', 'core.js', 'preload.js']) if (!got[n]) got[n] = fs.readFileSync(path.join(ctx.dir, n));
    // 새 버전은 새 폴더(ui-v번호)에 담고, 다 담긴 뒤에 current.json 만 바꾼다 (쓰는 중인 파일은 건드리지 않음)
    const name = 'ui-v' + Number(v);
    const dest = path.join(app.getPath('userData'), name);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    for (const n in got) fs.writeFileSync(path.join(dest, n), got[n]);
    fs.writeFileSync(path.join(dest, 'version.json'), JSON.stringify({ v: Number(v) }));
    fs.writeFileSync(curFile(), JSON.stringify({ dir: name, v: Number(v) }));
    lastNag = Date.now(); send('update-status', { state: 'ready', v: Number(v) });
  } catch (e) {
    send('update-status', { state: 'error', msg: String(e && e.message || e), manual: !!manual });
  } finally { checking = false; }
}
// 지난 업데이트 폴더 정리 (지금 쓰는 폴더는 남긴다)
try {
  const ud = app.getPath('userData'), keep = path.basename(ctx.dir);
  let nxt = ''; try { nxt = JSON.parse(fs.readFileSync(curFile(), 'utf8')).dir; } catch (e) {}
  for (const n of fs.readdirSync(ud)) if (/^ui-v\d+$/.test(n) && n !== keep && n !== nxt) fs.rmSync(path.join(ud, n), { recursive: true, force: true });
} catch (e) {}
// ── 프로그램 설정 (트레이 · 자동 실행 · 미니 창 위치) ─────────────────────
const prefFile = () => path.join(app.getPath('userData'), 'prefs.json');
function readPrefs() { try { return Object.assign({ tray: true, autostart: false }, JSON.parse(fs.readFileSync(prefFile(), 'utf8'))); } catch (e) { return { tray: true, autostart: false }; } }
function writePrefs(p) { try { fs.writeFileSync(prefFile(), JSON.stringify(p)); } catch (e) {} }
const exePath = () => process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
function applyAutostart(on) {
  try { app.setLoginItemSettings({ openAtLogin: !!on, path: exePath(), args: ['--hidden'] }); } catch (e) {}
}
ipcMain.handle('prefs-get', () => { const p = readPrefs(); return { tray: !!p.tray, autostart: !!p.autostart }; });
ipcMain.handle('prefs-set', (_e, k, v) => {
  const p = readPrefs();
  if (k === 'tray' || k === 'autostart') { p[k] = !!v; writePrefs(p); if (k === 'autostart') applyAutostart(v); }
  return { tray: !!p.tray, autostart: !!p.autostart };
});
let quitting = false, tray = null, trayHintShown = false;
app.on('before-quit', () => { quitting = true; });
function showMain() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function makeTray() {
  if (tray) return;
  try {
    const img = nativeImage.createFromPath(path.join(ctx.bundledDir, 'icon.png')).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip('정말바이러스아닙니다');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '열기', click: showMain },
      { label: '미니 모드', click: () => toggleMini() },
      { type: 'separator' },
      { label: '완전히 종료', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', showMain);
  } catch (e) { tray = null; }
}

// ── 윈도우 알림 ─────────────────────────────────────────────────────
ipcMain.on('notify', (_e, d) => {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: String(d && d.title || '정말바이러스아닙니다').slice(0, 80), body: String(d && d.body || '').slice(0, 200), icon: path.join(ctx.bundledDir, 'icon.png') });
    n.on('click', showMain);
    n.show();
  } catch (e) {}
});

// ── 미니 모드 (항상 위에 떠 있는 작은 창) ────────────────────────────────
let mini = null;
function toggleMini(force) {
  const open = force === undefined ? !(mini && !mini.isDestroyed()) : force;
  if (!open) { if (mini && !mini.isDestroyed()) mini.close(); return; }
  if (mini && !mini.isDestroyed()) { mini.show(); if (win && !win.isDestroyed()) win.hide(); return; }
  const p = readPrefs();
  mini = new BrowserWindow({ width: 300, height: 140, x: p.miniX, y: p.miniY, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true,
    maximizable: false, minimizable: false, backgroundColor: '#dde6f2', title: '미니 모드', icon: path.join(ctx.bundledDir, 'icon.png'),
    webPreferences: { preload: path.join(ctx.dir, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  mini.setAlwaysOnTop(true, 'floating');
  mini.loadFile(entryFile(), { hash: 'mini' });
  mini.on('moved', () => { if (!mini) return; const [x, y] = mini.getPosition(); const q = readPrefs(); q.miniX = x; q.miniY = y; writePrefs(q); });
  // 미니 모드가 닫히면 원래 프로그램 화면을 다시 띄운다
  mini.on('closed', () => { mini = null; send('mini-open', false); if (!quitting && win && !win.isDestroyed() && !win.isVisible()) showMain(); });
  send('mini-open', true);
  // 미니 모드일 땐 큰 창은 숨긴다 (작업 시간 · 노래는 그대로 돌아감)
  if (win && !win.isDestroyed()) win.hide();
}
ipcMain.on('mini', (_e, a) => { if (a === 'open') toggleMini(true); else if (a === 'close') toggleMini(false); else if (a === 'toggle') toggleMini(); });
ipcMain.on('mini-state', (_e, d) => { if (mini && !mini.isDestroyed()) mini.webContents.send('mini-state', d); });
ipcMain.on('mini-cmd', (_e, c) => { if (c === 'main') { showMain(); toggleMini(false); return; }
  if ((c === 'chat-on' || c === 'chat-off') && mini && !mini.isDestroyed()) { try { const [x, y] = mini.getPosition(), h = c === 'chat-on' ? 440 : 140; const wa = require('electron').screen.getDisplayNearestPoint({ x, y }).workArea; mini.setResizable(true); mini.setSize(300, h); mini.setResizable(false); if (y + h > wa.y + wa.height) mini.setPosition(x, Math.max(wa.y, wa.y + wa.height - h)); } catch (e) {} }
  send('mini-cmd', String(c)); });

ipcMain.handle('update-info', () => ({ repo: readCfg().repo || '', v: curVer() }));
ipcMain.handle('set-repo', (_e, repo) => {
  repo = String(repo || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return false;
  fs.writeFileSync(cfgFile(), JSON.stringify({ repo }));
  checkUpdate(true);
  return true;
});
ipcMain.handle('check-update', () => { checkUpdate(true); });
ipcMain.handle('restart', () => {
  // 휴대용(portable) exe 는 임시 폴더에서 돌아서, 원래 exe 경로로 다시 켜야 한다
  const pf = process.env.PORTABLE_EXECUTABLE_FILE;
  try { if (pf) app.relaunch({ execPath: pf, args: [] }); else app.relaunch(); } catch (e) { app.relaunch(); }
  quitting = true; app.exit(0);
});

// ── 창 버튼 (─ □ ✕) ──────────────────────────────────────────────
ipcMain.on('win', (_e, a) => {
  if (!win) return;
  if (a === 'min') win.minimize();
  else if (a === 'max') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  else if (a === 'close') win.close();
});
ipcMain.handle('mem-info', () => {
  const ids = { main: win && !win.isDestroyed() ? win.webContents.getOSProcessId() : -1, yt: yt && !yt.isDestroyed() ? yt.webContents.getOSProcessId() : -1, mini: (typeof mini !== 'undefined' && mini && !mini.isDestroyed()) ? mini.webContents.getOSProcessId() : -1 };
  const out = { main: 0, yt: 0, mini: 0, etc: 0, total: 0 };
  for (const m of app.getAppMetrics()) { const kb = (m.memory && (m.memory.privateBytes || m.memory.workingSetSize)) || 0; out.total += kb;
    if (m.pid === ids.main) out.main += kb; else if (m.pid === ids.yt) out.yt += kb; else if (m.pid === ids.mini) out.mini += kb; else out.etc += kb; }
  for (const k in out) out[k] = Math.round(out[k] / 1024);
  return out;
});
ipcMain.handle('win-state', () => ({ max: !!(win && win.isMaximized()) }));

// ── 유튜브를 프로그램 안에서 재생 ─────────────────────────────────────
// 보이지 않는 창에서 유튜브 페이지를 열고, 그 안의 영상만 조종한다.
let yt = null, ytTimer = null, ytVol = 0.7, ytEndedSent = false, ytIsList = false, ytLast = null, ytIdleAt = 0;
let ytLog = [];
function ytL(m) { ytLog.push(new Date().toTimeString().slice(0, 8) + ' [앱] ' + m); if (ytLog.length > 80) ytLog.shift(); }
let ytStallN = 0, ytErrN = 0;
const ytNoEmbed = new Set();
function ytParts(u) { const v = (String(u).match(/[?&]v=([\w-]{11})/) || [])[1] || ''; const l = (String(u).match(/[?&]list=([\w-]+)/) || [])[1] || ''; return { v, l }; }
let ytGate = true;
function ytOpen(watchUrl, t) {
  ytGate = true; try { if (yt && !yt.isDestroyed()) yt.webContents.setAudioMuted(true); } catch (e) {}
  const { v, l } = ytParts(watchUrl); const st = t > 2 ? Math.floor(t) : 0; const key = v || l;
  if (false && !ytNoEmbed.has(key) && (v || l)) {
    let u = 'https://www.youtube.com/embed/' + (v || 'videoseries') + '?autoplay=1&rel=0&playsinline=1&enablejsapi=1&iv_load_policy=3' + (l ? '&list=' + l : '') + (st ? '&start=' + st : '');
    ytEmbedOn = true; ytL('open embed ' + (v || l) + (st ? ' @' + st : ''));
    ytWin().loadURL(u, { httpReferrer: 'https://myaj3828-png.github.io/' }); return;
  }
  ytEmbedOn = false; let u = String(watchUrl).replace(/([?&])t=\d+s?&?/, '$1').replace(/[?&]$/, ''); if (st) u += (u.includes('?') ? '&' : '?') + 't=' + st + 's';
  ytL('open page ' + (v || l) + (st ? ' @' + st : '')); ytWin().loadURL(u);
}
let ytEmbedOn = false;
let ytBlockOn = false, ytEqNoEl = true, ytStallAt = 0, ytStallT = -1;
// 유튜브 창: 그림을 막지 않고(유튜브가 이상하게 봄), 잘 되는 다른 프로그램과 똑같이 크롬 표준 UA · Referer · Origin 을 붙인다
const YT_PART = 'persist:ytplay2';
const ytSes = () => session.fromPartition(YT_PART);
const YT_UA = (() => { const mj = String(process.versions.chrome || '142').split('.')[0]; const os = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64'; return 'Mozilla/5.0 (' + os + ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + mj + '.0.0.0 Safari/537.36'; })();
function ytBlockImages() {
  if (ytBlockOn) return; ytBlockOn = true;
  try {
    ytSes().webRequest.onBeforeSendHeaders((d, cb) => {
      const h = d.requestHeaders;
      if (yt && !yt.isDestroyed() && d.webContentsId === yt.webContents.id && (/^https:\/\/(www\.)?youtube(-nocookie)?\.com/.test(d.url) || /googlevideo\.com/.test(d.url))) {
        h['Referer'] = 'https://www.youtube.com/'; h['Origin'] = 'https://www.youtube.com'; h['User-Agent'] = YT_UA;
      }
      cb({ requestHeaders: h });
    });
  } catch (e) {}
}
function ytPlace(first) {
  if (!yt || yt.isDestroyed()) return;
  try {
    const mainOk = win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
    if (!mainOk) { yt.setOpacity(0); if (first) yt.showInactive(); return; }
    const b = win.getContentBounds(), w = Math.min(320, Math.max(160, b.width - 40)), h = Math.min(180, Math.max(90, b.height - 40));
    yt.setBounds({ x: Math.round(b.x + (b.width - w) / 2), y: Math.round(b.y + (b.height - h) / 2), width: w, height: h });
    if (first) { yt.setOpacity(0); yt.showInactive(); try { win.moveAbove(yt.getMediaSourceId()); } catch (e) { try { win.moveTop(); } catch (_) {} } }
    yt.setOpacity(1);
  } catch (e) {}
}
function ytWin() {
  if (yt && !yt.isDestroyed()) return yt;
  // 투게더워킹과 같은 방식: 진짜로 보이는 창(불투명)을 우리 메인 창 '뒤에' 작게 숨겨 둔다. 메인 창이 내려가 있을 때만 투명하게
  yt = new BrowserWindow({ show: false, width: 320, height: 180, frame: false, skipTaskbar: true, focusable: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false, title: '',
    webPreferences: { partition: YT_PART, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', contextIsolation: true, sandbox: true } });
  try { yt.setIgnoreMouseEvents(true); } catch (e) {}
  ytPlace(true);
  const onMain = () => ytPlace(false);
  const evs = ['move', 'resize', 'minimize', 'restore', 'hide', 'show', 'maximize', 'unmaximize'];
  try { if (win && !win.isDestroyed()) evs.forEach(ev => win.on(ev, onMain)); } catch (e) {}
  yt.once('closed', () => { try { if (win && !win.isDestroyed()) evs.forEach(ev => win.removeListener(ev, onMain)); } catch (e) {} });
  try { yt.webContents.setUserAgent(YT_UA); } catch (e) {}
  yt.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  yt.webContents.setAudioMuted(true);
  yt.webContents.on('dom-ready', () => { try { yt.webContents.executeJavaScript(YT_GUARD(ytVol, ytIsList, ytWant), true).catch(() => {}); } catch (e) {} });
  yt.on('closed', () => { yt = null; ytAdOn = false; clearInterval(ytTimer); ytTimer = null; });
  return yt;
}
const YT_STATE = `(() => { const v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); if (!v) return null;
  return { t: v.currentTime || 0, d: isFinite(v.duration) ? v.duration : 0, playing: !v.paused && !v.ended && !window.__nvEnded, ended: (window.__nvList ? false : v.ended) || !!window.__nvEnded,
           title: document.title.replace(/^\\(\\d+\\)\\s*/, '').replace(/\\s*-\\s*YouTube$/, ''), ad: !!document.querySelector('#movie_player.ad-showing'), up: !!window.__nvUserPause, rs: v.readyState, mu: v.muted, vol: Math.round(v.volume * 100), pv: (() => { try { const p = document.getElementById('movie_player'); return p && p.getVolume ? Math.round(p.getVolume()) : -1; } catch (_) { return -1; } })(), er: !!window.__nvErr, ec: window.__nvErrCode || 0, vi: (() => { try { const p = document.getElementById('movie_player'); return (p && p.getVideoData && p.getVideoData().video_id) || ''; } catch (_) { return ''; } })(), gt: window.__nvGoodT || 0, lg: (window.__nvLog || []).splice(0) }; })()`;

// 유튜브 창 안에서 계속 지켜보는 작은 도우미: 광고 즉시 음소거 · 추천곡 자동재생 막기 · 음량은 플레이어 기능으로
const YT_GUARD = (vol, isList, want) => `(() => { try {
  const W = window; W.__nvVol = ${Math.round(vol * 100)}; W.__nvList = ${isList ? 'true' : 'false'}; W.__nvWant = ${JSON.stringify(want || '')};
  try { const n = Date.now(); localStorage.setItem('yt-player-volume', JSON.stringify({ data: JSON.stringify({ volume: W.__nvVol, muted: false }), expiration: n + 31536000000, creation: n })); sessionStorage.setItem('yt-player-volume', JSON.stringify({ data: JSON.stringify({ volume: W.__nvVol, muted: false }), creation: n })); } catch (_) {}
  if (W.__nvGuard) return; W.__nvGuard = 1; W.__nvEnded = 0; W.__nvDur = {}; W.__nvOddPause = 0;
  const L = (m) => { try { const v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); (W.__nvLog = W.__nvLog || []).push(new Date().toTimeString().slice(0, 8) + ' ' + m + ' @' + (v ? v.currentTime.toFixed(1) + '/' + (isFinite(v.duration) ? v.duration.toFixed(0) : '?') : '-')); if (W.__nvLog.length > 40) W.__nvLog.shift(); } catch (_) {} }; W.__nvL = L;
  const errTxt = () => { try { const e = document.querySelector('.ytp-error-content-wrap-reason, .ytp-error .ytp-error-content, .ytp-error'); return e && e.offsetParent !== null ? (e.innerText || '').trim().slice(0, 60).replace(/\\s+/g, ' ') : ''; } catch (_) { return ''; } };
  const pst = () => { try { const p = document.getElementById('movie_player'); return p && p.getPlayerState ? p.getPlayerState() : '?'; } catch (_) { return '?'; } };
  const hook = (v) => { if (!v || v.__nvHook) return; v.__nvHook = 1;
    v.addEventListener('pause', () => { const ad = !!document.querySelector('#movie_player.ad-showing'); if (!ad) L('pause by ' + (W.__nvPauseBy || 'youtube') + ' ps=' + pst() + (errTxt() ? ' err=' + errTxt() : '')); W.__nvPauseBy = ''; });
    v.addEventListener('emptied', () => L('emptied ps=' + pst()));
    v.addEventListener('error', () => { W.__nvErr = 1; } ); v.addEventListener('error', () => L('media-error ' + (v.error ? v.error.code + ' ' + (v.error.message || '').slice(0, 40) : '')));
    v.addEventListener('waiting', () => { W.__nvWaitAt = Date.now(); });
  };
  try { const p0 = document.getElementById('movie_player'); if (p0 && p0.addEventListener) p0.addEventListener('onError', e => { W.__nvErr = 1; W.__nvErrCode = +e || 0; L('yt-error ' + e + (errTxt() ? ' ' + errTxt() : '')); }); } catch (_) {}
  setInterval(() => { try { const v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); if (v && !v.paused) L('hb ps=' + pst()); } catch (_) {} }, 30000);
  const vidNow = () => { try { return new URL(location.href).searchParams.get('v') || ''; } catch (_) { return ''; } };
  const tick = () => { try {
    const p = document.getElementById('movie_player'), v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); if (!v) return; hook(v);
    const et = errTxt(); if (et && et !== W.__nvLastErr) { W.__nvLastErr = et; W.__nvErr = 1; L('screen-error ' + et); }
    // "계속 보고 계신가요?" 창이 뜨면 자동으로 [예] → 재생이 멈추지 않게
    const cf = document.querySelector('yt-confirm-dialog-renderer #confirm-button button, yt-confirm-dialog-renderer #confirm-button, ytmusic-you-there-renderer button');
    if (cf && cf.offsetParent !== null) { L('still-watching'); try { cf.click(); } catch (_) {} if (v.paused && !W.__nvUserPause && !W.__nvEnded) { try { v.play(); } catch (_) {} } }
    const ad = !!(p && p.classList && p.classList.contains('ad-showing'));
    const vid = vidNow();
    try { const E = W.__nvEq; if (E && E.elv && E.ctx && E.ctx.state === 'suspended') E.ctx.resume(); } catch (_) {}
    if (ad) { if (!W.__nvAdNow) { W.__nvAdNow = 1; L('ad-start'); }
      // 광고는 소리만 끄고 [건너뛰기]가 뜨면 누른다. 빨리 감기·끝으로 넘기기를 하면 유튜브가 본편을 안 틀어 줌
      const b = document.querySelector('.ytp-ad-skip-button,.ytp-ad-skip-button-modern,.ytp-skip-ad-button,button[class*="skip-button"]'); if (b) b.click();
      return; }
    if (W.__nvAdNow) { W.__nvAdNow = 0; L('ad-end'); }
    if (W.__nvMutedAd) { W.__nvMutedAd = 0; v.muted = false; try { p && p.unMute && p.unMute(); } catch (_) {} }
    if (v.playbackRate > 2) v.playbackRate = 1;
    // 내가 멈춘 게 아닌데 멈춰 있으면(유튜브가 혼자 멈춤) 잠깐 뒤 다시 재생
    if (!v.paused) { W.__nvPlayed = 1; W.__nvOddPause = 0; }
    else if (W.__nvPlayed && !W.__nvUserPause && !W.__nvEnded && !v.ended && !(isFinite(v.duration) && v.currentTime >= v.duration - 0.5)) { if (++W.__nvOddPause >= 14) { W.__nvOddPause = 0; L('odd-pause-resume'); try { v.play(); } catch (_) {} } }
    if (vid && isFinite(v.duration) && v.duration > 1) W.__nvDur[vid] = v.duration;
    if (isFinite(v.duration) && v.duration > 1 && v.currentTime > 1) W.__nvGoodT = v.currentTime;
    if (p && p.getVolume && p.setVolume) { if (Math.abs(p.getVolume() - W.__nvVol) > 1) p.setVolume(W.__nvVol); if (p.isMuted && p.isMuted() && !v.muted) p.unMute(); }
    const t = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]'); if (t) t.click();
    // 끝났는지는 플레이어가 알려 주는 시간으로 (광고가 끼어 있어도 노래 시간 기준)
    let apiEnd = true; try { if (p && p.getCurrentTime && p.getDuration) { const a = p.getCurrentTime(), b2 = p.getDuration(); if (isFinite(a) && isFinite(b2) && b2 > 1) apiEnd = a >= b2 - 1.5; } } catch (_) {}
    if (!W.__nvList) { if (W.__nvWant && vid && vid !== W.__nvWant && !W.__nvEnded) { W.__nvEnded = 1; L('other-video ' + vid); W.__nvPauseBy = 'guard'; try { v.pause(); } catch (_) {} }
      if (!W.__nvEnded && isFinite(v.duration) && v.duration > 1 && v.currentTime >= v.duration - 0.4 && apiEnd && !v.paused) { W.__nvEnded = 1; L('end'); W.__nvPauseBy = 'guard'; try { v.pause(); } catch (_) {} } }
    else { let u; try { u = new URL(location.href); } catch (_) {} if (u && !u.searchParams.get('list') && vid && !W.__nvEnded) { W.__nvEnded = 1; L('list-left'); W.__nvPauseBy = 'guard'; try { v.pause(); } catch (_) {} } }
  } catch (_) {} };
  setInterval(tick, 150); document.addEventListener('playing', tick, true); document.addEventListener('loadeddata', tick, true);
} catch (_) {} })()`;
let ytWant = '';
// 광고가 나오면 음소거 + 빨리 감기 + [건너뛰기] 자동 클릭
let ytAdOn = false;
const YT_SKIP_AD = `(() => { const v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video'));
  const b = document.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, button[class*="skip-button"]'); if (b) b.click();
  const o = document.querySelector('.ytp-ad-overlay-close-button'); if (o) o.click(); })()`;
// 음향 막대: 실제 소리 크기를 읽는다. 1) captureStream(소리 복사본) 2) 그게 무음이면 오디오 그래프에 연결
// 실패하면 이유를 돌려줘서 화면에서 확인할 수 있게 한다 ({e:'...'})
const YT_EQ = (noEl) => `(() => { try {
  const W = window, v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); if (!v) return { e: 'no-video' }; if (v.paused) return { e: 'paused' };
  let A = W.__nvEq || (W.__nvEq = { mode: 'cap', zero: 0, tries: 0 });
  const mk = () => { if (!A.ctx || A.ctx.state === 'closed') { A.ctx = new AudioContext(); } const an = A.ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.5; an.minDecibels = -90; an.maxDecibels = -20; return an; };
  if (A.ctx && A.ctx.state === 'suspended') { try { A.ctx.resume(); } catch (_) {} }
  if (A.mode === 'off' && A.why !== 'cap-security' && v.currentSrc && A.offSrc !== v.currentSrc && !(document.getElementById('movie_player') || { classList: { contains: () => false } }).classList.contains('ad-showing')) { A.mode = 'cap'; A.tries = 0; }
  if (A.mode === 'cap') {
    const stale = !A.an || A.v !== v || A.src !== v.currentSrc || !A.tr || A.tr.readyState === 'ended';
    if (stale) {
      if (v.readyState < 3 || !(v.currentTime > 0.5)) return { e: 'loading' };
      if (++A.tries > 12) { A.mode = 'off'; A.why = 'cap-fail:' + (A.last || '?'); A.offSrc = v.currentSrc; A.tries = 0; return { e: A.why }; }
      if (typeof v.captureStream !== 'function') { A.mode = ${noEl ? "'off'" : "'el'"}; A.why = 'no-capture'; return { e: 'no-capture' }; }
      try { if (A.srcNode) A.srcNode.disconnect(); } catch (_) {}
      let ms; try { ms = v.captureStream(); } catch (er) { if (/secur|cross|origin/i.test(String(er && (er.name + er.message)))) { A.mode = 'off'; A.why = 'cap-security'; } A.last = 'throw-' + String(er && er.name); return { e: 'cap-throw:' + String(er && er.name) }; }
      const tr = ms.getAudioTracks()[0]; if (!tr) { A.last = 'no-track'; return { e: 'no-track' }; }
      const an = mk(); A.srcNode = A.ctx.createMediaStreamSource(new MediaStream([tr])); A.srcNode.connect(an);
      Object.assign(A, { an, tr, v, src: v.currentSrc, buf: new Uint8Array(an.frequencyBinCount), zero: 0 });
    }
  } else if (A.mode === 'el') {
    // 영상 소리를 오디오 그래프로 돌린다. 오디오가 '켜짐' 상태일 때만 연결 (꺼진 상태로 연결하면 소리가 안 나니까)
    if (!A.elv || A.elv !== v) {
      if (!A.ctx || A.ctx.state === 'closed') A.ctx = new AudioContext();
      if (A.ctx.state !== 'running') { try { A.ctx.resume(); } catch (_) {} return { e: 'ctx-' + A.ctx.state }; }
      if (v.__nvSrc) return { e: 'el-used' };
      try { if (A.srcNode) A.srcNode.disconnect(); } catch (_) {}
      const an = mk(); const sn = A.ctx.createMediaElementSource(v); v.__nvSrc = sn; sn.connect(an); an.connect(A.ctx.destination);
      Object.assign(A, { an, elv: v, srcNode: sn, buf: new Uint8Array(an.frequencyBinCount), zero: 0 });
    }
    if (A.ctx.state !== 'running') { try { A.ctx.resume(); } catch (_) {} }
  } else return { e: A.why || 'off' };
  A.an.getByteFrequencyData(A.buf);
  const b = A.buf; let sum = 0; for (let i = 0; i < b.length; i++) sum += b[i];
  const loud = !v.muted && v.volume > 0.01;
  if (sum === 0 && loud) { if (++A.zero > 60) { if (A.mode === 'cap') { A.zero = 0; return { e: 'silent' }; } A.mode = 'off'; A.why = 'el-silent'; return { e: 'el-silent', reload: 1 }; } }
  else A.zero = 0;
  // 4칸: 저음 · 중저음 · 중음 · 고음 (주파수 칸 하나 ≈ 94Hz)
  const band = (lo, hi) => { let m = 0, n = 0; for (let i = lo; i < hi && i < b.length; i++) { m += b[i]; n++; } return n ? m / n / 255 : 0; };
  const raw = [band(1, 4), band(4, 12), band(12, 40), band(40, 120)];
  // 노래마다 소리 크기가 달라서, 최근 최댓값 기준으로 맞춘다 (막대가 늘 꽉 차거나 늘 바닥이지 않게)
  // 평균보다 튀는 만큼(박자) 크게 보여 준다
  A.pk = A.pk || [0.3, 0.3, 0.3, 0.3]; A.av = A.av || raw.slice();
  return raw.map((x, i) => { A.pk[i] = Math.max(x, A.pk[i] * 0.993, 0.08); A.av[i] = A.av[i] * 0.85 + x * 0.15; const base = A.av[i] * 0.7, y = (x - base) / Math.max(0.04, A.pk[i] - base); return Math.round(Math.min(1, Math.max(0.08, y)) * 100) / 100; });
} catch (e) { return { e: 'err:' + String(e && e.message || e).slice(0, 60) }; } })()`;
function ytPoll() {
  clearInterval(ytTimer);
  ytTimer = setInterval(async () => {
    if (!yt || yt.isDestroyed()) return;
    try {
      const st = await yt.webContents.executeJavaScript(YT_STATE, true);
      if (!st) return;
      if (st.lg && st.lg.length) { ytLog.push(...st.lg); while (ytLog.length > 80) ytLog.shift(); } st.lg = ytLog.slice(-80);
      if (ytLast) { ytLast.t = st.t; try { const u = yt.webContents.getURL(); if (/[?&]v=/.test(u)) ytLast.url = u; else if (st.vi && /^[\w-]{11}$/.test(st.vi) && !st.ad) { const { l } = ytParts(ytLast.url); ytLast.url = 'https://www.youtube.com/watch?v=' + st.vi + (l ? '&list=' + l : ''); } } catch (e) {} }
      // 소리만 들으면 되니까 화질을 제일 낮게 (메모리 · CPU 절약)
      if (!st.ad) await yt.webContents.executeJavaScript(`(() => { const p = document.getElementById('movie_player'); if (p && p.setPlaybackQualityRange && p.getPlaybackQuality && p.getPlaybackQuality() !== 'tiny') { try { p.setPlaybackQualityRange('tiny', 'tiny'); p.setPlaybackQuality && p.setPlaybackQuality('tiny'); } catch (_) {} } })()`, true);
      // 10분 넘게 멈춰 있으면 유튜브 창을 닫아서 메모리를 돌려준다 (다시 ▶ 누르면 이어서 재생)
      if (st.playing || st.ad) ytIdleAt = 0; else if (!ytIdleAt) ytIdleAt = Date.now();
      else if (Date.now() - ytIdleAt > 10 * 60 * 1000) { ytIdleAt = 0; ytL('idle-sleep'); const keep = ytLast; yt.destroy(); ytLast = keep; send('yt-state', { sleep: true, t: keep ? keep.t : 0 }); return; }
      // 재생 중인데 20초 넘게 시간이 안 움직이면(인터넷 끊김 등) 그 자리부터 다시 불러오기
      if (st.er && ytLast) {
        if (ytEmbedOn && [2, 100, 101, 150, 152, 153].includes(st.ec)) { const { v, l } = ytParts(ytLast.url); ytNoEmbed.add(v || l); ytL('embed-refused ' + st.ec + ' → page'); ytEndedSent = false; ytStallAt = 0; ytOpen(ytLast.url, st.gt); return; }
        if (++ytErrN <= 6) { ytL('error-reload at ' + Math.floor(st.gt) + 's n=' + ytErrN + ' ec=' + st.ec); ytEndedSent = false; ytStallAt = 0; ytOpen(ytLast.url, st.gt); return; }
        ytL('error-skip'); ytErrN = 0; ytEndedSent = true; st.ended = true; st.lg = ytLog.slice(-80); send('yt-state', st); return; }
      if (!st.ad && !st.ended && !st.up && Math.abs(st.t - ytStallT) < 0.05) { if (!ytStallAt) ytStallAt = Date.now(); else if (Date.now() - ytStallAt > (st.t > 1 ? 20000 : 15000) && ytLast) { ytStallAt = 0; if (++ytStallN > 2) { ytL('stuck-skip'); ytStallN = 0; ytEndedSent = true; st.ended = true; st.lg = ytLog.slice(-80); send('yt-state', st); return; } ytL('stall-reload rs=' + st.rs + ' n=' + ytStallN); ytEndedSent = false; ytOpen(ytLast.url, st.t > 1 ? st.t : 0); return; } }
      else { ytStallAt = 0; ytStallT = st.t; }
      if (st.ad) { try { if (!yt.webContents.isAudioMuted()) yt.webContents.setAudioMuted(true); } catch (e) {} ytAdOn = true; await yt.webContents.executeJavaScript(YT_SKIP_AD, true); }
      else { if (ytAdOn) ytAdOn = false; if (st.playing && st.d > 1 && st.t > 0.2 && (st.pv < 0 ? st.t > 1.5 : Math.abs(st.pv - Math.round(ytVol * 100)) <= 2 || st.t > 6) && (ytGate || yt.webContents.isAudioMuted())) { ytGate = false; try { yt.webContents.setAudioMuted(false); } catch (e) {} } }
      await yt.webContents.executeJavaScript(YT_GUARD(ytVol, ytIsList, ytWant), true);
      if (st.ended && !st.ad) { if (ytEndedSent) return; ytEndedSent = true; ytL('ended-sent'); }
      send('yt-state', st);
    } catch (e) { /* 페이지 바뀌는 중 */ }
  }, 400);
}
ipcMain.handle('yt-title', async (_e, url) => {
  url = String(url || '');
  if (!/^https:\/\/www\.youtube\.com\/(watch\?v=[\w-]{11}|playlist\?list=[\w-]+)$/.test(url)) return '';
  try { const j = JSON.parse((await get('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url))).toString('utf8')); return String(j.title || '').slice(0, 120); }
  catch (err) { return ''; }
});
// 유튜브 재생목록 → 곡 목록 (제목 + 영상 id, 최대 200곡)
ipcMain.handle('yt-list', async (_e, id) => {
  id = String(id || ''); if (!/^[\w-]{10,64}$/.test(id)) return null;
  try {
    const html = (await get('https://www.youtube.com/playlist?list=' + id + '&hl=ko', 0, { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept-Language': 'ko-KR,ko;q=0.9' })).toString('utf8');
    const m = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) || html.match(/ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/);
    if (!m) return null;
    const data = JSON.parse(m[1]), out = [], seen = new Set();
    let title = '';
    const walk = (o, depth) => { if (!o || typeof o !== 'object' || depth > 40 || out.length >= 200) return;
      if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return; }
      if (!title && o.playlistHeaderRenderer && o.playlistHeaderRenderer.title) { const t = o.playlistHeaderRenderer.title; title = t.simpleText || (t.runs && t.runs.map((r) => r.text).join('')) || ''; }
      if (!title && o.pageHeaderRenderer && o.pageHeaderRenderer.pageTitle) title = String(o.pageHeaderRenderer.pageTitle);
      const r = o.playlistVideoRenderer || o.playlistPanelVideoRenderer;
      if (r && /^[\w-]{11}$/.test(r.videoId || '') && !seen.has(r.videoId)) { seen.add(r.videoId); const t = r.title || {}; out.push({ vid: r.videoId, title: String(t.simpleText || (t.runs && t.runs.map((x) => x.text).join('')) || '').slice(0, 80) }); }
      for (const k in o) walk(o[k], depth + 1); };
    walk(data, 0);
    return out.length ? { title: String(title).slice(0, 40), items: out } : null;
  } catch (err) { return null; }
});
// ── 파일 고르기: 새 엔진에서 <input type=file> 이 골라도 반응이 없는 경우가 있어서, 프로그램이 직접 고르는 창을 띄우고 파일을 읽어 넘긴다
ipcMain.handle('pick-files', async (e, o) => {
  try {
    const { dialog } = require('electron');
    const acc = String((o && o.accept) || '').toLowerCase(), exts = [];
    if (/image/.test(acc)) exts.push('png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp');
    (acc.match(/\.[a-z0-9]+/g) || []).forEach(x => exts.push(x.slice(1)));
    const parent = BrowserWindow.fromWebContents(e.sender) || win || undefined;
    const r = await dialog.showOpenDialog(parent, { properties: ['openFile'].concat(o && o.multiple ? ['multiSelections'] : []), filters: exts.length ? [{ name: /image/.test(acc) ? '그림' : '파일', extensions: [...new Set(exts)] }, { name: '모든 파일', extensions: ['*'] }] : [] });
    if (!r || r.canceled) return [];
    const out = [];
    for (const f of (r.filePaths || []).slice(0, 30)) { try { const st = fs.statSync(f); if (st.size > 40 * 1024 * 1024) continue; out.push({ name: path.basename(f), data: fs.readFileSync(f) }); } catch (_) {} }
    return out;
  } catch (err) { return null; }
});
ipcMain.handle('yt-play', (_e, url) => { ytL('play ' + String(url).slice(-40) + ' · 엔진 ' + process.versions.electron + '/' + String(process.versions.chrome).split('.')[0]); ytStallN = 0; ytErrN = 0; ytStallAt = 0; ytStallT = -1;
  url = String(url || '');
  if (!/^https:\/\/(www\.)?youtube\.com\/(watch|playlist)\?/.test(url)) return false;
  ytIsList = /[?&]list=/.test(url) && !/[?&]v=/.test(url);
  if (ytIsList) url = url.replace('/playlist?', '/watch?');
  ytEndedSent = false;
  ytBlockImages(); ytLast = { url, t: 0 }; ytIdleAt = 0; ytWant = ((url.match(/[?&]v=([\w-]{11})/) || [])[1]) || '';
  ytOpen(url, 0);
  ytPoll();
  return true;
});
// ── 유튜브 로그인 (프리미엄이면 광고 없이) ───────────────────────────
async function ytLoggedIn() {
  try { const c = await ytSes().cookies.get({ url: 'https://www.youtube.com', name: 'SAPISID' }); return c.length > 0; }
  catch (e) { return false; }
}
let loginWin = null;
ipcMain.handle('yt-login-state', () => ytLoggedIn());
ipcMain.handle('yt-login', () => {
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return; }
  loginWin = new BrowserWindow({ width: 520, height: 720, parent: win || undefined, title: '유튜브 로그인', autoHideMenuBar: true,
    icon: path.join(ctx.bundledDir, 'icon.png'), webPreferences: { partition: YT_PART, contextIsolation: true, sandbox: true } });
  loginWin.webContents.setWindowOpenHandler(({ url }) => { loginWin.loadURL(url); return { action: 'deny' }; });
  loginWin.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&continue=' + encodeURIComponent('https://www.youtube.com/'));
  const check = async (_e, url) => {
    if (/^https:\/\/(www\.)?youtube\.com\//.test(url) && await ytLoggedIn()) {
      send('yt-login', true);
      if (loginWin && !loginWin.isDestroyed()) loginWin.close();
    }
  };
  loginWin.webContents.on('did-navigate', check);
  loginWin.webContents.on('did-navigate-in-page', check);
  loginWin.on('closed', () => { loginWin = null; });
});
ipcMain.handle('yt-logout', async () => {
  await ytSes().clearStorageData({ origins: ['https://www.youtube.com', 'https://youtube.com', 'https://accounts.google.com', 'https://www.google.com', 'https://google.com', 'https://accounts.youtube.com'] });
  for (const dom of ['.youtube.com', '.google.com']) {
    const cs = await ytSes().cookies.get({ domain: dom });
    for (const c of cs) { try { await ytSes().cookies.remove((c.secure ? 'https://' : 'http://') + c.domain.replace(/^\./, '') + c.path, c.name); } catch (e) {} }
  }
  if (yt && !yt.isDestroyed()) yt.destroy();
  send('yt-login', false);
});

ipcMain.handle('yt-cmd', async (_e, cmd, arg) => {
  if (cmd === 'eq') { // 음향 막대: 소리 크기만 읽어요. 소리 나가는 길은 건드리지 않아요 (captureStream은 복사본)
    if (!yt || yt.isDestroyed()) return null;
    try { const r = await yt.webContents.executeJavaScript(YT_EQ(ytEqNoEl), true);
      // 오디오 그래프에 연결했는데 무음이면 소리가 안 나는 상태 → 그 자리부터 다시 불러오고, 이 방법은 다시 안 쓴다
      if (r && r.reload) { const st = await yt.webContents.executeJavaScript(YT_STATE, true).catch(() => null); if (ytLast) { ytEndedSent = false; ytOpen(ytLast.url, st ? st.t : 0); } }
      return Array.isArray(r) ? r : (r && r.e ? { e: String(r.e).slice(0, 80) } : null); } catch (e) { return { e: 'exec' }; }
  }
  if (cmd === 'stop') { if (yt && !yt.isDestroyed()) yt.destroy(); return; }
  if (cmd === 'vol') { ytVol = Math.min(1, Math.max(0, Number(arg) || 0)); }
  if ((!yt || yt.isDestroyed()) && cmd === 'toggle' && ytLast) {
    ytBlockImages(); ytEndedSent = false; ytIdleAt = 0; ytOpen(ytLast.url, ytLast.t > 3 ? ytLast.t : 0); ytPoll(); return;
  }
  if (!yt || yt.isDestroyed()) return;
  const js = {
    toggle: `(() => { const v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); if (v) { if (v.paused) { window.__nvUserPause = 0; v.play(); } else { window.__nvUserPause = 1; window.__nvPauseBy = 'user'; v.pause(); } } })()`,
    seek: `(() => { const v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); if (v) v.currentTime = ${Math.max(0, Number(arg) || 0)}; })()`,
    vol: `(() => { window.__nvVol = ${Math.round(ytVol * 100)}; const p = document.getElementById('movie_player'); if (p && p.setVolume) p.setVolume(${Math.round(ytVol * 100)}); else { const v = (document.querySelector('#movie_player video.html5-main-video')||document.querySelector('#movie_player video')||document.querySelector('video')); if (v) v.volume = ${ytVol}; } })()`,
  }[cmd];
  if (js) { try { await yt.webContents.executeJavaScript(js, true); } catch (e) {} }
});

let win = null;
let tracker = null;
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// 구글 로그인 창이 '안전하지 않은 브라우저'로 막지 않도록 평범한 크롬처럼 보이게 한다
app.userAgentFallback = app.userAgentFallback.replace(/\s*Electron\/\S+/, '').replace(/\s*notavirus[-\w]*\/\S+/i, '').replace(/\s*정말바이러스아닙니다\/\S+/, '');

// 프로그램이 두 개 뜨지 않게 하나만 실행
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMain();
  });
  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.ninjatabi.notavirus');
    createWindow(); makeTray(); startTracker();
    if (process.platform === 'darwin') app.on('activate', showMain);
    const p = readPrefs(); if (p.autostart) applyAutostart(true);
  });
}

function createWindow() {
  // 맥은 메뉴가 없으면 Cmd+C/V(복사·붙여넣기)가 안 돼서 기본 메뉴를 둔다
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  else Menu.setApplicationMenu(null);
  const startHidden = process.argv.includes('--hidden');
  win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: '정말바이러스아닙니다',
    icon: path.join(ctx.bundledDir, 'icon.png'),
    backgroundColor: '#dde6f2',
    show: false,
    frame: false,            // 윈도우 기본 제목줄 없이 (─ □ ✕ 는 앱 메뉴바에)
    resizable: true,         // 가장자리를 끌어서 크기 조절
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ctx.dir, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(entryFile());
  win.webContents.once('did-finish-load', () => setTimeout(() => checkUpdate(false), 3000));
  // 켜 둔 채로도 새 버전을 알 수 있게: 20분마다, 그리고 트레이에서 다시 열 때(5분 간격) 확인
  setInterval(() => checkUpdate(false), 20 * 60 * 1000);
  win.on('show', () => { if (Date.now() - lastCheck > 5 * 60 * 1000) setTimeout(() => checkUpdate(false), 1500); });

  // 유튜브 같은 바깥 링크는 기본 브라우저로 연다
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
  });
  win.once('ready-to-show', () => { if (!startHidden) win.show(); });
  win.on('close', (e) => {
    if (quitting || !readPrefs().tray) return;
    e.preventDefault(); win.hide();
    if (!trayHintShown && Notification.isSupported()) { trayHintShown = true; try { new Notification({ title: '정말바이러스아닙니다', body: '작업표시줄 오른쪽 아래(트레이)에 숨어 있어요. 완전히 끄려면 트레이 아이콘을 오른쪽 클릭하세요.', icon: path.join(ctx.bundledDir, 'icon.png') }).show(); } catch (e2) {} }
  });
  win.on('maximize', () => send('win-state', { max: true }));
  win.on('unmaximize', () => send('win-state', { max: false }));
  win.on('closed', () => { win = null; if (yt && !yt.isDestroyed()) yt.destroy(); if (mini && !mini.isDestroyed()) mini.destroy(); });
}

// ── 지금 화면 맨 앞에 있는 프로그램 알아내기 (윈도우 전용) ──────────────
// 설치가 필요 없는 PowerShell 을 2초마다 물어보는 방식이다.
const PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NavFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
}
"@
while ($true) {
  $h = [NavFg]::GetForegroundWindow()
  $p = 0
  [void][NavFg]::GetWindowThreadProcessId($h, [ref]$p)
  try { $pr = Get-Process -Id $p -ErrorAction Stop; $line = $pr.ProcessName + "\`t" + $pr.MainWindowTitle }
  catch { $line = "\`t" }
  [Console]::Out.WriteLine($line)
  [Console]::Out.Flush()
  Start-Sleep -Seconds 2
}
`;

// 맥: 맨 앞 프로그램 이름을 2초마다 읽는다 (lsappinfo — 따로 권한이 필요 없음)
function startTrackerMac() {
  try {
    const selfName = path.basename(process.execPath).toLowerCase();
    const sh = 'while true; do n=$(/usr/bin/lsappinfo info -only name "$(/usr/bin/lsappinfo front)" 2>/dev/null | sed -E \'s/.*="?([^"]*)"?$/\\1/\'); printf "%s\\t\\n" "$n"; sleep 2; done';
    tracker = spawn('/bin/sh', ['-c', sh]);
    let buf = '';
    tracker.stdout.setEncoding('utf8');
    tracker.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const proc = (line.split('\t')[0] || '').trim();
        const lp = proc.toLowerCase();
        const self = lp === selfName || lp === 'electron' || lp === '정말바이러스아닙니다';
        if (win && !win.isDestroyed()) win.webContents.send('active-app', { proc, title: '', self, idle: powerMonitor.getSystemIdleTime() });
      }
    });
    tracker.on('exit', () => { tracker = null; });
  } catch (e) { console.error('mac tracker failed', e); }
}

function startTracker() {
  if (process.platform === 'darwin') { startTrackerMac(); return; }
  if (process.platform !== 'win32') return;
  try {
    const file = path.join(app.getPath('userData'), 'tracker.ps1');
    fs.writeFileSync(file, '﻿' + PS_SCRIPT, 'utf8');
    const selfName = path.basename(process.execPath, '.exe').toLowerCase();
    tracker = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true });
    let buf = '';
    tracker.stdout.setEncoding('utf8');
    tracker.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        const [proc = '', title = ''] = line.split('\t');
        const self = proc.toLowerCase() === selfName || proc.toLowerCase() === 'electron';
        if (win && !win.isDestroyed()) {
          win.webContents.send('active-app', { proc, title, self, idle: powerMonitor.getSystemIdleTime() });
        }
      }
    });
    tracker.on('exit', () => { tracker = null; });
  } catch (e) {
    console.error('tracker failed', e);
  }
}

app.on('window-all-closed', () => {
  if (yt && !yt.isDestroyed()) yt.destroy();
  if (tracker) { try { tracker.kill(); } catch (e) {} }
  app.quit();
});
};
