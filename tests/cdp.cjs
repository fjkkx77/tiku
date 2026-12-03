const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LIVE = [];
const RUN_PREFIX = 'cdp-' + process.pid + '-';   // 本次运行起的所有浏览器都用这个前缀；查残留只查它
function killOne(b) {
  try { require('child_process').execSync('taskkill /PID ' + b.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) {}
  try {
    const ps = 'Get-CimInstance Win32_Process -Filter "Name=\'chrome.exe\'" | Where-Object { $_.CommandLine -like \'*' + b.tag + '*\' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }';
    require('child_process').execSync('powershell -NoProfile -Command "' + ps.replace(/"/g, '\\"') + '"', { stdio: 'ignore' });
  } catch (e) {}
  // 刚杀完进程时 profile 目录里的文件句柄还没释放，一次删不掉；重试几次（每次隔约 1 秒）。迁自旧版 lib.js
  for (let i = 0; i < 6; i++) {
    try { fs.rmSync(b.dir, { recursive: true, force: true }); break; }
    catch (e) { try { require('child_process').execSync('ping -n 2 127.0.0.1', { stdio: 'ignore' }); } catch (_) {} }
  }
}
function killAll() { while (LIVE.length) killOne(LIVE.pop()); }
process.on('exit', killAll);
process.on('SIGINT', () => { killAll(); process.exit(1); });
process.on('SIGTERM', () => { killAll(); process.exit(1); });   // 被外部结束（超时、工具取消）时也要收尾
process.on('uncaughtException', e => { console.error('FAIL', e && e.message); killAll(); process.exit(1); });
// opts.autoPlace：首页「带 folder 的科目第一次出现就自动放进文件夹」（2026-10-23）。默认关掉——
// 其余用例写的都是「干净首页 / 用户真实数据」该长什么样，被自动建的文件夹搅进去就全乱了；专测它的用例传 {autoPlace:true}
async function open(w, h, scale, opts) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  // 目录名带上本 node 进程号：多个会话同时跑脚手架时，残留要能分清是谁的。
  // 2026-09-13 踩过：名字全是 cdp-xxxx，凭"启动时间对得上"认领残留，误杀了另一个会话正在跑的测试浏览器
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), RUN_PREFIX));
  const tag = path.basename(dir);
  // 测的是本机起的页面，浏览器不需要、也不许自己上网：Chrome 有后台联网（查更新、同步等），
  // 不指定代理时系统代理一关它就直连出去。所以一律走环境变量里的代理；没有代理就指到一个不通的地址，宁可连不上也不漏。
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || 'http://127.0.0.1:9';
  const proc = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + dir, '--no-first-run',
     '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
     '--proxy-server=' + proxy, '--proxy-bypass-list=127.0.0.1;localhost',
     '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-domain-reliability', '--no-pings',
     'about:blank'], { stdio: 'ignore' });
  LIVE.push({ pid: proc.pid, dir, tag });
  let ws = null;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port + '/json/list'); const l = await r.json();
      const pg = l.find(x => x.type === 'page'); if (pg) { ws = pg.webSocketDebuggerUrl; break; } } catch (e) {}
    await sleep(250);
  }
  if (!ws) throw new Error('chrome 起不来');
  const sock = new WebSocket(ws); let id = 0; const pend = new Map(); const errors = [];
  await new Promise((res, rej) => { sock.onopen = res; sock.onerror = rej; setTimeout(() => rej(new Error('ws 超时')), 10000); });
  sock.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
    }
  };
  const send = (method, params) => { const i = ++id;
    return new Promise((res, rej) => { pend.set(i, { res, rej });
      setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('CDP 超时: ' + method)); } }, 20000);
      sock.send(JSON.stringify({ id: i, method, params: params || {} })); }); };
  const ev = async e => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('EVAL ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description));
    return r.result.value; };
  await send('Runtime.enable'); await send('Page.enable');
  // 备份用例检查生成的 Blob，浏览器无需把模拟数据放进用户的下载目录。
  await send('Browser.setDownloadBehavior', { behavior: 'deny' });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__alerts=[];window.alert=function(m){window.__alerts.push(String(m))};window.confirm=function(){return true};' + (opts && opts.autoPlace ? '' : 'window.__noAutoPlace=true;') });
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale || 2, mobile: (w < 900), screenWidth: w, screenHeight: h });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const goto = async url => { await send('Page.navigate', { url });
    for (let i = 0; i < 60; i++) { if (await ev('document.readyState') === 'complete') break; await sleep(100); }
    await sleep(300); };
  const shot = async f => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(f, Buffer.from(r.data, 'base64')); };
  const close = () => { const i = LIVE.findIndex(x => x.pid === proc.pid); if (i >= 0) killOne(LIVE.splice(i, 1)[0]); };
  // 只截当前视口：验浮层/提示条/指示器这类固定定位元素用这个。长页面别用 shot()——
  // 整页长图 × DPR 3 单张上百 MB，连截十几张会把机器内存吃光、进程被系统杀掉（2026-09-11 踩过）
  const vshot = async f => { const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(f, Buffer.from(r.data, 'base64')); };
  return { ev, send, goto, shot, vshot, close, errors };
}
module.exports = { open, sleep, RUN_PREFIX };
