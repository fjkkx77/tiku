async function checkAigcEssays(browser, base, ok) {
  await browser.goto(base + 'aigc/');
  await browser.ev('localStorage.clear(); sessionStorage.clear()');
  await browser.goto(base + 'aigc/');

  const result = await browser.ev(`(async()=>{
    const scope = '人工智能基础 · 期末复习简答';
    const byId = id => document.getElementById(id);
    const choices = [...document.querySelectorAll('#catList .catChk')];
    const choice = choices.find(input=>input.value===scope);
    if (!choice) return {scopeFound:false};

    const count = choice.parentElement.querySelector('.cat-count').textContent;
    for (const input of choices) {
      if (input.checked !== (input === choice)) input.click();
    }
    byId('startBtn').click();
    const session = __quiz.session;
    const questions = session.queue;
    const ordered = questions.length===6 && questions.every((q,i)=>
      q.type==='essay' && q.cat===scope && q.text.startsWith((i+1)+'. '));
    const duplicateDistinct = questions.length===6 && questions[3].ans[0]===questions[5].ans[0]
      && questions[3].id!==questions[5].id && __quiz.fp(questions[3])!==__quiz.fp(questions[5]);

    const reviews = [];
    let withinViewport = true;
    for (let i=0; i<questions.length; i++) {
      const question = questions[i];
      const input = document.querySelector('#qText textarea');
      const feedback = byId('answerBox');
      const hiddenBefore = !feedback.textContent.includes(question.ans[0]);
      input.value = '原卷第 '+(i+1)+' 题的作答';
      byId('checkBtn').click();
      const reviewed = feedback.textContent.includes(question.ans[0]) && !session.answers[i];
      const verdict = i===3 ? 'wrong' : 'right';
      feedback.querySelector('[data-essay="'+verdict+'"]').click();
      const answer = session.answers[i];
      reviews.push(hiddenBefore && reviewed && answer.allCorrect===(verdict==='right')
        && answer.userInputs[0]===input.value);
      withinViewport &&= document.documentElement.scrollWidth<=innerWidth;
      if (i<questions.length-1) byId('nextBtn').click();
    }

    byId('quitQuizBtn').click();
    byId('confirmOkBtn').click();
    await Promise.resolve();
    const scores = ['resTotal','resAnswered','resCorrect','resWrong'].map(id=>Number(byId(id).textContent));
    return {scopeFound:true,count,ordered,duplicateDistinct,reviews,scores,withinViewport};
  })()`);

  ok(result.scopeFound && result.count === '6题' && result.ordered,
    'AIGC 期末简答：单选该组能按原卷顺序练 6 题', result);
  ok(result.duplicateDistinct,
    'AIGC 期末简答：原卷第 4、6 题分别保留练习身份', result);
  ok(result.reviews?.length === 6 && result.reviews.every(Boolean) && result.scores.join(',') === '6,6,5,1',
    'AIGC 期末简答：六题参考答案、自评及结果统计各自对应', result);
  ok(result.withinViewport,
    'AIGC 期末简答：参考答案展示后没有横向溢出', result);
}

module.exports = { checkAigcEssays };
