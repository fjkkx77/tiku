const assert = require('node:assert/strict');
const { open, sleep } = require('./cdp.cjs');

async function runHistory(BASE, ok) {
  for (const width of [320, 390, 430, 1280]) {
    const c = await open(width, 800, 1);
    try {
      await c.goto(BASE + 'computer-graphics/');
      const press = async selector => {
        const point = await c.ev(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return null;
          el.scrollIntoView({block:'center'});
          const r = el.getBoundingClientRect();
          return {x:r.left+r.width/2,y:r.top+r.height/2};
        })()`);
        assert.ok(point, selector + ' 应可点击');
        if (width < 900) {
          await c.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[point]});
          await c.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
        } else {
          await c.send('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', clickCount:1, ...point});
          await c.send('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1, ...point});
        }
      };
      const check = async (description, scenario) => {
        try { await scenario(); ok(true, width + 'px ' + description); }
        catch (error) { ok(false, width + 'px ' + description, error.message); }
      };
      await check('普通科目可标记、刷新后可从「不会的」开练', async () => {
        await press('#startBtn');
        await press('#markDunno');
        assert.equal(await c.ev('document.querySelector("#markDunno").getAttribute("aria-pressed")'), 'true');
        await c.goto(BASE + 'computer-graphics/');
        assert.equal(await c.ev('document.querySelector("#markGoDunno b").textContent'), '1');
        await press('#markGoDunno');
        assert.equal(await c.ev('__quiz.session.queue.length'), 1);
      });
      await check('只点开或只写草稿的助教回看时收起', async () => {
        await c.goto(BASE + 'computer-graphics/');
        await press('#startBtn');
        await press('#tutorToggle');
        await c.ev('__quiz.renderQuestion()');
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), false);
        await press('#nextBtn');
        assert.equal(await c.ev('document.querySelector("#tutorToggle").getAttribute("aria-expanded")'), 'false');
        await press('#prevBtn');
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true, '只点开助教，回看应收起');
        await press('#tutorToggle');
        await c.ev('document.querySelector("#tutorAsk").value = "只写草稿"');
        await press('#nextBtn');
        await press('#tutorToggle');
        await press('#prevBtn');
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true);
        await press('#nextBtn');
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true);
        await press('#tutorToggle');
        await press('#overviewLink');
        await sleep(350);
        await press('#ovContent [data-idx="3"]');
        assert.equal(await c.ev('__quiz.session.idx'), 3, '题目总览应跳到第 4 题');
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true, '从总览切题也应收起');
        await c.goto(BASE + 'computer-graphics/');
        await press('#resumeContinueBtn');
        assert.equal(await c.ev('__quiz.session.idx'), 3);
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true);
        await press('#prevBtn');
        await press('#prevBtn');
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true, '刷新后继续本轮，只打开未发送的题也应收起');
        await press('#prevBtn');
        await press('#tutorToggle');
        await press('nav [data-screen="home"]');
        await press('#confirmOkBtn');
        await press('#resumeRestartBtn');
        assert.equal(await c.ev('__quiz.session.idx'), 0);
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true, '重新开始后，第 1 题要收起');
        await press('#nextBtn');
        assert.equal(await c.ev('document.querySelector("#tutorPanel").hidden'), true, '重新开始后，本轮尚未打开过的第 2 题也要收起');
      });
      if (width === 1280) await check('电脑端最后一空回车只交卷，方向键仍可翻题', async () => {
        await c.send('Emulation.setTouchEmulationEnabled', {enabled:false});
        await c.goto(BASE + 'os/');
        await c.ev(`(() => {
          const q = QUESTIONS.find(item => item.text?.includes("操作系统的特征是"));
          __quiz.startQuiz([q, QUESTIONS.find(item=>item.id!==q.id && item.type===q.type)], "回车验收", false);
          const inputs = [...document.querySelectorAll("#qText .blank-input")];
          q.ans.forEach((answer,i)=>inputs[i].value=answer.split("|")[0]);
          inputs[0].focus();
        })()`);
        const enter = {key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
        await c.send('Input.dispatchKeyEvent', {type:'keyDown',...enter});
        await c.send('Input.dispatchKeyEvent', {type:'keyUp',...enter});
        assert.ok(await c.ev('document.activeElement === document.querySelectorAll("#qText .blank-input")[1] && !__quiz.session.answers[0]'));
        await c.ev('[...document.querySelectorAll("#qText .blank-input")].at(-1).focus()');
        await c.send('Input.dispatchKeyEvent', {type:'keyDown',...enter});
        assert.deepEqual(await c.ev('[__quiz.session.idx,!!__quiz.session.answers[0],document.querySelector("#answerBox").classList.contains("show")]'), [0,true,true]);
        await c.send('Input.dispatchKeyEvent', {type:'keyDown',autoRepeat:true,...enter});
        await c.send('Input.dispatchKeyEvent', {type:'keyUp',...enter});
        await c.send('Input.dispatchKeyEvent', {type:'keyDown',...enter});
        await c.send('Input.dispatchKeyEvent', {type:'keyUp',...enter});
        assert.equal(await c.ev('__quiz.session.idx'), 0);
        await c.send('Input.dispatchKeyEvent', {type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
        await c.send('Input.dispatchKeyEvent', {type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
        assert.equal(await c.ev('__quiz.session.idx'), 1);
      });
      await check('练习后查看各结果、续答更新、重载保留，旧记录只有统计', async () => {
        await c.goto(BASE + 'computer-graphics/');
        await c.ev(`localStorage.setItem('computergraphicsquiz_history',JSON.stringify([{date:1700000000000,scope:'旧练习',total:96,correct:63,wrong:31,durationSec:1263}])); __quiz.refreshFromStorage();
          localStorage.setItem('computergraphicsquiz_exammode','false')`);
        await c.goto(BASE + 'computer-graphics/');
        await press('#startBtn');
        await c.ev(`__quiz.pickOption(__quiz.session.queue[0].correct); __quiz.submitAnswer();
          document.getElementById('nextBtn').click();
          const q = __quiz.session.queue[1];
          __quiz.pickOption(Object.keys(q.options).find(k=>k!==q.correct)); __quiz.submitAnswer();`);
        await press('#quitQuizBtn');
        await press('#confirmOkBtn');
        await press('#backToQuizBtn');
        await press('#nextBtn');
        await c.ev('__quiz.pickOption(__quiz.session.queue[2].correct); __quiz.submitAnswer()');
        await press('#quitQuizBtn');
        await press('#confirmOkBtn');
        const originalQuestion = await c.ev('__quiz.session.queue[1].id');
        await c.goto(BASE + 'computer-graphics/');
        await press('nav [data-screen="history"]');
        assert.equal(await c.ev('document.querySelectorAll("#historyList button").length'), 2);
        await press('#historyList button');
        assert.match(await c.ev('document.querySelector("#historyDetailStats").textContent'), /106总题数3已答103未答/);
        const summary = type => `#historyDetailStats button[data-filter="${type}"]`;
        assert.ok(await c.ev(`[...document.querySelectorAll('#historyDetailStats button')].length===3 &&
          [...document.querySelectorAll('#historyDetailStats button')].every(button=>button.getBoundingClientRect().height>=44)`), '三项统计要有足够大的点击入口');
        await press(summary('wrong'));
        assert.match(await c.ev('document.querySelector("#historyQuestions").textContent'), /第 2 题.*答错.*你的答案.*正确答案/s);
        assert.equal(await c.ev('document.activeElement.dataset.filter'), 'wrong');
        assert.ok(await c.ev('document.querySelector("#historyDetailActions").getBoundingClientRect().top >= document.querySelector(".topbar").getBoundingClientRect().bottom - 1'), '跳转后筛选入口应位于吸顶栏下方');
        await press(summary('correct'));
        assert.equal(await c.ev('document.querySelectorAll("#historyQuestions .review-item").length'), 2);
        await press(summary('unanswered'));
        assert.match(await c.ev('document.querySelector("#historyQuestions").textContent'), /第 4 题.*未答/s);
        await press('#historyMore');
        assert.equal(await c.ev('document.querySelectorAll("#historyQuestions .review-item").length'), 60);
        assert.equal(await c.ev('document.documentElement.scrollWidth <= innerWidth'), true);
        await c.ev('window.scrollTo(0,document.body.scrollHeight)');
        await sleep(100);
        assert.ok(await c.ev('document.querySelector("#historyBackBtn").getBoundingClientRect().top > 0 && document.querySelector("#historyBackBtn").getBoundingClientRect().bottom < innerHeight'));
        await c.ev('history.back()');
        await sleep(100);
        assert.equal(await c.ev('document.querySelector("#screen-history").classList.contains("active")'), true);
        await press('#historyList button:last-child');
        assert.match(await c.ev('document.querySelector("#historyDetailStats").textContent'), /94已答.*2未答/s);
        assert.match(await c.ev('document.querySelector("#historyLegacy").textContent'), /未保存逐题/);
        assert.equal(await c.ev('document.querySelector("#historyFilters").hidden'), true);
        assert.equal(await c.ev('document.querySelectorAll("#historyDetailStats button").length'), 0);
        assert.equal(await c.ev('document.querySelector("#historyPractice").hidden'), true);
        await press('#historyBackBtn');
        await press('#historyList button');
        const original = await c.ev('__quiz.history[0]');
        await press(summary('wrong'));
        await press('#historyPractice');
        assert.deepEqual(await c.ev('__quiz.session.queue.map(q=>q.id)'), [originalQuestion]);
        assert.deepEqual(await c.ev('__quiz.session.answers'), [null]);
        assert.equal(await c.ev('document.querySelector("#screen-quiz").classList.contains("active")'), true);
        await c.ev('__quiz.pickOption(__quiz.session.queue[0].correct); __quiz.submitAnswer()');
        await press('#quitQuizBtn');
        await press('#confirmOkBtn');
        assert.equal(await c.ev('__quiz.history.length'), 3);
        assert.deepEqual(await c.ev(`__quiz.history.find(row=>row.date===${original.date})`), original);
        assert.deepEqual(c.errors, []);
      });
      if (width === 390) await check('填空原文可备份恢复，题干变化时保留原作答', async () => {
        await c.goto(BASE + 'os/');
        await c.ev(`__quiz.startQuiz([QUESTIONS.find(q=>q.type==="blank")],"填空回看",false);
          const input = document.querySelector(".blank-input");
          input.value = "<img src=x> 原作答";
          __quiz.submitAnswer();
          __quiz.finishQuiz();`);
        const stored = await c.ev('localStorage.getItem("osquiz_history")');
        assert.ok(stored);
        await c.goto(BASE);
        await c.ev(`localStorage.removeItem("osquiz_history"); mergeItem("osquiz_history",${JSON.stringify(stored)});`);
        await c.goto(BASE + 'os/');
        await press('nav [data-screen="history"]');
        await press('#historyList button');
        assert.match(await c.ev('document.querySelector("#historyQuestions").textContent'), /原作答/);
        assert.equal(await c.ev('document.querySelector("#historyQuestions img")'), null);
        await c.goto(BASE + 'os/');
        await c.ev('QUESTIONS.find(q=>q.type==="blank").text += "修订后的版本"');
        await press('nav [data-screen="history"]');
        await press('#historyList button');
        assert.match(await c.ev('document.querySelector("#historyQuestions").textContent'), /题库已更新.*原作答/s);
        await press('#historyDetailStats button[data-filter="wrong"]');
        assert.equal(await c.ev('document.querySelector("#historyPractice").hidden'), true);
        assert.deepEqual(c.errors, []);
      });
    } finally { c.close(); }
  }
}
module.exports = { runHistory };
