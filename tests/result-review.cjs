async function runResultReview(c, base, ok) {
  await c.goto(base + 'aigc/');
  await c.ev('localStorage.clear(); sessionStorage.clear()');
  await c.goto(base + 'aigc/');
  const outcome = await c.ev(`(async()=>{
    const byId = id => document.getElementById(id);
    const filter = name => document.querySelector('[data-result-filter="' + name + '"]');
    const body = byId('resultListBody');
    const active = name => byId('screen-' + name).classList.contains('active');
    byId('startBtn').click();
    byId('modeToggleBtn').click();
    const session = __quiz.session;
    __quiz.pickOption(session.queue[0].correct);
    byId('checkBtn').click();
    byId('nextBtn').click();
    __quiz.pickOption(Object.keys(session.queue[1].options).find(key => key !== session.queue[1].correct));
    byId('checkBtn').click();
    byId('nextBtn').click();
    __quiz.pickOption('A');
    byId('quitQuizBtn').click();
    byId('confirmOkBtn').click();
    await Promise.resolve();
    const answers = JSON.stringify(session.answers);
    const counts = ['resTotal', 'resAnswered', 'resUnanswered', 'resCorrect', 'resWrong'].map(id => Number(byId(id).textContent));
    const storage = JSON.stringify(localStorage);
    filter('answered').click();
    const answered = [...body.querySelectorAll('.review-item')].map(row=>({
      label:row.querySelector('.history-question-status').textContent,
      answer:row.querySelector('.your-ans')?.textContent,
    }));
    const title = byId('resultListTitle').textContent;
    byId('resultListTopBackBtn').click();
    const focus = active('result') && document.activeElement===filter('answered');
    filter('unanswered').click();
    const unanswered = [...body.querySelectorAll('.review-item')];
    const unansweredFirst = unanswered[0];
    const unreadState = active('resultlist') && byId('resultListTitle').textContent==='未答的题目'
      && unansweredFirst.querySelector('.history-question-status').textContent==='第 3 题 未答'
      && !unansweredFirst.querySelector('.your-ans') && unansweredFirst.querySelector('.correct-ans-line').textContent.includes('参考答案');
    window.scrollTo(0, 850);
    const toolbar = byId('resultListTopBackBtn').getBoundingClientRect();
    const sticky = scrollY>=800 && toolbar.top>=0 && toolbar.bottom<innerHeight/2;
    await new Promise(resolve => {
      addEventListener('popstate', resolve, {once:true});
      history.back();
    });
    const browserBack = active('result');
    const older = ['correct','wrong'].map(name=>{
      filter(name).click();
      const result = [byId('resultListTitle').textContent, body.querySelectorAll('.review-item').length];
      byId('resultListBackBtn').click();
      return result;
    });
    return {answered,title,counts,focus,unreadState,unansweredCount:unanswered.length,sticky,browserBack,older,
      readOnly:answers===JSON.stringify(session.answers) && storage===JSON.stringify(localStorage)};
  })()`);
  ok(outcome.counts.join(',') === '339,2,337,1,1' && outcome.title === '已答的题目'
    && outcome.answered.map(row => row.label).join('|') === '第 1 题 答对|第 2 题 答错'
    && outcome.answered.every(row => row.answer?.startsWith('你的答案：')),
    '本次结果：已答按本轮题序列出答对和答错，并显示原作答', outcome.answered);
  ok(outcome.unansweredCount === 337 && outcome.unreadState && outcome.readOnly,
    '本次结果：未答包含未提交的题，保留原题号和参考答案，查看无写入');
  ok(outcome.focus && outcome.sticky && outcome.browserBack,
    '本次结果：长列表吸顶返回、焦点恢复和浏览器返回');
  ok(JSON.stringify(outcome.older) === JSON.stringify([['答对的题目',1],['答错的题目',1]]),
    '本次结果：原答对和答错查看范围不变', outcome.older);

  const empty = await c.ev(`(async()=>{
    const byId = id => document.getElementById(id);
    const filter = name => document.querySelector('[data-result-filter="' + name + '"]');
    const emptyShown = () => !!document.querySelector('#resultListBody .empty');
    const firstQuestion = __quiz.session.queue[0];
    await __quiz.startQuiz([firstQuestion], '结果空名单验收', false);
    __quiz.finishQuiz();
    filter('answered').click();
    const noAnswered = emptyShown();
    byId('resultListTopBackBtn').click();
    byId('backToQuizBtn').click();
    __quiz.pickOption(firstQuestion.correct);
    byId('checkBtn').click();
    __quiz.finishQuiz();
    filter('unanswered').click();
    return [noAnswered,emptyShown()];
  })()`);
  ok(empty.every(Boolean), '本次结果：已答或未答为零时显示空名单');
}

module.exports = { runResultReview };