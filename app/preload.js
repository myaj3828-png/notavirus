// 화면(index.html)과 프로그램 본체를 잇는 다리
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desk', {
  // 지금 화면 맨 앞에 있는 프로그램 소식
  onActive(cb) {
    ipcRenderer.on('active-app', (_e, data) => { try { cb(data); } catch (err) { console.error(err); } });
  },
  // 자동 업데이트
  updateInfo: () => ipcRenderer.invoke('update-info'),
  setRepo: (repo) => ipcRenderer.invoke('set-repo', String(repo || '')),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  restart: () => ipcRenderer.invoke('restart'),
  // 창 버튼
  win: (a) => ipcRenderer.send('win', String(a)),
  winState: () => ipcRenderer.invoke('win-state'),
  memInfo: () => ipcRenderer.invoke('mem-info'),
  onWinState(cb) { ipcRenderer.on('win-state', (_e, d) => { try { cb(d); } catch (err) {} }); },
  // 파일 고르기 (프로그램이 직접 창을 띄워서 읽어 옴)
  pickFiles: (o) => ipcRenderer.invoke('pick-files', o || {}),
  // 유튜브 재생
  ytPlay: (url) => ipcRenderer.invoke('yt-play', String(url || '')),
  ytTitle: (url) => ipcRenderer.invoke('yt-title', String(url || '')),
  ytList: (id) => ipcRenderer.invoke('yt-list', String(id || '')),
  ytCmd: (cmd, arg) => ipcRenderer.invoke('yt-cmd', String(cmd), arg),
  ytLogin: () => ipcRenderer.invoke('yt-login'),
  ytLogout: () => ipcRenderer.invoke('yt-logout'),
  ytLoginState: () => ipcRenderer.invoke('yt-login-state'),
  onYtLogin(cb) { ipcRenderer.on('yt-login', (_e, v) => { try { cb(v); } catch (err) {} }); },
  onYt(cb) { ipcRenderer.on('yt-state', (_e, d) => { try { cb(d); } catch (err) {} }); },
  // 프로그램 설정 · 알림 · 미니 모드
  prefsGet: () => ipcRenderer.invoke('prefs-get'),
  prefsSet: (k, v) => ipcRenderer.invoke('prefs-set', String(k), !!v),
  notify: (title, body) => ipcRenderer.send('notify', { title: String(title || ''), body: String(body || '') }),
  mini: (a) => ipcRenderer.send('mini', String(a)),
  onMiniOpen(cb) { ipcRenderer.on('mini-open', (_e, v) => { try { cb(!!v); } catch (err) {} }); },
  miniState: (d) => ipcRenderer.send('mini-state', d),
  onMiniState(cb) { ipcRenderer.on('mini-state', (_e, d) => { try { cb(d); } catch (err) {} }); },
  miniCmd: (c) => ipcRenderer.send('mini-cmd', String(c)),
  onMiniCmd(cb) { ipcRenderer.on('mini-cmd', (_e, c) => { try { cb(String(c)); } catch (err) {} }); },
  onUpdate(cb) {
    ipcRenderer.on('update-status', (_e, data) => { try { cb(data); } catch (err) { console.error(err); } });
  },
});
