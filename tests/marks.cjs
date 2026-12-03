// 四级词汇的三样东西（2026-10-23 用户要的）：DAY 快捷入口、首页自动放进「四级词汇」文件夹、「会 / 不会」标记。
//   tests/run.cjs 会调它；单独跑不了（要 run.cjs 起的静态服务器）
const { open, sleep } = require('./cdp.cjs');

async function runMarks(BASE, ok) {
  /* ---------- 首页：快捷入口、自动放文件夹 ---------- */
  const c = await open(390, 844, 1, { autoPlace: true });
  try {
    await c.goto(BASE); await c.ev('localStorage.clear();sessionStorage.clear()'); await c.goto(BASE);
    const IN = fid => `[...document.querySelectorAll('.folder-card[data-fid="${fid}"] .item[data-key]')].map(x=>x.dataset.key)`;
    let r = await c.ev(`({
      folders: JSON.parse(localStorage.tiku_folders||"[]"),
      v: ${IN('auto-cet4v')}, ch: ${IN('auto-cet4c')}, sp: ${IN('auto-cet4s')}, lj: ${IN('auto-lijing')}, ld: ${IN('auto-lijingdaily')},
      loose: [...document.querySelectorAll('#list > .item[data-key]')].map(x=>x.dataset.key),
      open: [...document.querySelectorAll('.folder-card[data-fid^="auto-cet4"]')].some(f=>f.classList.contains('open')),
      d3: document.querySelector('[data-key="cet4-vocab-day3"]').getAttribute('href'), c3: document.querySelector('[data-key="cet4-choose-day3"]').getAttribute('href') })`);
    const days = p => Array.from({ length: 15 }, (_, i) => p + '-day' + (i + 1));
    ok(JSON.stringify(r.folders) === '[{"id":"auto-cet4v","name":"四级 · 选意思"},{"id":"auto-cet4c","name":"四级 · 选单词"},{"id":"auto-cet4s","name":"四级 · 写单词"},{"id":"auto-lijing","name":"李婧老师单词"},{"id":"auto-lijingdaily","name":"李婧老师每日单词背诵"}]'
      && JSON.stringify(r.v) === JSON.stringify(['cet4-vocab'].concat(days('cet4-vocab'))) && JSON.stringify(r.ch) === JSON.stringify(['cet4-choose'].concat(days('cet4-choose')))
      && JSON.stringify(r.sp) === '["cet4-spell"]' && !r.loose.some(k => /^(cet4|lijing)/.test(k)) && !r.open
      && JSON.stringify(r.lj) === '["lijing-vocab","lijing-choose","lijing-spell"]'
      && JSON.stringify(r.ld.slice(0, 4)) === '["lijing-daily-vocab","lijing-daily-choose","lijing-daily-spell","lijing-daily-2026-11-08"]',
      '首页：四级拆成三个文件夹（选意思 / 选单词各带 15 个 DAY 入口，写单词只有总入口），默认收着；李婧老师单词三科进同名文件夹（2026-11-08）', r);
    ok(r.d3 === './cet4-vocab/?cat=DAY%203' && r.c3 === './cet4-choose/?cat=DAY%203', 'DAY 3 入口各自指向自己的科目、带 ?cat=DAY 3', r);
    // 挪出来以后，刷新不会被放回去；删了文件夹也不会重建
    r = await c.ev(`(async()=>{const m=JSON.parse(localStorage.tiku_subject_folder);delete m["cet4-spell"];localStorage.tiku_subject_folder=JSON.stringify(m);location.reload();})()`).catch(() => null);
    await sleep(600);
    r = await c.ev(`[...document.querySelectorAll('#list > .item[data-key]')].map(x=>x.dataset.key)`);
    ok(r.includes('cet4-spell'), '首页：从文件夹挪出来的科目，刷新后不会被自动放回去', r);
    await c.ev(`localStorage.tiku_folders="[]";localStorage.tiku_subject_folder="{}";location.reload()`).catch(() => null); await sleep(600);
    r = await c.ev(`localStorage.tiku_folders`);
    ok(r === '[]', '首页：删掉自动建的文件夹后不会再自动建回来', r);
    // 删了文件夹之后又来了新科目（比如 10-24 加的选单词）：也不能把文件夹建回来
    await c.ev(`(()=>{const p=JSON.parse(localStorage.tiku_auto_placed);localStorage.tiku_auto_placed=JSON.stringify(p.filter(k=>k!=="cet4-choose"&&!/^folder:/.test(k)));location.reload();})()`).catch(() => null); await sleep(600);
    r = await c.ev(`({f:localStorage.tiku_folders,loose:[...document.querySelectorAll('#list > .item[data-key]')].map(x=>x.dataset.key).includes('cet4-choose')})`);
    ok(r.f === '[]' && r.loose, '首页：文件夹被删过，新加的四级科目放在外面，不重建文件夹（连 10-23 那版没写记号的旧数据也算）', r);
    // 用户已经自己把四级放进别的文件夹：不动
    await c.ev(`localStorage.clear();localStorage.tiku_folders=JSON.stringify([{id:"mine",name:"英语"}]);localStorage.tiku_subject_folder=JSON.stringify({"cet4-vocab":"mine"});location.reload()`).catch(() => null); await sleep(600);
    r = await c.ev(`JSON.parse(localStorage.tiku_subject_folder)`);
    ok(r['cet4-vocab'] === 'mine' && r['cet4-spell'] === 'auto-cet4s' && r['cet4-vocab-day1'] === 'auto-cet4v', '首页：用户已经放好的科目不挪，没放过的才自动放', r);
    // 老设备（10-23/24 那版）：一个「四级词汇」文件夹装着选意思 + 15 天 + 选单词 + 写单词，置顶、排在第二 → 拆成三个，插在原位置、置顶跟着走
    const OLDKEYS = ['cet4-vocab'].concat(Array.from({ length: 15 }, (_, i) => 'cet4-vocab-day' + (i + 1)), ['cet4-choose', 'cet4-spell']);
    await c.ev(`(()=>{localStorage.clear();const m={};${JSON.stringify(OLDKEYS)}.forEach(k=>m[k]="auto-cet4");m.os="a";
      localStorage.tiku_folders=JSON.stringify([{id:"a",name:"甲"},{id:"auto-cet4",name:"四级词汇",pinned:true},{id:"b",name:"乙"}]);
      localStorage.tiku_subject_folder=JSON.stringify(m);localStorage.tiku_auto_placed=JSON.stringify(${JSON.stringify(OLDKEYS)}.concat(["folder:cet4"]));location.reload();})()`).catch(() => null); await sleep(700);
    r = await c.ev(`({f:JSON.parse(localStorage.tiku_folders),m:JSON.parse(localStorage.tiku_subject_folder)})`);
    ok(JSON.stringify(r.f.map(x => x.id + (x.pinned ? '*' : ''))) === '["a","auto-cet4v*","auto-cet4c*","auto-cet4s*","b","auto-lijing","auto-lijingdaily"]'
      && r.m['cet4-vocab-day7'] === 'auto-cet4v' && r.m['cet4-choose'] === 'auto-cet4c' && r.m['cet4-choose-day7'] === 'auto-cet4c' && r.m['cet4-spell'] === 'auto-cet4s' && r.m.os === 'a',
      '老设备的「四级词汇」文件夹：拆成三个、插在原位置、置顶跟着走，新的 15 个选单词入口也进去', r);
    // 老设备删过「四级词汇」：拆的时候什么都不建，新加的选单词 DAY 入口放外面
    await c.ev(`(()=>{localStorage.clear();localStorage.tiku_folders="[]";localStorage.tiku_subject_folder="{}";localStorage.tiku_auto_placed=JSON.stringify(${JSON.stringify(OLDKEYS)}.concat(["folder:cet4"]));location.reload();})()`).catch(() => null); await sleep(700);
    r = await c.ev(`({f:localStorage.tiku_folders,loose:[...document.querySelectorAll('#list > .item[data-key]')].map(x=>x.dataset.key).filter(k=>/cet4-choose-day/.test(k)).length})`);
    // 李婧老师单词是另一个文件夹、没被删过，照常建（2026-11-08）
    ok(r.f === '[{"id":"auto-lijing","name":"李婧老师单词"},{"id":"auto-lijingdaily","name":"李婧老师每日单词背诵"}]' && r.loose === 15, '老设备删过「四级词汇」：不建新的四级文件夹，新加的 15 个选单词入口放外面', r);
    // DAY 入口的总题数和题库里这个 DAY 的题数一致
    const perCat = {};
    for (const s of ['cet4-vocab', 'cet4-choose', 'lijing-daily-vocab', 'lijing-daily-choose', 'lijing-daily-spell']) { await c.goto(BASE + s + '/'); perCat[s] = await c.ev(`(()=>{const o={};QUESTIONS.forEach(q=>o[q.cat]=(o[q.cat]||0)+1);return o;})()`); }
    await c.goto(BASE);
    const sc = await c.ev(`SHORTCUTS.map(s=>[s.parent,s.cat,s.total])`);
    const cet = sc.filter(x => /^cet4/.test(x[0])), daily = sc.filter(x => x[0] === 'lijing-daily-vocab');
    ok(cet.length === 30 && cet.every(([p, k, n]) => perCat[p][k] === n), '首页：每个 DAY 入口写的题数和题库一致（选意思、选单词各 15 个）', { sc, perCat });
    // 每日单词：每天一张卡片，题数和三科题库里这一天的题数都一致；三科总数也一致（日期列表由 build_daily.py 写，防止它写错或漏跑）
    const tot = await c.ev(`["lijing-daily-vocab","lijing-daily-choose","lijing-daily-spell"].map(k=>SUBJECTS.find(s=>s.key===k).total)`);
    const qn = s => Object.values(perCat[s]).reduce((a, b) => a + b, 0);
    ok(daily.length >= 1 && daily.length === Object.keys(perCat['lijing-daily-vocab']).length
      && daily.every(([p, k, n]) => ['lijing-daily-vocab', 'lijing-daily-choose', 'lijing-daily-spell'].every(s => perCat[s][k] === n))
      && tot[0] === qn('lijing-daily-vocab') && tot[1] === qn('lijing-daily-choose') && tot[2] === qn('lijing-daily-spell'),
      '首页：每日单词每天一张入口，题数和三科题库一致', { daily, tot, perCat });
    // 用户自己先建好了同名文件夹（id 随机）：放进用户那个，不另建一个同名的（2026-11-08 用户先建了「李婧老师每日单词背诵」）
    await c.ev(`(()=>{localStorage.clear();localStorage.tiku_folders=JSON.stringify([{id:"u1",name:"李婧老师每日单词背诵"}]);location.reload();})()`).catch(() => null); await sleep(700);
    r = await c.ev(`({f:JSON.parse(localStorage.tiku_folders).map(x=>x.id),m:JSON.parse(localStorage.tiku_subject_folder)})`);
    ok(r.f.filter(x => /lijingdaily|u1/.test(x)).join() === 'u1' && r.m['lijing-daily-vocab'] === 'u1' && r.m['lijing-daily-spell'] === 'u1' && r.m['lijing-daily-2026-11-08'] === 'u1',
      '首页：用户自己建了同名文件夹，每日单词放进用户那个、不另建', r);
    // 这台设备先自动建了固定 id 的，之后同步来了用户建的同名文件夹：合并进用户那个、删掉固定 id 的
    await c.ev(`(()=>{const m=JSON.parse(localStorage.tiku_subject_folder);Object.keys(m).forEach(k=>{if(m[k]==="u1")m[k]="auto-lijingdaily";});
      localStorage.tiku_subject_folder=JSON.stringify(m);localStorage.tiku_folders=JSON.stringify(JSON.parse(localStorage.tiku_folders).concat([{id:"auto-lijingdaily",name:"李婧老师每日单词背诵"}]));location.reload();})()`).catch(() => null); await sleep(700);
    r = await c.ev(`({f:JSON.parse(localStorage.tiku_folders).map(x=>x.id),m:JSON.parse(localStorage.tiku_subject_folder),n:document.querySelectorAll('.folder-card[data-fid="u1"] .item[data-key]').length,want:3+LIJING_DAILY_DAYS.length})`);
    ok(r.f.indexOf('auto-lijingdaily') < 0 && r.f.indexOf('u1') >= 0 && r.m['lijing-daily-vocab'] === 'u1' && r.m['lijing-daily-2026-11-08'] === 'u1' && r.n === r.want,   // 三科 + 每天一张卡片（以前写死 4，第二天加词就红了）
      '首页：自动建的和用户建的同名文件夹并存时，合并进用户那个', r);
    // 新的一天跟着前一天走（2026-11-11 用户要求）：第一天放过、后面几天还没出现过的设备上打开——
    // 前一天在子文件夹里 → 新的几天都进那个子文件夹、按日期排；前一天在最外层 → 新的也在最外层；前一天被置顶 → 照老规矩进自动文件夹
    const follow = async (setup) => {
      await c.ev(`(()=>{localStorage.clear();const days=LIJING_DAILY_DAYS.map(d=>"lijing-daily-"+d[0]);
        localStorage.tiku_auto_placed=JSON.stringify(DEFAULT_ORDER.filter(k=>days.indexOf(k)<1).concat(["folder:lijingdaily","split:cet4"]));
        localStorage.tiku_folders=JSON.stringify([{id:"u1",name:"李婧老师每日单词背诵"},{id:"s",name:"每日卡片",parent:"u1"}]);
        const m={"lijing-daily-vocab":"u1","lijing-daily-choose":"u1","lijing-daily-spell":"u1"};${setup}
        localStorage.tiku_subject_folder=JSON.stringify(m);location.reload();})()`).catch(() => null); await sleep(700);
      return c.ev(`(()=>{const days=LIJING_DAILY_DAYS.map(d=>"lijing-daily-"+d[0]),m=JSON.parse(localStorage.tiku_subject_folder);
        return {n:days.length,where:days.slice(1).map(k=>m[k]||"外"),inS:[...document.querySelectorAll('.folder-card[data-fid="s"] .item[data-key]')].map(x=>x.dataset.key).join()===days.join()};})()`);
    };
    r = await follow(`m[days[0]]="s";`);
    ok(r.n >= 2 && r.where.every(x => x === 's') && r.inS, '首页：前一天的卡片在子文件夹里，新的几天跟进去、按日期排', r);
    r = await follow('');
    ok(r.where.every(x => x === '外'), '首页：前一天的卡片在最外层，新的几天也放最外层', r);
    r = await follow(`localStorage.tiku_pinned=JSON.stringify([days[0]]);`);
    ok(r.where.every(x => x === 'u1'), '首页：前一天的卡片置顶了，新的几天照老规矩进「李婧老师每日单词背诵」', r);
  } finally { c.close(); }

  /* ---------- 科目页：?cat=、标记、自动改回、首页统计、备份 ---------- */
  const p = await open(390, 844, 1);
  try {
    await p.goto(BASE + 'cet4-vocab/'); await p.ev('localStorage.clear()'); await p.goto(BASE + 'cet4-vocab/?cat=DAY%205');
    let r = await p.ev(`[...document.querySelectorAll(".catChk:checked")].map(x=>x.value)`);
    ok(JSON.stringify(r) === '["DAY 5"]', '?cat=DAY 5：开始练习页只勾 DAY 5', r);
    await p.goto(BASE + 'cet4-vocab/?cat=DAY%2099');
    r = await p.ev(`document.querySelectorAll(".catChk:checked").length`);
    ok(r === 15, '?cat= 写的分类不存在：照常全勾，不会一个都不勾', r);
    await p.goto(BASE + 'os/?cat=DAY%201');
    r = await p.ev(`[document.getElementById("markCard"), document.getElementById("markKnow"), document.querySelectorAll(".catChk:checked").length===document.querySelectorAll(".catChk").length]`);
    ok(r[0] && r[1] && r[2] === true, '未配置 marks 的科目也有标记按钮和标记卡片，分类正常勾选', r);

    await p.goto(BASE + 'cet4-vocab/?cat=DAY%202');
    r = await p.ev(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const Q=__quiz;
      document.getElementById("startBtn").click();await w(80);
      const s=Q.session; const a=s.queue[0], b=s.queue[1];
      document.getElementById("markDunno").click();await w(20);
      const on1=document.getElementById("markDunno").classList.contains("on")&&document.getElementById("markDunno").getAttribute("aria-pressed")==="true";
      document.getElementById("markDunno").click();await w(20);
      const off=!document.getElementById("markDunno").classList.contains("on")&&!Object.keys(Q.marks).length;
      document.getElementById("markDunno").click();await w(20);
      s.idx=1;Q.renderQuestion();
      const fresh=!document.getElementById("markDunno").classList.contains("on");
      document.getElementById("markKnow").click();await w(20);
      Q.pickOption("ABCD".replace(b.correct,"")[0]);await w(40);       // 标了「会」又答错 → 改回「不会」
      const pending=document.getElementById("markDunno").classList.contains("on") && Object.values(Q.marks).some(m=>m.s==="know");
      const tip=document.getElementById("ptrTip").textContent;
      s.idx=2;Q.renderQuestion();document.getElementById("markKnow").click();await w(20);
      Q.pickOption(s.queue[2].correct);await w(40);                      // 标了「会」答对 → 不变
      s.idx=0;Q.renderQuestion();
      const back=document.getElementById("markDunno").classList.contains("on");
      Q.finishQuiz();
      const down=Object.values(Q.marks).filter(m=>m.s==="dunno").length;
      const keep=Object.values(Q.marks).filter(m=>m.s==="know").length;
      return {on1,off,fresh,pending,down,tip,keep,back,stored:JSON.parse(localStorage.cet4vocabquiz_marks)};})()`);
    ok(r.on1 && r.off && r.fresh && r.back, '标记：点一下标上、再点取消；换题后显示那道题自己的标记', r);
    ok(r.pending && r.down === 2 && /改回「不会」/.test(r.tip), '标了「会」答错了：先提示，结束时保存为「不会」', r);
    ok(r.keep === 1, '标了「会」答对了：保持「会」', r);
    ok(Object.values(r.stored).every(m => m.c === 'DAY 2' && m.t > 0), '标记存了分类和时间（首页按 DAY 数「不会」要用）', r.stored);

    // 开始练习页的卡片：按勾选的 DAY 数；点「不会的」只练这两题；DAY 3 下是 0、按钮不可点
    await p.ev(`document.querySelector('nav [data-screen="home"]').click()`); await sleep(100);
    if (await p.ev(`document.getElementById("confirmBackdrop").classList.contains("show")`)) { await p.ev(`document.getElementById("confirmOkBtn").click()`); await sleep(100); }
    r = await p.ev(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));
      const t=()=>document.getElementById("markCard").innerText.replace(/\\s+/g," ");
      const a=t(), dis2=document.getElementById("markGoDunno").disabled;
      document.querySelectorAll(".catChk").forEach(c=>c.checked=c.value==="DAY 3");document.getElementById("catList").dispatchEvent(new Event("change"));
      const b=t(), dis3=document.getElementById("markGoDunno").disabled;
      document.getElementById("selAll").click();
      document.getElementById("markGoDunno").click();await w(80);
      if(document.getElementById("confirmBackdrop").classList.contains("show")){document.getElementById("confirmOkBtn").click();await w(80);}
      const q=__quiz.session.queue, ids=Object.keys(__quiz.marks);
      return {a,b,dis2,dis3,n:q.length,allDunno:q.every(x=>__quiz.marks[__quiz.fp(x)]&&__quiz.marks[__quiz.fp(x)].s==="dunno"),scope:document.getElementById("quizScopeText").textContent};})()`);
    ok(/不会的 2/.test(r.a) && /会的 1/.test(r.a) && !r.dis2, '开始练习页：「不会的 2 · 会的 1」', r.a);
    ok(/不会的 0/.test(r.b) && r.dis3, '开始练习页：改勾 DAY 3 后只数 DAY 3（0 个，入口不可点）', r.b);
    ok(r.n === 2 && r.allDunno, '点「不会的」：只练标了「不会」的题', r);

    // 首页卡片统计：选意思总入口和 DAY 2 入口都显示「不会 2」，DAY 3 不显示；已做按 DAY 数
    await p.goto(BASE);
    r = await p.ev(`["cet4-vocab","cet4-vocab-day2","cet4-vocab-day3"].map(k=>document.querySelector('[data-key="'+k+'"] .desc').textContent)`);
    ok(/不会 2/.test(r[0]) && /已做 2/.test(r[0]) && /不会 2/.test(r[1]) && /已做 2/.test(r[1]) && /还没练过/.test(r[2]) && !/不会/.test(r[2]),
      '首页：总入口和 DAY 2 入口显示「已做 2 · 不会 2」（第 1 题只标没答，不算做过），DAY 3 照旧「还没练过」', r);

    // 导出备份带上标记；清空后导入能回来；导入时同一题留后标的
    r = await p.ev(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));
      let blob=null;const orig=URL.createObjectURL;URL.createObjectURL=b=>{blob=b;return orig.call(URL,b);};await exportBackup();const text=await blob.text();
      const has=Object.keys(JSON.parse(text).items).includes("cet4vocabquiz_marks");
      const k=Object.keys(JSON.parse(localStorage.cet4vocabquiz_marks))[0];
      localStorage.cet4vocabquiz_marks=JSON.stringify({[k]:{s:"know",t:1,c:"DAY 2"}});
      const p=importBackup(new File([text],"b.json"));
      for(let i=0;i<100&&!confirmOpen();i++)await w(20);
      if(!confirmOpen())throw new Error("标记备份导入确认未显示");
      document.getElementById("confirmOkBtn").click();await p;
      const m=JSON.parse(localStorage.cet4vocabquiz_marks);
      return {has,n:Object.keys(m).length,k:m[k].s};})()`);
    ok(r.has && r.n === 3 && r.k === 'dunno', '导出备份带上标记；导入合并时同一题留后标的那个', r);

    /* ---------- 进行中的练习：每个范围各一份（2026-10-24 用户报的场景） ---------- */
    await p.goto(BASE + 'cet4-vocab/'); await p.ev('localStorage.clear()');
    // 旧版留下的单份存档：打开时并进列表，不丢
    await p.ev(`(()=>{const ids=QUESTIONS.slice(0,5).map((q,i)=>"q"+i);localStorage.setItem("cet4vocabquiz_inprogress",JSON.stringify({ids,fps:QUESTIONS.slice(0,5).map(q=>__quiz.fp(q)),answers:[{allCorrect:true,selectedOpt:"A"},{allCorrect:true,selectedOpt:"A"},null,null,null],idx:2,elapsed:0,scopeLabel:"全部DAY",savedAt:1}));})()`);
    await p.goto(BASE + 'cet4-vocab/');
    r = await p.ev(`({old:localStorage.getItem("cet4vocabquiz_inprogress"),slots:Object.keys(JSON.parse(localStorage.getItem("cet4vocabquiz_progs")||"{}")),rows:[...document.querySelectorAll("#resumeList .resume-row")].map(x=>x.innerText.replace(/\\s+/g," "))})`);
    ok(r.old === null && JSON.stringify(r.slots) === '["全部DAY"]' && /全部DAY/.test(r.rows[0]) && /2\/5/.test(r.rows[0]), '旧版的单份进度：打开时并进「进行中的练习」，不丢', r);
    // 主线做了 3 题 → 标一个「不会」→ 去刷「不会的」→ 再去错题本练 → 回来主线进度原样
    r = await p.ev(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const Q=__quiz,yes=()=>{if(document.getElementById("confirmBackdrop").classList.contains("show"))document.getElementById("confirmOkBtn").click();};
      document.getElementById("resumeList").querySelector(".resume-del").click();await w(40);yes();await w(40);
      const prior=QUESTIONS[0];
      localStorage.setItem("cet4vocabquiz_wrongbook",JSON.stringify({[prior.id]:{...prior,wrongCount:1,correctStreak:0,lastWrongAt:1}}));
      Q.refreshFromStorage();
      document.getElementById("startBtn").click();await w(60);
      for(let i=0;i<3;i++){Q.session.idx=i;Q.renderQuestion();Q.pickOption("ABCD".replace(Q.session.queue[i].correct,"")[0]);await w(10);}
      Q.session.idx=3;Q.renderQuestion();Q.setMark("dunno");
      document.querySelector('nav button[data-screen="home"]').click();await w(40);yes();await w(40);
      document.getElementById("markGoDunno").click();await w(60);const dunnoAsked=document.getElementById("confirmBackdrop").classList.contains("show");
      Q.pickOption(Q.session.queue[0].correct);const dunnoScope=Q.session.scopeLabel;
      document.querySelector('nav button[data-screen="wrongbook"]').click();await w(40);yes();await w(60);
      [...document.querySelectorAll("button")].find(b=>/练习全部错题/.test(b.textContent)).click();await w(60);const wbAsked=document.getElementById("confirmBackdrop").classList.contains("show");
      Q.pickOption(Q.session.queue[0].correct);const wbScope=Q.session.scopeLabel;
      document.querySelector('nav button[data-screen="home"]').click();await w(40);yes();await w(40);
      const ps=JSON.parse(localStorage.getItem("cet4vocabquiz_progs"));
      document.getElementById("startBtn").click();await w(60);
      return {dunnoAsked,wbAsked,dunnoScope,wbScope,slots:Object.keys(ps).sort(),main:ps["全部DAY"]&&ps["全部DAY"].answers.filter(Boolean).length,
        back:{scope:Q.session.scopeLabel,idx:Q.session.idx,n:Q.session.answers.filter(Boolean).length},rows:document.querySelectorAll("#resumeList .resume-row").length};})()`);
    ok(!r.dunnoAsked && !r.wbAsked, '开「不会的」、错题本练习：不再弹「会覆盖上次练习」', r);
    ok(r.slots.length === 3 && r.main === 3 && r.back.scope === '全部DAY' && r.back.n === 3 && r.back.idx === 3,
      '主线做到第 4 题 → 刷不会的 → 刷错题本 → 回来点开始练习：主线 3 题的进度原样接上', r);
    // 最多 10 份：第 11 份进来时删最久没碰的那份并提示
    r = await p.ev(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const Q=__quiz;
      for(let d=1;d<=10;d++){Q.showScreen("home");await w(60);document.querySelectorAll(".catChk").forEach(c=>c.checked=c.value==="DAY "+d);document.getElementById("startBtn").click();await w(30);Q.pickOption(Q.session.queue[0].correct);await w(5);}
      const ps=JSON.parse(localStorage.getItem("cet4vocabquiz_progs"));
      return {n:Object.keys(ps).length,gone:!("全部DAY（不会的）" in ps),tip:document.getElementById("ptrTip").textContent};})()`);
    ok(r.n === 10 && /最多留 10 份/.test(r.tip), '进行中的练习最多 10 份：多出来的删最久没碰的那份，并提示', r);

    /* ---------- 选单词（2026-10-24）：看中文选英文、形近词干扰、答完显示音标 ---------- */
    await p.goto(BASE + 'cet4-choose/'); await p.ev('localStorage.clear()'); await p.goto(BASE + 'cet4-choose/');
    r = await p.ev(`(()=>{const by=w=>QUESTIONS.find(q=>q.options[q.correct]===w);
      const pr=by("principal"),ad=by("adopt");
      return {n:QUESTIONS.length,allMcq:QUESTIONS.every(q=>q.type==="mcq"&&Object.keys(q.options).length===4&&q.note.length>2&&q.note.startsWith("/")&&q.note.endsWith("/")),
        pr:Object.values(pr.options),ad:Object.values(ad.options),uniq:QUESTIONS.every(q=>new Set(Object.values(q.options)).size===4)};})()`);
    ok(r.n === 1742 && r.allMcq && r.uniq, '选单词：1742 道四选一，每题都带音标、选项不重复', r);
    ok(r.pr.includes('principle') && r.ad.includes('adapt'), '选单词：错误选项是形近词（principal 碰上 principle、adopt 碰上 adapt）', r);
    r = await p.ev(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const Q=__quiz;document.getElementById("startBtn").click();await w(60);
      const before=document.querySelectorAll(".opt-note").length;const q=Q.session.queue[0];Q.pickOption("ABCD".replace(q.correct,"")[0]);await w(30);
      const row=document.querySelector(".opt-row.opt-correct .opt-note"),box=document.getElementById("answerBox").textContent;
      Q.session.idx=1;Q.renderQuestion();Q.pickOption(Q.session.queue[1].correct);await w(30);
      return {before,after:row&&row.textContent,note:q.note,box,right:!!document.querySelector(".opt-row.opt-correct .opt-note")};})()`);
    ok(r.before === 0 && r.after === r.note && r.box.includes(r.note) && r.right, '选单词：答之前不显示音标；答完正确选项后面出音标（答错时答案框里也有）', r);
  } finally { p.close(); }
}
module.exports = { runMarks };
