// ТехноЛог для Windows.
// Приложение вшито в установщик и работает без интернета с первого запуска.
// Если интернет есть, свежая версия скачивается с сайта в папку пользователя и подхватывается без переустановки.
const { app, BrowserWindow, shell, Menu, protocol, net } = require('electron');
const OLD_ORIGIN = 'https://goisfandiyor88-del.github.io';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const SITE = 'https://goisfandiyor88-del.github.io/tehnolog-app/';
const FILES = ['index.html', 'manifest.json', 'version.json', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
const BUNDLED = path.join(__dirname, 'app');

// своя схема app:// — постоянный «адрес» приложения, чтобы журнал и настройки всегда хранились в одном месте
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

// имя программы кириллицей попадает в User-Agent, а заголовки допускают только латиницу
app.userAgentFallback = app.userAgentFallback.replace(/[^\x20-\x7E]+/g, 'TehnoLog');

if (!app.requestSingleInstanceLock()) { app.quit(); }

const updDir = () => path.join(app.getPath('userData'), 'webapp');
const vnum = v => String(v || '0').split('.').map(Number).reduce((a, x) => a * 1000 + (x || 0), 0);
const readVer = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).version; } catch (e) { return '0'; } };
// какая копия новее: скачанная обновлённая или вшитая в установщик
const activeDir = () => (fs.existsSync(path.join(updDir(), 'index.html')) && vnum(readVer(updDir())) >= vnum(readVer(BUNDLED))) ? updDir() : BUNDLED;

let win;
function create() {
  protocol.handle('app', req => {
    let rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html';
    if (rel.includes('..')) return new Response('bad path', { status: 400 });
    let file = path.join(activeDir(), rel);
    if (!fs.existsSync(file)) file = path.join(BUNDLED, rel);
    if (!fs.existsSync(file)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 380, minHeight: 500,
    title: 'ТехноЛог', icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#eef4f2', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true }
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const wc = win.webContents;
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) { wc.reload(); e.preventDefault(); }
    if (input.control && (input.key === '=' || input.key === '+')) { wc.setZoomLevel(wc.getZoomLevel() + 0.5); e.preventDefault(); }
    if (input.control && input.key === '-') { wc.setZoomLevel(wc.getZoomLevel() - 0.5); e.preventDefault(); }
    if (input.control && input.key === '0') { wc.setZoomLevel(0); e.preventDefault(); }
  });
  win.loadURL('app://tehnolog/index.html#input');
  win.webContents.once('did-finish-load', () => { migrateOld().finally(() => setTimeout(checkUpdate, 2000)); });
  setInterval(checkUpdate, 6 * 3600 * 1000);
}

// перенос журнала из прежней версии (она хранила данные под адресом сайта)
async function migrateOld() {
  try {
    // переносим один раз и только если в новой версии ещё пусто (нет записей и норм)
    const fresh = await win.webContents.executeJavaScript(`(()=>{if(localStorage.getItem('tehnolog.migrated'))return false;
      try{const o=JSON.parse(localStorage.getItem('tehnolog.v1')||'{}');return !((o.entries||[]).length||((o.settings||{}).products||[]).length)}catch(e){return true}})()`);
    if (!fresh) return;
    const MIG = OLD_ORIGIN + '/tehnolog-app/__tehnolog_migrate__.html';
    protocol.handle('https', req => req.url.startsWith(MIG)
      ? new Response('<!doctype html><meta charset="utf-8"><title>m</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
      : net.fetch(req, { bypassCustomProtocolHandlers: true }));
    const hw = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
    let data = null;
    try { await hw.loadURL(MIG); data = await hw.webContents.executeJavaScript("localStorage.getItem('tehnolog.v1')"); }
    finally { hw.destroy(); protocol.unhandle('https'); }
    let old = null; try { old = JSON.parse(data || 'null'); } catch (e) {}
    const useful = old && ((old.entries || []).length || ((old.settings || {}).products || []).length);
    await win.webContents.executeJavaScript(`localStorage.setItem('tehnolog.migrated','1');` + (useful ? `localStorage.setItem('tehnolog.v1', ${JSON.stringify(data)}); location.reload();` : ''));
  } catch (e) { try { protocol.unhandle('https'); } catch (_) {} }
}

// фоновая проверка обновлений с сайта; без интернета — тихо пропускается
async function checkUpdate() {
  try {
    const r = await net.fetch(SITE + 'version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const remote = await r.json();
    if (vnum(remote.version) <= vnum(readVer(activeDir()))) return;
    const tmp = updDir() + '-new';
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    for (const f of FILES) {
      const res = await net.fetch(SITE + f + '?v=' + encodeURIComponent(remote.version), { cache: 'no-store' });
      if (!res.ok) throw new Error('download ' + f);
      fs.writeFileSync(path.join(tmp, f), Buffer.from(await res.arrayBuffer()));
    }
    fs.rmSync(updDir(), { recursive: true, force: true });
    fs.renameSync(tmp, updDir());
    if (win && !win.isDestroyed()) {
      const note = String(remote.note || '').replace(/[<>&"']/g, '');
      await win.webContents.executeJavaScript(`(()=>{const b=document.getElementById('upd');if(!b)return;b.style.display='block';
        b.innerHTML='Загружена новая версия ${String(remote.version).replace(/[^0-9.]/g, '')}${note ? ' — ' + note : ''}. <button class="btn sm" id="updBtn" type="button" style="background:#f2c200;color:#1a1600;margin-left:6px;min-height:36px">Обновить</button>';
        document.getElementById('updBtn').onclick=()=>location.reload();})()`);
    }
  } catch (e) { /* нет сети или сайт недоступен — работаем на текущей версии */ }
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(create);
app.on('window-all-closed', () => app.quit());
