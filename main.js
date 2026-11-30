// 정말바이러스아닙니다 — 시작 파일 (이 파일은 바뀌지 않는다)
// 실제 본체(core.js)·화면(index.html)·다리(preload.js)는
// 자동 업데이트로 받은 새 버전이 있으면 그걸, 없으면 처음 설치된 것을 쓴다.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const bundledDir = path.join(__dirname, 'app');
const bundledVer = require('./app/version.json').v;

function pickDir() {
  try {
    const ud = app.getPath('userData');
    const cur = JSON.parse(fs.readFileSync(path.join(ud, 'current.json'), 'utf8'));
    if (!/^ui-v\d+$/.test(cur.dir)) return bundledDir;
    const dir = path.join(ud, cur.dir), v = cur.v;
    const ok = ['index.html', 'core.js', 'preload.js'].every((n) => fs.existsSync(path.join(dir, n)));
    if (ok && Number(v) > bundledVer) return dir;
  } catch (e) { /* 받은 업데이트 없음 */ }
  return bundledDir;
}

const dir = pickDir();
try {
  require(path.join(dir, 'core.js'))({ dir, bundledDir, bundledVer });
} catch (e) {
  // 받은 새 버전이 망가졌으면 처음 설치된 버전으로 켠다
  console.error('업데이트 버전으로 켜지 못해서 기본 버전으로 켭니다', e);
  if (dir === bundledDir) throw e;
  require(path.join(bundledDir, 'core.js'))({ dir: bundledDir, bundledDir, bundledVer });
}
