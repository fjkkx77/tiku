// 汇总首页（index.html）的回归测试：2026-10-16 加的置顶、排序、左滑、长按拖动、学习情况、⋯ 菜单、底部面板，以及旧数据兼容。
// 外观是原来的（用户看过 iOS 风格改版后决定回到原界面，只保留新逻辑和交互）。
//   单独跑：node tests/home.cjs        （tests/run.cjs 也会调它）
// 关键几条在故意改坏的版本上看过它变红（见提交说明）。
const path = require('path');
const { open, sleep } = require('./cdp.cjs');

const W8 = 'const w=ms=>new Promise(r=>setTimeout(r,ms));';
const ROWS = 'document.querySelectorAll("#list .item[data-key]")';
// 页面上看到的结构：[[组名, [科目 key…]]…]——置顶 / 各文件夹 / 未分组（收起的文件夹里的卡片也算，按 DOM 顺序）
const LAYOUT = `(()=>{const out=[],L=document.getElementById("list");const pin=[...L.querySelectorAll(":scope > .item.pinned")].map(r=>r.dataset.key);if(pin.length)out.push(["置顶",pin]);
  L.querySelectorAll(":scope > .folder-card").forEach(f=>out.push([f.querySelector(".folder-name").textContent,[...f.querySelectorAll(".item[data-key]")].map(r=>r.dataset.key)]));
  const loose=[...L.querySelectorAll(":scope > .item:not(.pinned)")].map(r=>r.dataset.key);if(loose.length)out.push(["未分组",loose]);return out;})()`;
