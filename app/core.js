// 정말바이러스아닙니다 — 프로그램 본체 (core.js) · 자동 업데이트로 바뀔 수 있는 부분
module.exports = function startCore(ctx) {
const { app, BrowserWindow, shell, powerMonitor, Menu, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const https = require('https');

// ── 자동 업데이트 (화면 파일만 GitHub 에서 새로 받아 온다) ──────────────────
const BUNDLED_VER = ctx.bundledVer;
const curFile = () => path.join(app.getPath('userData'), 'current.json');
const cfgFile = () => path.join(app.getPath('userData'), 'update.json');
function readCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { return {}; } }
function localVer() { try { return Number(JSON.parse(fs.readFileSync(curFile(), 'utf8')).v) || 0; } catch (e) { return 0; } }
function curVer() { return Math.max(BUNDLED_VER, localVer()); }
function entryFile() { return path.join(ctx.dir, 'index.html'); }
function get(url, hops = 0) {
  return new Promise((ok, no) => {
    https.get(url, { headers: { 'User-Agent': 'notavirus-updater', 'Cache-Control': 'no-cache' } }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && hops < 5) { r.resume(); get(r.headers.location, hops + 1).then(ok, no); return; }
      if (r.statusCode !== 200) { r.resume(); no(new Error('HTTP ' + r.statusCode)); return; }
      const parts = []; r.on('data', (c) => parts.push(c)); r.on('end', () => ok(Buffer.concat(parts)));
    }).on('error', no);
  });
}
function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }
let checking = false;
async function checkUpdate(manual) {
  const repo = readCfg().repo;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) { if (manual) send('update-status', { state: 'norepo' }); return; }
  if (checking) return; checking = true;
  try {
    const base = `https://raw.githubusercontent.com/${repo}/main/`;
    const v = JSON.parse((await get(base + 'version.json?t=' + Date.now())).toString('utf8')).v;
    if (!(Number(v) > curVer())) { send('update-status', { state: 'latest', v: curVer(), manual: !!manual }); return; }
    const meta = JSON.parse((await get(base + 'version.json?t=' + Date.now())).toString('utf8'));
    const names = (Array.isArray(meta.files) ? meta.files : ['index.html']).filter((n) => ['index.html', 'core.js', 'preload.js'].includes(n));
    const got = {};
    for (const n of names) got[n] = await get(base + 'app/' + n + '?t=' + Date.now());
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
    send('update-status', { state: 'ready', v: Number(v) });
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
ipcMain.handle('update-info', () => ({ repo: readCfg().repo || '', v: curVer() }));
ipcMain.handle('set-repo', (_e, repo) => {
  repo = String(repo || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return false;
  fs.writeFileSync(cfgFile(), JSON.stringify({ repo }));
  checkUpdate(true);
  return true;
});
ipcMain.handle('check-update', () => { checkUpdate(true); });
ipcMain.handle('restart', () => { app.relaunch(); app.exit(0); });

// ── 창 버튼 (─ □ ✕) ──────────────────────────────────────────────
ipcMain.on('win', (_e, a) => {
  if (!win) return;
  if (a === 'min') win.minimize();
  else if (a === 'max') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  else if (a === 'close') win.close();
});
ipcMain.handle('win-state', () => ({ max: !!(win && win.isMaximized()) }));

// ── 유튜브를 프로그램 안에서 재생 ─────────────────────────────────────
// 보이지 않는 창에서 유튜브 페이지를 열고, 그 안의 영상만 조종한다.
let yt = null, ytTimer = null, ytVol = 0.7, ytEndedSent = false, ytIsList = false;
function ytWin() {
  if (yt && !yt.isDestroyed()) return yt;
  yt = new BrowserWindow({ show: false, width: 960, height: 540, webPreferences: { backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', contextIsolation: true, sandbox: true } });
  yt.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  yt.on('closed', () => { yt = null; clearInterval(ytTimer); ytTimer = null; });
  return yt;
}
const YT_STATE = `(() => { const v = document.querySelector('video'); if (!v) return null;
  return { t: v.currentTime || 0, d: isFinite(v.duration) ? v.duration : 0, playing: !v.paused && !v.ended, ended: v.ended,
           title: document.title.replace(/^\\(\\d+\\)\\s*/, '').replace(/\\s*-\\s*YouTube$/, ''), ad: !!document.querySelector('.ad-showing') }; })()`;
function ytPoll() {
  clearInterval(ytTimer);
  ytTimer = setInterval(async () => {
    if (!yt || yt.isDestroyed()) return;
    try {
      const st = await yt.webContents.executeJavaScript(YT_STATE, true);
      if (!st) return;
      await yt.webContents.executeJavaScript(`(() => { const v = document.querySelector('video'); if (v && Math.abs(v.volume - ${ytVol}) > 0.01) v.volume = ${ytVol}; })()`, true);
      if (st.ended && !st.ad && !ytIsList) { if (ytEndedSent) return; ytEndedSent = true; }
      send('yt-state', st);
    } catch (e) { /* 페이지 바뀌는 중 */ }
  }, 700);
}
ipcMain.handle('yt-play', (_e, url) => {
  url = String(url || '');
  if (!/^https:\/\/(www\.)?youtube\.com\/(watch|playlist)\?/.test(url)) return false;
  ytIsList = /[?&]list=/.test(url) && !/[?&]v=/.test(url);
  if (ytIsList) url = url.replace('/playlist?', '/watch?');
  ytEndedSent = false;
  ytWin().loadURL(url);
  ytPoll();
  return true;
});
// ── 유튜브 로그인 (프리미엄이면 광고 없이) ───────────────────────────
async function ytLoggedIn() {
  try { const c = await session.defaultSession.cookies.get({ url: 'https://www.youtube.com', name: 'SAPISID' }); return c.length > 0; }
  catch (e) { return false; }
}
let loginWin = null;
ipcMain.handle('yt-login-state', () => ytLoggedIn());
ipcMain.handle('yt-login', () => {
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return; }
  loginWin = new BrowserWindow({ width: 520, height: 720, parent: win || undefined, title: '유튜브 로그인', autoHideMenuBar: true,
    icon: path.join(ctx.bundledDir, 'icon.png'), webPreferences: { contextIsolation: true, sandbox: true } });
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
  await session.defaultSession.clearStorageData({ origins: ['https://www.youtube.com', 'https://youtube.com', 'https://accounts.google.com', 'https://www.google.com', 'https://google.com', 'https://accounts.youtube.com'] });
  for (const dom of ['.youtube.com', '.google.com']) {
    const cs = await session.defaultSession.cookies.get({ domain: dom });
    for (const c of cs) { try { await session.defaultSession.cookies.remove((c.secure ? 'https://' : 'http://') + c.domain.replace(/^\./, '') + c.path, c.name); } catch (e) {} }
  }
  if (yt && !yt.isDestroyed()) yt.destroy();
  send('yt-login', false);
});

ipcMain.handle('yt-cmd', async (_e, cmd, arg) => {
  if (cmd === 'stop') { if (yt && !yt.isDestroyed()) yt.destroy(); return; }
  if (cmd === 'vol') { ytVol = Math.min(1, Math.max(0, Number(arg) || 0)); }
  if (!yt || yt.isDestroyed()) return;
  const js = {
    toggle: `(() => { const v = document.querySelector('video'); if (v) { v.paused ? v.play() : v.pause(); } })()`,
    seek: `(() => { const v = document.querySelector('video'); if (v) v.currentTime = ${Math.max(0, Number(arg) || 0)}; })()`,
    vol: `(() => { const v = document.querySelector('video'); if (v) v.volume = ${ytVol}; })()`,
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
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => { createWindow(); startTracker(); });
}

function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: '정말바이러스아닙니다',
    icon: path.join(ctx.bundledDir, 'icon.png'),
    backgroundColor: '#dde6f2',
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

  // 유튜브 같은 바깥 링크는 기본 브라우저로 연다
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
  });
  win.on('maximize', () => send('win-state', { max: true }));
  win.on('unmaximize', () => send('win-state', { max: false }));
  win.on('closed', () => { win = null; if (yt && !yt.isDestroyed()) yt.destroy(); });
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

function startTracker() {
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
