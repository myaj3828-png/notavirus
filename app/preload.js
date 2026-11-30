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
  onWinState(cb) { ipcRenderer.on('win-state', (_e, d) => { try { cb(d); } catch (err) {} }); },
  // 유튜브 재생
  ytPlay: (url) => ipcRenderer.invoke('yt-play', String(url || '')),
  ytCmd: (cmd, arg) => ipcRenderer.invoke('yt-cmd', String(cmd), arg),
  ytLogin: () => ipcRenderer.invoke('yt-login'),
  ytLogout: () => ipcRenderer.invoke('yt-logout'),
  ytLoginState: () => ipcRenderer.invoke('yt-login-state'),
  onYtLogin(cb) { ipcRenderer.on('yt-login', (_e, v) => { try { cb(v); } catch (err) {} }); },
  onYt(cb) { ipcRenderer.on('yt-state', (_e, d) => { try { cb(d); } catch (err) {} }); },
  onUpdate(cb) {
    ipcRenderer.on('update-status', (_e, data) => { try { cb(data); } catch (err) { console.error(err); } });
  },
});