// 用户「第二学期」文件夹里那 8 科（REAL 照的是用户真实数据）；之后新加的科目不在文件夹里，应该出现在「未分组」。以后加科目往 NEW 里加
const OLD8 = ["web-design","os","software-engineering","mobile-app","english-listening","english-reading","english-vocab","english-translation"];
// 快捷入口（四级 DAY 1–15）不是独立科目，但在首页是独立卡片，紧跟在父科目后面
const NEW = ["cet4-vocab"].concat(Array.from({length:15},(_,i)=>"cet4-vocab-day"+(i+1)), ["cet4-choose"], Array.from({length:15},(_,i)=>"cet4-choose-day"+(i+1)), ["cet4-spell", "lijing-vocab", "lijing-choose", "lijing-spell", "lijing-daily-vocab", "lijing-daily-choose", "lijing-daily-spell"],
  // 每日单词每天一张入口卡片（排在三科后面），日期列表每天由 lijing-daily/build_daily.py 改写，这里照首页读
  JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').match(/const LIJING_DAILY_DAYS = (.*);/)[1]).map(d => 'lijing-daily-' + d[0]), ['computer-graphics', 'aigc', 'linux-network']);
const TOTAL = OLD8.length + NEW.length;
const REAL = `localStorage.setItem("tiku_folders",JSON.stringify([{id:"f1",name:"第二学期"}]));
  localStorage.setItem("tiku_subject_folder",JSON.stringify({"web-design":"f1",os:"f1","software-engineering":"f1","mobile-app":"f1","english-listening":"f1","english-reading":"f1","english-vocab":"f1","english-translation":"f1"}));
  localStorage.setItem("tiku_expanded_folders",'["f1"]');`;
// #list 的直接子元素：小标题写成「#标题」，科目写 key，文件夹写「F:名字」
const SEQ = `[...document.getElementById("list").children].map(n=>n.matches(".sec-label")?"#"+n.textContent:n.matches(".folder-card")?"F:"+n.querySelector(".folder-name").textContent:n.dataset.key)`;
const DESC = k => `document.querySelector('.item[data-key="${k}"] .desc').textContent`;

async function runHome(BASE, ok) {
  await require('./home-drag-boundary.cjs').runDragBoundary(BASE,ok,process.env.TIKU_QUICK?[390,1280]:undefined);
  const mouse = await open(1280, 844, 1);
  try {
    await mouse.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await mouse.goto(BASE);
    await mouse.ev(REAL);
    await mouse.goto(BASE);
    await mouse.ev('window.__nativeDrag=0;document.addEventListener("dragstart",()=>window.__nativeDrag++)');
    const [x, y, dy] = await mouse.ev(`(()=>{const a=document.querySelector('.item[data-key="web-design"]').getBoundingClientRect();
      const b=document.querySelector('.item[data-key="os"]').getBoundingClientRect();return [a.left+35,a.top+a.height/2,b.top+b.height/2-a.top-a.height/2];})()`);
    const input = (type, y, extra) => mouse.send('Input.dispatchMouseEvent', {type, x, y, ...extra});
    await input('mouseMoved', y);
    await input('mousePressed', y, {button:'left',buttons:1,clickCount:1});
    for (let i=1;i<=6;i++) await input('mouseMoved', y+dy*i/6, {buttons:1});
    const lifted = await mouse.ev('drag.active()');
    await input('mouseReleased', y+dy, {button:'left',clickCount:1});
    await sleep(550);
    const result = await mouse.ev(`({layout:${LAYOUT},native:window.__nativeDrag,path:location.pathname})`);
    ok(lifted && result.native === 0 && result.layout[0][1][0] === 'os' && result.path === '/',
      '1280 鼠标直接拖动文件夹内的课程可换位，松手不拖出网址或打开课程', {lifted, order:result.layout[0], native:result.native, path:result.path});
  } finally { mouse.close(); }

  /* ---------- 逻辑（390 宽） ---------- */
  const c = await open(390, 844, 1);
  const reset = async (js) => { await c.goto(BASE); await c.ev('localStorage.clear();sessionStorage.clear();' + (js || '') + ';1'); await c.goto(BASE); };
  try {
    // 题数：首页清单里写的 total 必须等于科目页题库的题数（「已做」封顶靠它）
    {
      await c.goto(BASE);
      const totals = await c.ev('SUBJECTS.map(s=>[s.key,s.href,s.total])');
      const bad = [];
      for (const [k, href, t] of totals) {
        await c.goto(BASE + href.replace(/^\.\//, ''));
        const n = await c.ev('QUESTIONS.length');
        if (n !== t) bad.push(k + ' 首页写 ' + t + '，题库 ' + n);
      }
      ok(!bad.length, '首页：每科总题数和科目页题库一致', bad);
    }
    // 坏数据不把首页弄坏
    for (const [k, v] of [['tiku_pinned', '{坏'], ['tiku_pinned', 'null'], ['tiku_pinned', '[1,"不存在","os","os"]'], ['tiku_order', '"x"'], ['tiku_order', '["os","os",null]'],
                          ['tiku_folders', '[{"id":"f1","name":"甲"},{"id":"f1","name":"甲2"}]'], ['webquiz_wrongbook', '[1,2]'], ['webquiz_done', '"x"']]) {
      await reset(`localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(v)})`);
      const r = await c.ev(`({n:${ROWS}.length,keys:[...${ROWS}].map(r=>r.dataset.key)})`);
      ok(r.n === TOTAL && new Set(r.keys).size === TOTAL && !c.errors.length, `首页：存储项 ${k}=${v} 坏了也照常显示全部 ${TOTAL} 科、不重复`, r);
    }
    // 学习情况：接在原来的「题型，N题」后面；超过题库的封顶；没练过写「还没练过」
    await reset(`localStorage.setItem("osquiz_wrongbook",JSON.stringify({a:{},b:{},c:{}}));localStorage.setItem("osquiz_done",JSON.stringify({x:1,y:1,z:1,u:1}));
      localStorage.setItem("mobileappquiz_done",JSON.stringify(Object.fromEntries(Array.from({length:30},(_,i)=>["k"+i,1]))));`);
    {
      const r = await c.ev(`({os:${DESC('os')},mob:${DESC('mobile-app')},web:${DESC('web-design')}})`);
      ok(r.os === '填空题，85题 · 错题 3 · 已做 4' && r.mob === '单选题，10题（第1次+第2次作业） · 没有错题 · 已做 10' && r.web === '单选+填空混合，90题 · 还没练过',
        '首页：卡片第二行＝原来的题型题数 + 错题数和已做题数（超过题库的封顶）', r);
    }
    {
      await c.ev('localStorage.setItem("osquiz_wrongbook",JSON.stringify({a:{}}));window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}))');
      ok(await c.ev(DESC('os')) === '填空题，85题 · 错题 1 · 已做 4', '首页：从科目页返回时重新读学习情况');
    }
    // 你现在的数据（一个文件夹装着 8 科 + 改过的名字）原样显示
    await reset(REAL + 'localStorage.setItem("tiku_custom_names",JSON.stringify({os:"OS 期末"}))');
    {
      const r = await c.ev(LAYOUT);
      const name = await c.ev(`document.querySelector('.item[data-key="os"] .name').textContent`);
      const btns = await c.ev(`document.querySelectorAll("#list .item button").length`);
      ok(r.length === 2 && r[0][0] === '第二学期' && JSON.stringify(r[0][1]) === JSON.stringify(OLD8) && JSON.stringify(r[1]) === JSON.stringify(['未分组', NEW])
        && name === 'OS 期末' && btns === 0, '首页：旧数据（文件夹、改过的名字、展开状态）原样显示；科目卡片上不再有 ✏️ 📁 还原（左滑「更多」里有）', { r, name, btns });
    }
    // 置顶：排到最上面、带 📌、离开原文件夹；取消后回到原文件夹原位置
    {
      await c.ev('togglePin("software-engineering")'); await sleep(50);
      const a = await c.ev(LAYOUT);
      const seq = await c.ev(SEQ);
      const tag = seq[0] === '#📌 置顶' && seq[1] === 'software-engineering' && seq[2] === '#全部' && !(await c.ev('!!document.querySelector(".pin-tag")'));
      await c.ev('togglePin("os")'); await sleep(50);
      const b = await c.ev(LAYOUT);
      await c.ev('togglePin("software-engineering");togglePin("os")'); await sleep(50);
      const d = await c.ev(LAYOUT);
      ok(a[0][0] === '置顶' && JSON.stringify(a[0][1]) === '["software-engineering"]' && tag && !a[1][1].includes('software-engineering') && a[1][1].length === 7
        && JSON.stringify(b[0][1]) === '["software-engineering","os"]'
        && d.length === 2 && JSON.stringify(d[0][1]) === JSON.stringify(OLD8) && JSON.stringify(d[1][1]) === JSON.stringify(NEW),
        '置顶：进「📌 置顶」分区（下面是「全部」）并离开原文件夹；按置顶先后排；取消后回到原文件夹原位置、分区标题消失', { a, b, d, tag, seq, after: await c.ev(SEQ + '.filter(x=>x[0]==="#")') });
      ok((await c.ev(SEQ + '.filter(x=>x[0]==="#")')).length === 0, '没有置顶时不显示分区小标题');
      ok(await c.ev('document.querySelector(".folder-card .folder-count").textContent') === '(8)', '置顶：文件夹标题的数量只数里面显示的');
    }
    // 排序写回：没进文件夹的那几张换位，只动它们占着的位置，文件夹里的科目先后不变
    await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"f1",name:"甲"}]));localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"f1","mobile-app":"f1"}));localStorage.setItem("tiku_expanded_folders",'["f1"]')`);
    {
      const r = await c.ev(`(()=>{const rows=[...document.querySelectorAll("#list > .item:not(.pinned)")];const last=rows.pop();rows.unshift(last);
        reorderSubjects(rows.map(r=>r.dataset.key));render();   // 拖动松手走的就是这个函数
        return {lay:${LAYOUT},order:JSON.parse(localStorage.getItem("tiku_order"))};})()`);
      ok(r.order.indexOf('os') === 1 && r.order.indexOf('mobile-app') === 3 && r.lay[1][1][0] === NEW[NEW.length - 1], '排序：换位只改这一组占着的位置（文件夹里的科目位置不动）', r);
    }
    await reset(`localStorage.setItem('tiku_folders',JSON.stringify([{id:'a',name:'A',createdAt:10,updatedAt:30},{id:'b',name:'B',createdAt:20},{id:'n',name:'子文件夹',parent:'a'}]));
      localStorage.setItem('tiku_subject_folder',JSON.stringify({'web-design':'a',os:'a',aigc:'n'}));
      localStorage.setItem('tiku_custom_names',JSON.stringify({'web-design':'课程10',os:'课程2'}));
      localStorage.setItem('tiku_pinned','["linux-network"]');localStorage.setItem('tiku_expanded_folders','["a","n"]');
      localStorage.setItem('tiku_order','["web-design","os"]');`);
    {
      const data = await c.ev(`(()=>{
        const realDates=Object.values(SUBJECT_DATES);
        Object.assign(SUBJECT_DATES,{'web-design':[4,5],os:[1,6],aigc:[2,7]});
        const root=()=>[...document.querySelectorAll('#list > .folder-card')].map(n=>n.dataset.fid).join('');
        const courses=()=>[...document.querySelectorAll('[data-fid="a"] > .folder-fold > .folder-body > .item')].map(n=>n.dataset.key).join(',');
        const select=(mode)=>{$('topMoreBtn').click();$('menuSort').click();$('homeSort-'+mode).click();return [root(),courses()];};
        const initial=[root(),courses()]; const created=select('created'), modified=select('modified'), name=select('name');
        $('topMoreBtn').click();$('menuSort').click();const active=document.activeElement.id==='homeSort-name' && $('homeSort-name').getAttribute('aria-pressed')==='true';
        closeSheet();
        return {initial,created,modified,name,active,hasDates:realDates.length===SUBJECTS.length&&realDates.every(d=>d[0]>0&&d[1]>=d[0]),
          focus:$('topMoreBtn')===document.activeElement,pinned:!!document.querySelector('#list > .item.pinned[data-key="linux-network"]'),
          nested:!!document.querySelector('[data-fid="a"] [data-fid="n"] .item[data-key="aigc"]'), backup:backupKeys().includes(SORT_KEY)};
      })()`);
      ok(JSON.stringify(data.initial)==='["ab","web-design,os"]' && JSON.stringify(data.created)==='["ba","web-design,os"]' &&
        JSON.stringify(data.modified)==='["ab","os,web-design"]' && JSON.stringify(data.name)==='["ab","os,web-design"]' &&
        data.active&&data.hasDates&&data.focus&&data.pinned&&data.nested&&data.backup,
        '统一排序：创建、修改、名称应用到同级项目，并保留置顶和嵌套，面板显示所选方式', data);
      await c.goto(BASE);
      const restored = await c.ev(`(()=>{const mode=loadHomeSort();$('topMoreBtn').click();$('menuSort').click();$('homeSort-default').click();
        return {mode,sort:loadHomeSort(),first:document.querySelector('[data-fid="a"] > .folder-fold > .folder-body > .item').dataset.key,
          saved:JSON.parse(localStorage.getItem(ORDER_KEY))};})()`);
      ok(restored.mode==='name' && restored.sort==='default' && restored.first==='web-design' && restored.saved.join(',')==='web-design,os',
        '统一排序：刷新保留所选方式，回到默认仍使用原手动顺序', restored);
    }
    // 文件夹展开/收起记住；空文件夹也能收起再展开（收起动画 0.32 秒）
    await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"f1",name:"甲"},{id:"f2",name:"乙"}]));localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"f1"}))`);
    {
      const st = () => c.ev(`[...document.querySelectorAll(".folder-card")].map(s=>s.classList.contains("open")&&!s.querySelector(".folder-fold").hidden)`);
      const first = await st();
      await c.ev('document.querySelectorAll(".folder-header")[0].click()'); await sleep(450); await c.goto(BASE);
      const opened = await st();
      await c.ev('document.querySelectorAll(".folder-header")[0].click()'); await sleep(450); await c.goto(BASE);
      const closed = await st();
      await c.ev('document.querySelectorAll(".folder-header")[1].click()'); await sleep(450);
      const e1 = await st();
      await c.ev('document.querySelectorAll(".folder-header")[1].click()'); await sleep(450);
      const e2 = await st();
      ok(JSON.stringify([first, opened, closed, e1, e2]) === '[[false,false],[true,false],[false,false],[false,true],[false,false]]',
        '文件夹：展开/收起重新打开后照上次的样子；空文件夹也能收起再展开', { first, opened, closed, e1, e2 });
      // 收起途中再点一下（动画没播完）：以最后一次为准
      await c.ev('document.querySelectorAll(".folder-header")[0].click()'); await sleep(60);
      await c.ev('document.querySelectorAll(".folder-header")[0].click()'); await sleep(450);
      ok(JSON.stringify(await st()) === '[false,false]', '文件夹：展开动画没播完又点收起，最后是收起的');
    }
    // 新建文件夹（⋯ 菜单 → 面板）：输入法选字时回车不创建；名字为空「创建」不可点
    await reset();
    {
      const r = await c.ev(`(async()=>{${W8}document.getElementById("topMoreBtn").click();await w(30);const labels=[...document.querySelectorAll(".menu .it")].map(b=>b.textContent);document.getElementById("menuNewFolder").click();await w(80);
        const i=document.querySelector("#sheet input");const okBtn=document.querySelector("#sheet .b1");const empty=okBtn.disabled;i.value="期末";i.dispatchEvent(new Event("input"));
        i.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true}));const composing=document.querySelectorAll(".folder-card").length;
        i.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));await w(30);
        return {labels,empty,composing,made:document.querySelectorAll(".folder-card").length,sheet:!!document.getElementById("sheet"),menu:!!document.querySelector(".menu"),name:document.querySelector(".folder-name").textContent};})()`);
      ok(JSON.stringify(r.labels) === '["排序方式","新建文件夹","选择多个","导出备份","导入备份","多设备同步"]' && r.empty && r.composing === 0 && r.made === 1 && !r.sheet && !r.menu && r.name === '期末',
        '⋯ 菜单含排序；新建文件夹：空名不可点、输入法选字时回车不创建、正常回车创建并关面板', r);
    }
    // 「更多」→ 重命名：点下去的同一刻输入框就聚焦（不能等：iPhone 只认手势里的 focus，晚了不弹键盘）；没改不可点、去掉首尾空格、还原
    {
      const r = await c.ev(`(async()=>{${W8}const card=()=>document.querySelector('.item[data-key="os"]');
        openSubjectSheet("os");await w(30);document.getElementById("actRename").click();
        const i=document.querySelector("#sheet input");const focusedNow=document.activeElement===i;
        const okb=document.querySelector("#sheet .b1");const same=okb.disabled;
        i.value="  OS 复习  ";i.dispatchEvent(new Event("input"));okb.click();await w(30);const renamed=card().querySelector(".name").textContent;
        openSubjectSheet("os");await w(30);document.getElementById("actReset").click();await w(30);const back=card().querySelector(".name").textContent;
        openSubjectSheet("os");await w(30);document.getElementById("actMove").click();await w(60);[...document.querySelectorAll("#sheet .opt")].find(b=>b.textContent.includes("期末")).click();await w(30);
        const moved=${LAYOUT};
        openSubjectSheet("os");await w(30);document.getElementById("actMove").click();await w(60);document.getElementById("actMoveOut").click();await w(30);
        document.getElementById("topMoreBtn").click();await w(30);document.getElementById("menuNewFolder").click();const nf=document.activeElement===document.querySelector("#sheet input");closeSheet();
        return {focusedNow,nf,same,renamed,back,moved,out:${LAYOUT}};})()`);
      ok(r.focusedNow && r.nf, '点「重命名」「新建文件夹」的同一刻输入框已聚焦（手机上才会直接弹键盘）', r);
      ok(r.same && r.renamed === 'OS 复习' && r.back === '操作系统', '重命名：没改不可点、去掉首尾空格；「还原原名」恢复', r);
      ok(r.moved[0][0] === '期末' && JSON.stringify(r.moved[0][1]) === '["os"]' && r.out.length === 2 && r.out[1][1].includes('os'), '移到文件夹 / 移出文件夹', { moved: r.moved, out: r.out });
    }
    // 文件夹置顶：排到其他文件夹前面、带 📌；文件夹拖动只在同样置顶/不置顶的之间换位，写回只动它们占着的位置
    {
      const r = await c.ev(`(async()=>{${W8}const fs=loadFolders();fs.push({id:"x1",name:"乙"},{id:"x2",name:"丙"});saveFolders(fs);render();
        const names=()=>[...document.querySelectorAll("#list > .folder-card .folder-name")].map(n=>n.textContent);
        const before=names();toggleFolderPin("x2");await w(30);const pinned=names(),seq=${SEQ},tag=seq[0]==="#📌 置顶"&&seq[1]==="F:丙"&&seq[2]==="#全部";
        reorderFolders([fs[0].id,"x1"].reverse());render();const swapped=names(),arr=loadFolders().map(f=>f.id);
        toggleFolderPin("x2");await w(30);return {before,pinned,tag,swapped,arr,after:names()};})()`);
      ok(JSON.stringify(r.before) === '["期末","乙","丙"]' && JSON.stringify(r.pinned) === '["丙","期末","乙"]' && r.tag && JSON.stringify(r.swapped) === '["丙","乙","期末"]' && r.arr[2] === 'x2' && JSON.stringify(r.after) === '["乙","期末","丙"]',
        '文件夹置顶：进「📌 置顶」分区，取消后回原位；换位只动参与的那几个的位置', r);
    }
    // 底部不再有导出/导入按钮（⋯ 菜单里有），说明文字指向 ⋯
    ok(await c.ev('!document.querySelector(".backup-link")&&document.querySelector(".backup-note").textContent.includes("⋯")'), '底部：导出/导入只在 ⋯ 菜单里，说明文字指过去');
    // 左滑「更多」面板：置顶、改名后可还原、改回原名就不存自定义
    {
      const r = await c.ev(`(async()=>{${W8}openSubjectSheet("os");await w(30);const labels=[...document.querySelectorAll("#sheet .opt")].map(b=>b.textContent);document.getElementById("actRename").click();await w(80);
        const i=document.querySelector("#sheet input");i.value="新名";i.dispatchEvent(new Event("input"));document.querySelector("#sheet .b1").click();await w(30);
        openSubjectSheet("os");await w(30);const hasReset=!!document.getElementById("actReset");document.getElementById("actRename").click();await w(80);
        const i2=document.querySelector("#sheet input");i2.value="操作系统";i2.dispatchEvent(new Event("input"));document.querySelector("#sheet .b1").click();await w(30);
        const cleared=!("os" in JSON.parse(localStorage.getItem("tiku_custom_names")||"{}"));
        openSubjectSheet("os");await w(30);document.getElementById("actPin").click();await w(30);
        return {labels,hasReset,cleared,pinned:loadPinned()};})()`);
      ok(JSON.stringify(r.labels) === '["置顶","重命名","移到文件夹…"]' && r.hasReset && r.cleared && JSON.stringify(r.pinned) === '["os"]', '「更多」面板：置顶 / 重命名 / 移到文件夹；改过名才出现还原；改回原名不存自定义', r);
      await c.ev('togglePin("os")');
    }
    // 删除文件夹（左滑「删除」走的就是 deleteFolder）：正中确认框（取消不删），确定后科目回到外面
    {
      const r = await c.ev(`(async()=>{${W8}saveFolders(loadFolders().filter(f=>f.name==="期末"));render();applyMove(["os","web-design"],document.querySelector(".folder-card").dataset.fid);await w(20);
        const fid=document.querySelector(".folder-card").dataset.fid;const noTrash=!document.querySelector(".folder-card .danger");
        deleteFolder(fid);await w(50);
        const asked=document.getElementById("confirmBackdrop").classList.contains("show"),msg=document.getElementById("confirmMsg").textContent;document.getElementById("confirmCancelBtn").click();await w(30);
        const kept=document.querySelectorAll(".folder-card").length;
        deleteFolder(fid);await w(50);document.getElementById("confirmOkBtn").click();await w(50);
        return {noTrash,asked,msg,kept,left:document.querySelectorAll(".folder-card").length,lay:${LAYOUT},map:localStorage.getItem("tiku_subject_folder")};})()`);
      ok(r.noTrash && r.asked && r.msg.includes('期末') && r.kept === 1 && r.left === 0 && r.lay.length === 1 && r.lay[0][1].length === TOTAL && r.map === '{}',
        '删除文件夹：标题行没有 🗑️；先确认（文案带名字），取消不删；确定后科目全部回来', r);
    }
    // 选择多个（原来的批量整理）：点卡片是勾选不是跳转；移到新建的文件夹；完成后退出
    await reset();
    {
      const r = await c.ev(`(async()=>{${W8}document.getElementById("topMoreBtn").click();await w(30);document.getElementById("menuSelect").click();await w(30);
        const href=location.href;const rows=document.querySelectorAll("#list .item[data-key]");rows[0].click();rows[2].click();rows[2].click();rows[3].click();await w(30);
        const cnt=document.getElementById("batchCount").textContent,stay=location.href===href,moreHidden=document.getElementById("topMoreBtn").hidden,cb=document.querySelectorAll(".batch-checkbox.checked").length;
        document.getElementById("batchMoveBtn").click();await w(50);document.getElementById("actMoveNew").click();await w(80);
        const i=document.querySelector("#sheet input");i.value="一起";i.dispatchEvent(new Event("input"));document.querySelector("#sheet .b1").click();await w(50);
        return {cnt,stay,moreHidden,cb,lay:${LAYOUT},bar:getComputedStyle(document.getElementById("batchBar")).display,batch:batchMode,more:document.getElementById("topMoreBtn").hidden};})()`);
      ok(r.cnt === '已选 2 项' && r.stay && r.moreHidden && r.cb === 2 && r.lay[0][0] === '一起' && JSON.stringify(r.lay[0][1]) === '["web-design","mobile-app"]' && r.bar === 'none' && !r.batch && !r.more,
        '选择多个：点卡片是勾选不跳转，移到新建文件夹后自动退出', r);
    }
    // 备份清单带上置顶和排序
    {
      const r = await c.ev('backupKeys()');
      ok(r.includes('tiku_pinned') && r.includes('tiku_order') && !r.includes('tiku_expanded_folders') && !r.includes('tiku_last_export'), '导出备份：带上置顶和排序（展开状态、上次导出时间不带）');
    }
    // 上次导出时间
    {
      const r = await c.ev(`(async()=>{${W8}localStorage.setItem("osquiz_history","[]");const o=URL.createObjectURL;URL.createObjectURL=()=>"blob:x";HTMLAnchorElement.prototype.click=function(){};
        const before=document.getElementById("lastExport").textContent;exportBackup();await w(20);const now=document.getElementById("lastExport").textContent;
        localStorage.setItem("tiku_last_export",String(Date.now()-3*86400000));render();const three=document.getElementById("lastExport").textContent;URL.createObjectURL=o;return {before,now,three};})()`);
      ok(r.before === '上次导出：从未' && r.now === '上次导出：今天' && r.three === '上次导出：3 天前', '底部显示上次导出备份是什么时候', r);
    }
    // 电脑上右键科目 = 「更多」面板；Esc 关掉
    await reset();
    {
      const r = await c.ev(`(async()=>{${W8}const row=document.querySelector('.item[data-key="os"]');const rc=row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:rc.left+20,clientY:rc.top+10}));await w(30);
        const t=document.querySelector("#sheet h2")&&document.querySelector("#sheet h2").textContent;document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));await w(30);return {t,closed:!document.getElementById("sheet")};})()`);
      ok(r.t === '操作系统' && r.closed, '电脑：右键科目打开「更多」面板，Esc 关闭', r);
    }

    /* ---------- 文件夹套文件夹（2026-11-10 用户要求：原地展开 + 缩进，最多 3 层） ---------- */
    // 每个文件夹在页面上正好出现一次；套几层（DOM 里数）
    const FTREE = `(()=>{const o={},s={};document.querySelectorAll("#list .folder-card").forEach(n=>{let d=0;for(let x=n;x;x=x.parentElement.closest(".folder-card"))d++;o[n.dataset.fid]=(o[n.dataset.fid]?"重复":"")+d+(n.parentElement.closest(".folder-card")?"<"+n.parentElement.closest(".folder-card").dataset.fid:"");});Object.keys(o).sort().forEach(k=>s[k]=o[k]);return s;})()`;
    // 显示：子文件夹在上级里面、排在科目前面；标题上的数连子文件夹里的科目一起算；子文件夹被置顶了也不拎出来
    await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"a",name:"甲"},{id:"b",name:"乙",parent:"a",pinned:true},{id:"c",name:"丙",parent:"b"}]));
      localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"a","web-design":"b","mobile-app":"c"}));localStorage.setItem("tiku_expanded_folders",'["a"]')`);
    {
      const r = await c.ev(`({tree:${FTREE},cnt:[...document.querySelectorAll(".folder-count")].map(n=>n.textContent),
        first:document.querySelector('.folder-card[data-fid="a"] > .folder-fold > .folder-body').firstElementChild.dataset.fid,
        pinSec:!!document.querySelector(".sec-label"),bOpen:!document.querySelector('.folder-card[data-fid="b"] > .folder-fold').hidden,aOpen:!document.querySelector('.folder-card[data-fid="a"] > .folder-fold').hidden})`);
      ok(JSON.stringify(r.tree) === '{"a":"1","b":"2<a","c":"3<b"}' && JSON.stringify(r.cnt) === '["(3)","(2)","(1)"]' && r.first === 'b' && !r.pinSec && r.aOpen && !r.bOpen,
        '套文件夹：子文件夹在上级里、排在科目前面；数量连子文件夹一起数；子文件夹的置顶不生效；各层展开状态分开记', r);
    }
    // 只点开里层：toggleFolder 只动自己那一层（里面还有子文件夹的 .folder-fold，别认错）
    {
      const r = await c.ev(`(async()=>{${W8}document.querySelector('.folder-card[data-fid="b"] > .folder-header').click();await w(450);
        return {b:!document.querySelector('.folder-card[data-fid="b"] > .folder-fold').hidden,c:!document.querySelector('.folder-card[data-fid="c"] > .folder-fold').hidden,a:!document.querySelector('.folder-card[data-fid="a"] > .folder-fold').hidden,saved:localStorage.getItem("tiku_expanded_folders")};})()`);
      ok(r.a && r.b && !r.c && JSON.parse(r.saved).sort().join() === 'a,b', '点开第 2 层：只有它自己展开，第 3 层照旧收着，状态记下来', r);
    }
    // 存储里的上级关系坏了（两台设备同时挪、旧备份、上级被删）：照样能显示，每个文件夹只出现一次、不超过 3 层，存储不被改写
    {
      const bad = [{id:"x",name:"X",parent:"y"},{id:"y",name:"Y",parent:"x"},{id:"z",name:"Z",parent:"z"},{id:"g",name:"孤",parent:"不存在"},
        {id:"d1",name:"D1"},{id:"d2",name:"D2",parent:"d1"},{id:"d3",name:"D3",parent:"d2"},{id:"d4",name:"D4",parent:"d3"},{id:"d5",name:"D5",parent:"d4"},{id:"n",name:"N",parent:123}];
      await reset(`localStorage.setItem("tiku_folders",${JSON.stringify(JSON.stringify(bad))});localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"d5"}));localStorage.setItem("tiku_expanded_folders",'["d1","d2","d3"]')`);
      const r = await c.ev(`({tree:${FTREE},os:document.querySelector('.item[data-key="os"]').parentElement.closest(".folder-card").dataset.fid,raw:localStorage.getItem("tiku_folders"),errs:0})`);
      ok(JSON.stringify(r.tree) === '{"d1":"1","d2":"2<d1","d3":"3<d2","d4":"3<d2","d5":"3<d2","g":"1","n":"1","x":"2<y","y":"1","z":"1"}' && r.os === 'd5' && r.raw === JSON.stringify(bad),
        '上级关系坏了：绕成圈的断开、自己套自己/上级不存在/不是字符串的放最外层、超过 3 层的挂到第 2 层下面；存储原样不动', r);
    }
    // 挪文件夹：自己和自己里面的、挪过去会超过 3 层的灰掉并写明原因；挪进去以后不再置顶、上级都展开；能移到最外层
    await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"a",name:"甲",pinned:true},{id:"b",name:"乙",parent:"a"},{id:"p",name:"丙"},{id:"q",name:"丁",parent:"p"},{id:"r",name:"戊",parent:"q"}]))`);
    {
      const r = await c.ev(`(async()=>{${W8}const opts=()=>[...document.querySelectorAll("#sheet .opt")].map(b=>(b.disabled?"×":"")+b.firstChild.firstChild.textContent+(b.querySelector(".nt")?"("+b.querySelector(".nt").textContent+")":""));
        folderMoveSheet("a");await w(30);const forA=opts(),title=document.querySelector("#sheet h2").textContent,indent=[...document.querySelectorAll("#sheet .opt")].map(b=>b.style.paddingLeft||"");
        document.querySelector('#sheet .opt[data-fid="b"]').click();await w(30);const stillA=loadFolders().find(f=>f.id==="a").parent===undefined&&!!document.getElementById("sheet");closeSheet();await w(400);
        folderMoveSheet("a");await w(30);document.querySelector('#sheet .opt[data-fid="p"]').click();await w(80);
        const fa=loadFolders().find(f=>f.id==="a"),afterP={parent:fa.parent,pinned:!!fa.pinned,open:JSON.parse(localStorage.getItem("tiku_expanded_folders")).includes("p")};
        folderMoveSheet("a");await w(30);const forA2=opts();document.getElementById("actFolderOut").click();await w(80);
        return {forA,title,indent,stillA,afterP,forA2,back:loadFolders().find(f=>f.id==="a").parent===undefined};})()`);
      ok(JSON.stringify(r.forA) === '["×甲(就是它自己)","×乙(在它里面)","丙","×丁(放进去会超过 3 层)","×戊(放进去会超过 3 层)"]' && r.title === '把文件夹「甲」移到' && r.indent.join() === ',38px,,38px,60px' && r.stillA,
        '挪文件夹面板：按树缩进；自己 / 自己里面的 / 会超过 3 层的灰掉、写原因、点了没反应', r);
      ok(r.afterP.parent === 'p' && !r.afterP.pinned && r.afterP.open && r.forA2[r.forA2.length - 1] === '移到最外层' && r.back,
        '挪进别的文件夹：不再置顶、目标展开；在里层的有「移到最外层」', r);
    }
    // 「更多」：第 3 层不能再建子文件夹（灰掉写原因）；在第 2 层建的子文件夹挂在它下面、上级都展开
    {
      const r = await c.ev(`(async()=>{${W8}openFolderSheet("r");await w(30);const deep=document.getElementById("actFolderNewSub");const d3={dis:deep.disabled,note:deep.querySelector(".nt")&&deep.querySelector(".nt").textContent,sub:document.querySelector("#sheet .sub").textContent};closeSheet();await w(400);
        openFolderSheet("q");await w(30);document.getElementById("actFolderNewSub").click();await w(400);const h2=document.querySelector("#sheet h2").textContent,inp=document.querySelector("#sheet input");
        inp.value="新的";inp.dispatchEvent(new Event("input",{bubbles:true}));document.querySelector("#sheet .b1").click();await w(80);
        const nf=loadFolders().find(f=>f.name==="新的");return {d3,h2,parent:nf&&nf.parent,shown:nf&&!!document.querySelector('.folder-card[data-fid="q"] .folder-card[data-fid="'+nf.id+'"]'),open:JSON.parse(localStorage.getItem("tiku_expanded_folders"))};})()`);
      ok(r.d3.dis && r.d3.note === '最多套 3 层，这里已经是第 3 层' && r.d3.sub === '在「丁」文件夹里' && r.h2 === '新建子文件夹' && r.parent === 'q' && r.shown && ['p', 'q'].every(x => r.open.includes(x)),
        '「更多」→ 新建子文件夹：建在它下面并展开；第 3 层这项灰掉写原因', r);
    }
    // 删除带子文件夹的文件夹：里面的科目和子文件夹挪到上一层（最外层的就挪到最外层），确认框说清楚
    await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"a",name:"甲"},{id:"b",name:"乙",parent:"a"},{id:"c",name:"丙",parent:"b"}]));localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"b","web-design":"c"}))`);
    {
      const r = await c.ev(`(async()=>{${W8}deleteFolder("b");await w(50);const msg=document.getElementById("confirmMsg").textContent;document.getElementById("confirmOkBtn").click();await w(80);
        const f1=loadFolders().map(f=>f.id+(f.parent?"<"+f.parent:"")).join(),m1=JSON.parse(localStorage.getItem("tiku_subject_folder"));
        deleteFolder("a");await w(50);const msg2=document.getElementById("confirmMsg").textContent;document.getElementById("confirmOkBtn").click();await w(80);
        return {msg,f1,m1,msg2,f2:loadFolders().map(f=>f.id+(f.parent?"<"+f.parent:"")).join(),m2:JSON.parse(localStorage.getItem("tiku_subject_folder"))};})()`);
      ok(r.msg === '确定要删除文件夹"乙"吗？\n里面的科目和子文件夹不会被删除，只会移到上一层「甲」里。' && r.f1 === 'a,c<a' && r.m1.os === 'a' && r.m1['web-design'] === 'c'
        && r.msg2 === '确定要删除文件夹"甲"吗？\n里面的科目和子文件夹不会被删除，只会移回未分类列表。' && r.f2 === 'c' && !r.m2.os && r.m2['web-design'] === 'c',
        '删除带子文件夹的文件夹：科目和子文件夹挪到上一层；确认框写明挪到哪', r);
    }
    // 科目「移到文件夹」：按树缩进列出所有层；挪进第 3 层，上面几层都展开
    {
      await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"a",name:"甲"},{id:"b",name:"乙",parent:"a"},{id:"c",name:"丙",parent:"b"},{id:"d",name:"丁"}]))`);
      const r = await c.ev(`(async()=>{${W8}moveSheet(["os"]);await w(30);const opts=[...document.querySelectorAll("#sheet .opt[data-fid]")].map(b=>b.firstChild.textContent+":"+(b.style.paddingLeft||"0"));
        document.querySelector('#sheet .opt[data-fid="c"]').click();await w(80);
        return {opts,map:JSON.parse(localStorage.getItem("tiku_subject_folder")).os,open:JSON.parse(localStorage.getItem("tiku_expanded_folders")).sort().join(),vis:document.querySelector('.item[data-key="os"]').offsetParent!==null};})()`);
      ok(r.opts.join() === '甲:0,乙:38px,丙:60px,丁:0' && r.map === 'c' && r.open === 'a,b,c' && r.vis, '科目「移到文件夹」：按树缩进列出所有层；挪进第 3 层后一路展开、看得见', r);
    }
    // 电脑上右键文件夹标题 = 文件夹的「更多」
    {
      const r = await c.ev(`(async()=>{${W8}const h=document.querySelector('.folder-card[data-fid="b"] > .folder-header');const rc=h.getBoundingClientRect();
        h.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:rc.left+20,clientY:rc.top+10}));await w(30);
        const t=document.querySelector("#sheet h2")&&document.querySelector("#sheet h2").textContent;closeSheet();await w(400);return t;})()`);
      ok(r === '📁 乙', '电脑：右键文件夹标题打开文件夹的「更多」', r);
    }
    // 同名自动文件夹合并时，放在固定 id 那个里面的子文件夹跟着挪到用户那个里（不然会突然跑到最外层）
    {
      const r = await c.ev(`(()=>{window.__noAutoPlace=false;localStorage.setItem("tiku_folders",JSON.stringify([{id:"auto-cet4v",name:AUTO_FOLDERS.cet4v},{id:"u1",name:AUTO_FOLDERS.cet4v},{id:"k",name:"子",parent:"auto-cet4v"}]));
        mergeAutoDup();window.__noAutoPlace=true;return loadFolders().map(f=>f.id+(f.parent?"<"+f.parent:"")).join();})()`);
      ok(r === 'u1,k<u1', '同名自动文件夹合并：里面的子文件夹跟着挪', r);
    }
    if (c.errors.length) ok(false, '首页逻辑：页面 JS 异常', c.errors);
  } finally { c.close(); }

  /* ---------- 手势 + 版面（真触摸，320 / 390 / 430） ---------- */
  for (const W of process.env.TIKU_QUICK ? [390] : [320, 390, 430]) {
    const t = await open(W, 800, 2);
    const T = (type, pts) => t.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const move = async (x0, y0, x1, y1, ms) => { const k = Math.max(4, Math.round(ms / 16));
      for (let i = 1; i <= k; i++) { await T('touchMove', [{ x: x0 + (x1 - x0) * i / k, y: y0 + (y1 - y0) * i / k }]); await sleep(16); } };
    const swipe = async (x0, y0, x1, y1, ms) => { await T('touchStart', [{ x: x0, y: y0 }]); await move(x0, y0, x1, y1, ms); await T('touchEnd', []); await sleep(450); };
    // 卡片上一个不落在按钮上的点：描述文字那一行
    const spot = sel => t.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});el.scrollIntoView({block:"center",behavior:"instant"});const d=(el.querySelector(".desc")||el).getBoundingClientRect(),r=el.getBoundingClientRect();return [d.left+Math.min(60,d.width/2),d.top+d.height/2,r.height];})()`);
    const reset = async (js) => { await t.goto(BASE); await t.ev('localStorage.clear();sessionStorage.clear();' + (js || '') + ';1'); await t.goto(BASE); };
    try {
      // 长名字也不横向溢出
      await reset(REAL + 'localStorage.setItem("tiku_custom_names",JSON.stringify({os:"一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十ABCDEFGHIJ"}));localStorage.setItem("tiku_pinned",\'["mobile-app"]\')');
      let m = await t.ev('({sw:document.documentElement.scrollWidth,over:[...document.querySelectorAll("#list .item")].filter(r=>r.scrollWidth>r.clientWidth+1).length})');
      ok(m.sw <= W && m.over === 0, `${W} 首页无横向溢出（含 40 字长名字）`, m);
      // 可点范围：右上角 ⋯ 44×44；卡片和文件夹上的小按钮 36×36
      m = await t.ev(`(()=>{const a=document.getElementById("topMoreBtn").getBoundingClientRect();return {top:[Math.round(a.width),Math.round(a.height)],btns:document.querySelectorAll("#list button").length};})()`);
      ok(m.top[0] >= 44 && m.top[1] >= 44 && m.btns === 0, `${W} 右上角 ⋯ 可点范围 44×44；列表里没有小图标按钮（操作都在左滑里）`, m);
      // 标题在 ⋯ 旁边仍然居中、不被它压住
      m = await t.ev(`(()=>{const h=document.querySelector("header h1").getBoundingClientRect(),rg=document.createRange();rg.selectNodeContents(document.querySelector("header p"));const p=rg.getBoundingClientRect(),b=document.getElementById("topMoreBtn").getBoundingClientRect(),W=document.documentElement.clientWidth;return {mid:Math.round(h.left+h.width/2-W/2),hit:p.right>b.left+6&&p.bottom>b.top&&p.top<b.bottom};})()`);
      ok(Math.abs(m.mid) <= 1 && !m.hit, `${W} 头部标题居中、副标题不压到 ⋯`, m);
      // 左滑一张卡：露出「更多」「置顶」；点「置顶」生效
      let [x, y] = await spot('.item[data-key="os"]');
      await swipe(W * 0.8, y, W * 0.25, y + 3, 220);
      m = await t.ev('[...document.querySelectorAll(".lsw-acts.is-open .lsw-btn")].map(b=>b.textContent)');
      ok(JSON.stringify(m) === '["更多","置顶"]', `${W} 左滑科目露出「更多」「置顶」`, m);
      const pinXY = await t.ev('(()=>{const r=[...document.querySelectorAll(".lsw-acts.is-open .lsw-btn")][1].getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()');
      await T('touchStart', [{ x: pinXY[0], y: pinXY[1] }]); await T('touchEnd', []); await sleep(600);
      ok(JSON.stringify(await t.ev('loadPinned()')) === '["mobile-app","os"]', `${W} 点左滑的「置顶」生效`, await t.ev('loadPinned()'));
      // 左滑开着时点紧挨着的下一张：只收回，不跳转（不能 scrollIntoView：页面一滚左滑就收回了）
      [x, y] = await spot('.item[data-key="web-design"]');
      await swipe(W * 0.8, y, W * 0.25, y + 3, 220);
      const href0 = await t.ev('location.href');
      ok(await t.ev('swipe.isOpen()'), `${W} （前提）左滑开着`);
      [x, y] = await t.ev(`(()=>{const r=document.querySelector('.item[data-key="english-listening"] .desc').getBoundingClientRect();return [r.left+40,r.top+r.height/2];})()`);
      await T('touchStart', [{ x, y }]); await T('touchEnd', []); await sleep(500);
      ok(await t.ev('location.href') === href0 && !(await t.ev('swipe.isOpen()')), `${W} 左滑开着时点别的科目：只收回，不跳进去`);
      // 文件夹标题行左滑：露出「置顶」「删除」；点「删除」弹确认框（取消不删）；点「置顶」生效
      {
        await reset(REAL);
        await t.ev('document.querySelector(".folder-header").click()'); await sleep(450);   // 先收起（用户截图里是收起状态）
        const fy = await t.ev(`(()=>{const r=document.querySelector('.folder-header .folder-name').getBoundingClientRect();return r.top+r.height/2;})()`);
        await swipe(W * 0.8, fy, W * 0.2, fy + 3, 220);
        const labels = await t.ev('[...document.querySelectorAll(".lsw-acts.is-open .lsw-btn")].map(b=>b.textContent)');
        const del = await t.ev('(()=>{const r=[...document.querySelectorAll(".lsw-acts.is-open .lsw-btn")][2].getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()');
        await T('touchStart', [{ x: del[0], y: del[1] }]); await T('touchEnd', []); await sleep(500);
        const asked = await t.ev('document.getElementById("confirmBackdrop").classList.contains("show")');
        await t.ev('document.getElementById("confirmCancelBtn").click()'); await sleep(400);
        const kept = await t.ev('document.querySelectorAll(".folder-card").length');
        await swipe(W * 0.8, fy, W * 0.2, fy + 3, 220);
        const pin = await t.ev('(()=>{const r=[...document.querySelectorAll(".lsw-acts.is-open .lsw-btn")][1].getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()');
        await T('touchStart', [{ x: pin[0], y: pin[1] }]); await T('touchEnd', []); await sleep(600);
        const pinned = await t.ev('!!loadFolders()[0].pinned&&document.getElementById("list").firstElementChild.textContent==="📌 置顶"');
        // 「更多」→「重命名」：打开改名面板，输入框当场聚焦（2026-11-10 起重命名收进「更多」，给「移到文件夹」腾地方）
        const fy2 = await t.ev(`(()=>{const r=document.querySelector('.folder-header .folder-name').getBoundingClientRect();return r.top+r.height/2;})()`);
        await swipe(W * 0.8, fy2, W * 0.15, fy2 + 3, 220);
        const rn = await t.ev('(()=>{const r=[...document.querySelectorAll(".lsw-acts.is-open .lsw-btn")][0].getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()');
        await T('touchStart', [{ x: rn[0], y: rn[1] }]); await T('touchEnd', []); await sleep(500);
        const more = await t.ev('[...document.querySelectorAll("#sheet .opt")].map(b=>b.firstChild.textContent)');
        const rr = await t.ev('(()=>{const r=document.getElementById("actFolderRename").getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()');
        await T('touchStart', [{ x: rr[0], y: rr[1] }]); await T('touchEnd', []); await sleep(500);
        const renamer = await t.ev('!!document.querySelector("#sheet input")&&document.activeElement===document.querySelector("#sheet input")&&document.querySelector("#sheet h2").textContent==="重命名文件夹"');
        await t.ev('closeSheet()');
        ok(JSON.stringify(labels) === '["更多","置顶","删除"]' && JSON.stringify(more) === '["重命名","移到文件夹…","新建子文件夹…"]' && asked && kept === 1 && pinned && renamer,
          `${W} 文件夹标题左滑：更多 / 置顶 / 删除（删除先确认；更多＝重命名 / 移到文件夹 / 新建子文件夹，重命名当场聚焦）`, { labels, more, asked, kept, pinned, renamer });
      }
      // 套文件夹（2026-11-10）：3 层、名字很长，窄屏上不横向溢出；第 3 层的科目卡片还有像样的宽度；
      // 第 3 层标题行左滑只有「更多」「删除」（子文件夹不能置顶），按钮完整落在卡片里面
      {
        const LONG = '一二三四五六七八九十一二三四五六七八九十ABCDEFG';
        await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"a",name:"甲${LONG}"},{id:"b",name:"乙${LONG}",parent:"a"},{id:"c",name:"丙${LONG}",parent:"b"}]));
          localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"c","web-design":"b"}));localStorage.setItem("tiku_expanded_folders",'["a","b","c"]');
          localStorage.setItem("tiku_custom_names",JSON.stringify({os:"${LONG}${LONG}"}))`);
        const m3 = await t.ev(`(()=>{const L=[...document.querySelectorAll("#list .folder-card,#list .item")];return {sw:document.documentElement.scrollWidth,
          over:L.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.dataset.k),cardW:Math.round(document.querySelector('.item[data-key="os"]').getBoundingClientRect().width),
          nest:document.querySelector('.folder-card[data-fid="a"] .folder-card[data-fid="b"] .folder-card[data-fid="c"] .item[data-key="os"]')!==null};})()`);
        ok(m3.sw <= W && !m3.over.length && m3.nest && m3.cardW >= W * 0.7, `${W} 套 3 层 + 长名字：不横向溢出，第 3 层的科目卡片宽 ${m3.cardW}px`, m3);
        const cy = await t.ev(`(()=>{const el=document.querySelector('.folder-card[data-fid="c"] > .folder-header');el.scrollIntoView({block:"center",behavior:"instant"});const r=el.querySelector(".folder-name").getBoundingClientRect();return r.top+r.height/2;})()`);
        await swipe(W * 0.8, cy, W * 0.2, cy + 3, 220);
        const sa = await t.ev(`(()=>{const a=document.querySelector(".lsw-acts.is-open"),h=document.querySelector('.folder-card[data-fid="c"]').getBoundingClientRect();if(!a)return null;const r=a.getBoundingClientRect();
          return {labels:[...a.querySelectorAll(".lsw-btn")].map(b=>b.textContent),inside:r.left>=h.left-1&&r.right<=h.right+1};})()`);
        ok(sa && JSON.stringify(sa.labels) === '["更多","删除"]' && sa.inside, `${W} 第 3 层文件夹左滑：更多 / 删除，按钮在卡片里面`, sa);
        await t.ev('swipe.close(false)');
        // 长按子文件夹标题拖动：跟同一层的兄弟换位（存进 tiku_folders 的数组顺序），上级不动
        await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"a",name:"甲"},{id:"b",name:"乙",parent:"a"},{id:"c",name:"丙",parent:"a"}]));localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"b","web-design":"c"}));localStorage.setItem("tiku_expanded_folders",'["a"]')`);
        const bh = await t.ev(`document.querySelector('.folder-card[data-fid="c"]').getBoundingClientRect().height`);
        const [bx, by] = await t.ev(`(()=>{const el=document.querySelector('.folder-card[data-fid="b"] > .folder-header');el.scrollIntoView({block:"center",behavior:"instant"});const r=el.querySelector(".folder-name").getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`);
        await T('touchStart', [{ x: bx, y: by }]); await sleep(600);
        const lifted2 = await t.ev('drag.active()');
        await move(bx, by, bx, by + bh * 1.3, 300); await sleep(60);
        await T('touchEnd', []); await sleep(900);
        const sub = await t.ev(`({order:loadFolders().map(f=>f.id).join(""),dom:[...document.querySelectorAll('.folder-card[data-fid="a"] > .folder-fold > .folder-body > .folder-card')].map(n=>n.dataset.fid).join(""),parents:loadFolders().map(f=>f.parent||"-").join("")})`);
        ok(lifted2 && sub.order === 'acb' && sub.dom === 'cb' && sub.parents === '-aa', `${W} 长按子文件夹拖动：跟同层兄弟换位，还在原来的上级里`, { lifted2, sub });
      }
      // 长按拖动：文件夹里第一张往下拖过一张 → 换位，松手不跳转
      await reset(REAL);
      let h = (await spot('.item[data-key="os"]'))[2];
      [x, y] = await spot('.item[data-key="web-design"]');
      await T('touchStart', [{ x, y }]); await sleep(600);
      const lifted = await t.ev('drag.active()');
      await move(x, y, x, y + h * 1.3, 300); await sleep(60);
      await T('touchEnd', []); await sleep(900);
      m = await t.ev(`({lay:${LAYOUT},url:location.pathname})`);
      ok(lifted && m.lay[0][1][0] === 'os' && m.lay[0][1][1] === 'web-design' && !/web-design/.test(m.url), `${W} 长按 0.45 秒拿起，往下拖一张松手 → 换位且不跳进科目`, { lifted, m });
      ok(JSON.stringify(await t.ev('JSON.parse(localStorage.getItem("tiku_order")).slice(0,2)')) === '["os","web-design"]', `${W} 拖动后的顺序存下来了`);
      // 按住时手指一动（在滚页面）就不算长按
      [x, y] = await spot('.item[data-key="mobile-app"]');
      await T('touchStart', [{ x, y }]); await move(x, y, x, y - 40, 120); await sleep(600);
      ok(!(await t.ev('drag.active()')), `${W} 按下就滑动：是在滚页面，不会拿起`);
      await T('touchEnd', []); await sleep(300);
      // 在页面顶部长按置顶的卡往下拖：换位，且不能把下拉刷新拉出来
      await reset(`localStorage.setItem("tiku_pinned",'["os","web-design"]')`);
      await t.ev('window.scrollTo(0,0);window.__alive=1');
      [x, y] = await t.ev(`(()=>{const r=document.querySelector('.item[data-key="os"] .desc').getBoundingClientRect();return [r.left+40,r.top+r.height/2];})()`);
      h = await t.ev(`document.querySelector('.item[data-key="web-design"]').getBoundingClientRect().height`);
      await T('touchStart', [{ x, y }]); await sleep(600);
      await move(x, y, x, y + h * 1.3, 300);
      const ptr = await t.ev('document.getElementById("ptrIndicator").style.opacity||"0"');
      await T('touchEnd', []); await sleep(900);
      ok(+ptr === 0 && await t.ev('window.__alive===1') && JSON.stringify(await t.ev('loadPinned()')) === '["web-design","os"]', `${W} 置顶的卡长按往下拖：换位，且不触发下拉刷新`, { ptr, pinned: await t.ev('loadPinned()') });
      // 长按文件夹标题：整个文件夹换位，松手不当成点击（不展开）
      await reset(`localStorage.setItem("tiku_folders",JSON.stringify([{id:"a",name:"甲"},{id:"b",name:"乙"}]));localStorage.setItem("tiku_subject_folder",JSON.stringify({os:"a","web-design":"b"}))`);
      h = await t.ev(`document.querySelector('.folder-card[data-fid="b"]').getBoundingClientRect().height`);
      [x, y] = await t.ev(`(()=>{const r=document.querySelector('.folder-card[data-fid="a"] .folder-name').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`);
      await T('touchStart', [{ x, y }]); await sleep(600);
      await move(x, y, x, y + h * 1.3, 300); await sleep(60);
      await T('touchEnd', []); await sleep(900);
      m = { order: await t.ev('loadFolders().map(f=>f.id).join("")'), open: await t.ev(`document.querySelector('.folder-card[data-fid="a"]').classList.contains("open")`) };
      ok(m.order === 'ba' && !m.open, `${W} 长按文件夹标题拖动：整个文件夹换位，松手不展开`, m);
      // 点卡片 = 进入科目
      await reset();
      [x, y] = await spot('.item[data-key="mobile-app"]');
      await T('touchStart', [{ x, y }]); await T('touchEnd', []); await sleep(1200);
      ok(/\/mobile-app\/$/.test(await t.ev('location.pathname')), `${W} 点科目进入科目页`);
      // 面板开着时在面板上 / 遮罩上上下滑：后面的主页不许跟着滚（2026-10-16 用户 iPhone 报的穿透）
      {
        await reset(REAL);
        await t.ev('window.scrollTo(0,300)'); await sleep(200);
        const y0 = await t.ev('scrollY');
        await t.ev('openSubjectSheet("os")'); await sleep(450);
        const g = await t.ev('(()=>{const r=document.getElementById("sheet").getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2,r.top];})()');
        await swipe(g[0], g[1], g[0], g[1] - 200, 260);          // 在面板上往上推
        await swipe(W / 2, g[2] - 120, W / 2, g[2] - 320, 260);   // 在遮罩上往上推
        await swipe(W / 2, 80, W / 2, 260, 260);                   // 在遮罩上往下拉
        const y1 = await t.ev('scrollY'), still = await t.ev('!!document.getElementById("sheet")');
        await t.ev('closeSheet()');
        ok(y0 > 0 && y1 === y0 && still, `${W} 面板开着时上下滑：背景主页不跟着滚`, { y0, y1, still });
      }
      // 键盘弹出：面板底边抬到键盘上方（headless 没有真键盘，用假的 visualViewport 模拟键盘占掉 300px）
      {
        const r = await t.ev(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const H=innerHeight;
          const fake=Object.assign(new EventTarget(),{height:H-300,offsetTop:0,width:innerWidth});
          Object.defineProperty(window,"visualViewport",{configurable:true,get:()=>fake});
          openSubjectSheet("os");await w(30);document.getElementById("actRename").click();await w(450);
          const inp=document.querySelector("#sheet input").getBoundingClientRect(),sh=document.getElementById("sheet").getBoundingClientRect();
          const out={H,inputBottom:Math.round(inp.bottom),sheetBottom:Math.round(sh.bottom),visible:H-300};
          document.activeElement.blur();await w(120);out.afterBlur=Math.round(document.getElementById("sheet").getBoundingClientRect().bottom);
          closeSheet();delete window.visualViewport;return out;})()`);
        ok(r.sheetBottom <= r.visible + 1 && r.inputBottom <= r.visible && r.afterBlur >= r.H - 1, `${W} 键盘弹出时面板抬到键盘上面、输入框露出来；收起键盘面板落回底部`, r);
      }
      // 底部面板往下拉关闭
      await reset();
      await t.ev('openSubjectSheet("os")'); await sleep(400);
      const sh = await t.ev('(()=>{const r=document.getElementById("sheet").getBoundingClientRect();return [r.left+r.width/2,r.top+30];})()');
      await swipe(sh[0], sh[1], sh[0], sh[1] + 260, 260); await sleep(300);
      ok(!(await t.ev('!!document.getElementById("sheet")')), `${W} 底部面板往下拉关闭`);
      // 顶部下拉照样能刷新（没有浮层时，从卡片上起手也行）
      await t.ev('window.scrollTo(0,0);window.__alive=1;sessionStorage.clear()');
      [x, y] = await t.ev(`(()=>{const r=document.querySelector('#list .item .desc').getBoundingClientRect();return [r.left+40,r.top+r.height/2];})()`);
      await swipe(x, y, x, y + 400, 350); await sleep(900);
      ok(await t.ev('typeof window.__alive==="undefined"'), `${W} 首页从卡片上起手下拉 → 刷新`);
      // ⋯ 菜单在屏幕内；开着时下拉不刷新
      await t.ev('document.getElementById("topMoreBtn").click();window.__alive=1'); await sleep(300);
      m = await t.ev('(()=>{const r=document.querySelector(".menu").getBoundingClientRect();return {l:r.left,r:r.right,W:document.documentElement.clientWidth};})()');
      ok(m.l >= 0 && m.r <= m.W, `${W} ⋯ 菜单整个在屏幕里`, m);
      await swipe(W / 2, 30, W / 2, 400, 350); await sleep(600);
      ok(await t.ev('window.__alive===1'), `${W} 菜单开着时下拉不刷新`);
      // 顶部小栏（2026-10-17 用户：往下翻以后 ⋯ 被滚走了）：横幅滚出屏幕后 ⋯ 挪进小栏，点得到；回到顶上挪回去、横幅版面不变
      await reset(REAL + 'localStorage.setItem("tiku_folders",JSON.stringify([{id:"f1",name:"第二学期"}].concat(Array.from({length:10},(_,i)=>({id:"x"+i,name:"文件夹"+i})))));');
      const HEAD = '(()=>JSON.stringify([...document.querySelectorAll(".app > header, .app > header *")].map(e=>{const r=e.getBoundingClientRect();return [e.id||e.tagName,Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)];})))()';
      const NAV = '(()=>{const b=document.getElementById("topMoreBtn"),r=b.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {on:document.getElementById("cbar").classList.contains("on"),inBar:document.getElementById("cbar").contains(b),top:Math.round(r.top),hit:!!h&&(h===b||b.contains(h)),long:document.documentElement.scrollHeight-innerHeight};})()';
      const head0 = await t.ev(HEAD);
      let n = await t.ev(NAV);
      ok(!n.on && !n.inBar && n.hit && n.long > 300, `${W} 小栏：在顶上不出现，⋯ 在横幅里`, n);
      await t.ev('window.scrollTo(0,document.documentElement.scrollHeight)'); await sleep(400);
      n = await t.ev(NAV);
      ok(n.on && n.inBar && n.hit && n.top >= 0 && n.top < 60, `${W} 小栏：滚到最底下，⋯ 在顶上小栏里、点得到`, n);
      m = await t.ev('(()=>{const b=document.getElementById("cbar"),r=b.getBoundingClientRect(),s=getComputedStyle(b);return {l:r.left,w:r.width,rad:s.borderBottomLeftRadius};})()');
      ok(m.l === 0 && m.w === W && m.rad === '0px', `${W} 小栏：手机上照旧通栏直角（2026-10-18 只改电脑宽屏）`, m);
      const p = await t.ev('(()=>{const r=document.getElementById("topMoreBtn").getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()');
      await T('touchStart', [{ x: p[0], y: p[1] }]); await T('touchEnd', []); await sleep(400);
      m = await t.ev('(()=>{const e=document.querySelector(".menu");if(!e)return null;const r=e.getBoundingClientRect(),b=document.getElementById("topMoreBtn").getBoundingClientRect();return {top:Math.round(r.top),gap:Math.round(r.top-b.bottom),l:r.left,r:r.right,W:document.documentElement.clientWidth,bottom:r.bottom,H:innerHeight};})()');
      ok(m && m.gap >= 0 && m.gap <= 12 && m.l >= 0 && m.r <= m.W && m.bottom <= m.H, `${W} 小栏：手指点 ⋯ → 菜单挂在按钮下面、整个在屏幕里`, m);
      await t.ev('document.querySelector(".menu-mask").click()'); await sleep(200);
      await t.ev('window.scrollTo(0,0)'); await sleep(400);
      n = await t.ev(NAV);
      ok(!n.on && !n.inBar && await t.ev(HEAD) === head0, `${W} 小栏：滚回顶上，⋯ 回到横幅，横幅版面跟一开始逐像素一样`, n);
      if (t.errors.length) ok(false, `${W} 首页手势：页面 JS 异常`, t.errors);
    } finally { t.close(); }
  }
  // 电脑宽屏：小栏跟横幅同宽同位置（2026-10-18 用户报：以前通栏，一条蓝带横贯整个窗口、跟中间的内容列对不上）
  for (const W of [1280, 1707]) {
    const t = await open(W, 600, 1);
    try {
      await t.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await t.goto(BASE); await t.ev('localStorage.clear();localStorage.setItem("tiku_folders",JSON.stringify(Array.from({length:12},(_,i)=>({id:"x"+i,name:"文件夹"+i}))))'); await t.goto(BASE);
      const head = await t.ev('(()=>{const r=document.querySelector(".app > header").getBoundingClientRect();return [Math.round(r.left),Math.round(r.width)];})()');
      await t.ev('window.scrollTo(0,document.documentElement.scrollHeight)'); await sleep(400);
      const m = await t.ev('(()=>{const b=document.getElementById("cbar"),r=b.getBoundingClientRect(),m=document.getElementById("topMoreBtn").getBoundingClientRect();return {on:b.classList.contains("on"),l:Math.round(r.left),w:Math.round(r.width),btnIn:m.left>=r.left&&m.right<=r.right};})()');
      ok(m.on && m.l === head[0] && m.w === head[1] && m.btnIn, `${W} 电脑：小栏跟横幅同宽、⋯ 在小栏里`, { m, head });
      // 电脑上（有鼠标）点「下一题」照旧自动聚焦第一空，直接打字（手机上不聚焦，见 run.cjs）
      await t.goto(BASE + 'os/'); await t.ev('localStorage.clear()'); await t.goto(BASE + 'os/');
      await t.ev('document.getElementById("startBtn").click()'); await sleep(150);
      await t.ev('document.getElementById("nextBtn").click()'); await sleep(200);
      const f = await t.ev('({idx:__quiz.session.idx,focus:document.activeElement===document.querySelector("#qText .blank-input")})');
      ok(f.idx === 1 && f.focus, `${W} 电脑：点「下一题」自动聚焦第一空`, f);
    } finally { t.close(); }
  }
}

module.exports = { runHome };

if (require.main === module) {
  const http = require('http'), fs = require('fs');
  const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..');
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };
  let pass = 0, fail = 0;
  const ok = (cond, name, detail) => { cond ? pass++ : fail++; if (!cond) console.log('  ✗ ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); };
  const srv = http.createServer((q, s) => {
    let f = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname));
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    fs.readFile(f, (e, d) => { if (e) { s.writeHead(404); return s.end('404'); } s.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); s.end(d); });
  });
  srv.listen(0, '127.0.0.1', async () => {
    try { await runHome('http://127.0.0.1:' + srv.address().port + '/', ok); }
    catch (e) { console.error('FAIL', e); fail++; }
    srv.close();
    console.log(fail ? `FAIL  通过 ${pass}，失败 ${fail}` : `PASS  ${pass} 条全部通过`);
    process.exit(fail ? 1 : 0);
  });
}
