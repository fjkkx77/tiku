/* =====================================================================
   刷题站通用引擎 —— 所有科目共用逐题标记、作答、练习记录和 AI 助教。
   以前每个站是一份完整拷贝，改着改着各自走样（同一个 bug 有的站修了有的没修），2026-10 合并成这一份。

   科目页只需要在引用本文件之前声明两样东西：
     const QUIZ = { title, subtitle, prefix, intro, catWord?, programmingCat?, sourceOrder?, font?, wordlist?, normalize?, fpAlias? }
     （fpAlias：改了某道题的答案后填「旧指纹 → 新指纹」，见 migrateFp）
   网址带 ?cat=分类名（如 ?cat=DAY%203）：打开时开始练习页只勾这一个分类（首页的 DAY 快捷入口用它）
     const QUESTIONS = [ ...题库... ]
   题目对象：
     单选 {type:"mcq", cat, text, options:{A,B,C,D}, correct, note?}
       note    答完（或背题）后跟在正确选项后面显示的小字，如音标；不参与判分和指纹
     填空 {type:"blank", cat, text(用 {{}} 标空), code?, ans:[每空一项，| 分隔多个可接受答案], ordered?, vocab?}
       code    单独用代码块样式显示的片段，里面也可以有 {{}}（含 HTML 标签的大题必须放这里）
       多个空默认逐空按位置判（填错位置就是错）；例外用下面三个标记：
       unordered 整题几个空是并列的，不分先后
       anyOrder  只有其中几个空可以互换，如 [[13,14,15]]（序号从 0 数）
       seq       一个空里的几项有先后（如安全序列 Q,P,R）
       ordered   只影响参考答案的显示方式：(1)xx (2)yy
       vocab     翻译题：ans 是完整参考译文，输入框换成多行文本框；提交后自动跟参考译文严格比对
                 （只放过大小写、空格、标点，词一个不能差、顺序不能变），答错时标出差在哪几个词
       accept    翻译题：参考译文有几种写法时把每种完整写出来（ans 仍是显示用的那一句）
     没写 type 的按填空处理（操作系统站的老数据就没写）
     简答 {type:"essay", cat, text, ans:[参考答案]}：多行作答，对照参考答案自评
     group 可指定题目总览的题型；explanation 可提供答后解析
   ===================================================================== */
