/* 多设备同步 · 调度层（sync-client.js）  v1.3.1
   ─────────────────────────────────────────────────────────────
   什么时候同步、和服务端怎么说话、同步码存哪、状态是什么——都在这一层。
   合并算法不在这儿，在 sync-core.js（这一层只调用它的 syncOnce）。界面不在这儿，在 sync-panel.js。

   出处：日程卡片（rc.wbztl.xyz）2026-08 的同步调度，长期日常使用；
         2026-10-06 在「接着来」照它重做后抽成通用件（比出处多修了两处，见 README「和出处的差别」）。
   配方：feedback_device_sync_recipe.md §3 §4 §5
   ⚠️ 这是**存档正本**。项目里的副本要和它逐字节一致；改了这里要同步到 README「已部署副本」里列的每一处，
      再跑 工具_存档维护/check_component_copies.py。别只改项目里那份。

   用法：
     const client = SyncClient.create({
       api: 'api/sync', field: 'items',
       getLocal: () => list,
       setLocal: l => { list = l; save(); render(); },     // 落地要连带存盘 + 重绘
     });
     client.start();                                        // 挂上切走 / 切回 / 焦点 / 联网 / 定时 这些时机
     改完数据后： client.schedule();                         // 防抖 600ms 再同步 */
(function (root) {
  'use strict';

  const VERSION = '1.3.1';
  const CODE_RE = /^[A-Za-z0-9\-_]{8,64}$/;

  /* 同步码默认存在自己的 localStorage 键里（和出处一样：{on, code, at}）。
     宿主已经有一份偏好存储、想放一起的，传 opts.prefs = { get(k), set(k, v) }，k 是 'on' | 'code' | 'at' */
  function localPrefs(key) {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { d = {}; }
    return {
      get: k => d[k],
      set: (k, v) => { d[k] = v; try { localStorage.setItem(key, JSON.stringify(d)); } catch (e) { /* 无痕模式等 */ } }
    };
  }

  class Unsupported extends Error {}
  /** 被 refresh() 叫停的那一轮：不算失败，接着跑下一轮（v1.2.0） */
  class Kicked extends Error {}

  /** 字符串按 UTF-8 编码有多少字节（keepalive 的 64KB 限制按字节算） */
  function utf8Bytes(s) {
    if (root.TextEncoder) return new root.TextEncoder().encode(s).length;
    return unescape(encodeURIComponent(s)).length;
  }

  /* 路上还没落地的 keepalive 上传一共多少字节：浏览器给**整个页面**的 keepalive 总额度约 64KB，超了新的直接被拒。
     keepalive 的掐不断，叫停 / 超时后它还在路上占着额度。整页共用一个计数——一页里可能有几个同步实例（不同分区）（v1.2.0 第二轮，审查指出） */
  let kaBytes = 0;

  function create(opts) {
    const o = Object.assign({
      api: 'api/sync',
      field: 'items',        // 服务端 doc 里那份列表叫什么（日程卡片是 'events'）
      space: '',             // 同一个同步码下的分区（配方 §5 第 5 条）；默认分区留空
      debounce: 600,         // 配方 §7：连续输入时不发，停手就传
      interval: 30000,       // 页面可见时多久拉一次
      dropDemo: false,       // 宿主有示例数据（demo:true）就开，开同步时让它退场
      key: 'sync-client-v1', // 默认偏好存储的键；传了 prefs 就不用
      /* 上传用的 Content-Type。接口跟页面**不同源**时传 'text/plain;charset=UTF-8'：那样是「简单请求」，浏览器不先发预检，
         页面关掉时的 keepalive 上传也不会卡在预检上（服务端照样按 JSON 解析）。同源用默认值就行。v1.1.0 加 */
      postType: 'application/json',
      /* 每个请求最多等多久（毫秒，正文也要在这时间里读完）。v1.2.0 加：以前不限时，网络卡住时一个请求能一直挂着，
         busy 一直是 true，后面的同步全排在它后面，状态永远「同步中…」（2026-10-19 日程卡片用户截图）。
         10 秒是估的（正常一次同步不到 1 秒，Vercel 冷启动几秒），没在手机网络上量过；上传按数据量每 4KB 多给 1 秒 */
      timeout: 10000,
      fetch: (u, i) => root.fetch(u, i)   // 测试时注入假服务端
    }, opts || {});
    if (typeof o.getLocal !== 'function' || typeof o.setLocal !== 'function') throw new Error('SyncClient 需要 getLocal / setLocal');
    const prefs = o.prefs || localPrefs(o.key);
    const Core = o.core || root.SyncCore;

    /* state：off | syncing | ok | error | offline | unsupported */
    const st = { state: 'off', error: '', at: +prefs.get('at') || 0, version: 0, configured: null };
    const subs = [];
    let busy = false, again = false, timer = 0, running = null, started = false, generation = 0;
    /* 有没有还没传上去的本机改动——页面被切走时只在有的时候才冲，免得每次锁屏都白发一趟 */
    let pending = false;
    /* 这一轮同步的上传发出去了没有（还在「读云端」那段时是 false）——flush() 看它决定要不要自己冲（v1.2.0 第二轮） */
    let pushStarted = false;
    /* 这一轮开始时本机有没有没传的改动：没有的话，读云端时切走也不用冲（iPhone 刚解锁又锁屏会白传一整份，审查指出） */
    let roundHadChanges = false;

    const code = () => String(prefs.get('code') || '');
    const active = () => !!(prefs.get('on') && code());
    const emit = () => subs.forEach(f => { try { f(st); } catch (e) { console.error(e); } });
    const setState = (s, err) => { st.state = s; st.error = err || ''; emit(); };

    const spaceQ = () => o.space ? '&space=' + encodeURIComponent(o.space) : '';
    /* 旧服务端会**静默忽略**不认识的 space、把默认那份还回来——不核对就会把分区数据写进主数据（配方 §5 第 5 条，变异测试实测过） */
    const checkSpace = j => { if (j && (j.space || '') !== o.space) throw new Error('服务端不认识这份数据的分区'); };

    async function readJSON(r) { try { return await r.json(); } catch (e) { return null; } }

    /* 发一个请求、连正文一起读完，限时（v1.2.0）。返回 { status, j }。
       超时 / 被叫停都是「不再等它」：普通请求顺手掐断；keepalive 的（上传）不掐，让它在后台发完——页面关了它也得发到。
       晚了 3 秒以上才到点、而且这会儿页面看得见＝页面在后台被冻过（iOS 锁屏 / 切走又回来）：冻住的那段不算，重新计时，
       回到前台时 refresh() 会叫停重来。页面还在后台时不重新计时：电脑上后台标签页的计时器被放慢到约 1 分钟一次，
       每次都「晚到」，一直重新计时的话挂住的请求永远不会超时（审查指出） */
    const live = new Set();          // 还在路上的请求的「叫停」函数（keepalive 的也在：叫停＝不再等，只是不掐断）
    function call(url, init, ms, settled) {   // settled：请求真正落地（不管成败）时调，叫停 / 超时不算
      init = Object.assign({}, init);
      const ac = (typeof root.AbortController === 'function' && !init.keepalive) ? new root.AbortController() : null;
      if (ac) init.signal = ac.signal;
      const limit = ms || o.timeout;
      let timer = 0, t0 = Date.now(), giveUp = null;
      const stop = new Promise((_, rej) => { giveUp = err => { if (ac) ac.abort(); rej(err); }; });
      const fire = () => {
        if (Date.now() - t0 > limit + 3000 && !(root.document && root.document.hidden)) { t0 = Date.now(); timer = setTimeout(fire, limit); return; }
        giveUp(new Error('网络太慢，稍后自动重试'));
      };
      timer = setTimeout(fire, limit);
      const kick = () => giveUp(new Kicked('重新同步'));
      live.add(kick);
      const work = (async () => { const r = await o.fetch(url, init); return { status: r.status, j: await readJSON(r) }; })();
      work.catch(() => {});          // 掐断后它会再报一次 AbortError，没人等了
      if (settled) work.then(settled, settled);
      const done = () => { clearTimeout(timer); live.delete(kick); };
      /* giveUp 里先掐断、再同步地 rej：stop 一定比因掐断而失败的 work 先落定，race 认的是「网络太慢 / 重新同步」这个错 */
      return Promise.race([stop, work]).then(v => { done(); return v; }, e => { done(); throw e; });
    }

    // 只复用同一实例、同一同步码和分区的完整云端快照。不能引用会被本机原地修改的对象。
    let snapshot = null;
    function validVersion(j) { return Number.isSafeInteger(j.version) && j.version >= 0; }
    function readList(j) {
      if (!validVersion(j) || !j.doc || !Array.isArray(j.doc[o.field])) throw new Error('云端数据不完整，已暂停本次同步');
      return j.doc[o.field];
    }
    // 有延迟清理的站点还要把最早到期时间送回服务端，由服务端时钟决定是否重读。
    // 老服务端只有 noReuse 标志时，继续按原约定完整读取。
    function remember(id, j, text) {
      const until = j.reuseUntil;
      const timed = Number.isSafeInteger(until) && until > 0;
      snapshot = (!j.noReuse || timed) && j.version > 0 && Number.isSafeInteger(j.updatedAt) && j.updatedAt > 0
        ? { id, version: j.version, updatedAt: j.updatedAt, text, until: timed ? until : 0 } : null;
    }
    async function pull() {
      const id = code(), epoch = generation;
      const prev = snapshot && snapshot.id === id ? snapshot : null;
      const hint = prev ? '&known=' + prev.version + '-' + prev.updatedAt + (prev.until ? '&until=' + prev.until : '') : '';
      const { status, j } = await call(o.api + '?code=' + encodeURIComponent(id) + spaceQ() + hint + '&_=' + Date.now(), { cache: 'no-store' });
      if (epoch !== generation || id !== code()) throw new Kicked('配对已更换');
      if (status === 404) throw new Unsupported('当前地址不支持同步');
      if (status !== 200 || !j || j.ok !== true) throw new Error((j && j.error) || ('读取失败 ' + status));
      checkSpace(j);
      if (j.unchanged === true) {
        if (!prev || j.version !== prev.version || j.updatedAt !== prev.updatedAt || j.doc || j.empty) {
          snapshot = null;
          throw new Error('版本核对失败，将重新读取');
        }
        // 仍交给原合并算法处理离线改动、墓碑和失败重试。
        return { version: prev.version, items: JSON.parse(prev.text) };
      }
      const items = readList(j);
      remember(id, j, JSON.stringify(items));
      return { version: j.version, items };
    }

    async function push(items, base) {
      const epoch = generation;
      const doc = {}; doc[o.field] = items;
      const payload = { code: code(), baseVersion: base, doc };
      if (o.space) payload.space = o.space;
      const body = JSON.stringify(payload);
      /* keepalive 让请求在页面被关掉之后也能发完（浏览器限制 64KB，超了就走普通请求）。
         ⚠️ 限制按**字节**算：中文一个字 UTF-8 是 3 个字节，按 body.length（字符数）算的话 3 万字就有 8 万多字节，
            浏览器直接拒掉这次请求、每次上传都失败（v1.1.1 修，刷题合集 /code-review 指出）
         ⚠️ 平时的上传也要带（v1.2.0 第一版只给冲刷带，审查指出是错的）：一轮同步开始时 pending 就清掉了，
            同步途中关页面，flush() 看到 busy / 没有 pending 就不发，不带 keepalive 的上传被浏览器取消，改动就丢到下次打开才传。
            代价：keepalive 的掐不断，超时 / refresh() 只是不再等它，它在后台落地后，重来的那轮可能多撞一次 409、多合并一次
         ⚠️ 64KB 是这个页面**所有还在路上的** keepalive 加起来的额度：叫停 / 超时没掐断的那个还占着，重来的这次再带 keepalive
            就超了、被浏览器直接拒（报「同步失败」，离开页面的冲刷也发不出）。所以算上路上的，超了这次就走普通请求（v1.2.0 第二轮） */
      const init = { method: 'POST', headers: { 'Content-Type': o.postType }, body };
      const bytes = utf8Bytes(body);
      if (kaBytes + bytes < 60000) { init.keepalive = true; kaBytes += bytes; }
      const { status, j } = await call(o.api, init, o.timeout + Math.ceil(bytes / 4096) * 1000,
        init.keepalive ? () => { kaBytes -= bytes; } : null);
      if (epoch !== generation || !active() || payload.code !== code()) throw new Kicked('配对已更换');
      if (j) checkSpace(j);
      if (status === 409 && j) return { conflict: true, version: j.version, items: readList(j) };
      if (status !== 200 || !j || !j.ok) throw new Error((j && j.error) || ('上传失败 ' + status));
      if (!validVersion(j) || j.version !== base + 1) throw new Error('云端未确认上传版本');
      // 以实际发送时的正文为准，不能借用上传期间可能被原地改动的本机对象。
      // 旧服务端、整理过的条目或缺少确认时，下一轮按原逻辑回读。
      if (!snapshot || snapshot.version <= j.version) {
        if (j.storedAsSent === true) remember(payload.code, j, JSON.stringify(JSON.parse(body).doc[o.field]));
        else snapshot = null;
      }
      return { version: j.version };
    }

    /* 正在同步时再叫一次：排队再跑一轮，并且**返回正在跑的那一趟**——
       直接 return 的话，调用方（下拉刷新「先同步再刷新」、测试）会以为同步完了，其实还在半路。
       2026-09-26 在「接着来」对线上跑双设备用例时抓到（本地太快碰不上） */
    function syncNow() {
      if (!active()) return Promise.resolve();
      if (busy) { again = true; return running; }
      if (root.navigator && navigator.onLine === false) { setState('offline'); return Promise.resolve(); }
      busy = true; clearTimeout(timer); setState('syncing');
      running = (async () => {
        try {
          do {
            again = false;
            roundHadChanges = pending;
            pending = false;          // 这一轮会把此刻本机的全部改动带上去；这期间再改的会把它重新置上
            pushStarted = false;
            try {
              const epoch = generation, id = code();
              const check = () => { if (!active() || epoch !== generation || id !== code()) throw new Kicked('同步已停止'); };
              const res = await Core.syncOnce({ dropDemo: o.dropDemo, getLocal: o.getLocal,
                setLocal: items => { check(); o.setLocal(items); },
                pull: async () => { const value = await pull(); check(); return value; },
                push: (items, base) => { check(); pushStarted = true; return push(items, base); } });
              check();
              st.version = res.version;
            } catch (e) {
              if (!(e instanceof Kicked)) throw e;
              // 被 refresh() 叫停：这一轮作废（可能没传完），马上重来、不报错——同步已经被关掉的话就不重来（审查指出）
              again = active(); if (again && roundHadChanges) pending = true;
            }
          } while (again);
          if (!active()) { setState('off'); return; }   // 同步半路被关掉了，别再显示「已同步」
          st.at = Date.now(); prefs.set('at', st.at);
          setState('ok');
        } catch (e) {
          if (!active()) { setState('off'); return; }
          pending = true;             // 没传上去，下次切走时还要冲
          if (e instanceof Unsupported) setState('unsupported', e.message);
          else setState('error', String(e && e.message || e));
        } finally { busy = false; }
      })();
      return running;
    }

    /** 马上同步一次，不排在挂着的那趟后面（v1.2.0）：正在同步的话，把路上的请求叫停、这一趟作废重来。
        用在「回到前台」和「下拉刷新」：网络刚恢复时，上一趟可能还挂在早就不通的连接上，排在它后面要白等它超时
        （日程卡片测试里量到 7.4 秒）。叫停一半的上传不会写坏数据：服务端写入要核对版本号，最坏多合并一次。
        返回这一趟（含重来那轮）的 Promise */
    function refresh() {
      if (busy) { again = true; live.forEach(k => k()); return running; }
      return syncNow();
    }

    /** 本机数据改了就调这个：防抖后同步 */
    function schedule() {
      if (!active()) return;
      pending = true;
      clearTimeout(timer);
      timer = setTimeout(syncNow, o.debounce);
    }

    /* 页面被切走 / 关掉时，把还没发出去的改动立刻冲出去——
       否则「手机上改完马上锁屏」这一下，改动就要等到下次打开才传得上去。
       ⚠️ 不能走完整的「先读再写」：页面一关，读还没回来整条链就断了，上传根本发不出（配方 §6.5，日程卡片实测：
          改完立刻关，云端还是旧的）。所以直接拿上次同步到的版本号上传（keepalive）：
          没人写过 → 成功；有人写过 → 服务端回 409、什么都不改，下次打开再正常合并。v1.0.1 改 */
    const localForPush = () => (o.getLocal() || []).filter(e => !(o.dropDemo && e && e.demo));
    function flush() {
      if (!active()) return;
      /* 正在同步、但这一轮还在「读云端」、上传还没发：页面要是就此关掉，读的那趟被掐、上传根本发不出去，
         改动拖到下次打开才传（这一轮开始时 pending 已经清掉了，下面那条也拦不住）。所以照常冲一次：
         跟平时冲刷一样拿上次同步到的版本号直接上传，结果不管——页面没关的话，这一轮接着跑，最坏撞一次 409、多合并一次
         （v1.2.0 第二轮，审查指出；旧版本来就有这个空当） */
      if (busy && !pushStarted && roundHadChanges) { pushStarted = true; push(localForPush(), st.version).catch(() => {}); }
      if (!pending) return;
      clearTimeout(timer);
      if (busy) { again = true; return; }   // 正在同步：那一趟会顺带把这次的改动带上
      /* 冲刷这一趟也算「正在同步」：不然页面切走又马上切回来时，syncNow 会跟它并发，
         晚回来的冲刷结果把版本号改回旧的、半路就显示「已同步」（v1.1.1 修） */
      busy = true; pending = false; pushStarted = true;   // 这一趟本身就是上传：再切走一次别重复冲
      const epoch = generation;
      running = push(localForPush(), st.version).then(res => {
        if (epoch !== generation) return;
        if (res && res.conflict) { pending = true; return; }
        st.version = res.version; st.at = Date.now(); prefs.set('at', st.at);
        if (active() && !again) setState('ok');
      }).catch(() => { if (epoch === generation) pending = true; }).then(() => {
        busy = false;
        if (again) { again = false; return syncNow(); }   // 调用方必须等待后续完整同步，不能提前结束刷新
      });
    }

    /** 开启（或换）同步码：本机数据会和云端那份合并，不会覆盖。返回错误文字，成功返回 null */
    function enable(c) {
      c = String(c || '').trim();
      if (!CODE_RE.test(c)) return '同步码要 8~64 位，只能用字母、数字、- 和 _';
      // 本机已有的记录可能刚由旧空间落地，不能未经确认带入另一个同步码。
      if (code() && c !== code() && typeof root.confirm === 'function' &&
          !root.confirm('更换同步码会把本机已有记录（包括原同步码同步下来的内容）与新空间合并。\n新同步码的持有人将能查看和修改这些记录。确认更换并合并吗？')) {
        return '已取消更换，原同步设置保持不变';
      }
      generation++; snapshot = null; pending = false; roundHadChanges = false;
      clearTimeout(timer);
      live.forEach(k => k());
      if (c !== code()) { st.at = 0; prefs.set('at', 0); }
      prefs.set('code', c); prefs.set('on', true);
      st.version = 0;
      syncNow();
      return null;
    }
    /** 关闭同步：本机数据和同步码都留着，只是不再互通 */
    function disable() {
      prefs.set('on', false);
      generation++; snapshot = null; again = false; roundHadChanges = false;
      clearTimeout(timer); pending = false;
      live.forEach(k => k());
      setState('off');
    }

    /** 不带同步码 GET 一次：探测这个部署有没有配好存储 */
    async function probe() {
      try {
        const { status, j } = await call(o.api + '?_=' + Date.now(), { cache: 'no-store' });
        st.configured = !!(status === 200 && j && j.ok && j.configured);
      } catch (e) { st.configured = false; }
      emit();
      return st.configured;
    }

    /** 挂上同步时机（只挂一次）：打开、切回、获得焦点、联网、每 30 秒（只在页面可见时）各拉一次；要走时把没发出去的冲掉 */
    function start() {
      if (started) return; started = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush(); else refresh();   // 回来了：锁屏前那趟多半早断了，叫停重来
      });
      root.addEventListener('pagehide', flush);
      root.addEventListener('focus', () => { if (!busy || pending) syncNow(); });
      root.addEventListener('online', () => refresh());
      root.addEventListener('offline', () => { if (active()) setState('offline'); });
      setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, o.interval);
      if (active()) { setState('syncing'); syncNow(); }
    }

    return {
      start, syncNow, refresh, schedule, flush, enable, disable, probe, active,
      get code() { return code(); },
      status: st,                         // 同一个对象，一直是最新的（state / error / at / version / configured）
      onState: f => { subs.push(f); },
      hasPending: () => pending
    };
  }

  /* 照日程卡片：16 位小写字母 + 数字，每 4 位一个 -，去掉容易看混的 l/o/0/1 */
  function randomCode() {
    const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
    const buf = new Uint8Array(16);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(buf);
    else for (let j = 0; j < 16; j++) buf[j] = Math.floor(Math.random() * 256);
    let out = '';
    for (let i = 0; i < 16; i++) { out += abc[buf[i] % abc.length]; if (i === 3 || i === 7 || i === 11) out += '-'; }
    return out;
  }

  /** 相对时间：「刚刚 / 3 分钟前 / 2 小时前 / 5 天前」（和出处一致） */
  function timeAgo(ts, now) {
    if (!ts) return '';
    const s = Math.floor(((now || Date.now()) - ts) / 1000);
    if (s < 60) return '刚刚';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    return Math.floor(s / 86400) + ' 天前';
  }

  /** 一句话状态（标题下那一行、面板里的「状态」都用它） */
  function statusText(client, now) {
    const s = client.status;
    if (!client.active()) return '未开启';
    return {
      syncing: '同步中…',
      ok: '已同步' + (s.at ? ' · ' + timeAgo(s.at, now) : ''),
      error: '同步失败：' + s.error,
      offline: '现在离线，联网后自动同步',
      unsupported: '当前地址不支持同步',
      off: '未开启'
    }[s.state] || '';
  }
  const isBad = client => ['error', 'unsupported', 'offline'].includes(client.status.state);

  root.SyncClient = { create, randomCode, timeAgo, statusText, isBad, CODE_RE, VERSION };
})(typeof window !== 'undefined' ? window : globalThis);