(function(){
"use strict";

/* ===================== 配置 ===================== */
const CFG = Object.assign({
  title: document.title,
  subtitle: "错题本 · 练习记录",
  prefix: "quiz",            // localStorage 前缀：各站必须不同，否则数据互相覆盖
  intro: "",                 // 首页底部「题库共 N 题（…）」括号里的说明
  catWord: "章节",           // 分类叫什么（听力站叫「单元」）
  programmingCat: null,     // 该分类在练习和总览中单列，仍按代码补空判分
  font: "",                  // "code"＝题里是真代码（等宽字体）/ "en"＝英语（系统 UI 字体）/ 空＝默认
  wordlist: false,           // code 字段是词表：只给英文单词加粗
  normalize: null            // 自定义答案规范化函数（操作系统站有专用的）
}, typeof QUIZ !== "undefined" ? QUIZ : {});
const Q = QUESTIONS;
Q.forEach((q,i)=>{ q.id = "q"+i; if(!q.type) q.type = "blank"; });
const QBYID = Object.create(null); Q.forEach(q=>{ QBYID[q.id] = q; });
const CATS = [...new Set(Q.map(q=>q.cat))];
const HAS_MCQ = Q.some(q=>q.type==="mcq");
const MASTER_STREAK = 3;                 // 错题要连续答对这么多次才移出错题本
const EXAM_AUTOADVANCE_DELAY = 260;      // 快速模式：选对后多久自动跳下一题

/* ===================== 页面骨架 ===================== */
function esc(s){ return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
if(CFG.font) document.body.classList.add("font-"+CFG.font);
document.body.insertAdjacentHTML("afterbegin", `
<div id="ptrIndicator">
  <svg class="ptr-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>
  <svg class="ptr-spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>
</div>
<div id="ptrTip"></div>
<dialog id="tutorUnlock" class="tutor-unlock" aria-labelledby="tutorUnlockTitle">
  <form id="tutorUnlockForm">
    <h2 id="tutorUnlockTitle">解锁 AI 助教</h2>
    <p id="tutorUnlockNote"></p>
    <label for="tutorToken">私人解锁码</label>
    <input id="tutorToken" type="password" required maxlength="256" autocomplete="off" spellcheck="false">
    <p id="tutorUnlockStatus" role="status"></p>
    <div class="tutor-unlock-actions">
      <button type="button" class="btn secondary" id="tutorUnlockCancel">取消</button>
      <button type="submit" class="btn" id="tutorUnlockSave">解锁</button>
    </div>
  </form>
</dialog>
<div class="app">
  <div class="topbar">
  <header>
    <a class="home-btn" href="../" title="返回主页" aria-label="返回主页">🏠</a>
    <h1>${esc(CFG.title)}</h1>
    ${CFG.subtitle ? `<p>${esc(CFG.subtitle)}</p>` : ""}
    <p class="quiz-scope" id="quizScope"><span id="quizScopeText"></span><span id="quizScoreText"></span></p>
  </header>
  <nav>
    <button data-screen="home" class="active">开始练习</button>
    <button data-screen="wrongbook">错题本</button>
    <button data-screen="history">练习记录</button>
  </nav>
  <div id="historyToolbar" class="history-toolbar" hidden>
    <button class="btn secondary" type="button" id="historyBackBtn">‹ 返回记录</button>
    <span>练习详情</span>
  </div>
  <div id="resultListToolbar" class="history-toolbar" hidden>
    <button class="btn secondary" type="button" id="resultListTopBackBtn">‹ 返回结果</button>
    <h2 id="resultListTitle" tabindex="-1"></h2>
  </div>
  </div>
  <main>

    <section class="screen active" id="screen-home">
      <div class="card resume-card" id="resumeCard" hidden>
        <div class="resume-title">📖 进行中的练习</div>
        <div id="resumeList"></div>
      </div>
      <div class="card mark-card" id="markCard"></div>
      <div class="card">
        <div class="toplinks">
          <span id="selAll" role="button" tabindex="0">全选</span>
          <span id="selNone" role="button" tabindex="0">清空</span>
          <span id="selWrongOnly" role="button" tabindex="0">仅选有错题${esc(CFG.catWord)}</span>
        </div>
        <div class="cat-list" id="catList"></div>
      </div>
      <div class="card">
        <div style="font-size:14px;font-weight:bold;margin-bottom:6px;">出题方式</div>
        <div class="mode-row">
          <label><input type="radio" name="order" value="seq" checked>原始顺序</label>
          <label><input type="radio" name="order" value="random">随机顺序</label>
        </div>
        <label class="only-new"><input type="checkbox" id="onlyNew">只练没做过的题</label>
        <div class="btn-row">
          <button class="btn" id="startBtn">开始练习</button>
        </div>
        <div style="text-align:center;margin-top:10px;">
          <a class="back-link" href="../">← 返回刷题主界面</a>
        </div>
      </div>
      <div class="card" style="font-size:12px;color:var(--muted);text-align:center;">
        题库共 <b id="totalQCount">${Q.length}</b> 题${CFG.intro ? `（${esc(CFG.intro)}）` : ""}
      </div>
    </section>

    <section class="screen" id="screen-quiz">
      <div class="progress-wrap">
        <div class="progress-row">
          <span id="quizProgressText"></span>
          <div class="progress-bar"><div class="progress-bar-fill" id="quizProgressFill"></div></div>
        </div>
        <div class="progress-info">
          <div class="progress-right">
            <span class="mode-toggle" id="reciteBtn" role="button" tabindex="0"></span>
            ${HAS_MCQ ? `<span class="mode-toggle" id="modeToggleBtn" role="button" tabindex="0"></span>` : ""}
            <span class="ov-link" id="overviewLink" role="button" tabindex="0">题目总览</span>
          </div>
        </div>
      </div>
      <div class="quiz-columns">
      <div class="card qcard">
        <div class="q-head"><div class="q-tag" id="qTag"></div>
          <div class="mark-bar" role="group" aria-label="标记这道题">
            <button type="button" class="mark-btn know" id="markKnow" aria-pressed="false">✓ 会</button>
            <button type="button" class="mark-btn dunno" id="markDunno" aria-pressed="false">✗ 不会</button>
          </div>
        </div>
        <div class="q-text" id="qText"></div>
        <div id="qCode" class="q-code" hidden></div>
        <div id="qBody"></div>
        <div class="answer-box" id="answerBox"></div>
        <button type="button" id="tutorToggle" class="tutor-toggle" aria-controls="tutorPanel" aria-expanded="false">问 AI</button>
        <button type="button" id="questionNoteEntry" class="question-note-entry" aria-haspopup="dialog" aria-controls="questionNote" hidden>本题笔记</button>
        <div id="tutorInline">
          <aside id="tutorPanel" class="tutor-panel" aria-labelledby="tutorTitle" hidden>
            <div class="tutor-head">
              <div>
                <div class="tutor-heading"><h2 id="tutorTitle">AI 助教</h2><span id="tutorRounds" aria-live="polite"></span></div>
                <span id="tutorQuestion"></span>
              </div>
              <div class="tutor-head-actions">
                <button type="button" id="tutorClear" aria-label="清空对话" disabled><span class="tutor-head-face">清空</span></button>
                <button type="button" id="tutorClose" aria-label="收起 AI 助教"><span class="tutor-head-face" aria-hidden="true">×</span></button>
              </div>
            </div>
            <div id="tutorLog" class="tutor-log" role="region" aria-label="本题对话" tabindex="0"></div>
            <div class="tutor-composer">
              <p id="tutorStatus" role="status"></p>
              <div class="tutor-actions">
                <button type="button" id="tutorHint" aria-label="给我提示"><span aria-hidden="true">💡</span>给我提示</button>
                <button type="button" id="tutorExplain" aria-label="讲解本题"><span aria-hidden="true">📖</span>讲解本题</button>
                <button type="button" id="tutorPitfalls" aria-label="易错总结"><span aria-hidden="true">⚡</span>易错总结</button>
              </div>
              <form id="tutorAskForm">
                <textarea id="tutorAsk" aria-label="问这道题" maxlength="3000" rows="2" placeholder="问这道题，例如：为什么不能选 C？"></textarea>
                <div class="tutor-controls">
                  <label class="tutor-web-toggle">
                    <input type="checkbox" id="tutorWeb">
                    <span class="tutor-web-pill">本轮联网查证</span>
                  </label>
                  <button type="submit" class="btn" id="tutorSend">发送</button>
                  <button type="button" class="btn secondary" id="tutorStop" hidden>停止</button>
                </div>
              </form>
            </div>
          </aside>
        </div>
        <footer class="qfoot">
          <button class="btn secondary" id="prevBtn">上一题</button>
          <button class="btn secondary" id="checkBtn">提交答案</button>
          <button class="btn" id="nextBtn">下一题</button>
        </footer>
      </div>
      <div id="tutorDock"></div>
      <div class="btn-row quiz-exit-actions">
        <button class="btn gray" id="quitQuizBtn">结束并查看结果</button>
        <button class="btn secondary" id="discardQuizBtn">直接退出（不保存）</button>
      </div>
      <div class="key-hint">键盘：A–D 或 1–4 选选项 · 回车 提交 / 下一题 · ← → 切题</div>
      </div>
      <div class="quiz-gutter quiz-gutter-left">
        <button type="button" id="sidePrevBtn" tabindex="-1" aria-label="上一题" disabled><span class="quiz-gutter-arrow" aria-hidden="true"></span></button>
      </div>
      <div class="quiz-gutter quiz-gutter-right">
        <button type="button" id="sideNextBtn" tabindex="-1" aria-label="下一题" disabled><span class="quiz-gutter-arrow" aria-hidden="true"></span></button>
      </div>
    </section>

    <!-- 题目总览（右侧抽屉） -->
    <div class="ov-backdrop" id="ovBackdrop"></div>
    <section class="screen" id="screen-overview">
      <div class="ov-header-row">
        <div class="ov-heading">题目总览 <span class="ov-current-label" id="ovCurrent"></span></div>
        <span class="ov-close" id="ovCloseBtn" role="button" tabindex="0" aria-label="关闭题目总览">&times;</span>
      </div>
      <div class="ov-legend">
        <span><span class="ov-dot cur"></span>当前</span>
        <span><span class="ov-dot right"></span>已答对</span>
        <span><span class="ov-dot wrong"></span>已答错</span>
        <span><span class="ov-dot"></span>未作答</span>
      </div>
      <div id="ovContent"></div>
      <div class="btn-row">
        <button class="btn gray" id="ovBackBtn">返回答题</button>
      </div>
    </section>

    <section class="screen" id="screen-result">
      <div class="card">
        <div style="text-align:center;font-size:16px;font-weight:bold;">本次练习结果</div>
        <div class="stat-grid">
          <div><b id="resTotal">0</b><span>总题数</span></div>
          <button type="button" class="stat-click" data-result-filter="answered"><b id="resAnswered">0</b><span>已答（查看）</span></button>
          <button type="button" class="stat-click" data-result-filter="unanswered"><b id="resUnanswered">0</b><span>未答（查看）</span></button>
        </div>
        <div class="stat-grid cols2">
          <button type="button" class="stat-click" id="resCorrectBox" data-result-filter="correct"><b id="resCorrect" style="color:var(--green)">0</b><span>答对（点击查看）</span></button>
          <button type="button" class="stat-click" id="resWrongBox" data-result-filter="wrong"><b id="resWrong" style="color:var(--red)">0</b><span>答错（点击查看）</span></button>
        </div>
        <div class="stat-grid cols2 stat-highlight">
          <div><b id="resRate">0%</b><span>正确率</span></div>
          <div><b id="resTime">0分0秒</b><span>用时</span></div>
        </div>
        <div class="btn-row">
          <button class="btn secondary" id="backToQuizBtn">返回本次练习（继续查看/作答）</button>
        </div>
        <div class="btn-row">
          <button class="btn" id="retryAllBtn">重新练习（同范围）</button>
          <button class="btn secondary" id="retryWrongBtn">只练本次错题</button>
        </div>
        <div class="btn-row">
          <button class="btn gray" id="backHomeBtn">返回首页</button>
        </div>
      </div>
    </section>

    <!-- 本轮题目明细 -->
    <section class="screen" id="screen-resultlist" aria-labelledby="resultListTitle">
      <div class="card">
        <div id="resultListBody"></div>
      </div>
      <div class="btn-row">
        <button class="btn gray" id="resultListBackBtn">返回结果</button>
      </div>
    </section>

    <section class="screen" id="screen-wrongbook">
      <div class="card" id="wrongbookSummary"></div>
      <div class="card" id="wrongbookList"></div>
    </section>

    <section class="screen" id="screen-history">
      <div class="card" id="historyList"></div>
      <div class="card" style="text-align:center;">
        <button class="btn gray" id="clearHistoryBtn">清空历史记录</button>
      </div>
    </section>

    <section class="screen" id="screen-historydetail">
      <div class="card">
        <h2 id="historyDetailTitle" tabindex="-1"></h2>
        <p id="historyDetailDate"></p>
        <div id="historyDetailStats" class="stat-grid"></div>
      </div>
      <div class="card">
        <p id="historyLegacy" hidden>这条旧记录未保存逐题作答，可查看上面的练习统计。</p>
        <div id="historyDetailActions" class="history-detail-actions" hidden>
          <div id="historyFilters" class="history-filters" role="group" aria-label="筛选题目">
            <button type="button" data-filter="all">全部</button>
            <button type="button" data-filter="wrong">答错</button>
            <button type="button" data-filter="correct">答对</button>
            <button type="button" data-filter="unanswered">未答</button>
          </div>
          <button type="button" class="btn" id="historyPractice" hidden>练这组题</button>
        </div>
        <div id="historyQuestions"></div>
        <button type="button" class="btn secondary" id="historyMore" hidden>显示更多</button>
      </div>
    </section>

    <!-- 自定义确认弹窗（替代原生 confirm/alert，保证跨设备/浏览器样式一致） -->
    <div class="confirm-backdrop" id="confirmBackdrop">
      <div class="confirm-box">
        <div class="confirm-msg" id="confirmMsg"></div>
        <div class="confirm-btns">
          <button class="confirm-cancel" id="confirmCancelBtn">取消</button>
          <button class="confirm-ok" id="confirmOkBtn">确定</button>
        </div>
      </div>
    </div>

  </main>
</div>`);
const $ = id => document.getElementById(id);

/* ===================== 本地存储（key 沿用各站原来的名字，老数据照常可用） ===================== */
const LS_HISTORY = CFG.prefix+"_history", LS_WRONGBOOK = CFG.prefix+"_wrongbook",
      LS_EXAMMODE = CFG.prefix+"_exammode", LS_INPROGRESS = CFG.prefix+"_inprogress";
const LS_DONE = CFG.prefix+"_done", LS_RECITE = CFG.prefix+"_recite";
function lsGet(key){ try{ return localStorage.getItem(key); }catch(e){ return null; } }   // 浏览器禁用存储时一碰就抛错
function loadJSON(key,def){ try{ const v = JSON.parse(localStorage.getItem(key)); return v==null ? def : v; }catch(e){ return def; } }
let saveFailTold = false, toastTimer = null;
function toast(msg, ms){
  const tip = document.getElementById("ptrTip"); if(!tip) return;
  tip.textContent = msg; tip.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(()=>tip.classList.remove("show"), ms || 1800);
}
/* 多设备同步（assets/tiku-sync.js）：存储一改就喊一声，它防抖后上传；没开同步时什么也不做 */
function syncChanged(key){ if(window.TikuSync) window.TikuSync.changed(key); }
function warnStorageFailure(){
  if(saveFailTold) return;
  saveFailTold = true;
  toast("⚠️ 浏览器存不进数据了（空间已满或存储被禁用），这次的错题和进度可能没保存。可以清理一下这个浏览器里别的网站数据", 6000);
}
function saveJSON(key,val){
  try{ localStorage.setItem(key, JSON.stringify(val)); syncChanged(key); return true; }
  catch(e){ warnStorageFailure(); return false; }
}
// 一次结束练习会改动多份存储。全部写成后才通知同步，写到一半失败就恢复本次已写的值。
function savePracticeChanges(changes){
  const written = [];
  try{
    for(const [key, value] of changes){
      const before = localStorage.getItem(key), after = JSON.stringify(value);
      if(before===after) continue;
      localStorage.setItem(key, after);
      written.push({key, before, after});
    }
  }catch(e){
    for(const {key, before, after} of written.reverse()){
      try{
        if(localStorage.getItem(key)!==after) continue;
        if(before===null) localStorage.removeItem(key);
        else localStorage.setItem(key, before);
      }catch(_){ /* 存储不可用时尽力恢复其余键。 */ }
    }
    warnStorageFailure();
    return false;
  }
  written.forEach(({key})=>syncChanged(key));
  return true;
}
// 存储里的东西不一定是我们写的样子（被别的页面写坏、旧版本留下的）：只留认得的，别让一条坏数据把整页弄死
function cleanWrongbook(w){
  const out = {};
  if(w && typeof w === "object" && !Array.isArray(w)) Object.keys(w).forEach(id=>{ if(w[id] && typeof w[id] === "object") out[id] = w[id]; });
  return out;
}
function cleanHistory(h){ return Array.isArray(h) ? h.filter(x=>x && typeof x === "object") : []; }
function num(v){ v = Number(v); return isFinite(v) ? v : 0; }   // 存储里的数字拼进页面前一律过一遍，别把字符串当 HTML 插进去
let historyList = cleanHistory(loadJSON(LS_HISTORY, []));
let wrongbook = cleanWrongbook(loadJSON(LS_WRONGBOOK, {}));
let doneSet = loadJSON(LS_DONE, {}); if(!doneSet || typeof doneSet !== "object" || Array.isArray(doneSet)) doneSet = {};

/* 同一科目可能同时开着不止一个页面（两个标签页；或者按"返回"时浏览器把很久以前的旧页面原样恢复出来）。
   每个页面内存里都有一份错题本/记录，旧页面一保存就会把别的页面刚记的整份冲掉。
   所以：改之前先从存储重新读一遍，在最新的那份上改，再写回去。 */
function updateWrongbook(fn){ wrongbook = cleanWrongbook(loadJSON(LS_WRONGBOOK, {})); fn(wrongbook); return saveJSON(LS_WRONGBOOK, wrongbook); }
const FP = new Map(Q.map(q=>[q.id, fp(q)]));
const questionNoteIds = new Map();
{
  const aliases = CFG.fpAlias || {};
  const oldByCurrent = new Map(), occurrences = new Map();
  for (const from of Object.keys(aliases)) {
    if (Object.values(aliases).includes(from)) continue;
    const seen = new Set([from]);
    let to = from;
    while (aliases[to] && !seen.has(aliases[to])) { to = aliases[to]; seen.add(to); }
    if (to !== from && !oldByCurrent.has(to)) oldByCurrent.set(to, from);
  }
  for (const q of Q) {
    const fingerprint = FP.get(q.id);
    const group = hashQuestion(JSON.stringify([q.type, q.cat, q.group]));
    const key = CFG.prefix + "." + (oldByCurrent.get(fingerprint) || fingerprint) + "." + group;
    const number = (occurrences.get(key) || 0) + 1;
    occurrences.set(key, number);
    questionNoteIds.set(q.id, key + "." + number);
  }
}
const questionNotes = window.TikuNoteUI?.create({
  loadSanitizer: () => loadQuizAsset("purify").then(() => window.DOMPurify),
  addCodeCopyButtons: async excerpt => {
    await loadQuizAsset("tutor-render");
    window.TikuTutorRender?.addCodeCopyButtons?.(excerpt);
  },
  trigger: $("questionNoteEntry"), log: $("tutorLog"),
  beforeOpen: () => { clearAutoAdvance(); keepDraft(); }
});
$("questionNoteEntry").hidden = !questionNotes;
// 从错题本移出过的题记个时间（连对 3 次、手动移出、清空）：导入一份更早的备份时，比这个时间旧的错题不再放回来
const LS_REMOVED = CFG.prefix+"_wbremoved";
function removedWith(ids){ const m = loadJSON(LS_REMOVED, {}); const out = (m && typeof m === "object" && !Array.isArray(m)) ? m : {}; const now = Date.now(); ids.forEach(id=>{ out[id] = now; }); return out; }
function markRemoved(ids){ saveJSON(LS_REMOVED, removedWith(ids)); }

/* 「会 / 不会」标记：按指纹记，{指纹: {s:"know"|"dunno", t:标记时间, c:分类}}。
   c 存下来是给首页 DAY 快捷入口数「这一天不会几个」用的（首页不加载题库） */
const LS_MARKS = CFG.prefix+"_marks", LS_CATDONE = CFG.prefix+"_catdone";
/* 刷完几遍（2026-11-11，算法在 assets/passes.js）：每个分类题库里几题；「全部<分类叫法>」是开始练习时全选的范围文字 */
const LS_PASSES = CFG.prefix+"_passes", PASSES = window.TikuPasses || null;
const CAT_SIZE = {}; Q.forEach(q=>{ CAT_SIZE[q.cat] = (CAT_SIZE[q.cat]||0) + 1; });
/* 以前（功能上线前、或别的设备上旧版页面）刷完的，从练习记录里补上；已有的不重复记 */
function backfillPasses(){ if(PASSES) PASSES.add(CFG.prefix, PASSES.fromHistory(historyList, CAT_SIZE, `全部${CFG.catWord}`)); }
function cleanMarks(m){
  const out = {};
  if(m && typeof m === "object" && !Array.isArray(m)) Object.keys(m).forEach(k=>{
    const e = m[k]; if(e && typeof e === "object" && (e.s==="know" || e.s==="dunno")) out[k] = { s: e.s, t: num(e.t), c: String(e.c==null ? "" : e.c) };
  });
  return out;
}
let marks = cleanMarks(loadJSON(LS_MARKS, {}));
function updateMarks(fn){ marks = cleanMarks(loadJSON(LS_MARKS, {})); fn(marks); return saveJSON(LS_MARKS, marks); }
function markOf(q){ return marks[FP.get(q.id)] || null; }
/* 各分类做过几题：首页 DAY 快捷入口显示「已做 x/116」用。只是从「做过的题」推出来的本机缓存，不同步、不进备份 */
function saveCatDone(){
  const o = {}; Q.forEach(q=>{ if(doneSet[FP.get(q.id)]) o[q.cat] = (o[q.cat]||0) + 1; });
  try{ localStorage.setItem(LS_CATDONE, JSON.stringify(o)); }catch(e){}
}

/* 题目指纹：题号是按题库里的位置编的（q0、q1…），以后在题库中间插题/删题，
   老的错题记录和续练进度就会对到别的题上，而且没有任何提示。
   所以读的时候拿内容指纹对一下：对不上就按内容把它找回来；找不回来也不张冠李戴。 */
function fp(o){
  return hashQuestion((o.text||"") + "\u0001" + JSON.stringify(o.options || o.ans || ""));
}
function hashQuestion(s){
  let h = 5381; for(let i=0;i<s.length;i++) h = ((h<<5) + h + s.charCodeAt(i)) | 0;
  return (h>>>0).toString(36);
}
function relocateWrongbook(){
  const byFp = new Map();
  Q.forEach(q=>{ const f = fp(q); if(!byFp.has(f)) byFp.set(f, []); byFp.get(f).push(q.id); });
  const ids = Object.keys(wrongbook), out = {};
  const inPlace = id => QBYID[id] && fp(QBYID[id]) === fp(wrongbook[id]);
  ids.filter(inPlace).forEach(id=>{ out[id] = wrongbook[id]; });            // 先放位置没变的，搬家的不能挤掉它们
  let changed = false;
  ids.filter(id=>!inPlace(id)).forEach(id=>{
    const target = (byFp.get(fp(wrongbook[id])) || []).find(c=>!out[c]);
    if(target){ out[target] = wrongbook[id]; changed = true; }
    else if(!out[id]) out[id] = wrongbook[id];   // 题库里找不到这道题了（比如题目被改过字）：原样留着，不硬配
  });
  if(changed){ wrongbook = out; saveJSON(LS_WRONGBOOK, wrongbook); }
}
/* 题库里改了某道题的答案，它的指纹就变了（指纹里含答案）：做过的题、续练进度、错题本都按指纹认题，
   不处理的话进行中的练习会被当成「题库改过」整个作废、做过的题也不算做过了。
   2026-10-19 判分改严时删掉了一批「|」备选写法，科目页在 QUIZ.fpAlias 里写了「旧指纹 → 新指纹」，
   这里把存着的旧指纹换成新的。换过一遍以后旧指纹就不在了，再跑什么也不做 */
function migrateFp(){
  const A = CFG.fpAlias;
  if(!A || typeof A !== "object") return;
  // 同一道题以后再改一次答案，就再加一条「上一次的新指纹 → 这次的」：这里顺着链一直找到最新的
  const to = f=>{ const seen = new Set(); while(Object.prototype.hasOwnProperty.call(A, f) && !seen.has(f)){ seen.add(f); f = A[f]; } return f; };
  const d = loadJSON(LS_DONE, {});
  if(d && typeof d === "object" && !Array.isArray(d) && Object.keys(d).some(k=>to(k)!==k)){
    Object.keys(d).forEach(k=>{ const n = to(k); if(n!==k){ d[n] = d[k]; delete d[k]; } });
    if(saveJSON(LS_DONE, d)) doneSet = d;
  }
  // 「会 / 不会」标记也按指纹记：题面改了照样接上
  const mk = loadJSON(LS_MARKS, null);
  if(mk && typeof mk === "object" && !Array.isArray(mk) && Object.keys(mk).some(k=>to(k)!==k)){
    Object.keys(mk).forEach(k=>{ const n = to(k); if(n!==k){ mk[n] = mk[k]; delete mk[k]; } });
    if(saveJSON(LS_MARKS, mk)) marks = cleanMarks(mk);
  }
  const p = loadJSON(LS_INPROGRESS, null);
  if(p && typeof p === "object" && Array.isArray(p.fps) && p.fps.some(f=>to(f)!==f)){ p.fps = p.fps.map(to); saveJSON(LS_INPROGRESS, p); }
  const ps = loadJSON(CFG.prefix+"_progs", null);   // 进行中的练习（每个范围一份）
  if(ps && typeof ps === "object" && !Array.isArray(ps)){
    let ch = false;
    Object.keys(ps).forEach(k=>{ const x = ps[k]; if(x && Array.isArray(x.fps) && x.fps.some(f=>to(f)!==f)){ x.fps = x.fps.map(to); ch = true; } });
    if(ch) saveJSON(CFG.prefix+"_progs", ps);
  }
  // 错题本条目里存着当时的题目和答案：答案换成现在的，指纹才对得上。
  // 按新指纹找题（同一位置的优先），题同时挪了位置也能接上——接上以后由下面的 relocateWrongbook 搬到新位置
  const byFp = new Map(); Q.forEach(q=>{ const f = FP.get(q.id); if(!byFp.has(f)) byFp.set(f, q); });
  const fix = Object.keys(wrongbook).map(id=>{
    const e = wrongbook[id]; if(!e) return null;
    const n = to(fp(e)); if(n===fp(e)) return null;
    const q = QBYID[id] && FP.get(id)===n ? QBYID[id] : byFp.get(n);
    return q ? [id, q.ans] : null;
  }).filter(Boolean);
  if(fix.length){ updateWrongbook(wb=>{ fix.forEach(([id, ans])=>{ if(wb[id]) wb[id].ans = ans; }); }); }
}
migrateFp();
relocateWrongbook();

/* ===================== 判分 ===================== */
const normalize = typeof CFG.normalize === "function" ? CFG.normalize
  : s => (s||"").trim().toLowerCase().replace(/[\s;；]/g,"");
// iPhone 默认开「智能标点」，打 ' " 出来的是弯引号；判分前统一成直的
function straighten(s){ return String(s==null?"":s).replace(/[‘’]/g,"'").replace(/[“”]/g,'"'); }
// 「你写的内容里包含正确答案也算对」2026-10-18 起整个去掉了（用户定）：一整句乱写的话只要碰巧含「虚拟」就判对，
// 看着又是绿色，很矛盾。现在只认规范化后完全一致、题库里用 | 列出的几种写法、以及并列几项换顺序
// seq=true：这个空里的几项有先后（如安全序列 Q,P,R），不做"顺序无关"那一步
function isCorrect(userInput, acceptStr, seq){
  userInput = straighten(userInput);
  const u = normalize(userInput);
  if(!u) return false;
  for(const opt of straighten(acceptStr).split("|")){
    const o = normalize(opt);
    if(u === o) return true;
    if(seq) continue;
    // 顺序无关：按"和/、/，/,"拆开排序再比。必须先拆再 normalize（有的站 normalize 会把顿号逗号删掉）
    const splitRe = /[和、，,]/;
    const oParts = opt.split(splitRe).map(normalize).filter(Boolean).sort();
    const uParts = userInput.split(splitRe).map(normalize).filter(Boolean).sort();
    if(oParts.length>1 && oParts.length===uParts.length && oParts.every((p,i)=>p===uParts[i])) return true;
  }
  return false;
}
// 整体集合对得上就算对（贪心两两配对）——只给写了 unordered:true 的题用
function gradeBlanksSet(userInputs, expectedList, seq){
  const n = expectedList.length, used = new Array(n).fill(false), assignment = new Array(userInputs.length).fill(-1);
  // 先配"一字不差"的，再配宽松的：否则 line-height:24px 会先把 height:24px 那个空占掉（它"包含"后者），真正的 height:24px 反而没处放
  const exact = (u, acc)=>{ const x = normalize(straighten(u)); return !!x && straighten(acc).split("|").some(o=>normalize(o)===x); };
  [exact, (u, acc)=>isCorrect(u, acc, seq)].forEach(match=>{
    for(let i=0;i<userInputs.length;i++){
      if(assignment[i]!==-1) continue;
      for(let j=0;j<n;j++){
        if(!used[j] && match(userInputs[i], expectedList[j])){ used[j]=true; assignment[i]=j; break; }
      }
    }
  });
  return { allCorrect: assignment.length>0 && assignment.every(a=>a!==-1), assignment };
}
function gradeOrdered(userInputs, expectedList, seq){
  const assignment = expectedList.map((exp,i)=> isCorrect(userInputs[i]||"", exp, seq) ? i : -1);
  return { allCorrect: assignment.every(a=>a!==-1), assignment };
}
/* 一道填空题怎么判（页面提交和测试都走这一个入口）：
   默认逐空按位置判——填错位置就是错（2026-10 以前默认不分顺序，把答案填反也判全对）；
   unordered:true  整题几个空是并列的，不分先后（如"操作系统的特征是：__、__、__、__"）；
   anyOrder:[[13,14,15]]  只有这几个空之间可以互换（如同一个 CSS 选择器里的几条声明），其余仍按位置；
   seq:true  一个空里的几项有先后，不能换（如安全序列）。 */
/* 翻译题：严格对照参考译文（2026-10-14 用户要求，取代以前的"本人自评"）。
   只放过不改变译文本身的差别：大小写、空格多少、标点（含弯/直引号、破折号、连字符）；词一个不能差，顺序不能变。
   缩写也算不同的词：you're ≠ you are。参考译文有几种写法的，在题目上用 accept 列全。 */
const TRANS_WORD_RE = /[A-Za-z0-9'‘’]+/g;
function transTokens(s){ return (String(s==null?"":s).match(TRANS_WORD_RE) || []).map(w=>w.toLowerCase().replace(/['‘’]/g,"")).filter(Boolean); }
function transRefs(q){ return q.accept && q.accept.length ? q.accept : String((q.ans||[])[0]||"").split("|"); }
function gradeTranslation(q, text){
  const u = transTokens(text).join(" ");
  return !!u && transRefs(q).some(r=>transTokens(r).join(" ")===u);
}
// 最长公共子序列：保留两边顺序相同的词或代码片段。只保留两行长度和每格的对齐方向。
function orderedDiff(a, b){
  const n = a.length, m = b.length;
  const directions = new Uint8Array(n*m);
  let next = new Uint32Array(m+1), row = new Uint32Array(m+1);
  for(let i=n-1;i>=0;i--){
    for(let j=m-1;j>=0;j--){
      if(a[i]===b[j]){ row[j] = next[j+1]+1; directions[i*m+j] = 1; }
      else if(next[j]>=row[j+1]){ row[j] = next[j]; directions[i*m+j] = 2; }
      else row[j] = row[j+1];
    }
    [next,row] = [row,next];
  }
  const keepA = new Array(n).fill(false), keepB = new Array(m).fill(false);
  for(let i=0,j=0; i<n && j<m;){
    const direction = directions[i*m+j];
    if(direction===1){ keepA[i]=keepB[j]=true; i++; j++; }
    else if(direction===2) i++; else j++;
  }
  return { keepA, keepB, common:next[0] };
}
function transDiff(mine, ref){ return orderedDiff(transTokens(mine), transTokens(ref)); }
// 原样显示（保留标点），只把 keep[k] 为 false 的第 k 个词包上标记
function markWords(text, keep, cls){
  let k = 0, out = "", last = 0, m;
  const s = String(text||""), re = new RegExp(TRANS_WORD_RE.source, "g");
  while((m = re.exec(s))){
    if(!m[0].replace(/['‘’]/g,"")) continue;
    out += esc(s.slice(last, m.index)) + (keep[k] ? esc(m[0]) : `<mark class="${cls}">${esc(m[0])}</mark>`);
    last = m.index + m[0].length; k++;
  }
  return out + esc(s.slice(last));
}
// 按老师的源码核对。排版空白可变，字符串、头文件名及 C 的词元边界保留。
const CODE_TOKENS = new RegExp([
  String.raw`#\s*include\s*(?<header><[^>\n]+>|"[^"\n]*")`,
  String.raw`(?<comment>//[^\n]*|/\*[\s\S]*?(?:\*/|(?![\s\S])))`,
  String.raw`(?:u8|[LuU])?"(?:\\[^\n]|[^"\\\n])*"|(?:u8|[LuU])?'(?:\\[^\n]|[^'\\\n])*'`,
  String.raw`[A-Za-z_$][\w$]*|(?:[0-9]|\.[0-9])(?:[eEpP][+-]|[A-Za-z0-9_.])*`,
  String.raw`%:%:|>>=|<<=|\.\.\.|##|->|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[*/%+\-&^|]=|<:|:>|<%|%>|%:|[^\s]`
].join("|"), "gu");
function codeSource(value){ return String(value ?? "").replace(/\r\n?/g, "\n"); }
function codeTokens(source){
  const tokens = [];
  for(const match of source.matchAll(CODE_TOKENS)){
    const {header, comment} = match.groups;
    const start = match.index, end = start+match[0].length;
    if(header){
      const keyword = start+match[0].indexOf("include");
      tokens.push({value:"#",start,end:start+1}, {value:"include",start:keyword,end:keyword+7}, {value:header,start:end-header.length,end});
    } else tokens.push({value:comment ? comment.replace(/\s/gu, "") : match[0],start,end});
  }
  return tokens;
}
function gradeQuestion(q, userInputs){
  if(q.codeWriting){
    const actual = codeTokens(codeSource(userInputs?.[0])), expected = codeTokens(codeSource(ansText(q)));
    const ok = actual.length===expected.length && expected.every((token,i)=>token.value===actual[i].value);
    return { allCorrect:ok, assignment:[ok ? 0 : -1] };
  }
  if(q.vocab){ const ok = gradeTranslation(q, (userInputs||[])[0]); return { allCorrect: ok, assignment: [ok ? 0 : -1] }; }
  const key = q.ans || [];
  if(q.unordered) return gradeBlanksSet(userInputs, key, q.seq);
  const g = gradeOrdered(userInputs, key, q.seq);
  (q.anyOrder || []).forEach(group=>{
    const sub = gradeBlanksSet(group.map(i=>userInputs[i]||""), group.map(i=>key[i]), q.seq);
    group.forEach((i,k)=>{ g.assignment[i] = sub.assignment[k]===-1 ? -1 : group[sub.assignment[k]]; });
  });
  g.allCorrect = g.assignment.length>0 && g.assignment.every(a=>a!==-1);
  return g;
}

/* ===================== 小工具 ===================== */
function fmtTime(sec){ sec = Math.max(0, Math.round(sec||0)); const m=Math.floor(sec/60), s=sec%60; return m+"分"+s+"秒"; }
function fmtDate(ts){ const d=new Date(ts); return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`; }
function shuffle(arr){ for(let i=arr.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [arr[i],arr[j]]=[arr[j],arr[i]]; } return arr; }
function pct(a,b){ return b ? Math.round(a/b*100) : 0; }
function firstAns(a){ return String(a).split("|")[0]; }
function ansText(q, sep){
  if(q.type==="mcq") return `${q.correct}. ${(q.options||{})[q.correct]||""}`;
  if(q.type==="essay") return q.ans[0];
  const list = q.ans || [];
  return q.ordered && list.length>1 ? list.map((a,i)=>`(${i+1})${firstAns(a)}`).join("；") : list.map(firstAns).join(sep || "；");
}
/* 填空题的参考答案有两种样式（2026-10-19 用户定，两种都留）：
   一行：老样子「参考答案：a；b；c」，答案之间用「；」（以前是「 / 」，跟代码里的 / 混），每个答案整块不拆——1~4 空的普通题默认用它，紧凑
   逐空：题里每一空前挂编号，下面每空一行、同号同色——空在代码里、或者 5 空及以上默认用它（一行挤不下、分不清哪个是哪一空）
   两种之间点「逐空对照 ▸ / 收成一行 ▴」切换，这次练习里记住每道题选的 */
const LIST_MIN_BLANKS = 5;
const ansView = Object.create(null);
function prefersList(q){ const n = (q.ans||[]).length; return n > 1 && (n >= LIST_MIN_BLANKS || (q.code||"").includes("{{}}")); }
function ansMode(q){ return (q.ans||[]).length < 2 ? "line" : (ansView[q.id] || (prefersList(q) ? "list" : "line")); }
// 一行样式：分号贴在前一个答案后面，换行时不会有一行以「；」开头
function oneLineHtml(items, num){
  return items.map((t,i)=>`<span class="ans-one">${num ? `(${i+1})` : ""}${esc(t)}${i < items.length-1 ? `<span class="ans-sep">；</span>` : ""}</span>`).join("");
}
function ansLineHtml(q){ const list = q.ans || []; return oneLineHtml(list.map(firstAns), q.ordered && list.length > 1); }
/* 「差一点」（2026-10-19 用户要的，判分改严以后配套）：判错的空里，你填的离正确答案只差一点时说清楚差在哪。
   只是提示，照样判错、照样进错题本。比的是规范化以后的写法（空格、大小写、标点不算差别），显示的是原样的字。
   只认两种「差一点」，免得把意思相反的答案也说成差一点（FIFO/LIFO、同步/异步、可再现/不可再现）：
   ① 只差在结尾：少写或多写了一截（并发 → 并发性），不超过答案的 40%（至少容 2 个字）；开头差的（多个「不」）不算
   ② 6 个字以上的长答案（多是代码）里有一两处不一样（编辑距离 ≤ 长度/4）——短答案差一个字往往就是另一个词，不提示 */
const NEAR_EDIT_MIN = 6;
// raw 里最短的开头一段，规范化以后正好等于 target；用来把规范化后算出的差别换回原样的字
function rawRest(raw, target){
  for(let k=0;k<=raw.length;k++) if(normalize(raw.slice(0,k))===target) return raw.slice(k).trim();
  return "";
}
function editDistance(a, b){
  let prev = Array.from({length:b.length+1}, (_,j)=>j);
  for(let i=1;i<=a.length;i++){
    const cur = [i];
    for(let j=1;j<=b.length;j++) cur[j] = Math.min(prev[j]+1, cur[j-1]+1, prev[j-1] + (a[i-1]===b[j-1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function nearText(mine, acceptStr){
  const rawMine = straighten(mine).trim(), u = normalize(rawMine);
  if(!u) return null;
  let best = null;
  for(const opt of straighten(acceptStr).split("|")){
    const rawOpt = opt.trim(), o = normalize(rawOpt);
    if(!o || o===u) continue;
    const room = Math.max(2, Math.ceil(o.length*0.4));
    let text = "", d = Infinity;
    if(o.startsWith(u) && o.length-u.length <= room){ d = o.length-u.length; text = `少了「${rawRest(rawOpt, u)}」`; }
    else if(u.startsWith(o) && u.length-o.length <= room){ d = u.length-o.length; text = `多了「${rawRest(rawMine, o)}」`; }
    else if(o.length >= NEAR_EDIT_MIN){
      const e = editDistance(u, o);
      if(e <= Math.floor(o.length/4)){ d = e; text = `有 ${e} 处不一样`; }
    }
    if(text && !/「」/.test(text) && (!best || d < best.d)) best = { text, d };
  }
  return best;
}
// 每个判错的空：跟哪一个答案比（按位置判的就是同一位置；能互换的就在还没被配上的答案里挑最接近的）
function nearHints(q, userInputs, assignment){
  const key = q.ans || [], used = new Set((assignment||[]).filter(a=>a!==-1));
  return key.map((_,i)=>{
    if(!assignment || assignment[i]!==-1) return null;
    const group = q.unordered ? key.map((_,j)=>j) : ((q.anyOrder||[]).find(g=>g.includes(i)) || [i]);
    let best = null;
    group.filter(j=>!used.has(j)).forEach(j=>{
      const h = nearText((userInputs||[])[i], key[j]);
      if(h && (!best || h.d < best.d)) best = Object.assign(h, { target: j });
    });
    return best;
  });
}
/* 逐空样式（2026-10-19 用户报「a / b / c」一段里分不清哪个是哪一空）：每空一行、带编号。
   判过分的：对的空编号绿、错的红，错的下面写「你填：…」；背题/错题本只列答案。
   题库里用 | 列的其他写法只列跟第一种不止差空格的（Cal(Num1,Num2); 这种只是少个空格，列出来是噪音） */
function ansListHtml(q, userInputs, assignment, allCorrect, hints){
  const list = q.ans || [], many = list.length > 1, judged = !!userInputs;
  const squash = s=>String(s).replace(/\s+/g, "");
  return `<ol class="ans-list">` + list.map((a,i)=>{
    const alts = String(a).split("|"), main = alts[0];
    const extra = alts.slice(1).filter((x,j,arr)=>squash(x)!==squash(main) && arr.findIndex(y=>squash(y)===squash(x))===j);
    const ok = judged ? (assignment ? assignment[i]!==-1 : allCorrect) : true;
    const mine = judged ? String(userInputs[i]||"").trim() : "";
    const h = hints && hints[i];
    const near = h ? `<span class="ans-near">差一点：${h.text}${h.target!==i ? `（接近第 ${h.target+1} 空）` : ""}</span>` : "";
    return `<li class="ans-row ${ok?"ok":"bad"}">${many ? `<span class="ans-no">${i+1}</span>` : ""}<div class="ans-body">`
      + `<span class="ans-main">${esc(main)}</span>`
      + (extra.length ? `<span class="ans-alt">也可写成 ${extra.map(x=>`<span class="v">${esc(x)}</span>`).join("、")}</span>` : "")
      + (ok ? "" : mine ? `<div class="ans-mine">你填：<s>${esc(mine)}</s>${near}</div>` : `<div class="ans-mine none">没填</div>`)
      + `</div></li>`;
  }).join("") + `</ol>`;
}
// 逐空样式下给题里每一空前面挂上编号，跟下面参考答案的编号对上；一行样式下摘掉。
// 只有一空的题不挂；题干自己已经写了 (1)(2) 的（ordered）也不挂，免得两套编号
function numberBlanks(q, on, assignment, allCorrect){
  const inputs = blankInputs();
  inputs.forEach((inp,i)=>{
    const prev = inp.previousElementSibling;
    if(prev && prev.classList.contains("blank-no")) prev.remove();
    if(!on || inputs.length < 2 || q.ordered) return;
    const ok = assignment ? assignment[i]!==-1 : allCorrect;
    inp.insertAdjacentHTML("beforebegin", `<span class="blank-no${ok?"":" bad"}" data-no="${i+1}" aria-hidden="true"></span>`);
  });
}
/* 填空题（非翻译题）的答案框。st = {userInputs, assignment, allCorrect}；不传＝背题，只看答案 */
function renderBlankAnswer(q, st){
  const box = $("answerBox"), judged = !!st, mode = ansMode(q), n = (q.ans||[]).length;
  const allCorrect = judged ? st.allCorrect : true;
  const hints = judged && !allCorrect ? nearHints(q, st.userInputs, st.assignment) : [];
  box.className = "answer-box show " + (allCorrect ? "right" : "wrong") + (mode==="list" ? " as-list" : "");
  const head = judged ? (allCorrect ? "✔ 回答正确" : "✘ 回答有误") : "";
  if(mode==="list"){
    const right = judged && st.assignment ? st.assignment.filter(x=>x!==-1).length : (allCorrect ? n : 0);
    const score = judged && !allCorrect ? `<span class="ans-score">${n} 空对了 ${right} 空</span>` : "";
    box.innerHTML = (head ? `<div class="ans-head">${head}${score}</div>` : `<div class="ans-head">参考答案${q.unordered ? "（不分先后）" : ""}</div>`)
      + (head ? `<div class="ans-cap">参考答案${q.unordered ? "（不分先后）" : ""}</div>` : "")
      + ansListHtml(q, judged ? (st.userInputs||[]) : null, judged ? st.assignment : null, allCorrect, hints);
  } else {
    const near = hints.map((h,i)=>h ? `<div class="ans-near">差一点：你填的「${esc(String(st.userInputs[i]).trim())}」${h.text}</div>` : "").join("");
    box.innerHTML = (head ? head + (allCorrect ? "！ " : "。 ") : "") + `参考答案：<span class="real correct-ans">${ansLineHtml(q)}</span>${near}`;
  }
  numberBlanks(q, mode==="list", judged ? st.assignment : null, allCorrect);
  box.insertAdjacentHTML("beforeend", explanationHtml(q));
  box._toggle = n > 1 ? ()=>{ ansView[q.id] = mode==="list" ? "line" : "list"; renderBlankAnswer(q, st); } : null;
}
/* 双击答案区＝切换一行 / 逐空（2026-10-19 用户要的）。
   切换入口的来回：文字「逐空对照 ▸」→ 右上角 ⇅ 图标 + 双击 → 只留双击（用户：自己知道双击能切，不需要图标提醒，答案框更紧凑）。
   代价已跟用户说清：没有看得见的入口（HIG「Gestures › Custom gestures」不建议手势是唯一方式，这个站只有用户自己用、用户知道这个手势）、
   键盘切不了。答案框紧挨「下一题」，以后若有误切换，收紧下面两个阈值。
   iPhone 上原生 dblclick 不可靠，这里自己按「两次点击相隔 ≤350ms、相距 ≤30px」判断 */
(function(){
  const box = $("answerBox");
  let last = null;
  box.addEventListener("click", e=>{
    if(!box._toggle){ last = null; return; }
    const p = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    if(last && p.t - last.t <= 350 && Math.hypot(p.x - last.x, p.y - last.y) <= 30){ last = null; box._toggle(); }
    else last = p;
  });
  // 电脑上鼠标双击会顺带选中一个词：能切换时拦掉
  box.addEventListener("mousedown", e=>{ if(box._toggle && e.detail > 1) e.preventDefault(); });
})();
// 复习/错题列表里展示的题干：代码块一起带上；没有题干的（听力题）就把选项列出来
// numbered：逐空列答案时，空前面写上 ①②…，跟下面答案的编号对上（题干自己写了 (1)(2) 的不再加）
function plainText(q, numbered){
  let n = 0;
  const blank = ()=>{ n++; return numbered && !q.ordered ? (n <= 20 ? String.fromCharCode(0x245F + n) : `(${n})`) + "____" : "____"; };
  let t = (q.text||"").replace(/\{\{\}\}/g, blank);
  if(q.code) t += (t?"\n":"") + q.code.replace(/\{\{\}\}/g, blank);
  if(!q.text && q.options) t = Object.keys(q.options).map(L=>`${L}. ${q.options[L]}`).join("\n");
  return t;
}
// 词表框：只给英文单词和【标题】加粗；中文释义保持常规字重（微软雅黑没有 600，会被取整成粗体）
function styleWordlist(raw){
  let out = "", last = 0, m; const re = /(【[^】]*】)|([A-Za-z][A-Za-z'-]*)/g;
  while((m = re.exec(raw))){ out += esc(raw.slice(last, m.index)) + `<span class="wl-bold">${esc(m[0])}</span>`; last = re.lastIndex; }
  return out + esc(raw.slice(last));
}

/* 自定义弹窗：替代原生 confirm/alert。原生弹窗长什么样由浏览器/微信内核决定，各设备不一致。
   showConfirm(msg) → Promise<是否点了确定>；showAlert(msg) 只有一个「知道了」 */
function showConfirm(msg, opt){
  opt = opt || {};
  return new Promise(resolve=>{
    $("confirmMsg").textContent = msg;
    const bd = $("confirmBackdrop"), ok = $("confirmOkBtn"), cancel = $("confirmCancelBtn");
    ok.textContent = opt.ok || "确定";
    cancel.hidden = !!opt.alertOnly;
    const before = document.activeElement;
    bd.classList.add("show");
    if(opt.focusCancel) bd.classList.add("confirm-tutor");
    try{ (opt.focusCancel ? cancel : ok).focus({preventScroll:true}); }catch(e){}
    function done(r){ bd.classList.remove("show","confirm-tutor"); try{ if(before && before.focus && document.contains(before)) before.focus({preventScroll:true}); }catch(e){} ok.removeEventListener("click", onOk); cancel.removeEventListener("click", onCancel); resolve(r); }
    function onOk(){ done(true); } function onCancel(){ done(false); }
    ok.addEventListener("click", onOk); cancel.addEventListener("click", onCancel);
  });
}
function showAlert(msg){ return showConfirm(msg, { ok:"知道了", alertOnly:true }); }
function isActive(id){ const n=$(id); return !!n && n.classList.contains("active"); }
function hasShow(id){ const n=$(id); return !!n && n.classList.contains("show"); }

/* ===================== 屏幕切换 ===================== */
function showScreen(name){
  if(name!=="quiz") closeTutor();
  document.querySelectorAll(".screen").forEach(s=>s.classList.remove("active"));
  $("ovBackdrop").classList.remove("show");
  $("screen-"+name).classList.add("active");
  const historyDetail = name==="historydetail";
  $("historyToolbar").hidden = !historyDetail;
  $("resultListToolbar").hidden = name!=="resultlist";
  document.querySelectorAll("nav button").forEach(b=>b.classList.toggle("active", b.dataset.screen===(historyDetail ? "history" : name)));
  document.body.classList.toggle("quizzing", name==="quiz");
  // 答题时标题下面写「正在练习 · 范围」，让人一眼知道在刷哪一科、哪部分（2026-10-15 用户嫌答题页顶栏太窄、看不出在刷什么）
  // 2026-10-21 用户定：本次的对错统计也挪到这一行、接在范围后面（原来在进度条下面，和三个按钮挤成两行）
  $("quizScopeText").textContent = (name==="quiz" && session && session.scopeLabel) ? "正在练习 · " + session.scopeLabel : "";
  // 离开答题页：停表并把已用时间存进进度（不存的话从「进行中的练习」继续时，用时从上次存档那刻算起，中间这段丢了）
  if(name==="quiz") timerResume(); else { const was = !!activeSince; timerPause(); if(was) saveProgress(); }
  syncBackEntry(name);
  if(name==="wrongbook") renderWrongbook();
  if(name==="history") renderHistory();
  if(name==="home"){ renderResumeCard(); renderMarkCard(); }   // 进行中的练习、标记可能刚变了：回到首页一律重画
}
document.querySelectorAll("nav button").forEach(b=>b.addEventListener("click", async ()=>{
  if(isActive("screen-quiz")){
    keepDraftNow();
    if(!await showConfirm("你正在刷题中，确定要切换到其他页面吗？\n放心，当前进度（包括这道题已经填的内容）已自动保存，可以稍后在「开始练习」页点击「继续上次练习」找回。")) return;
  }
  if(b.dataset.screen==="home") renderCatList();
  if(b.dataset.screen==="history" && isActive("screen-historydetail")){ showHistoryList(); return; }
  showScreen(b.dataset.screen);
}));

/* 手机上的"返回"（安卓返回键、iPhone 从左边缘右滑）：以前会直接离开整个科目站。
   现在离开首页时往浏览器历史里垫一条，按返回 = 先关总览抽屉 → 再回到本站首页，第三次才是真的离开。
   进度本来就是实时保存的，所以回首页不用再问。 */
let backArmed = false, backSilent = false;
function syncBackEntry(name){
  if(!window.history || !history.pushState) return;
  if(name !== "home" && !backArmed){ try{ history.pushState({ tikuInner: 1 }, ""); backArmed = true; }catch(e){} }
  else if(name === "home" && backArmed){ backArmed = false; backSilent = true; try{ history.back(); }catch(e){ backSilent = false; } }
}
window.addEventListener("popstate", ()=>{
  if(backSilent){ backSilent = false; return; }          // 是我们自己为了撤掉那一条而退的，不用处理
  if(!backArmed) return;
  if(hasShow("confirmBackdrop") || isActive("screen-overview")){
    // 有浮层：这次返回只用来关浮层，把垫的那一条补回去
    if(hasShow("confirmBackdrop")) ($("confirmCancelBtn").hidden ? $("confirmOkBtn") : $("confirmCancelBtn")).click(); else closeOverview();
    try{ history.pushState({ tikuInner: 1 }, ""); }catch(e){ backArmed = false; }
    return;
  }
  if(isActive("screen-historydetail") || isActive("screen-resultlist")){
    if(isActive("screen-resultlist")) showResultSummary();
    else showHistoryList();
    try{ history.pushState({ tikuInner: 1 }, ""); }catch(e){ backArmed = false; }
    return;
  }
  backArmed = false;
  clearAutoAdvance(); keepDraftNow();
  renderCatList(); showScreen("home");
});
// 答题中点左上角🏠：和旁边三个标签一样先问一句（进度是保存了的，只是别让人被误触带走）
function leaveTo(href){ if(backArmed){ backArmed = false; location.replace(href); } else location.href = href; }
document.querySelector(".home-btn").addEventListener("click", async e=>{
  const href = e.currentTarget.href;
  if(!isActive("screen-quiz")){ if(backArmed){ e.preventDefault(); leaveTo(href); } return; }
  e.preventDefault();
  keepDraftNow();
  if(await showConfirm("你正在刷题中，确定要回到刷题主界面吗？\n放心，当前进度（包括这道题已经填的内容）已自动保存，下次点「继续上次练习」接着做。")) leaveTo(href);
});

/* ===================== 首页：章节选择 ===================== */
function renderCatList(){
  // 重画时保留用户已经取消勾选的章节（旧版一回首页就全部重置成勾选）
  const unchecked = new Set([...document.querySelectorAll(".catChk")].filter(c=>!c.checked).map(c=>c.value));
  const passes = PASSES ? PASSES.counts(CFG.prefix) : {};
  $("catList").innerHTML = CATS.map(cat=>{
    const inCat = Q.filter(q=>q.cat===cat), cnt = inCat.length;
    const dcnt = inCat.filter(isDone).length;
    const wcnt = Object.values(wrongbook).filter(w=>w.cat===cat).length;
    const pcnt = passes[cat] || 0;
    return `<label>
      <input type="checkbox" class="catChk" value="${esc(cat)}"${unchecked.has(cat) ? "" : " checked"}>
      ${esc(cat)}
      <span class="cat-count">${pcnt?`<span class="pass-cnt">✓ 刷完 ${pcnt} 遍</span> · `:""}${cnt}题${dcnt?` · 做过${dcnt}`:""}${wcnt?` · <span class="badge-cnt">${wcnt}错</span>`:""}</span>
    </label>`;
  }).join("");
  renderResumeCard();
  renderMarkCard();
}
/* 开始练习页的「不会的 / 会的」入口：只数上面勾着的分类 */
function renderMarkCard(){
  const card = $("markCard"); if(!card) return;
  const cats = new Set(checkedCats()), pool = Q.filter(q=>cats.has(q.cat));
  const dunno = pool.filter(q=>(markOf(q)||{}).s==="dunno");
  const know = pool.filter(q=>(markOf(q)||{}).s==="know").sort((a,b)=>markOf(a).t - markOf(b).t);   // 最早标「会」的排前面：隔得最久，最该回头看看
  const ago = t=>{ const d = Math.floor((Date.now() - t) / 86400000); return d<=0 ? "今天" : d + " 天前"; };
  const all = Object.keys(marks).length;
  card.innerHTML = `<div class="mark-title">我的标记<span class="mark-sub">${cats.size===CATS.length ? `全部${esc(CFG.catWord)}` : `只数下面勾选的${esc(CFG.catWord)}（${cats.size===1 ? esc([...cats][0]) : cats.size + " 个"}）`}</span></div>
    <div class="mark-entries">
      <button type="button" class="mark-entry dunno" id="markGoDunno"${dunno.length ? "" : " disabled"}><span>✗ 不会的</span><b>${dunno.length}</b><small>${dunno.length ? "点这里专门刷" : "还没有"}</small></button>
      <button type="button" class="mark-entry know" id="markGoKnow"${know.length ? "" : " disabled"}><span>✓ 会的</span><b>${know.length}</b><small>${know.length ? "最早一个是" + ago(markOf(know[0]).t) + "标的" : "还没有"}</small></button>
    </div>
    ${all ? "" : `<div class="mark-empty">做题时点题目右上角的「✓ 会」「✗ 不会」做标记，标过的会出现在这里。</div>`}`;
  const scope = ()=> cats.size===CATS.length ? `全部${CFG.catWord}` : [...cats].join("、");
  $("markGoDunno").onclick = ()=>startQuiz(dunno, scope() + "（不会的）", true);
  $("markGoKnow").onclick = ()=>startQuiz(know, scope() + "（会的，先标的在前）", true);
}
function renderMarkBar(){
  if(!session) return;
  const status = shownMark(markOf(currentQ()), session.answers[session.idx]);
  [["markKnow","know"],["markDunno","dunno"]].forEach(([id, s])=>{ const on = status===s; $(id).classList.toggle("on", on); $(id).setAttribute("aria-pressed", on ? "true" : "false"); });
}
function shownMark(mark, answer){ return mark?.s==="know" && answer?.demoteKnowAt===mark.t ? "dunno" : mark?.s; }
function setMark(s){
  if(!session) return;
  const q = currentQ(), f = FP.get(q.id);
  const answer = session.answers[session.idx];
  let now = null;
  if(updateMarks(m=>{ if(shownMark(m[f], answer)===s){ delete m[f]; } else { m[f] = { s, t: Date.now(), c: q.cat }; now = s; } }) && answer?.demoteKnowAt!==undefined){
    delete answer.demoteKnowAt;
    saveProgress();
  }
  renderMarkBar();
  toast(now==="know" ? "已标记：会" : now==="dunno" ? "已标记：不会" : "已取消标记", 1200);
}
$("markKnow").addEventListener("click", ()=>setMark("know"));
$("markDunno").addEventListener("click", ()=>setMark("dunno"));
$("catList").addEventListener("change", renderMarkCard);
function isDone(q){ return !!doneSet[FP.get(q.id)]; }
function checkedCats(){ return [...document.querySelectorAll(".catChk:checked")].map(c=>c.value); }
$("selAll").onclick = ()=>{ document.querySelectorAll(".catChk").forEach(c=>c.checked=true); renderMarkCard(); };
$("selNone").onclick = ()=>{ document.querySelectorAll(".catChk").forEach(c=>c.checked=false); renderMarkCard(); };
$("selWrongOnly").onclick = ()=>{
  const wrongCats = new Set(Object.values(wrongbook).map(w=>w.cat));
  if(!wrongCats.size){ showAlert("错题本里还没有错题，没有可选的" + CFG.catWord + "。"); return; }   // 旧版会悄悄把所有勾都清掉
  document.querySelectorAll(".catChk").forEach(c=>c.checked = wrongCats.has(c.value));
  renderMarkCard();
};
$("startBtn").onclick = ()=>{
  const cats = checkedCats();
  if(!cats.length){ showAlert("请至少选择一个" + CFG.catWord); return; }
  let pool = Q.filter(q=>cats.includes(q.cat)), label = cats.length===CATS.length ? `全部${CFG.catWord}` : cats.join("、");
  if($("onlyNew").checked){
    pool = pool.filter(q=>!isDone(q)); label += "（没做过的）";
    if(!pool.length){ showAlert("选中的" + CFG.catWord + "里，每道题你都做过了。\n去掉「只练没做过的题」就能再练一遍。"); return; }
    startQuiz(pool, label, true);
    return;
  }
  startQuiz(pool, label, true, practiceSlot(pool, label));
};

/* ===================== 练习会话 ===================== */
let session = null;   // {queue, idx, answers[], elapsed(毫秒), scopeLabel, historyDate?}
let selectedOpt = null;
let activeSince = null;

/* 用时只算真正停在答题页上的时间：切到别的页、锁屏、关掉页面期间都不算。
   旧版存的是「开始时刻」，隔一天再点「继续上次练习」，用时会把隔的这一整天都算进去。 */
function elapsedNow(){ return session ? (session.elapsed||0) + (activeSince ? Date.now()-activeSince : 0) : 0; }
function timerPause(){ if(session && activeSince){ session.elapsed = elapsedNow(); activeSince = null; } }
function timerResume(){ if(session && !activeSince && document.visibilityState !== "hidden") activeSince = Date.now(); }
document.addEventListener("visibilitychange", ()=>{
  if(document.visibilityState === "hidden"){ if(activeSince){ timerPause(); saveProgress(); } }
  else { refreshFromStorage(); if(isActive("screen-quiz")) timerResume(); }
});
// 从"返回"恢复出来的旧页面（往返缓存）、别的页面改了存储：都重新读一遍，别拿内存里的旧数据接着用
window.addEventListener("pageshow", e=>{ if(e.persisted) refreshFromStorage(); });
window.addEventListener("storage", e=>{
  if(!e.key) return refreshFromStorage();                    // 整个存储被清空
  if(e.key === LS_PROGS) return checkStale();                // 别的页面在答题（每打几个字就会存一次草稿）：只看要不要让位，不重画
  if([LS_WRONGBOOK, LS_HISTORY, LS_DONE, LS_MARKS, LS_PASSES].includes(e.key)) refreshFromStorage();
});
function refreshFromStorage(){
  wrongbook = cleanWrongbook(loadJSON(LS_WRONGBOOK, {}));
  historyList = cleanHistory(loadJSON(LS_HISTORY, []));
  backfillPasses();   // 别的设备同步来的旧版练习记录也认一遍（已有的不会重复记，没新的就不写存储）
  doneSet = loadJSON(LS_DONE, {}) || {};
  marks = cleanMarks(loadJSON(LS_MARKS, {}));
  saveCatDone();
  if(checkStale()) return;
  if(isActive("screen-quiz")) renderMarkBar();
  if(isActive("screen-home")) renderCatList();
  if(isActive("screen-wrongbook")) renderWrongbook();
  if(isActive("screen-history")) renderHistory();
  if(isActive("screen-historydetail")) renderHistoryDetail();
}
function checkStale(){
  if(session && !session.finished && isActive("screen-quiz") && someoneElseIsNewer()){
    // 这场练习在别的页面里已经往后做了（或者已经开了新的）：这一页是旧的，再答下去只会把新进度盖掉
    session = null; activeSince = null; clearAutoAdvance();
    renderCatList(); showScreen("home");
    showAlert("这场练习在另一个页面（或另一台设备）上有更新的进度，这一页是旧的。\n已回到首页，在「进行中的练习」里点「继续」接着做。");
    return true;
  }
  return false;
}

/* ===================== 进行中的练习（进度实时存 localStorage） =====================
   2026-10-24 起每个「范围」各存一份（用户报：点「不会的」/ 错题本开一轮，就把主线 278/1742 的进度盖掉了）。
   范围＝开始时的 scopeLabel（「全部DAY」「DAY 3」「全部DAY（不会的）」「错题本练习」…）：同一个入口同一个范围再进来就接着做，
   不同的互不影响。存在 <前缀>_progs = {范围: 进度}；最多 PROG_MAX 份，超了删最久没碰的那份（会提示）。
   「不会的」「错题本」这类名单会变的：一轮开始时的那批题冻结，中途新标的下一轮「重新开始」才算进来（用户定）。
   旧版的单份存档 <前缀>_inprogress 打开时并进来（不丢那份进度）。 */
const LS_PROGS = CFG.prefix+"_progs", PROG_MAX = 10;
// 存档上带「是哪个页面存的（sid）」和「什么时候存的」：别的页面存过更新的，就轮不到这一页去覆盖
const PAGE_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
function loadProgs(){
  const m = loadJSON(LS_PROGS, {}), out = {};
  if(m && typeof m === "object" && !Array.isArray(m)) Object.keys(m).forEach(k=>{ if(m[k] && typeof m[k] === "object") out[k] = m[k]; });
  return out;
}
(function migrateSingle(){
  const old = loadJSON(LS_INPROGRESS, null);
  if(!old || typeof old !== "object") return;
  const label = typeof old.scopeLabel === "string" && old.scopeLabel ? old.scopeLabel : "上次的练习";
  const all = loadProgs();
  if(!all[label] || num(all[label].savedAt) < num(old.savedAt)) all[label] = old;
  if(saveJSON(LS_PROGS, all)){ try{ localStorage.removeItem(LS_INPROGRESS); }catch(e){} syncChanged(LS_INPROGRESS); }
})();
function someoneElseIsNewer(){
  if(!session || !session.slot) return false;
  const s = loadProgs()[session.slot];
  return !!(s && s.sid && s.sid !== session.sid && num(s.savedAt) > num(session.savedAt));
}
function saveProgress(){
  if(!session || session.finished) return;
  if(someoneElseIsNewer()) return;
  session.savedAt = Date.now();
  const all = loadProgs();
  all[session.slot] = {
    ids: session.queue.map(q=>q.id), fps: session.queue.map(fp),
    answers: session.answers, drafts: session.drafts || {}, idx: session.idx, elapsed: elapsedNow(),
    scopeLabel: session.scopeLabel, historyDate: session.historyDate || null,
    sid: session.sid, savedAt: session.savedAt, tutorRoundId: session.tutorRoundId
  };
  const keys = Object.keys(all);
  if(keys.length > PROG_MAX){
    const drop = keys.filter(k=>k!==session.slot).sort((a,b)=>num(all[a].savedAt)-num(all[b].savedAt))[0];
    delete all[drop];
    toast(`进行中的练习最多留 ${PROG_MAX} 份，最久没碰的「${drop}」已删掉`, 3600);
  }
  saveJSON(LS_PROGS, all);
}
function clearProgress(slot, owner){
  const all = loadProgs();
  if(!all[slot] || (owner && all[slot].sid!==owner)) return true;
  delete all[slot]; return saveJSON(LS_PROGS, all);
}
function practiceSlot(questionPool, scopeLabel){
  const all = loadProgs();
  let match;
  for(const [slot, saved] of Object.entries(all)){
    if((saved.scopeLabel || slot)!==scopeLabel || !Array.isArray(saved.ids) || saved.ids.length!==questionPool.length) continue;
    const ids = new Set(saved.ids);
    if(questionPool.every(q=>ids.has(q.id)) && (!match || num(saved.savedAt)>num(all[match].savedAt))) match = slot;
  }
  if(match) return match;
  const occupied = slot=>Object.prototype.hasOwnProperty.call(all, slot);
  if(!occupied(scopeLabel)) return scopeLabel;
  // 同名旧题单保留自己的存档。题数只用于命名，续练之前仍核对全部题目。
  const base = `${scopeLabel}（${questionPool.length}题）`;
  let slot = base;
  for(let n=2; occupied(slot); n++) slot = `${base} #${n}`;
  return slot;
}
function loadSaved(slot){
  const s = loadProgs()[slot];
  if(!s || !Array.isArray(s.ids) || !Array.isArray(s.answers)) return null;
  const queue = s.ids.map(id=>QBYID[id]);
  const bad = queue.some(q=>!q) || (Array.isArray(s.fps) && queue.some((q,i)=>fp(q)!==s.fps[i]));
  if(bad || typeof s.idx!=="number" || s.idx<0 || s.idx>=queue.length){ clearProgress(slot); return null; }   // 题库改过、对不上：作废，不硬凑
  return { queue, saved: s };
}
function resumeSlot(slot){
  const r = loadSaved(slot); if(!r) return false;
  const { queue, saved } = r;
  // 老版本存的是 startTime 而不是 elapsed：没法知道中间离开了多久，只好从 0 接着计
  for(const k in ansView) delete ansView[k];
  session = { queue, idx: saved.idx, answers: saved.answers, drafts: (saved.drafts && typeof saved.drafts==="object") ? saved.drafts : {},
    elapsed: saved.elapsed||0, scopeLabel: saved.scopeLabel || slot, slot, historyDate: saved.historyDate||null, sid: newSid(), savedAt: Date.now(),
    tutorRoundId: saved.tutorRoundId || saved.sid };
  activeSince = null;
  showScreen("quiz"); renderQuestion();
  return true;
}
function renderResumeCard(){
  const card = $("resumeCard"), all = loadProgs();
  const rows = Object.keys(all).map(slot=>({ slot, r: loadSaved(slot) })).filter(x=>x.r)
    .sort((a,b)=>num(b.r.saved.savedAt)-num(a.r.saved.savedAt));
  if(!rows.length){ card.hidden = true; $("resumeList").innerHTML = ""; return; }
  card.hidden = false;
  // 第一行（最近碰过的）的按钮沿用旧 id，旧的测试照样能用
  $("resumeList").innerHTML = rows.map(({slot, r}, i)=>{
    const n = r.saved.answers.filter(Boolean).length;
    return `<div class="resume-row" data-slot="${esc(slot)}">
      <div class="resume-info"><div class="resume-scope">${esc(r.saved.scopeLabel || slot)}</div>
        <div class="resume-sub">已完成 ${n}/${r.queue.length} 题</div></div>
      <div class="resume-btns">
        <button class="btn secondary resume-restart"${i ? "" : ` id="resumeRestartBtn"`}>重新开始</button>
        <button class="btn resume-continue"${i ? "" : ` id="resumeContinueBtn"`}>继续</button>
        <button class="resume-del" aria-label="删除这份进度" title="删除这份进度">✕</button>
      </div></div>`;
  }).join("");
  $("resumeList").querySelectorAll(".resume-row").forEach(row=>{
    const slot = row.dataset.slot, r = loadSaved(slot); if(!r) return;
    const n = r.saved.answers.filter(Boolean).length, name = r.saved.scopeLabel || slot;
    row.querySelector(".resume-continue").onclick = ()=>resumeSlot(slot);
    // 「重新开始」「删除」会丢掉已经答过的进度：答过题就先问一句
    row.querySelector(".resume-restart").onclick = async ()=>{
      if(n && !await showConfirm(`「${name}」已经答了 ${n}/${r.queue.length} 题。\n重新开始会从第 1 题开始，这份进度会清掉，确定吗？\n（错题本、做过的题、标记都不受影响）`)) return;
      startQuiz(r.queue, name, false, slot);
    };
    row.querySelector(".resume-del").onclick = async ()=>{
      if(n && !await showConfirm(`删除「${name}」这份进度（已答 ${n}/${r.queue.length} 题）？\n错题本、做过的题、标记都不受影响。`)) return;
      clearProgress(slot); renderResumeCard();
    };
  });
}
let sidCounter = 0;
function newSid(){ return PAGE_ID + "-" + (++sidCounter); }

const QUESTION_GROUPS = ["单选题", "判断题", "填空题", "简答题", "编程题"];
function questionGroup(q){
  if(q.group) return q.group;
  if(q.type==="mcq") return "单选题";
  return CFG.programmingCat && q.cat===CFG.programmingCat ? "编程题" : "填空题";
}

/* fromEntry＝从入口（开始练习 / 不会的 / 错题本…）进来：这个范围有没做完的进度就接着做，不覆盖。
   false＝明确要从头来（重新开始、结果页的重练）：覆盖这个范围的那一份 */
async function startQuiz(questionPool, scopeLabel, fromEntry, slot=scopeLabel){
  if(fromEntry){
    const r = loadSaved(slot);
    if(r && r.saved.answers.some(Boolean)){
      resumeSlot(slot);
      toast(`「${scopeLabel}」上次做到第 ${r.saved.idx+1} 题，接着做。想从头来：在「进行中的练习」里点「重新开始」`, 3600);
      return;
    }
  }
  const random = (document.querySelector('input[name="order"]:checked')||{}).value === "random";
  // 各题型各成一段，随机只打乱组内顺序
  const pool = CFG.sourceOrder && !random ? questionPool.slice() : QUESTION_GROUPS.flatMap(name=>{
    const group = questionPool.filter(q=>questionGroup(q)===name);
    if(random && group.length) shuffle(group);
    return group;
  });
  activeSince = null;
  for(const k in ansView) delete ansView[k];   // 「逐空对照」切换只记这一次练习
  session = { queue: pool, idx: 0, answers: new Array(pool.length).fill(null), drafts: {}, elapsed: 0, scopeLabel, slot, sid: newSid(), savedAt: Date.now() };
  showScreen("quiz"); renderQuestion();
}
function currentQ(){ return session.queue[session.idx]; }
function sessionStats(){
  let correct=0, wrong=0;
  session.answers.forEach(a=>{ if(a){ a.allCorrect ? correct++ : wrong++; } });
  return { correct, wrong, answered: correct+wrong, total: session.queue.length };
}
function renderStats(){
  const s = sessionStats();
  $("quizProgressText").textContent = `${session.idx+1}/${s.total}`;
  $("quizProgressFill").style.width = `${(session.idx+1)/s.total*100}%`;   // 旧版是 idx/total，到最后一题也到不了满格
  $("quizScoreText").textContent = ` · 对${s.correct} 错${s.wrong} · 已答${s.answered} 未答${s.total-s.answered}`;
}

/* ===================== 快速模式（单选题选中即提交，选对自动跳题） ===================== */
let examMode = HAS_MCQ && (lsGet(LS_EXAMMODE) ?? "true") === "true";   // 存的是字符串，必须显式比较
let autoAdvanceTimer = null;
function applyModeToggleUI(){
  const btn = $("modeToggleBtn"); if(!btn) return;
  btn.textContent = examMode ? "⚡快速模式" : "✍️手动模式";
  btn.classList.toggle("manual", !examMode);
}
function clearAutoAdvance(){ if(autoAdvanceTimer){ clearTimeout(autoAdvanceTimer); autoAdvanceTimer = null; } }
function scheduleAutoAdvance(idxAtSubmit){
  clearAutoAdvance();
  if(!$("tutorPanel").hidden) return;
  autoAdvanceTimer = setTimeout(()=>{
    autoAdvanceTimer = null;
    if(session && isActive("screen-quiz") && session.idx===idxAtSubmit && session.idx < session.queue.length-1){ session.idx++; renderQuestion(); }
  }, EXAM_AUTOADVANCE_DELAY);
}
if($("modeToggleBtn")){
  $("modeToggleBtn").onclick = ()=>{
    examMode = !examMode;
    try{ localStorage.setItem(LS_EXAMMODE, examMode ? "true" : "false"); }catch(e){}
    syncChanged(LS_EXAMMODE);
    applyModeToggleUI();
  };
  applyModeToggleUI();
}

/* ===================== 背题模式（直接看答案，不计对错、不进错题本） ===================== */
let recite = lsGet(LS_RECITE) === "true";
function applyReciteUI(){
  const btn = $("reciteBtn");
  btn.textContent = recite ? "📖背题中" : "📖背题";
  btn.classList.toggle("manual", !recite);
  document.body.classList.toggle("reciting", recite);
}
$("reciteBtn").onclick = ()=>{
  recite = !recite;
  try{ localStorage.setItem(LS_RECITE, recite ? "true" : "false"); }catch(e){}
  syncChanged(LS_RECITE);
  applyReciteUI();
  if(session && isActive("screen-quiz")) renderQuestion();
};
applyReciteUI();

/* 另一台设备的改动同步过来了（tiku-sync.js 落地后发这个事件）：两个开关重读一遍，错题本/记录/做过的题/进度交给 refreshFromStorage */
window.addEventListener("tiku-sync-applied", ()=>{
  const em = HAS_MCQ && (lsGet(LS_EXAMMODE) ?? "true") === "true", rc = lsGet(LS_RECITE) === "true";
  if(em !== examMode){ examMode = em; if($("modeToggleBtn")) applyModeToggleUI(); }
  if(rc !== recite){ recite = rc; applyReciteUI(); if(session && isActive("screen-quiz")) renderQuestion(); }
  refreshFromStorage();
});

/* ===================== 出题 ===================== */
function blankHtml(q, idx){
  // 手机别自作主张：不要首字母大写、不要自动改词、不要拼写检查（代码和单词会被改坏）
  const noFix = `autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"`;
  if(q.codeWriting) return `<textarea class="blank-input trans-area code-writing-input" data-idx="${idx}" rows="12" wrap="off" aria-label="你的 C 代码" placeholder="从第一行开始写完整 C 程序…" ${noFix}></textarea><span class="reset-size-btn">⇕ 恢复</span>`;
  if(q.vocab || q.type==="essay") return `<textarea class="blank-input trans-area" data-idx="${idx}" rows="5" placeholder="${q.vocab ? "请在此输入英语翻译…" : "请输入简答题答案…"}" ${noFix}></textarea><span class="reset-size-btn">⇕ 恢复</span>`;
  return `<span class="blank-input" role="textbox" aria-label="第${idx+1}空" data-idx="${idx}" contenteditable="${EDITABLE}" inputmode="text" ${noFix}></span>`;
}
function blankInputs(){ return [...document.querySelectorAll("#qText .blank-input, #qCode .blank-input")]; }
/* 填空的空＝题干里的一条横线（2026-10-18 用户看对比图选的 B）：以前是单行 <input>，最宽 22 个字，
   长一点的中文/英文就截在框里看不全。换成可编辑的行内 span：随字变长、到行尾自动折行，像纸质卷子。
   补上 value / disabled 两个属性，判分、草稿、测试照旧按输入框的用法读写。 */
const EDITABLE = (()=>{ try{ const d = document.createElement("span"); d.contentEditable = "plaintext-only"; return d.contentEditable==="plaintext-only" ? "plaintext-only" : "true"; }catch(e){ return "true"; } })();
function initBlank(el){
  if(el.tagName!=="SPAN" || "value" in el) return;
  // 空着或只剩空格时挂 is-empty，显示占位横线（:empty 认不出只剩空格的，那样会缩成一小截点不着）
  const sync = ()=>{ el.classList.toggle("is-empty", !el.textContent.trim()); };
  Object.defineProperty(el, "value", { get(){ return el.textContent.replace(/[\r\n]+/g, " "); }, set(v){ el.textContent = v==null ? "" : String(v); sync(); } });
  Object.defineProperty(el, "disabled", {
    get(){ return el.getAttribute("contenteditable")==="false"; },
    set(v){ el.setAttribute("contenteditable", v ? "false" : EDITABLE); el.setAttribute("aria-disabled", v ? "true" : "false"); }
  });
  // 空里不许换行：拖进来的多行文字、拦漏了的回车最后都在这里收成一行（删光后浏览器留的 <br> 也一并清掉）
  el.addEventListener("input", ()=>{
    if(el.querySelector("*") || /[\r\n]/.test(el.textContent)){
      el.textContent = el.innerText.replace(/[\r\n]+/g, " ").replace(/ $/, "");
      if(document.activeElement===el) focusBlank(el);
    }
    sync();
  });
  // 粘贴只要纯文字，多行并成一行
  el.addEventListener("paste", e=>{
    e.preventDefault();
    const t = ((e.clipboardData || window.clipboardData).getData("text") || "").replace(/[\r\n]+/g, " ");
    document.execCommand("insertText", false, t);
  });
  sync();
}
const AUTO_FOCUS = window.matchMedia ? matchMedia("(hover:hover) and (pointer:fine)") : { matches: true };
// 程序聚焦（翻到下一题、回车跳下一空）：光标放在已填内容的末尾，不放开头；下一空在屏幕外/键盘后面时滚过去
function focusBlank(el){
  el.focus();
  if(el.tagName!=="SPAN") return;
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
}
/* 还没提交的内容也要记下来：以前换一题、滑一下、切个标签，填到一半的十几个空就全没了 */
let draftTimer = null;
function keepDraft(){
  if(!session || session.answers[session.idx]) return;
  const q = currentQ();
  if(q.type==="mcq"){ if(selectedOpt) session.drafts[session.idx] = { opt: selectedOpt }; }
  else {
    const vals = blankInputs().map(i=>i.value);
    if(vals.some(v=>v)) session.drafts[session.idx] = vals; else delete session.drafts[session.idx];
  }
  clearTimeout(draftTimer); draftTimer = setTimeout(saveProgress, 400);
}
function keepDraftNow(){ if(session && isActive("screen-quiz")){ keepDraft(); clearTimeout(draftTimer); saveProgress(); } }
const tutorAssets = new URL(".", document.currentScript.src);
const tutorStamp = new URL(document.currentScript.src).search;
const tutorWide = matchMedia("(min-width: 68rem) and (hover: hover) and (pointer: fine)");
const quizAssetLoads = new Map();
var tutorState, tutorRenderer, tutorRendererReady, tutorUnlockRequest, tutorAfterUnlock, tutorUnlockFocus, tutorDeviceId;

function loadQuizAsset(name){
  if (!quizAssetLoads.has(name)) quizAssetLoads.set(name, new Promise(resolve => {
    const script = document.createElement("script");
    script.src = new URL(name + ".js" + tutorStamp, tutorAssets);
    script.onload = () => resolve();
    script.onerror = () => { quizAssetLoads.delete(name); resolve(); };
    document.head.append(script);
  }));
  return quizAssetLoads.get(name);
}

function loadTutorRenderer(){
  return tutorRenderer ??= Promise.all(["marked", "purify", "katex", "highlight", "tutor-render"].map(loadQuizAsset))
    .then(() => { tutorRendererReady = true; });
}

function tutorEndpoint(){
  return location.hostname.endsWith(".github.io") || location.hostname === "tiku-five.vercel.app"
    ? "https://tk.wbztl.xyz/api/tutor" : "/api/tutor";
}

async function tutorRequest(payload, signal, token){
  const headers = {"Content-Type":"application/json"};
  if(token) headers.Authorization = "Bearer " + token;
  const body = JSON.stringify(payload);
  try {
    return await fetch(tutorEndpoint(), {method:"POST",signal,headers,body});
  } catch(error) {
    signal.throwIfAborted();
    throw Error("未能连接 AI 服务，请稍后重试。",{cause:error});
  }
}

function tutorScope(){
  const sync = window.TikuSync?.client;
  if(sync?.active() && sync.code) return {type:"sync", id:sync.code};
  const key = "tiku_tutor_device";
  try { tutorDeviceId = localStorage.getItem(key) || tutorDeviceId; } catch {}
  if(!/^[a-f0-9]{64}$/.test(tutorDeviceId || "")){
    tutorDeviceId = Array.from(crypto.getRandomValues(new Uint8Array(32)), x=>x.toString(16).padStart(2,"0")).join("");
    try { localStorage.setItem(key, tutorDeviceId); } catch {}
  }
  return {type:"device", id:tutorDeviceId};
}

function setTutorPanel(open, restoreFocus = false){
  const panel = $("tutorPanel"), toggle = $("tutorToggle");
  panel.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.textContent = open ? "收起 AI" : "问 AI";
  if(!open){
    tutorState?.request?.abort();
    if($("tutorUnlock").open) $("tutorUnlock").close();
    if(restoreFocus) toggle.focus({preventScroll:true});
    return;
  }
  clearAutoAdvance();
  loadTutorRenderer();
}

function loadTutorPanels(key){
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if(saved && typeof saved==="object" && !Array.isArray(saved)) return saved;
  } catch {}
  return {};
}

function saveTutorPanelPreference(state, open){
  const { panelKey, preferences, questionKey } = state;
  if(preferences[questionKey]===open) return;
  preferences[questionKey] = open;
  try { sessionStorage.setItem(panelKey, JSON.stringify(preferences)); } catch {}
}

function setQuestionTutorPanel(open, restoreFocus = false){
  // 只有本轮实际发起过请求的题才有开合记录。仅打开面板不会建立记录。
  if(tutorState && typeof tutorState.preferences[tutorState.questionKey]==="boolean") saveTutorPanelPreference(tutorState, open);
  setTutorPanel(open, restoreFocus);
}

function placeTutor(){
  const panel = $("tutorPanel");
  const target = $(tutorWide.matches ? "tutorDock" : "tutorInline");
  if(panel.parentElement === target) return;
  const focused = panel.contains(document.activeElement) ? document.activeElement : null;
  target.append(panel);
  focused?.focus({preventScroll:true});
}

function fitTutorUnlock(){
  const dialog = $("tutorUnlock");
  if(!dialog.open) return;
  const viewport = window.visualViewport;
  const keyboard = document.activeElement === $("tutorToken");
  dialog.style.setProperty("--tutor-visible-height", keyboard && viewport ? viewport.height + "px" : "100dvh");
  dialog.style.setProperty("--tutor-visible-top", keyboard && viewport ? viewport.offsetTop + "px" : "0px");
}

function openTutorUnlock(after){
  const dialog = $("tutorUnlock");
  tutorAfterUnlock = after;
  if(dialog.open) return;
  tutorUnlockFocus = document.activeElement;
  $("tutorUnlockNote").textContent = tutorScope().type === "sync"
    ? "解锁后，使用这个同步码的设备都可以问 AI。"
    : "解锁后，此浏览器会记住授权。";
  $("tutorUnlockStatus").textContent = "";
  $("tutorToken").value = "";
  dialog.showModal();
  $("tutorUnlockCancel").focus({preventScroll:true});
  fitTutorUnlock();
}

function setupTutor(){
  const dialog = $("tutorUnlock"), topbar = document.querySelector(".topbar");
  placeTutor();
  tutorWide.addEventListener("change", placeTutor);
  const progress = document.querySelector("#screen-quiz .progress-wrap");
  const resize = new ResizeObserver(() => {
    const appStyle = topbar.parentElement.style;
    const top = topbar.offsetHeight;
    const extra = progress.offsetHeight + parseFloat(getComputedStyle(progress).marginBottom)
      + parseFloat(getComputedStyle(progress.closest("main")).paddingTop);
    appStyle.setProperty("--tutor-top", top + "px");
    appStyle.setProperty("--tutor-headroom", (top + extra) + "px");
  });
  resize.observe(topbar);
  resize.observe(progress);
  $("tutorToggle").onclick = () => setQuestionTutorPanel($("tutorPanel").hidden);
  $("tutorClose").onclick = () => setQuestionTutorPanel(false, true);
  $("tutorUnlockCancel").onclick = () => dialog.close();
  window.visualViewport?.addEventListener("resize", fitTutorUnlock);
  window.visualViewport?.addEventListener("scroll", fitTutorUnlock);
  dialog.addEventListener("focusin", fitTutorUnlock);
  dialog.addEventListener("touchmove", event => {
    if(dialog.scrollHeight <= dialog.clientHeight || !dialog.contains(event.target) || event.target === dialog) event.preventDefault();
  }, {passive:false});
  dialog.addEventListener("close", () => {
    if(dialog.open) return;
    tutorUnlockRequest?.abort();
    tutorAfterUnlock = null;
    $("tutorToken").value = "";
    if(!$("tutorPanel").hidden) tutorUnlockFocus?.focus({preventScroll:true});
  });
  $("tutorUnlockForm").onsubmit = async event => {
    event.preventDefault();
    const token = $("tutorToken").value.trim();
    if(!token || tutorUnlockRequest) return;
    const controller = tutorUnlockRequest = new AbortController();
    const scope = tutorScope();
    $("tutorUnlockSave").disabled = true;
    $("tutorUnlockStatus").textContent = "正在验证…";
    try {
      const response = await tutorRequest({action:"unlock",scope},controller.signal,token);
      if(!response.ok) throw Error(response.status === 401 ? "解锁码不正确，请重试。" : "暂时无法保存授权，请稍后重试。");
      if(controller.signal.aborted || !dialog.open) return;
      if(JSON.stringify(scope) !== JSON.stringify(tutorScope())) throw Error("同步设置已变更，请重新解锁。");
      const proceed = tutorAfterUnlock;
      dialog.close();
      proceed?.();
    } catch(error){
      if(!controller.signal.aborted) $("tutorUnlockStatus").textContent = error.message;
    } finally {
      tutorUnlockRequest = null;
      $("tutorUnlockSave").disabled = false;
    }
  };
  const input = $("tutorAsk");
  let composedAt = -Infinity;
  input.addEventListener("compositionend", () => { composedAt = performance.now(); });
  input.addEventListener("keydown", event => {
    if(event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if(performance.now() - composedAt > 500) $("tutorAskForm").requestSubmit();
  });
}
setupTutor();

function closeTutor(){
  setTutorPanel(false);
  tutorState = null;
}

async function readTutorStream(response, signal, onChoice){
  if(!response.body) throw Error("没有收到 AI 的回答，请重试。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", completed = false, finish = "";
  function process(line){
    if(!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if(!data) return;
    if(data === "[DONE]"){ completed = true; return; }
    const packet = JSON.parse(data);
    if(packet.error) throw Error(({
      tutor_web:"联网检索暂时失败，请重试。",
      tutor_throttled:"请求较多，请稍后再试。",
      tutor_timeout:"AI 等待超时，请重试。"
    })[packet.error.code] || "服务暂时无法完成回答。");
    const choice = packet.choices?.[0];
    if(!choice) return;
    if(choice.finish_reason) finish = choice.finish_reason;
    onChoice(choice);
  }
  try {
    while(!completed){
      const {value, done} = await reader.read().catch(error => {
        signal.throwIfAborted();
        throw Error("接收 AI 回答时连接中断，请重试。",{cause:error});
      });
      signal.throwIfAborted();
      if(done){
        buffer += decoder.decode();
        if(buffer) process(buffer);
        break;
      }
      buffer += decoder.decode(value,{stream:true});
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for(const line of lines){
        process(line);
        if(completed) break;
      }
    }
    if(!completed || !["stop","length"].includes(finish)) throw Error("未收到完整回答，请重试。");
    return finish;
  } finally {
    reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

function mountTutor(q){
  if(tutorState?.practice === session && tutorState.index === session.idx) return;
  setTutorPanel(false, $("tutorPanel").contains(document.activeElement) || $("tutorUnlock").open);
  const fingerprint = FP.get(q.id);
  const key = "tutor-v1/" + location.pathname + "/" + fingerprint;
  // sid 会在续练时用于区分页面，面板状态跟随本轮，不跟着 sid 一起换。
  const roundId = session.tutorRoundId ||= session.sid || newSid();
  const panelKey = "tutor-panels-v3/" + location.pathname + "/" + roundId;
  const preferences = session.tutorPanels ??= loadTutorPanels(panelKey);
  const questionKey = q.id + "/" + fingerprint;
  let history = [];
  try { history = JSON.parse(sessionStorage.getItem(key) || "[]"); } catch {}
  if(!Array.isArray(history)) history = [];
  const savedRounds = history.at(-1)?.roundNumber;
  let rounds = Math.max(Math.floor(history.length / 2), Number.isSafeInteger(savedRounds) ? savedRounds : 0);
  const state = tutorState = {practice:session, index:session.idx, panelKey, preferences, questionKey, history, request:null, retry:null};
  const log = $("tutorLog"), status = $("tutorStatus");
  const askInput = $("tutorAsk"), webInput = $("tutorWeb"), clearButton = $("tutorClear");
  log.replaceChildren();
  $("tutorQuestion").textContent = "第 " + (session.idx + 1) + " 题";
  status.textContent = askInput.value = "";
  webInput.checked = false;
  let follow = true;
  const explainPrompt = "请结合我的作答讲解本题。";
  function stick(){ if(follow) log.scrollTop = log.scrollHeight; }
  log.onscroll = () => { follow = log.scrollHeight - log.clientHeight - log.scrollTop < 36; };
  function updateThread(){
    $("tutorRounds").textContent = rounds + " 轮";
    clearButton.disabled = !log.firstElementChild;
  }
  function busy(active){
    for(const id of ["tutorSend","tutorExplain","tutorHint","tutorPitfalls"]) $(id).disabled = active;
    $("tutorSend").hidden = active;
    $("tutorStop").hidden = !active;
    for(const btn of log.querySelectorAll(".tutor-retry")) btn.disabled = active;
  }
  function row(role, content){
    const el = document.createElement("div");
    el.className = "tutor-row tutor-" + role;
    const body = document.createElement("div");
    body.className = role === "assistant" ? "tutor-answer" : "tutor-prompt";
    body.textContent = content;
    el.append(body);
    log.append(el);
    return {el, body};
  }
  function paint(body, text, final){
    if(tutorRendererReady && window.TikuTutorRender) window.TikuTutorRender.answer(body,text,final);
    else { body.textContent = text; body.classList.add("tutor-plain"); }
  }
  function prependReference(item) {
    const answer = ansText(q);
    if(!answer) return;
    const card = document.createElement("div");
    card.className = "tutor-reference";
    const label = document.createElement("strong");
    label.textContent = "题库参考答案";
    const text = document.createElement(q.codeWriting ? "pre" : "div");
    text.textContent = answer;
    card.append(label, text);
    item.el.prepend(card);
  }
  function showReply(turn, {el, body}){
    paint(body, turn.content, true);
    if(turn.web && window.TikuTutorRender) el.append(window.TikuTutorRender.sources(turn,body));
  }
  const restored = [];
  for(const [index,message] of history.entries()){
    const item = row(message.role, message.content);
    if(message.role === "assistant"){
      const prompt = history[index-1];
      if(prompt?.mode === "explain" || (prompt?.mode === undefined && prompt?.content === explainPrompt)) prependReference(item);
      restored.push([message,item]);
    }
  }
  if(restored.length) loadTutorRenderer().then(() => {
    if(tutorState !== state) return;
    for(const [message,item] of restored){
      if(item.el.parentNode === log) showReply(message,item);
    }
    stick();
  });
  stick();
  updateThread();
  busy(false);
  clearButton.onclick = async () => {
    if(!log.firstElementChild || hasShow("confirmBackdrop")) return;
    if(!await showConfirm("清空这道题在当前标签页里的所有 AI 对话？", {ok:"清空",focusCancel:true})) return;
    if(state !== tutorState || $("tutorPanel").hidden) return;
    try { sessionStorage.removeItem(key); }
    catch { status.textContent = "浏览器未能清空本题对话，请重试。"; return; }
    const request = state.request;
    state.request = null;
    state.retry = null;
    request?.abort();
    history.length = 0;
    rounds = 0;
    log.replaceChildren();
    updateThread();
    busy(false);
    status.textContent = "已清空本题对话。";
    $("tutorHint").focus({preventScroll:true});
  };
  $("tutorStop").onclick = () => state.request?.abort();
  function contextForTurn(){
    const answer = session.answers[session.idx];
    const draft = selectedOpt || [...document.querySelectorAll("#screen-quiz .blank-input")].map(el=>el.value ?? el.textContent);
    const type = q.vocab ? "翻译题" : CFG.wordlist ? "选词填空" : questionGroup(q);
    return JSON.stringify({科目:CFG.title, 题型:type, 题目:q,
      作答状态:answer ? "已提交" : recite ? "背题" : "未提交", 作答:answer || draft});
  }
  function recentHistory(){
    let bytes = 0, start = history.length;
    const encoder = new TextEncoder();
    while(start > 0 && start > history.length - 24){
      bytes += encoder.encode(JSON.stringify(history.slice(start - 2,start))).length;
      if(bytes > 245000) break;
      start -= 2;
    }
    return history.slice(start).map(({role,content,server_tool_calls,reasoning_content})=>({role,content,server_tool_calls,reasoning_content}));
  }
  function send(prompt, mode = "free"){
    const question = prompt.trim();
    if(!question) return;
    const web = webInput.checked;
    const retry = state.retry;
    const turn = retry?.prompt === question && retry.web === web && retry.mode === mode
      ? retry : {prompt:question, mode, web, context:contextForTurn()};
    return ask(turn, mode === "free");
  }
  async function ask(turn, fromComposer = false){
    if(state.request || state !== tutorState || $("tutorPanel").hidden || $("tutorUnlock").open) return;
    const controller = state.request = new AbortController();
    saveTutorPanelPreference(state, true);
    const isCurrent = () => state === tutorState && state.request === controller;
    if(fromComposer) askInput.value = "";
    turn.answer?.el.remove();
    turn.question?.el.remove();
    turn.question = turn.answer = null;
    state.retry = null;
    busy(true);
    clearAutoAdvance();
    status.textContent = "正在连接…";
    const reply = {role:"assistant",content:"",web:turn.web};
    const message = {role:"user",content:turn.prompt,mode:turn.mode};
    let renderTimer, finalReasoning = "", finish;
    follow = true;
    turn.question = row("user",turn.prompt);
    turn.answer = row("assistant","");
    const explaining = turn.mode === "explain";
    if(explaining) prependReference(turn.answer);
    updateThread();
    if(explaining) log.scrollTop += turn.answer.el.getBoundingClientRect().top - log.getBoundingClientRect().top - 8;
    else stick();
    try {
      const result = await tutorRequest({
        scope:tutorScope(),context:turn.context,question:turn.prompt,mode:turn.mode,
        history:recentHistory(),web:turn.web,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone
      },controller.signal);
      if(!isCurrent()) return;
      controller.signal.throwIfAborted();
      if(result.status === 401){
        openTutorUnlock(() => { if(state.retry === turn) ask(turn); });
        throw Error("请解锁 AI 助教后重试。");
      }
      if(!result.ok) throw Error(({503:"AI 暂时不可用，请稍后重试。",429:"请求较多，请稍后再试。",504:"AI 等待超时，请重试。",400:"对话过长或请求无效。"})[result.status] || "连接失败，请稍后重试。");
      status.textContent = "正在准备讲解…";
      finish = await readTutorStream(result,controller.signal,choice => {
        if(!isCurrent()) return;
        const tool = choice.server_tool_event;
        if(tool?.type === "call_started") status.textContent = "正在联网查证…";
        if(tool?.type === "step_reasoning_done") finalReasoning = "";
        const delta = choice.delta || {};
        if(typeof delta.reasoning_content === "string"){
          if(turn.web && !reply.directSearch) finalReasoning += delta.reasoning_content;
          if(!reply.content && !tool) status.textContent = "正在分析本题…";
        }
        if(Array.isArray(delta.annotations)) reply.annotations = delta.annotations;
        if(delta.tutor_search === true) reply.directSearch = true;
        if(delta.tutor_brief && Number.isInteger(delta.tutor_brief.searched) && Number.isInteger(delta.tutor_brief.read)){
          reply.brief = delta.tutor_brief;
          status.textContent = "找到 "+reply.brief.searched+" 条资料，已读取 "+reply.brief.read+" 篇原文，正在整理…";
        }
        if(Array.isArray(delta.server_tool_calls)) reply.server_tool_calls = delta.server_tool_calls;
        if(typeof delta.content === "string" && delta.content){
          reply.content += delta.content;
          status.textContent = "正在回答…";
          if(!renderTimer) renderTimer = setTimeout(() => {
            renderTimer = null;
            if(isCurrent()){
              paint(turn.answer.body, reply.content, false);
              if(!explaining) stick();
            }
          },80);
        }
      });
      if(!reply.content.trim()) throw Error("AI 没有给出回答，请重试。");
      if(finalReasoning) reply.reasoning_content = finalReasoning;
      await loadTutorRenderer();
      controller.signal.throwIfAborted();
      if(!isCurrent()) return;
      showReply(reply,turn.answer);
      reply.roundNumber = ++rounds;
      history.push(message,reply);
      history.splice(0,Math.max(0,history.length-24));
      updateThread();
      status.textContent = finish === "length" ? "回答已达长度上限，可以继续追问。" : "";
      try { sessionStorage.setItem(key,JSON.stringify(history)); }
      catch { status.textContent = "当前页面可继续追问，浏览器未保存记录。"; }
      if(webInput.checked === turn.web) webInput.checked = false;
    } catch(error) {
      if(!isCurrent()) return;
      const detail = document.createElement("div");
      detail.className = "tutor-result";
      if(!controller.signal.aborted) detail.setAttribute("role","alert");
      detail.textContent = controller.signal.aborted ? "已停止，本轮未加入对话。" : error.message;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tutor-retry";
      button.textContent = "重试";
      button.onclick = () => ask(turn);
      turn.answer.el.append(detail,button);
      paint(turn.answer.body, reply.content, true);
      state.retry = turn;
      status.textContent = controller.signal.aborted ? detail.textContent : "";
    } finally {
      clearTimeout(renderTimer);
      if(isCurrent()){ state.request = null; busy(false); if(!explaining) stick(); }
    }
  }
  $("tutorAskForm").onsubmit = event => { event.preventDefault(); send(askInput.value); };
  $("tutorHint").onclick = () => send("给我一个思路提示，先不要透露答案。", "hint");
  $("tutorExplain").onclick = () => send(explainPrompt, "explain");
  $("tutorPitfalls").onclick = () => send("请帮我总结这道题的易错点和下次做题的检查方法。", "pitfalls");
  if(preferences[questionKey]===true) setTutorPanel(true);
}
function renderQuestion(){
  mountTutor(currentQ());
  clearAutoAdvance();
  if(!session.drafts) session.drafts = {};
  const q = currentQ(), saved = session.answers[session.idx], draft = session.drafts[session.idx];
  questionNotes?.setQuestion(questionNoteIds.get(q.id), "第 " + (session.idx + 1) + " 题");
  selectedOpt = saved && saved.selectedOpt ? saved.selectedOpt : null;
  $("qTag").textContent = q.codeWriting ? `${q.cat} · 完整编写` : q.group ? `${q.cat} · ${q.group}` : q.cat;
  const textEl = $("qText"), codeEl = $("qCode"), body = $("qBody"), box = $("answerBox");
  box.className = "answer-box"; box.innerHTML = ""; box._toggle = null;
  body.innerHTML = "";
  let n = 0;
  // 题干一律先转义再插空位：原题文字里的 <a>、<script> 不能被浏览器当成真标签解析
  if(q.type!=="mcq" && (q.text||"").includes("{{}}")) textEl.innerHTML = esc(q.text).replace(/\{\{\}\}/g, ()=>blankHtml(q, n++));
  else textEl.textContent = q.text || "";
  if(q.code){
    codeEl.hidden = false;
    if(q.type!=="mcq" && q.code.includes("{{}}")) codeEl.innerHTML = esc(q.code).replace(/\{\{\}\}/g, ()=>blankHtml(q, n++));
    else if(CFG.wordlist) codeEl.innerHTML = styleWordlist(q.code.replace(/\{\{\}\}/g,"______"));
    else codeEl.textContent = q.code.replace(/\{\{\}\}/g,"______");
  } else { codeEl.hidden = true; codeEl.textContent = ""; }
  const showOnly = recite && !saved;   // 背题：只看不答
  if(q.type==="essay" && !showOnly) textEl.insertAdjacentHTML("beforeend", blankHtml(q, 0));

  if(q.type==="mcq"){
    body.innerHTML = `<div class="opt-list">` + Object.keys(q.options).map(L=>
      `<div class="opt-row" data-letter="${esc(L)}"><div class="opt-label">${esc(L)}.</div><div class="opt-text">${esc(q.options[L])}</div></div>`).join("") + `</div>`;
    if(saved){
      markOptions(q, saved.selectedOpt);
      if(!(examMode && saved.allCorrect)) showAnswerBoxMcq(q, saved.allCorrect, saved.selectedOpt);
    } else if(showOnly){
      markOptions(q, null);
      box.className = "answer-box show right";
      box.innerHTML = `<b>答案：</b><span class="correct-ans">${esc(ansText(q))}</span>` + explanationHtml(q);
    } else {
      body.querySelectorAll(".opt-row").forEach(el=>el.addEventListener("click", ()=>pickOption(el.dataset.letter)));
      if(draft && draft.opt && q.options[draft.opt] !== undefined){
        selectedOpt = draft.opt;
        body.querySelectorAll(".opt-row").forEach(o=>o.classList.toggle("selected", o.dataset.letter===selectedOpt));
      }
    }
  } else {
    const inputs = blankInputs();
    inputs.forEach(initBlank);
    if(saved){
      inputs.forEach((inp,i)=>{
        inp.value = (saved.userInputs||[])[i] || "";
        inp.classList.add(saved.assignment && saved.assignment[i]!==-1 ? "correct" : "wrong");
        inp.disabled = true;
      });
      if(q.type==="essay") showEssayAnswer(q, saved.allCorrect, saved.codeCompared ? saved.userInputs?.[0] ?? "" : undefined);
      else showAnswerBoxBlank(q, saved.allCorrect, saved.self, saved.userInputs, saved.assignment);
    } else {
      if(Array.isArray(draft)) inputs.forEach((inp,i)=>{ inp.value = draft[i] || ""; });
      inputs.forEach((inp,i)=>{
        const enter = ()=>{ if(i<inputs.length-1) focusBlank(inputs[i+1]); else if(!recite) submitAnswer(); };
        inp.addEventListener("input", keepDraft);
        inp.addEventListener("keydown", e=>{
          if(e.key!=="Enter" || e.isComposing || e.keyCode===229) return;   // 中文输入法按回车是在选字，不是要提交
          if(inp.tagName==="TEXTAREA" && !(e.ctrlKey||e.metaKey)) return;    // 翻译框里回车是换行；Ctrl/⌘+回车才提交
          e.preventDefault();
          if(!e.repeat) enter();
        });
        // 横线空里的换行：安卓键盘的回车 keydown 是 229 拦不到，要在这里拦，当成回车（跳下一空/交卷）
        if(inp.tagName==="SPAN") inp.addEventListener("beforeinput", e=>{
          if(e.inputType!=="insertParagraph" && e.inputType!=="insertLineBreak") return;
          e.preventDefault();
          if(!e.isComposing) enter();
        });
      });
      if(showOnly){
        if(q.type==="essay") showEssayAnswer(q);
        else if(q.vocab){ box.className = "answer-box show right"; box.innerHTML = `参考译文：<span class="real">${esc(ansText(q))}</span>`; }
        else renderBlankAnswer(q, null);
      }
      // 只在电脑上（有鼠标）自动聚焦第一空，方便直接打字。手机上不聚焦：点「下一题」时 iPhone 会把键盘直接弹出来，
      // 题还没看完就让人输入（2026-10-18 用户报）；想填的时候点一下横线就好
      // 滑动翻页时卡片是藏着的，这时也不聚焦；背题时也不抢焦点
      else if(inputs[0] && AUTO_FOCUS.matches && document.querySelector("#screen-quiz .qcard").style.visibility !== "hidden") focusBlank(inputs[0]);
    }
  }
  document.querySelectorAll("#qText .reset-size-btn").forEach(b=>{ b.onclick = ()=>{ b.previousElementSibling.style.height = ""; }; });
  $("checkBtn").textContent = q.codeWriting ? "提交代码" : q.type==="essay" ? "查看参考答案" : "提交答案";
  $("checkBtn").hidden = !!saved || showOnly;
  updateNavigationButtons();
  renderStats();
  renderMarkBar();
  saveProgress();
}
function markOptions(q, picked){
  $("qBody").querySelectorAll(".opt-row").forEach(el=>{
    const L = el.dataset.letter;
    el.classList.add("disabled");
    el.classList.toggle("selected", L===picked);
    if(L===q.correct) el.classList.add("opt-correct");
    else if(L===picked) el.classList.add("opt-wrongpick");
    // 答后说明（q.note，如四级「选单词」的音标）：答完 / 背题时跟在正确选项后面。答对时快速模式不出答案框，放这里才看得到
    if(L===q.correct && q.note && !el.querySelector(".opt-note")) el.querySelector(".opt-text").insertAdjacentHTML("beforeend", ` <span class="opt-note">${esc(q.note)}</span>`);
  });
}
function pickOption(L){
  if(!session || session.answers[session.idx] || recite) return;
  const q = currentQ();
  selectedOpt = L;
  $("qBody").querySelectorAll(".opt-row").forEach(o=>o.classList.toggle("selected", o.dataset.letter===L));
  if(examMode){
    const right = L===q.correct;
    submitAnswer();
    if(right) scheduleAutoAdvance(session.idx);
  } else keepDraft();
}
function updateNavigationButtons(){
  const isLast = session.idx === session.queue.length-1, b = $("nextBtn");
  b.textContent = isLast ? "已是最后一题" : "下一题";
  b.disabled = isLast;
  $("sideNextBtn").disabled = isLast;
  const isFirst = session.idx === 0;
  $("prevBtn").disabled = isFirst;
  $("sidePrevBtn").disabled = isFirst;
}
function explanationHtml(q){
  return q.explanation ? `<div class="source-explanation"><b>答案解析：</b>${esc(q.explanation)}</div>` : "";
}
function codeAnswerHtml(text, tokens=[], keep=[], cls){
  const source = String(text ?? "");
  let before = 0, html = "";
  for(let i=0;i<tokens.length;i++){
    if(keep[i]) continue;
    const start = tokens[i].start;
    let end = tokens[i].end;
    // 同一行连续漏写或多写的片段合在一起，换行和缩进仍按原文显示。
    while(i+1<tokens.length && !keep[i+1] && !source.slice(end,tokens[i+1].start).includes("\n")) end = tokens[++i].end;
    html += esc(source.slice(before,start)) + `<mark class="${cls}">${esc(source.slice(start,end))}</mark>`;
    before = end;
  }
  return `<pre class="code-answer"><code>${html+esc(source.slice(before))}</code></pre>`;
}
function codeComparisonHtml(input, reference){
  const mine = codeSource(input), ref = codeSource(reference);
  const actual = codeTokens(mine), expected = codeTokens(ref);
  const {keepA, keepB, common} = orderedDiff(actual.map(t=>t.value),expected.map(t=>t.value));
  const legend = common===actual.length && common===expected.length
    ? "按当前规则核对，两份代码一致。"
    : '<mark class="tw-extra">红色</mark> 多写或写错的内容　<mark class="tw-miss">黄底</mark> 漏写或应改成的内容';
  return `<div class="code-comparison">
    <div><b>你的代码</b>${mine.trim() ? codeAnswerHtml(mine,actual,keepA,"tw-extra") : '<div class="code-empty">（未填写）</div>'}</div>
    <div><b>参考代码</b>${codeAnswerHtml(ref,expected,keepB,"tw-miss")}</div>
    <div class="trans-legend">${legend}</div>
  </div>`;
}
function showEssayAnswer(q, allCorrect, comparedCode){
  const box = $("answerBox");
  box.className = "answer-box show " + (allCorrect === false ? "wrong" : "right");
  const checked = comparedCode!==undefined;
  const verdict = checked ? (allCorrect ? "✔ 与老师的参考代码一致" : "✘ 与老师的参考代码有差异") : (allCorrect ? "✔ 自评答对" : "✘ 自评答错");
  const reference = ansText(q);
  const response = checked && !allCorrect ? codeComparisonHtml(comparedCode,reference)
    : q.codeWriting ? `<div><b>参考代码</b>${codeAnswerHtml(reference)}</div>`
    : `<div class="source-reference"><b>参考答案：</b>${esc(reference)}</div>`;
  box.innerHTML = (allCorrect === undefined ? "" : `<div>${verdict}</div>`) + response + explanationHtml(q);
}
function showAnswerBoxMcq(q, allCorrect, userOpt){
  const box = $("answerBox");
  box.className = "answer-box show " + (allCorrect ? "right" : "wrong");
  box.innerHTML = `<b>我的答案：</b><span class="my-ans${allCorrect?"":" wrong-color"}">${userOpt ? esc(userOpt) : "未作答"}</span>`
    + `　　<b>正确答案：</b><span class="correct-ans">${esc(q.correct)}. ${esc(q.options[q.correct])}</span>`
    + (q.note ? ` <span class="opt-note">${esc(q.note)}</span>` : "") + explanationHtml(q);
}
function showAnswerBoxBlank(q, allCorrect, self, userInputs, assignment){
  const box = $("answerBox");
  box.className = "answer-box show " + (allCorrect ? "right" : "wrong");
  if(q.vocab){
    if(self){   // 2026-10-14 以前是本人自评，那时的记录照原样显示
      box.innerHTML = (allCorrect ? `✔ 你判定：译对了。` : `✘ 你判定：没译对。`) + ` 参考译文：<span class="real correct-ans">${esc(ansText(q))}</span>`;
    } else if(allCorrect){
      box.innerHTML = `✔ 跟参考译文一致。 参考译文：<span class="real correct-ans">${esc(ansText(q))}</span>`;
    } else {
      const mine = (userInputs||[])[0] || "";
      // 有几种写法时，拿最接近的那种来标
      const ref = transRefs(q).map(r=>({ r, d: transDiff(mine, r) })).sort((x,y)=>y.d.common-x.d.common)[0];
      box.innerHTML = `<div>✘ 跟参考译文不一致${mine.trim() ? "" : "（没有作答）"}</div>`
        + (mine.trim() ? `<div class="trans-line"><b>你的译文：</b>${markWords(mine, ref.d.keepA, "tw-extra")}</div>` : "")
        + `<div class="trans-line"><b>参考译文：</b><span class="real">${markWords(ref.r, ref.d.keepB, "tw-miss")}</span></div>`
        + (mine.trim() ? `<div class="trans-legend"><mark class="tw-extra">红色</mark> 参考译文里没有的词　<mark class="tw-miss">黄底</mark> 你漏掉或写错的词（大小写、标点不算错）</div>` : "");
    }
  } else renderBlankAnswer(q, { userInputs: userInputs || [], assignment, allCorrect });
}
function submitAnswer(){
  if(!session || session.answers[session.idx] || recite) return;   // 已经交过的题不能再交一次（防连点重复记错题）
  const q = currentQ();
  let record;
  if(q.type==="mcq"){
    const allCorrect = selectedOpt===q.correct;
    markOptions(q, selectedOpt);
    if(!(examMode && allCorrect)) showAnswerBoxMcq(q, allCorrect, selectedOpt);
    record = { allCorrect, selectedOpt };
  } else {
    const inputs = blankInputs();
    const userInputs = inputs.map(inp=>inp.value);
    if(inputs.includes(document.activeElement)) document.activeElement.blur();   // 横线空锁住时焦点不会自己走（不像 <input disabled>），先收键盘
    inputs.forEach(inp=>{ inp.disabled = true; });
    if(q.type==="essay" && !q.codeWriting){
      keepDraft();
      saveProgress();
      showEssayAnswer(q);
      $("checkBtn").hidden = true;
      const box = $("answerBox");
      box.insertAdjacentHTML("beforeend", '<div class="essay-assessment"><button type="button" class="btn secondary" data-essay="wrong">我答错了</button><button type="button" class="btn" data-essay="right">我答对了</button></div>');
      const grade = allCorrect=>{
        inputs[0].classList.add(allCorrect ? "correct" : "wrong");
        showEssayAnswer(q, allCorrect);
        recordAnswer(q, { allCorrect, userInputs, assignment: [allCorrect ? 0 : -1] });
      };
      box.querySelector('[data-essay="wrong"]').onclick = ()=>grade(false);
      box.querySelector('[data-essay="right"]').onclick = ()=>grade(true);
      return;
    }
    const g = gradeQuestion(q, userInputs);
    inputs.forEach((inp,i)=>{ inp.classList.add(g.assignment[i]!==-1 ? "correct" : "wrong"); });
    if(q.codeWriting) showEssayAnswer(q, g.allCorrect, userInputs[0] || "");
    else showAnswerBoxBlank(q, g.allCorrect, false, userInputs, g.assignment);
    record = { allCorrect: g.allCorrect, userInputs, assignment: g.assignment };
    if(q.codeWriting) record.codeCompared = true;
  }
  recordAnswer(q, record);
}
function recordAnswer(q, record){
  record.pending = true;
  session.answers[session.idx] = record;
  delete session.drafts[session.idx];
  const mark = markOf(q);
  if(!record.allCorrect && mark?.s==="know"){
    record.demoteKnowAt = mark.t;
    renderMarkBar();
    toast("这题答错，保存练习时会改回「不会」", 2600);
  }
  $("checkBtn").hidden = true;
  updateNavigationButtons();
  renderStats();
  saveProgress();
}
$("checkBtn").onclick = submitAnswer;
$("prevBtn").onclick = ()=>{ if(session.idx>0){ keepDraft(); session.idx--; renderQuestion(); } };
$("nextBtn").onclick = ()=>{ if(session.idx < session.queue.length-1){ keepDraft(); session.idx++; renderQuestion(); } };
// 宽屏留白只响应鼠标轻点，仍由题内按钮保存草稿并切换。
for(const [side, inline] of [["sidePrevBtn", "prevBtn"], ["sideNextBtn", "nextBtn"]]){
  const button = $(side);
  let press = null;
  button.addEventListener("pointerdown", event => {
    press = event.pointerType === "mouse" && event.button === 0 ? [event.clientX, event.clientY] : null;
  });
  button.addEventListener("pointermove", event => {
    if(press && Math.hypot(event.clientX - press[0], event.clientY - press[1]) > 6) press = null;
  });
  button.addEventListener("pointerleave", () => { press = null; });
  button.addEventListener("pointercancel", () => { press = null; });
  button.addEventListener("mousedown", event => event.preventDefault());
  button.addEventListener("click", event => {
    const activate = press || event.detail === 0;
    press = null;
    if(activate) $(inline).click();
  });
}
$("quitQuizBtn").onclick = async ()=>{
  const s = sessionStats(), left = s.total - s.answered;
  keepDraft();
  if(await showConfirm(left ? `还有 ${left} 题没答，确定结束本次练习并查看结果吗？` : "确定结束本次练习并查看结果吗？")) finishQuiz();
};
$("discardQuizBtn").onclick = async ()=>{
  const round = session;
  if(!round || hasShow("confirmBackdrop")) return;
  clearAutoAdvance();
  if(!await showConfirm("本轮的答题进度和自动记录会丢弃。确定直接退出？", {ok:"直接退出", focusCancel:true})) return;
  if(session!==round || !isActive("screen-quiz") || !clearProgress(round.slot, round.sid)) return;
  clearTimeout(draftTimer);
  timerPause();
  session = null;
  renderCatList();
  showScreen("home");
};

/* ===================== 题目总览 ===================== */
function openOverview(){ $("screen-overview").classList.add("active"); $("ovBackdrop").classList.add("show"); renderOverview(); }   // 先显示再渲染：不可见时滚不到当前题
function closeOverview(){ $("screen-overview").classList.remove("active"); $("ovBackdrop").classList.remove("show"); }
$("overviewLink").onclick = openOverview;
$("ovBackBtn").onclick = closeOverview;
$("ovCloseBtn").onclick = closeOverview;
$("ovBackdrop").onclick = closeOverview;
// 大数字 = 在本次练习里的位置；有多个题型时，小数字 = 在本题型里是第几题
function renderOverviewGrid(indices, withSub){
  return `<div class="ov-grid">` + indices.map((i,local)=>{
    const a = session.answers[i];
    const status = a ? (a.allCorrect ? " right" : " wrong") : "";
    const current = i===session.idx;
    return `<button type="button" class="ov-item${status}" data-idx="${i}"${current ? ' aria-current="step"' : ""}>${current ? '<span class="ov-current-badge" aria-hidden="true">当前</span>' : ""}<span class="ov-num">${i+1}</span>${withSub ? `<span class="ov-sub">·${local+1}</span>` : ""}</button>`;
  }).join("") + `</div>`;
}
function renderOverview(){
  const groups = new Map(QUESTION_GROUPS.map(name=>[name, []]));
  session.queue.forEach((q,i)=>groups.get(questionGroup(q)).push(i));
  const sections = [...groups].filter(([, indices])=>indices.length);
  const numbered = sections.length>1;
  const c = $("ovContent");
  $("ovCurrent").textContent = `当前第 ${session.idx+1} 题`;
  c.innerHTML = sections.map(([name, indices], i)=>{
    const label = numbered ? "一二三四五"[i]+"、"+name : name;
    return `<div class="ov-section-title">${label}（${indices.length}题）</div>` + renderOverviewGrid(indices, numbered);
  }).join("");
  c.querySelectorAll(".ov-item").forEach(el=>el.addEventListener("click", ()=>{
    keepDraft(); session.idx = parseInt(el.dataset.idx, 10); closeOverview(); showScreen("quiz"); renderQuestion();
  }));
  const cur = c.querySelector('.ov-item[aria-current="step"]'); if(cur && cur.scrollIntoView) cur.scrollIntoView({block:"center"});
}

/* ===================== 结果页 ===================== */
function savePracticeResult(entry){
  const changes = [], progress = loadProgs();
  const saved = progress[session.slot];
  if(saved && saved.sid===session.sid){
    delete progress[session.slot];
    changes.push([LS_PROGS, progress]);
  }

  const pending = session.queue.flatMap((q,i)=>session.answers[i]?.pending===true ? [{q, answer:session.answers[i]}] : []);
  const nextWrongbook = cleanWrongbook(loadJSON(LS_WRONGBOOK, {}));
  const nextDone = loadJSON(LS_DONE, {}) || {};
  const done = typeof nextDone==="object" && !Array.isArray(nextDone) ? nextDone : {};
  const nextMarks = cleanMarks(loadJSON(LS_MARKS, {}));
  const removed = [];
  let marksChanged = false;
  for(const {q, answer} of pending){
    const key = FP.get(q.id);
    done[key] = 1;
    if(answer.allCorrect){
      const previous = nextWrongbook[q.id];
      if(previous){
        previous.correctStreak = num(previous.correctStreak) + 1;
        if(previous.correctStreak>=MASTER_STREAK){ delete nextWrongbook[q.id]; removed.push(q.id); }
      }
    } else {
      nextWrongbook[q.id] = { cat:q.cat, type:q.type, text:q.text||"", code:q.code||"", options:q.options||null, correct:q.correct||null, ans:q.ans||null,
        ordered:!!q.ordered, vocab:q.vocab||null, wrongCount:num(nextWrongbook[q.id]?.wrongCount)+1, correctStreak:0, lastWrongAt:Date.now() };
      if(q.explanation) nextWrongbook[q.id].explanation = q.explanation;
      if(q.codeWriting) nextWrongbook[q.id].codeWriting = true;
      const mark = nextMarks[key];
      if(mark?.s==="know" && answer.demoteKnowAt===mark.t){
        nextMarks[key] = {s:"dunno", t:Date.now(), c:q.cat};
        marksChanged = true;
      }
    }
  }
  if(pending.length) changes.push([LS_WRONGBOOK, nextWrongbook], [LS_DONE, done]);
  if(removed.length) changes.push([LS_REMOVED, removedWith(removed)]);
  if(marksChanged) changes.push([LS_MARKS, nextMarks]);

  const nextHistory = cleanHistory(loadJSON(LS_HISTORY, []));
  if(entry){
    if(!session.historyDate){
      const dates = new Set(nextHistory.map(h=>h.date));
      while(dates.has(entry.date)) entry.date++;
    }
    const previous = nextHistory.findIndex(h=>h.date===entry.date);
    if(previous>=0) nextHistory[previous] = entry;
    else { nextHistory.push(entry); nextHistory.sort((a,b)=>num(b.date)-num(a.date)); }
    changes.push([LS_HISTORY, nextHistory.slice(0,100)]);
  }
  if(!savePracticeChanges(changes)) return false;
  wrongbook = nextWrongbook;
  doneSet = done;
  marks = nextMarks;
  historyList = nextHistory.slice(0,100);
  if(pending.length) saveCatDone();
  pending.forEach(({answer})=>{ delete answer.pending; delete answer.demoteKnowAt; });
  return true;
}
function finishQuiz(){
  clearAutoAdvance();
  timerPause();
  const s = sessionStats(), durationSec = Math.round(elapsedNow()/1000);
  const rate = pct(s.correct, s.answered);       // 正确率 = 答对 / 已答。旧版除以总题数：答 1 题对 1 题显示 1%
  let entry = null;
  // 一题没答就结束：不记练习记录（以前会记一条"对0 错0 正确率 –"）
  if(s.answered || session.historyDate){
    const now = Date.now();
    entry = { date: session.historyDate || now, scope: session.scopeLabel, total: s.total, correct: s.correct, wrong: s.wrong, rate, durationSec,
      detailAt: now, detail: captureHistoryDetail() };
  }
  if(savePracticeResult(entry) && entry){
    session.historyDate = entry.date;
    // 用同一条练习记录的时间去重，返回接着答再结束也只记一遍。
    if(PASSES){ const q = session.queue; PASSES.add(CFG.prefix, PASSES.fullCats(q, i=>!!session.answers[i], CAT_SIZE).map(c=>PASSES.keyOf(entry.date, c))); }
  }
  session.finished = true;
  $("resTotal").textContent = s.total;
  $("resAnswered").textContent = s.answered;
  $("resUnanswered").textContent = s.total - s.answered;
  $("resCorrect").textContent = s.correct;
  $("resWrong").textContent = s.wrong;
  $("resRate").textContent = s.answered ? rate+"%" : "–";
  $("resTime").textContent = fmtTime(durationSec);
  showScreen("result");
}
$("backToQuizBtn").onclick = ()=>{ session.finished = false; session.savedAt = Date.now(); showScreen("quiz"); renderQuestion(); };
$("retryAllBtn").onclick = ()=>startQuiz(session.queue, session.scopeLabel, false, session.slot);
$("retryWrongBtn").onclick = ()=>{
  const list = session.queue.filter((q,i)=>session.answers[i] && !session.answers[i].allCorrect);
  if(!list.length){ showAlert("本次没有错题，太棒了！"); return; }
  startQuiz(list, "本次错题重练", false);
};
$("backHomeBtn").onclick = ()=>{ renderCatList(); showScreen("home"); };

function answerStatus(answer){
  if(!answer) return "unanswered";
  return answer.allCorrect ? "correct" : "wrong";
}
const resultLabels = {answered:"已答",unanswered:"未答",correct:"答对",wrong:"答错"};
function renderResultList(filter){
  $("resultListTitle").textContent = resultLabels[filter] + "的题目";
  const rows = [];
  const showNumber = filter==="answered" || filter==="unanswered";
  session.queue.forEach((q, i)=>{
    const answer = session.answers[i];
    const status = answerStatus(answer);
    if(filter==="answered" ? !answer : filter!==status) return;
    const label = showNumber ? `第 ${i+1} 题 <span class="${status}">${resultLabels[status]}</span>` : "";
    rows.push(reviewItem(q, answer, label));
  });
  $("resultListBody").innerHTML = rows.join("") || '<div class="empty">没有符合条件的题目</div>';
}
function reviewItem(q,a,label=""){
  const header = label ? `<p class="history-question-status">${label}</p>` : "";
  const numbered = !!(q && a && q.type!=="mcq" && !q.vocab && prefersList(q));
  const question = q ? esc(plainText(q, numbered)) : "题库已更新，原题内容无法对照。";
  const inputs = a?.userInputs || [];
  if(q?.codeWriting){
    if(a?.allCorrect===false) return `<div class="review-item">${header}<div class="qtext">${question}</div>${codeComparisonHtml(inputs[0],ansText(q))}${explanationHtml(q)}</div>`;
    const yours = a ? `<div class="your-ans">你的代码${codeAnswerHtml(inputs[0] || "（未填写）")}</div>` : "";
    return `<div class="review-item">${header}<div class="qtext">${question}</div>${yours}<div class="correct-ans-line">参考代码${codeAnswerHtml(ansText(q))}</div>${explanationHtml(q)}</div>`;
  }
  if(!q || !a){
    const response = a?.selectedOpt ? esc(a.selectedOpt) : oneLineHtml(inputs);
    return `<div class="review-item">${header}<div class="qtext">${question}</div>${response ? `<div class="your-ans">你的答案：${response}</div>` : ""}${q ? `<div class="correct-ans-line">参考答案：${esc(ansText(q))}</div>` : ""}</div>`;
  }
  // 代码填空或五空以上逐空显示，其余沿用一行对照。
  if(numbered){
    const hints = a.allCorrect ? [] : nearHints(q, inputs, a.assignment);
    return `<div class="review-item">
      ${header}<div class="qtext">${question}</div>
      ${ansListHtml(q, inputs, a.assignment, a.allCorrect, hints)}${explanationHtml(q)}
    </div>`;
  }
  let yours;
  if(q.type==="mcq") yours = esc(a.selectedOpt ? `${a.selectedOpt}. ${q.options[a.selectedOpt] ?? ""}` : "未作答");
  else yours = oneLineHtml(inputs.map(v=>v.trim() ? v : "（未填）"));
  const near = q.type==="blank" && !q.vocab && !a.allCorrect ? nearHints(q, inputs, a.assignment).map((h,i)=>h ? `<div class="ans-near">差一点：你填的「${esc(String(inputs[i]).trim())}」${h.text}</div>` : "").join("") : "";
  return `<div class="review-item">
      ${header}<div class="qtext">${question}</div>
      <div class="your-ans" style="color:${a.allCorrect?"var(--green)":"var(--red)"}">你的答案：${yours}</div>
      <div class="correct-ans-line">${q.vocab?"参考译文":q.type==="essay"?"参考答案":"正确答案"}：${q.type!=="blank" || q.vocab ? esc(ansText(q)) : ansLineHtml(q)}</div>${near}${explanationHtml(q)}
    </div>`;
}
let resultFilterButton;
for(const button of $("screen-result").querySelectorAll("[data-result-filter]")){
  button.onclick = ()=>{
    resultFilterButton = button;
    renderResultList(button.dataset.resultFilter);
    showScreen("resultlist");
    window.scrollTo(0,0);
    $("resultListTitle").focus({preventScroll:true});
  };
}
function showResultSummary(){
  showScreen("result");
  window.scrollTo(0,0);
  resultFilterButton?.focus({preventScroll:true});
}
$("resultListTopBackBtn").onclick = showResultSummary;
$("resultListBackBtn").onclick = showResultSummary;

/* ===================== 错题本 ===================== */
let wbFilter = "";   // 只看某一章的错题；空 = 全部
function renderWrongbook(){
  const all = Object.entries(wrongbook).map(([id,w])=>({id, ...w}));
  const summary = $("wrongbookSummary"), list = $("wrongbookList");
  if(!all.length){ summary.innerHTML = `<div class="empty">暂无错题，继续保持！</div>`; list.hidden = true; list.innerHTML = ""; return; }
  const cats = [...new Set(all.map(it=>it.cat))];
  if(!cats.includes(wbFilter)) wbFilter = "";
  const items = wbFilter ? all.filter(it=>it.cat===wbFilter) : all;
  list.hidden = false;
  summary.innerHTML = `
    <div style="margin-bottom:10px;">共 <b>${all.length}</b> 道错题${wbFilter ? `，当前只看「${esc(wbFilter)}」的 <b>${items.length}</b> 道` : ""}</div>
    ${cats.length>1 ? `<select class="wb-filter" id="wbFilterSel" aria-label="按${esc(CFG.catWord)}筛选错题"><option value="">全部${esc(CFG.catWord)}（${all.length}）</option>${cats.map(c=>`<option value="${esc(c)}"${c===wbFilter?" selected":""}>${esc(c)}（${all.filter(it=>it.cat===c).length}）</option>`).join("")}</select>` : ""}
    <div class="btn-row">
      <button class="btn" id="practiceWrongBtn">${wbFilter ? "练习这些错题" : "练习全部错题"}</button>
      <button class="btn gray" id="clearWrongbookBtn">清空错题本</button>
    </div>`;
  if($("wbFilterSel")) $("wbFilterSel").onchange = e=>{ wbFilter = e.target.value; renderWrongbook(); };
  $("practiceWrongBtn").onclick = ()=>{
    const pool = items.map(it=>QBYID[it.id]).filter(Boolean);
    if(!pool.length){ showAlert("这些错题在当前题库里都找不到了（题库可能更新过），没法练习。"); return; }
    startQuiz(pool, wbFilter ? `错题本练习（${wbFilter}）` : "错题本练习", true);
  };
  $("clearWrongbookBtn").onclick = async ()=>{
    if(await showConfirm("确定清空错题本吗？所有错题记录都会被清除，此操作不可恢复。")){
      markRemoved(Object.keys(cleanWrongbook(loadJSON(LS_WRONGBOOK, {})))); wrongbook = {}; saveJSON(LS_WRONGBOOK, wrongbook); wbFilter = ""; renderWrongbook();
    }
  };
  items.sort((a,b)=>num(b.lastWrongAt)-num(a.lastWrongAt));
  list.innerHTML = items.map(it=>{
    const streak = num(it.correctStreak);
    // 填空题跟答题页同一套规则：空在代码里或 5 空以上逐空列出，其余一行、分号隔开
    const blank = it.type!=="mcq" && it.type!=="essay" && !it.vocab, asList = blank && prefersList(it);
    const ans = it.codeWriting ? `<div class="ans">参考代码${codeAnswerHtml(ansText(it))}</div>` : asList ? ansListHtml(it) : `<div class="ans">${it.vocab?"参考译文":"答案"}：${blank ? ansLineHtml(it) : esc(ansText(it))}</div>`;
    return `<div class="wrong-item">
      <div class="top"><span>${esc(it.cat)}</span><span>错${num(it.wrongCount)||1}次 · ${it.lastWrongAt ? fmtDate(num(it.lastWrongAt)) : ""}</span></div>
      <div class="qtext">${esc(plainText(it, asList))}</div>
      ${ans}${explanationHtml(it)}
      <div class="note">已连续答对 ${streak}/${MASTER_STREAK} 次${streak>0 ? `，再连续答对${MASTER_STREAK-streak}次将自动从错题本移除` : ""}<button class="wb-remove" data-id="${esc(it.id)}">移出错题本</button></div>
    </div>`;
  }).join("");
  list.querySelectorAll(".wb-remove").forEach(b=>{ b.onclick = async ()=>{
    if(!await showConfirm("把这道题移出错题本吗？")) return;
    updateWrongbook(wb=>{ delete wb[b.dataset.id]; }); markRemoved([b.dataset.id]); renderWrongbook();
  }; });
}

/* ===================== 练习记录 ===================== */
// 只存答题顺序及作答，避免反复把整份大题库写入备份／同步。
// 题库更新后按内容核对题目，旧题序无论插题还是删题都不会对到另一题。
function historyQuestionKey(q){
  return hashQuestion(JSON.stringify([q.type,q.cat,q.text,q.code,q.options,q.correct,q.ans,q.ordered,q.vocab,q.explanation]));
}
function captureHistoryDetail(){
  return {
    refs: session.queue.map(historyQuestionKey).join("."),
    answers: session.queue.map((_,i)=>{
      const a = session.answers[i];
      if(!a) return null;
      const verdict = a.allCorrect ? 1 : 0;
      return a.selectedOpt ? [verdict,a.selectedOpt] : [verdict,a.userInputs,a.assignment];
    })
  };
}
function readHistoryAnswer(stored){
  if(!Array.isArray(stored) || (stored[0]!==0 && stored[0]!==1)) return null;
  const allCorrect = stored[0]===1, value = stored[1];
  if(typeof value==="string") return {allCorrect,selectedOpt:value};
  const userInputs = Array.isArray(value) ? value.map(v=>typeof v==="string" ? v : "") : [];
  const assignment = Array.isArray(stored[2]) ? stored[2] : [];
  return {allCorrect,userInputs,assignment};
}
function historyStats(h){
  const total = num(h.total), correct = num(h.correct), wrong = num(h.wrong), answered = correct + wrong;
  return {total,correct,wrong,answered,unanswered:Math.max(0,total-answered),rate:answered ? pct(correct,answered)+"%" : "–",time:fmtTime(num(h.durationSec))};
}
let openedHistoryDate, historyFilter = "all", historyVisible = 30, historyQuestionsByKey;
let historyListScroll = 0;
function renderHistory(){
  const list = $("historyList");
  if(!historyList.length){ list.innerHTML = `<div class="empty">还没有练习记录，快去开始第一次练习吧～</div>`; return; }
  list.innerHTML = historyList.map((h,i)=>{
    const s = historyStats(h);
    return `<button type="button" class="history-item" data-history-index="${i}">
      <span class="history-row"><span class="top"><span>${fmtDate(num(h.date))}</span><span>用时 ${s.time}</span></span>
      <span>${esc(h.scope)} · 共${s.total}题 · 对<b style="color:var(--green)">${s.correct}</b> 错<b style="color:var(--red)">${s.wrong}</b> · 正确率 <b>${s.rate}</b></span></span>
      <span class="history-chevron" aria-hidden="true">›</span>
    </button>`;
  }).join("");
}
function renderHistoryDetail(){
  const h = historyList.find(entry=>entry.date===openedHistoryDate);
  if(!h){ showHistoryList(); return; }
  const s = historyStats(h);
  const refs = typeof h.detail?.refs==="string" ? h.detail.refs.split(".") : [];
  const detail = refs.length && refs.length===s.total && Array.isArray(h.detail.answers) && h.detail.answers.length===refs.length;
  $("historyDetailTitle").textContent = h.scope || "练习详情";
  $("historyDetailDate").textContent = new Date(num(h.date)).toLocaleString("zh-CN",{hour12:false});
  $("historyDetailStats").innerHTML = [[s.total,"总题数"],[s.answered,"已答"],[s.unanswered,"未答",null,"unanswered"],
    [s.correct,"答对","var(--green)","correct"],[s.wrong,"答错","var(--red)","wrong"],[s.rate,"正确率"],[s.time,"用时"]]
    .map(([value,label,color,filter])=>{
      const content = `<b${color ? ` style="color:${color}"` : ""}>${value}</b><span>${label}</span>`;
      if(!detail || !filter || value<=0) return `<div>${content}</div>`;
      return `<button type="button" class="history-stat" data-filter="${filter}" aria-label="查看 ${value} 道${label}的题" aria-controls="historyQuestions" aria-pressed="${historyFilter===filter}">${content}</button>`;
    }).join("");
  $("historyLegacy").hidden = !!detail;
  $("historyDetailActions").hidden = !detail;
  $("historyFilters").hidden = !detail;
  const practiceButton = $("historyPractice");
  practiceButton.hidden = true;
  practiceButton.onclick = null;
  $("historyMore").hidden = true;
  $("historyQuestions").innerHTML = "";
  if(!detail) return;
  historyQuestionsByKey ??= new Map(Q.map(q=>[historyQuestionKey(q),q]));
  const counts = {all:s.total,correct:s.correct,wrong:s.wrong,unanswered:s.unanswered};
  for(const button of $("historyFilters").querySelectorAll("button")){
    const type = button.dataset.filter;
    button.textContent = (resultLabels[type] || "全部") + " " + counts[type];
    button.setAttribute("aria-pressed", String(type===historyFilter));
  }
  const rows = [], practicePool = [];
  let matching = 0;
  refs.forEach((ref,i)=>{
    const a = readHistoryAnswer(h.detail.answers[i]);
    const type = answerStatus(a);
    if(historyFilter!=="all" && historyFilter!==type) return;
    const q = historyQuestionsByKey.get(ref);
    if(q && historyFilter!=="all") practicePool.push(q);
    if(++matching<=historyVisible){
      const label = `第 ${i+1} 题 <span class="${type}">${resultLabels[type]}</span>`;
      rows.push(reviewItem(q,a,label));
    }
  });
  $("historyQuestions").innerHTML = rows.join("") || '<div class="empty">没有符合条件的题目</div>';
  $("historyMore").hidden = matching<=historyVisible;
  if(practicePool.length){
    const scope = `${h.scope || "练习记录"}（${resultLabels[historyFilter]}复练）`;
    practiceButton.textContent = practicePool.length===matching ? "练这组题" : `练 ${practicePool.length} 道可复练题`;
    practiceButton.hidden = false;
    practiceButton.onclick = ()=>{
      startQuiz(practicePool, scope, true, practiceSlot(practicePool,scope));
      window.scrollTo(0,0);
    };
  }
}
function showHistoryList(){
  showScreen("history");
  window.scrollTo(0,historyListScroll);
  const index = historyList.findIndex(h=>h.date===openedHistoryDate);
  $("historyList").querySelector(`[data-history-index="${index}"]`)?.focus({preventScroll:true});
}
$("historyList").onclick = event=>{
  const button = event.target.closest("button[data-history-index]");
  const h = button && historyList[Number(button.dataset.historyIndex)];
  if(!h) return;
  openedHistoryDate = h.date;
  historyListScroll = window.scrollY;
  historyFilter = "all";
  historyVisible = 30;
  renderHistoryDetail();
  showScreen("historydetail");
  window.scrollTo(0,0);
  $("historyDetailTitle").focus({preventScroll:true});
};
$("historyBackBtn").onclick = showHistoryList;
function setHistoryFilter(type){
  if(historyFilter===type) return;
  historyFilter = type;
  historyVisible = 30;
  renderHistoryDetail();
}
$("historyFilters").onclick = event=>{
  const button = event.target.closest("button[data-filter]");
  if(button) setHistoryFilter(button.dataset.filter);
};
$("historyDetailStats").onclick = event=>{
  const button = event.target.closest("button[data-filter]");
  if(!button) return;
  const type = button.dataset.filter;
  setHistoryFilter(type);
  const filter = $("historyFilters").querySelector(`[data-filter="${type}"]`);
  filter?.focus({preventScroll:true});
  $("historyDetailActions").scrollIntoView({block:"start"});
};
$("historyMore").onclick = ()=>{
  const firstNew = historyVisible;
  historyVisible += 30;
  renderHistoryDetail();
  const row = $("historyQuestions").children[firstNew];
  if(row){ row.tabIndex = -1; row.focus({preventScroll:true}); }
};
$("clearHistoryBtn").onclick = async ()=>{
  // 刷完几遍也一起清零（它是从练习里记下来的；不清的话记录没了、卡片上还挂着遍数，对不上）
  if(await showConfirm("确定清空所有练习记录吗？每个" + CFG.catWord + "「刷完几遍」也会一起清零。此操作不可恢复。")){ historyList = []; saveJSON(LS_HISTORY, historyList); if(PASSES) PASSES.clear(CFG.prefix); renderHistory(); }
};

/* ===================== 键盘快捷键（电脑上用）：A-D/1-4 选项，回车提交，←→ 切题，Esc 关总览 ===================== */
document.addEventListener("keydown", e=>{
  // 最后一空的处理器提交后会把空设成不可编辑。同一个回车已经处理，不能再按页面快捷键处理。
  if(e.defaultPrevented) return;
  if(e.target.closest?.("#tutorPanel, #tutorUnlock, #tutorToggle, .question-note, .question-note-picture, .question-note-capture")) return;
  // 弹窗开着：Esc = 取消，回车 = 确定；别的键一律不往下传（以前回车会再点一次弹窗背后的那个按钮）
  if(hasShow("confirmBackdrop")){
    if((e.key==="Enter" || e.key===" ") && e.target.closest && e.target.closest(".confirm-box button")) return;   // 焦点在「取消」上按回车就是取消
    if(e.key==="Escape"){ ($("confirmCancelBtn").hidden ? $("confirmOkBtn") : $("confirmCancelBtn")).click(); e.preventDefault(); }
    else if(e.key==="Enter"){ $("confirmOkBtn").click(); e.preventDefault(); }
    return;
  }
  const t = e.target, onBtn = t.closest && t.closest("button, a, [role=button]");
  // 文字做的按钮（题目总览、全选……）用 Tab 走到以后，回车/空格 = 点它
  if(onBtn && onBtn.getAttribute("role")==="button" && (e.key==="Enter" || e.key===" ")){ onBtn.click(); e.preventDefault(); return; }
  if(e.key==="Escape" && isActive("screen-overview")){ closeOverview(); return; }
  if(!session || !isActive("screen-quiz") || isActive("screen-overview")) return;
  // 填空的空是可编辑的 span（2026-10-18 起）：在空里打字时回车、←→ 归输入，不当快捷键
  if(e.ctrlKey || e.metaKey || e.altKey || (t.closest && t.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])"))) return;
  // 焦点停在某个按钮上时，回车/空格归那个按钮自己；其余快捷键照常（以前鼠标点过「下一题」后字母键和方向键全部失灵）
  if(onBtn && (e.key==="Enter" || e.key===" ")) return;
  const q = currentQ(), answered = !!session.answers[session.idx];
  const k = e.key.length===1 ? e.key.toUpperCase() : e.key;
  if(q.type==="mcq" && !answered){
    const letters = Object.keys(q.options);
    const L = /^[1-9]$/.test(k) ? letters[+k-1] : (letters.includes(k) ? k : null);
    if(L){ pickOption(L); e.preventDefault(); return; }
  }
  if(k==="Enter"){
    if(!answered && !recite) submitAnswer();
    else if(recite || q.type!=="blank") $("nextBtn").click();
    e.preventDefault();
  }
  else if(k==="ArrowRight"){ $("nextBtn").click(); e.preventDefault(); }
  else if(k==="ArrowLeft"){ $("prevBtn").click(); e.preventDefault(); }
});

/* ===================== 初始化 ===================== */
backfillPasses();
renderCatList();
saveCatDone();
// 网址带 ?cat=分类名（首页 DAY 快捷入口）：只勾这一个分类，其余照常可以再改
(function(){
  let c = null; try{ c = new URLSearchParams(location.search).get("cat"); }catch(e){}
  if(c && CATS.includes(c)){ document.querySelectorAll(".catChk").forEach(x=>{ x.checked = x.value===c; }); renderMarkCard(); }
})();

/* ===================== 下拉刷新 ===================== */
/* 配方：起手死区防误触 → 出死区后方向一锤定音 → 阈值按屏高推导（小屏上手指行程占比才不会偏重） */
function setupPullToRefresh(){
  const el = $("ptrIndicator"); if(!el) return;
  const DEADZONE = 16;    // 起手死区：按下瞬间手指会抖，这几像素不算下拉
  const DAMPING  = 0.42;  // 阻尼系数：手指位移 × 它 = 指示器位移
  const MAX_PULL = 120;   // 再往下拉指示器也不动了
  const threshold = ()=>Math.min(100, Math.max(56, window.innerHeight * 0.1));
  let startX=0, startY=0, pulling=false, locked=false, distance=0, refreshing=false, tipTimer=null, unlockTimer=null;
  let reloading = false;   // 真正发起了整页重新加载（refreshing 里先检查网络的那几秒不算）
  // 先把这一页本身 + 本站的 css/js 都拿一遍，6 秒内全部完整拿到才整页重新加载；拿不到就不刷新（下拉刷新配方 v2.0）。
  // 以前「预热最多等 2.5 秒、超时照样 reload」：网络一卡，iOS 发起重新加载后冻住旧页面，新页面又只下载到一半、
  // 脚本跑不起来，箭头卡在半路、页面变空白（2026-10-19 日程卡片用户截图，本地拿「故意不回数据」的服务器复现过）。
  // 有 Service Worker（../sw.js，先网络后缓存）：断网时这里拿到的是缓存那份，照样刷新、刷出来的也是缓存那份，跟原来一样；
  // 网络卡住不回时 SW 也只能干等，所以这道检查照样要
  function safeReload(go, fail){
    if(typeof fetch !== "function" || typeof Promise !== "function"){ go(); return; }
    const urls = [location.href.split("#")[0]];
    document.querySelectorAll('link[rel="stylesheet"][href],script[src]').forEach(n=>{
      try{ const u = new URL(n.getAttribute("href")||n.getAttribute("src"), location.href);
        if(u.origin===location.origin && !urls.includes(u.href)) urls.push(u.href); }catch(e){}
    });
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    let settled = false;
    const finish = good=>{ if(settled) return; settled = true; clearTimeout(timer); if(good) go(); else { if(ac) ac.abort(); fail(); } };
    let t0 = Date.now(), timer = null;
    // 晚了 3 秒以上才到点、而且这会儿页面看得见＝检查途中页面在后台被冻过（锁屏 / 切走又回来）：冻住那段不算，重新计时，免得一回来就误报「网络不好」
    const fire = ()=>{ if(Date.now() - t0 > 9000 && !document.hidden){ t0 = Date.now(); timer = setTimeout(fire, 6000); return; } finish(false); };
    timer = setTimeout(fire, 6000);
    // 一律 no-store（2026-10-20，只这个站这样）：经过 Service Worker 的请求，页面这边放弃了、SW 替它发的那个却不会跟着取消，
    // 挂在那里锁住这个地址的缓存条目，之后同一地址要走缓存的请求（包括真正重新加载）全排在它后面——测试里网络好了再拉照样卡死。
    // no-store 不碰缓存、不会被锁；css/js 地址都带 ?v= 版本号，发版地址就变，用不着靠这一步刷新缓存。代价：每次下拉多下 60～70KB（实测压缩后）
    // 正文也要读完才算拿到；页面本身要回 2xx 才刷，css/js 只要服务器有回应就算网络通（某个文件本来就 404，刷新后也一样缺，不能因此永远说「网络不好」）
    Promise.all(urls.map((u, i)=>fetch(u, {cache:"no-store", signal: ac ? ac.signal : undefined})
      .then(r=>{ if(i===0 && !r.ok) throw new Error("HTTP "+r.status); return r.arrayBuffer(); })))
      .then(()=>finish(true), ()=>finish(false));
  }
  // 有浮层、或正在答题时都不接管手势（以后每加一个浮层，都要回来这里补一条）
  function blocked(){
    if(isActive("screen-quiz")) return true;         // 答题中：刷新会把人踢回首页，还没提交的输入会丢
    if(isActive("screen-overview")) return true;     // 题目总览抽屉自己要能滚
    if(hasShow("ovBackdrop")) return true;
    if(hasShow("confirmBackdrop")) return true;
    return false;
  }
  function paint(d){
    distance = d; el.classList.remove("ptr-animate");
    el.style.transform = "translateY("+d+"px)";
    el.style.opacity = Math.min(1, d/(threshold()*0.8));
    el.classList.toggle("ptr-ready", d >= threshold());
  }
  function reset(animate){
    distance = 0; el.classList.toggle("ptr-animate", !!animate);
    el.style.transform = "translateY(0)"; el.style.opacity = "0";
    el.classList.remove("ptr-ready","ptr-loading");
  }
  function showTip(msg){
    const tip = $("ptrTip"); if(!tip) return;
    tip.textContent = msg; tip.classList.add("show");
    clearTimeout(tipTimer); tipTimer = setTimeout(()=>tip.classList.remove("show"), 1800);
  }
  // 第几次下拉：兜底解锁 / 作罢之后，上一次还没回来的检查一律作废。不然锁屏回来时检查被重新计时、跟 10 秒兜底错开，
  // 转圈先收了、过几秒页面又突然刷新或冒出「网络不好」，甚至作用到下一次下拉上（审查指出）。
  // edited：检查那几秒里用户动过表单（真实的勾选 / 输入，比如分类、顺序、只练没做过的）——这些不存盘，整页重新加载会冲掉，就不刷了
  let attempt = 0, edited = false;
  const onEdit = e => { if(e.isTrusted && refreshing && !reloading) edited = true; };
  document.addEventListener("input", onEdit, true);
  document.addEventListener("change", onEdit, true);
  function doRefresh(my){
    if(my !== attempt) return;   // 这一次已经作废（兜底到点 / 又拉了一次）
    // 页面没有 Service Worker：断网时 location.reload() 会变成浏览器错误页，改成重读本地数据 + 重绘
    if(navigator.onLine === false){
      refreshFromStorage();
      showTip("当前没有网络，已重新载入本地数据"); attempt++; reset(true); refreshing = false; return;
    }
    try{ sessionStorage.setItem("ptr-fired", String(Date.now())); }catch(err){}
    // GitHub Pages 给 css/js 缓存 10 分钟，直接 reload 只会重新校验 HTML，拿到的还是旧样式/旧脚本，
    // 所以先把同源的样式表和脚本强制校验一遍（下拉刷新配方 v1.7）——现在由 safeReload 一起做，并且拿不到就不刷
    const giveUp = ()=>{ attempt++; try{ sessionStorage.removeItem("ptr-fired"); }catch(err){} clearTimeout(unlockTimer); reset(true); refreshing = false; reloading = false; };
    const live = fn => ()=>{ if(my === attempt) fn(); };   // 这一次作废了就什么都不做
    safeReload(live(()=>{
      // 检查网络那几秒页面是能用的：这期间要是进了答题、打开了总览 / 确认框（blocked）、动过表单，整页重新加载会把人踢回首页 / 冲掉刚选的——作罢
      if(blocked() || edited){ giveUp(); return; }
      reloading = true;
      armUnlock();   // 兜底从真正开始重新加载算起：检查网络可能已经用掉 6 秒，不重算的话重新加载只剩 3~4 秒就被解锁，iOS 冻住的旧页面又能滑出空白
      location.reload();
    }), live(()=>{ showTip("网络不好，这次没刷新。稍后再拉一次。"); giveUp(); }));
  }
  // 兜底：重新加载被取消或一直卡着时，10 秒后解锁，别让页面永远滑不动
  function armUnlock(){
    clearTimeout(unlockTimer);
    unlockTimer = setTimeout(()=>{ if(refreshing){ attempt++; refreshing = false; reloading = false; reset(true); } }, 10000);
  }
  document.addEventListener("touchstart", e=>{
    if(refreshing || blocked() || e.target.closest?.("#tutorPanel, #tutorUnlock, #tutorToggle, .question-note, .question-note-picture, .question-note-capture") || e.touches.length!==1 || window.scrollY>0){ pulling = false; return; }
    startX = e.touches[0].clientX; startY = e.touches[0].clientY; pulling = true; locked = false;
  }, {passive:true});
  document.addEventListener("touchmove", e=>{
    // 整页重新加载中锁住滚动：iOS Safari 发起重新加载后、新页面画出来之前会冻结绘制，
    // 这时还能滑，滑出来的区域是一片空白（下拉刷新配方 v1.8）。前面检查网络那几秒页面是活的，照常能滑（v2.0）
    if(reloading){ e.preventDefault(); return; }
    if(!pulling) return;
    const dx = e.touches[0].clientX-startX, dy = e.touches[0].clientY-startY;
    if(!locked){
      if(Math.abs(dy)<DEADZONE && Math.abs(dx)<DEADZONE) return;              // 还在死区，继续观察
      if(dy<=0 || Math.abs(dx)>Math.abs(dy)){ pulling = false; return; }      // 上滑/横滑，这一次整个弃权
      locked = true;
    }
    // 下拉到一半改主意往上滑：把控制权交还给页面，否则页面会卡住不动
    if(dy<=0 || window.scrollY>0){ pulling = false; locked = false; reset(true); return; }
    paint(Math.min((dy-DEADZONE)*DAMPING, MAX_PULL));
    e.preventDefault();
  }, {passive:false});
  document.addEventListener("touchend", ()=>{
    if(!pulling || !locked || refreshing){ pulling = false; locked = false; return; }
    pulling = false; locked = false;
    if(distance < threshold()){ reset(true); return; }
    refreshing = true;
    el.classList.add("ptr-animate","ptr-loading");
    el.style.transform = "translateY("+threshold()+"px)";
    const my = ++attempt; edited = false;
    setTimeout(()=>doRefresh(my), 260);   // 留一下 spinner 再动手，否则直接白屏像卡死
    armUnlock();
  }, {passive:true});
  // 触摸被系统打断（来电、系统手势）：收回指示器、不触发刷新（旧版没处理，指示器会停在半空）
  document.addEventListener("touchcancel", ()=>{ if(pulling && !refreshing){ pulling = false; locked = false; reset(true); } }, {passive:true});
}
setupPullToRefresh();

/* ===================== 左右滑动切题 ===================== */
/* 手指往左划 = 下一题，往右划 = 上一题。
   手感沿用《学期课表》日期面板那套验证过的物理（Apple《Designing Fluid Interfaces》WWDC18 session 803）：
   ① 拖动时同步写 transform，1:1 跟手（不经 requestAnimationFrame，排队到下一帧就慢半拍）；到头用 iOS 橡皮筋
   ② 松手用"动量投影"决定翻不翻：位置 + 速度×499 过了半张卡就翻（快甩短距离也翻，慢拖要过半）
   ③ 落位动画继承松手那一刻的速度：弹簧曲线采成关键帧交给 Web Animations 播，留在合成器上
   ④ 动画随时可被抓住：新手势从卡片此刻的真实位置接着走，绝不吞掉
   翻页时把旧题克隆成一张"快照"顺着手势滑走，新题紧跟在它后面进来，看上去是一整条轨道。
   不在拖动途中预渲染下一题：那要调用 renderQuestion，会冲掉当前题还没提交的选择和输入。
   翻页调用「上一题/下一题」按钮自己的 onclick，行为与点按钮完全一致。 */
function setupSwipeNav(){
  const screen = $("screen-quiz");
  const card = screen && screen.querySelector(".qcard");
  if(!card) return;
  const LOCK_DIST2 = 25;     // 动够 5px（这里是平方）才判方向——Swiper 的 threshold
  const TOUCH_ANGLE = 45;    // 与水平方向夹角 ≤45° 才算横滑——Swiper 的 touchAngle
  const EDGE = 28;           // 屏幕左右边缘留给浏览器的前进/返回手势
  const LONGPRESS = 500;     // 按住这么久才开始动 = 想选文字
  const PROJECT = 0.998 / (1 - 0.998);   // UIScrollView 默认减速率 0.998 → 速度(px/ms) × 499 = 惯性还能走多远
  const GAP = 16;            // 旧题快照和新题之间的缝
  const SPRING_RESPONSE = 0.4, SPRING_DAMPING = 0.86;   // SwiftUI .snappy 那一档
  const SPRING_HZ = 240;     // 关键帧采样率
  const SPRING_MAX_MS = 620, MAX_OVERSHOOT = 14;        // 过冲按像素封顶，不按比例
  const reduceMQ = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  // 快照要叠在卡片原位上，得有个定位参照；卡片滑出屏幕时也不能撑出横向滚动条
  if(getComputedStyle(screen).position === "static") screen.style.position = "relative";
  const app = document.querySelector(".app"); if(app) app.style.overflowX = "clip";
  let cardX = 0, liveAnim = null, pending = false;
  let tracking = false, locked = false, startX = 0, startY = 0, startT = 0;
  let hsFrom = null;   // 这一下是从代码框这类横向滚动区域起手的：只归它滚，不翻页
  let baseX = 0, pos = 0, W = 1, lastX = 0, lastT = 0, vel = 0, guardUntil = 0;
  // 以后每加一个浮层，都要回来这里补一条（和下拉刷新的 blocked() 同理）
  function blocked(){
    if(!isActive("screen-quiz")) return true;
    if(isActive("screen-overview") || hasShow("ovBackdrop")) return true;
    if(hasShow("confirmBackdrop")) return true;
    return false;
  }
  function canGo(d){ return d>0 ? session.idx < session.queue.length-1 : session.idx > 0; }
  // 手指下面有能横向滚、而且这个方向还没滚到头的区域（长代码行等）→ 让它自己滚
  function inHScroller(target){
    for(let n = target; n && n !== card; n = n.parentElement){
      if(n.scrollWidth <= n.clientWidth+1) continue;
      const ox = getComputedStyle(n).overflowX;
      if(ox==="auto" || ox==="scroll") return true;
    }
    return false;
  }
  function scrollerWants(target, d){
    for(let n = target; n && n !== card; n = n.parentElement){
      if(n.scrollWidth <= n.clientWidth+1) continue;
      const ox = getComputedStyle(n).overflowX;
      if(ox!=="auto" && ox!=="scroll") continue;
      if(d>0 && n.scrollLeft+n.clientWidth < n.scrollWidth-1) return true;
      if(d<0 && n.scrollLeft > 1) return true;
    }
    return false;
  }
  const reduced = ()=>!!(reduceMQ && reduceMQ.matches);
  const isHorizontal = (dx,dy)=>Math.atan2(Math.abs(dy),Math.abs(dx))*180/Math.PI <= TOUCH_ANGLE;
  // iOS 橡皮筋：b = (1 - 1/(x·c/d + 1))·d，c = 0.55。越拉越紧，而不是一上手就打固定折扣
  function rubber(off, dim){ const x = Math.abs(off), b = (1 - 1/((x*0.55/dim)+1))*dim; return off<0 ? -b : b; }
  function setX(el, px){ el.style.transform = px ? "translate3d("+px+"px,0,0)" : ""; }
  function liveX(){ return liveAnim ? new DOMMatrixReadOnly(getComputedStyle(card).transform).m41 : cardX; }
  // 带初速度的弹簧，采样成 0→1 的进度序列。distance = 起点 − 终点（px），velocity = 松手速度（px/ms）
  function springPts(distance, velocity){
    const w0 = 2*Math.PI/SPRING_RESPONSE, z = SPRING_DAMPING, wd = w0*Math.sqrt(1-z*z), step = 1/SPRING_HZ;
    const sample = v0=>{
      const B = (v0 + z*w0)/wd, out = [];
      for(let i=0;;i++){
        const t = i*step; if(t >= SPRING_MAX_MS/1000) break;
        const u = Math.exp(-z*w0*t)*(Math.cos(wd*t) + B*Math.sin(wd*t));
        out.push(1-u); if(t>0.1 && Math.abs(u)<0.002) break;
      }
      return out;
    };
    const over = a=>(Math.max.apply(null,a)-1)*Math.abs(distance);
    const v0 = distance ? (velocity*1000)/distance : 0;
    let pts = sample(v0);
    if(over(pts) > MAX_OVERSHOOT){           // 0 速度一定不过冲，二分找一个刚好不超的初速度
      let lo = 0, hi = v0;
      for(let i=0;i<8;i++){ const mid = (lo+hi)/2, c = sample(mid); if(over(c) > MAX_OVERSHOOT) hi = mid; else { lo = mid; pts = c; } }
    }
    pts[pts.length-1] = 1;                   // 最后一点钉死，保证精确落位
    return { ms: Math.round(Math.max(120, (pts.length-1)*step*1000)), pts };
  }
  // 用 Web Animations 逐关键帧播（每段普通 linear）：带点的 CSS linear() 会让 Safari 把动画踢回主线程
  function animateX(el, from, to, sp, done){
    setX(el, to);
    if(!el.animate){                         // 老浏览器：退回 CSS 过渡
      el.style.transition = "transform "+sp.ms+"ms cubic-bezier(.05,.7,.1,1)";
      const t = setTimeout(()=>{ el.style.transition = ""; if(done) done(); }, sp.ms+20);
      return { cancel(){ clearTimeout(t); el.style.transition = ""; } };
    }
    const a = el.animate(sp.pts.map((p,i)=>({ offset: i/(sp.pts.length-1), transform: "translate3d("+(from+(to-from)*p)+"px,0,0)" })),
      { duration: sp.ms, easing: "linear", fill: "both" });
    a.onfinish = ()=>{ a.cancel(); if(done) done(); };
    return a;
  }
  // 把卡片正在跑的动画就地停住，停在当前视觉位置（Apple：动画要从屏幕上的真实位置接着走）
  function stopLive(){
    if(!liveAnim) return cardX;
    const x = liveX(); liveAnim.cancel(); liveAnim = null; cardX = x; setX(card, x);
    return x;
  }
  function tidy(){ if(!liveAnim && !locked) card.style.willChange = ""; }
  function settleLive(from, v){
    stopLive(); cardX = 0;
    if(reduced() || !from){ setX(card, 0); tidy(); return; }
    card.style.willChange = "transform";
    liveAnim = animateX(card, from, 0, springPts(from, v), ()=>{ liveAnim = null; tidy(); });
  }
  // 旧题快照：克隆当前卡片，叠在原位，去掉 id（不能有重复 id）和交互
  function makeGhost(){
    const g = card.cloneNode(true);
    const src = card.querySelectorAll("input,textarea,select"), dst = g.querySelectorAll("input,textarea,select");
    src.forEach((el,i)=>{ if(dst[i]) dst[i].value = el.value; });   // 敲的字是 value 属性，克隆带不过去
    g.removeAttribute("id"); g.querySelectorAll("[id]").forEach(el=>el.removeAttribute("id"));
    g.classList.remove("qcard");                                    // 别让 querySelector(".qcard") 找到它
    g.setAttribute("aria-hidden","true"); g.inert = true;
    Object.assign(g.style, { position:"absolute", margin:"0", boxSizing:"border-box", pointerEvents:"none",
      left: card.offsetLeft+"px", top: card.offsetTop+"px", width: card.offsetWidth+"px", willChange:"transform" });
    card.parentNode.insertBefore(g, card.nextSibling);
    return g;
  }
  // 松手这一帧只做轻活（拍快照、让旧题带着手指速度滑走），下一帧再换题；新题动画和快照钉在同一个时钟上。
  // 先放后换：要是先换题再起动画，手指一抬卡片会先顿一下，速度交接就断了
  function commit(d, from, v){
    const w = card.offsetWidth + GAP, btn = $(d>0 ? "nextBtn" : "prevBtn");
    if(reduced()){ cardX = 0; setX(card, 0); tidy(); btn.onclick(); return; }
    const sp = springPts(from + d*w, v);     // 旧题和新题同一条弹簧、同一个起速
    const ghost = makeGhost(), t0 = performance.now();
    const ga = animateX(ghost, from, -d*w, sp, ()=>ghost.remove());
    // 卡片本体此刻还显示着旧题：先藏起来挪到快照后面，换好题再现身（藏着的输入框不会被自动聚焦，不误弹键盘）
    card.style.visibility = "hidden";
    cardX = 0; setX(card, from + d*w);
    pending = true;
    const swap = ()=>{
      pending = false;
      try{ btn.onclick(); } finally { card.style.visibility = ""; }
      card.style.willChange = "transform";
      liveAnim = animateX(card, from + d*w, 0, sp, ()=>{ liveAnim = null; tidy(); });
      const la = liveAnim;
      if(la.currentTime !== undefined) la.currentTime = Math.min(sp.ms, performance.now()-t0);
      if(ga.ready) ga.ready.then(()=>{ if(liveAnim===la && ga.startTime!=null) la.startTime = ga.startTime; });
    };
    // 等"这一帧画完、快照动画已经交给合成器"再换题：光用 rAF 会插在快照开动之前；rAF 里再套 setTimeout(0) 两边都稳
    requestAnimationFrame(()=>setTimeout(swap, 0));
  }
  let editingField = null, pointerField = null, pointerAt = 0;
  const FIELD_SEL = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
  // 时间从抬手算：焦点是松手那一下给的，按得久一点也不能被当成程序自动聚焦
  // 已经被自动聚焦的框再点一下不会有 focusin（iPhone 上这一下才弹键盘），所以轻点（手指没怎么动）已聚焦的框也算
  // pointerTap 每次按下先清掉：在框里拖动时浏览器会接管，只发 pointercancel 不发 pointerup，不清的话会沿用上一次轻点
  let px = 0, py = 0, pointerTap = false;
  document.addEventListener("pointerdown", e=>{ pointerField = e.target.closest ? e.target.closest(FIELD_SEL) : null; pointerAt = Date.now(); px = e.clientX; py = e.clientY; pointerTap = false; }, true);
  document.addEventListener("pointerup", e=>{
    pointerAt = Date.now();
    pointerTap = Math.abs(e.clientX-px) < 10 && Math.abs(e.clientY-py) < 10;
    if(pointerTap && pointerField && pointerField === document.activeElement) editingField = pointerField;
  }, true);
  document.addEventListener("focusin", e=>{ editingField = (pointerTap && e.target === pointerField && Date.now()-pointerAt < 1500) ? e.target : null; }, true);
  document.addEventListener("input", e=>{ if(e.target === document.activeElement) editingField = e.target; }, true);
  document.addEventListener("focusout", e=>{ if(e.target === editingField) editingField = null; }, true);
  screen.addEventListener("touchstart", e=>{
    if(e.target.closest?.("#tutorPanel, #tutorUnlock, #tutorToggle")) return;
    tracking = false; locked = false; hsFrom = null;
    if(pending || blocked() || e.touches.length!==1) return;
    const t = e.touches[0];
    if(t.clientX < EDGE || t.clientX > document.documentElement.clientWidth-EDGE) return;
    // 正在输入的框里起手是想挪光标/选字，不翻页；框没在编辑（没聚焦，或交卷后锁住了）就照常翻页——
    // 以前只要从输入框起手一律不翻，翻译题的大文本框占了卡片一大块，那块怎么滑都没反应（2026-10-15 用户报）
    // 「在编辑」要看是不是本人点进去的/打过字：用「下一题」翻过来时程序会自动聚焦第一个框，iPhone 上不弹键盘，那不算
    const field = e.target.closest(FIELD_SEL);
    if(field && field === editingField && field === document.activeElement && !field.disabled) return;
    // 从能横着滚的区域（代码框）起手：这一下整个归它滚，滚到头也不翻页。以前滚到头再划就翻题，
    // 看长代码时左右来回滑，误翻的频率非常高（2026-10-18 用户报）。想翻页从代码框外面划，或点按钮
    if(inHScroller(e.target)){ hsFrom = e.target; startX = t.clientX; startY = t.clientY; return; }
    baseX = stopLive();                       // 动画半路被抓住：就地停住，从这儿接着拖
    pos = baseX;
    startX = lastX = t.clientX; startY = t.clientY;
    startT = lastT = e.timeStamp || Date.now();
    vel = 0; W = card.offsetWidth + GAP; tracking = true;
  }, {passive:true});
  screen.addEventListener("touchmove", e=>{
    // 代码框已经滚到头、还往外划：拦下来。不拦的话浏览器会拿去当「返回上一页」（Chrome 实测整页退回去了）或带着整页晃
    if(hsFrom){
      const t = e.touches[0], mx = t.clientX-startX, my = t.clientY-startY;
      if(e.cancelable && e.touches.length===1 && Math.abs(mx)>Math.abs(my) && !scrollerWants(hsFrom, mx<0 ? 1 : -1)) e.preventDefault();
      return;
    }
    if(!tracking) return;
    if(e.touches.length!==1){ tracking = false; locked = false; settleLive(liveX(), 0); return; }
    const t = e.touches[0], mx = t.clientX-startX, my = t.clientY-startY;
    if(!locked){
      if(mx*mx + my*my < LOCK_DIST2){
        // 死区里就要拦：iOS 一旦开始自己处理这次触摸，后面的 touchmove 就拦不住了
        // 但代码框这类自己能横着滚的区域不拦，否则手指慢慢拖时代码框根本滚不动（2026-10-18 代码题改成不折行后）
        if(Math.abs(mx)>Math.abs(my) && e.cancelable && !scrollerWants(e.target, mx<0 ? 1 : -1)) e.preventDefault();
        return;
      }
      const now0 = e.timeStamp || Date.now();
      if(!isHorizontal(mx,my) || now0-startT > LONGPRESS || scrollerWants(e.target, mx<0 ? 1 : -1)){
        tracking = false;                     // 竖划/选文字/让内容自己滚：整次交出去
        if(cardX) settleLive(cardX, 0);       // 如果是从半路抓住的，别把卡片晾在半路
        return;
      }
      locked = true; card.style.willChange = "transform";
      clearAutoAdvance();
    }
    if(e.cancelable) e.preventDefault();
    // 速度只看最近一小段并做平滑：整段平均会被"先慢后甩"拉低，单点又太抖
    const now = e.timeStamp || Date.now(), dt = now-lastT;
    if(dt>0){ vel = vel*0.4 + ((t.clientX-lastX)/dt)*0.6; lastX = t.clientX; lastT = now; }
    let p = baseX + mx;
    if(p<0 && !canGo(1)) p = rubber(p, W);
    else if(p>0 && !canGo(-1)) p = rubber(p, W);
    pos = p; cardX = p; setX(card, p);        // 同步写，不排队到下一帧
  }, {passive:false});
  function end(e){
    if(!tracking) return;
    tracking = false;
    if(!locked){ if(cardX) settleLive(cardX, 0); return; }   // 半路抓住后只是轻点了一下：回到原位
    locked = false;
    guardUntil = Date.now() + 350;
    const now = (e && e.timeStamp) || Date.now();
    if(now-lastT > 100) vel = 0;              // 停住再松手不算甩
    if(e && e.type==="touchcancel"){ settleLive(pos, 0); return; }   // 被系统打断（来电、手势）只回位
    const projected = pos + vel*PROJECT, d = projected<0 ? 1 : -1;
    if(canGo(d) && Math.abs(projected) > W/2) commit(d, pos, vel);   // 最后一题往左划只回弹，交卷必须走按钮
    else settleLive(pos, vel);
  }
  screen.addEventListener("touchend", end, {passive:true});
  screen.addEventListener("touchcancel", end, {passive:true});
  // 滑完之后浏览器可能补发一次 click：只吞卡片里的、350ms 自己过期，别误伤下一次真点击
  card.addEventListener("click", e=>{ if(Date.now() < guardUntil){ e.stopPropagation(); e.preventDefault(); } }, true);
}
setupSwipeNav();

/* 给自动化测试留的口子（页面逻辑不依赖它） */
window.__quiz = {
  get session(){ return session; }, set session(v){ session = v; },
  renderQuestion, finishQuiz, showScreen, openOverview, closeOverview, startQuiz, submitAnswer, pickOption,
  isCorrect, gradeBlanksSet, gradeOrdered, gradeQuestion, normalize, fp, nearText, elapsedNow, refreshFromStorage,
  get wrongbook(){ return wrongbook; }, get history(){ return historyList; }, CFG,
  get marks(){ return marks; }, setMark, renderMarkCard, renderCatList, CAT_SIZE
};

/* 离线也能刷：注册一个只做"断网时用上次存下来的页面"的缓存（见仓库根目录 sw.js） */
if("serviceWorker" in navigator && /^https?:$/.test(location.protocol)){
  window.addEventListener("load", ()=>{ navigator.serviceWorker.register("../sw.js").catch(()=>{}); });
}
})();
