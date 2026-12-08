// 用真实鼠标坐标验证两侧留白，避免程序直接 click() 掩盖遮挡与误触。
async function runSideNav(c, base, ok) {
  async function viewport(width, touch = false) {
    await c.send('Emulation.setDeviceMetricsOverride', {
      width, height: 850, deviceScaleFactor: 1, mobile: touch,
    });
    await c.send('Emulation.setTouchEmulationEnabled', { enabled: touch });
  }
  async function mouse(type, x, y, button = 'none', buttons = 0) {
    await c.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1 });
  }
  async function click(x, y) {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 'left', 1);
    await mouse('mouseReleased', x, y, 'left');
  }
  const hit = (x, y) => c.ev(`document.elementFromPoint(${x}, ${y})?.closest('button')?.id ?? ''`);
  const idx = () => c.ev('__quiz.session.idx');
  const arrow = id => c.ev('(' + (id => {
    const button = document.getElementById(id);
    const hint = button.querySelector('span');
    const style = getComputedStyle(hint);
    const graphic = getComputedStyle(hint, '::before');
    const {x, y, width, height} = hint.getBoundingClientRect();
    return {
      visible: style.visibility === 'visible' && style.opacity === '1' && width > 0,
      circular: style.borderRadius === '50%' && width === height,
      arrowDrawn: graphic.content !== 'none' && graphic.transform !== 'none',
      x: x + width / 2, y: y + height / 2,
    };
  }).toString() + ')(' + JSON.stringify(id) + ')');

  try {
    await viewport(1280);
    await c.goto(base + 'aigc/');
    await c.ev('localStorage.clear(); sessionStorage.clear()');
    await c.goto(base + 'aigc/');
    ok(await hit(1240, 400) !== 'sideNextBtn', '桌面切题：开始练习页的留白没有切题入口');
    await c.ev('document.getElementById("startBtn").click()');
    ok(await hit(24, 400) !== 'sidePrevBtn' && await hit(1240, 400) === 'sideNextBtn',
      '桌面切题：第一题只有右侧可用');
    await mouse('mouseMoved', 640, 100);
    const nextArrow = await arrow('sideNextBtn');
    ok(nextArrow.visible && nextArrow.circular && nextArrow.arrowDrawn,
      '桌面切题：鼠标没有悬停时，下一题圆形箭头已可见', nextArrow);
    await mouse('mouseMoved', 1240, 400);
    ok(await c.ev('getComputedStyle(document.getElementById("sideNextBtn")).backgroundColor === "rgba(0, 0, 0, 0)"'),
      '桌面切题：悬停反馈不染色整片留白');
    await c.ev('document.getElementById("modeToggleBtn").click(); __quiz.pickOption("A")');
    await click(1259, 40);
    ok(await idx() === 1, '桌面切题：右侧靠近顶角可进入下一题');
    await click(19, 803);
    ok(await c.ev('__quiz.session.idx === 0 && !!document.querySelector(".opt-row.selected[data-letter=A]") && !__quiz.session.answers[0]'),
      '桌面切题：左侧靠近底角可返回并保留草稿');

    await click(nextArrow.x, nextArrow.y);
    await mouse('mouseMoved', 640, 100);
    const prevArrow = await arrow('sidePrevBtn');
    ok(await idx() === 1 && prevArrow.visible && prevArrow.circular && prevArrow.arrowDrawn,
      '桌面切题：点圆形箭头后切题，上一题箭头立即可见', prevArrow);
    await mouse('mousePressed', 1240, 400, 'left', 1);
    await mouse('mouseMoved', 1180, 450, 'none', 1);
    await mouse('mouseReleased', 1180, 450, 'left');
    ok(await idx() === 1, '桌面切题：在右侧按住拖动不会切题');
    await click(260, 400);
    await click(1020, 400);
    ok(await idx() === 1, '桌面切题：正文左右边缘的留白不会切题');

    await c.ev('__quiz.openOverview()');
    ok(await hit(19, 400) !== 'sidePrevBtn', '桌面切题：总览遮住两侧快捷区');
    await click(19, 400);
    ok(await idx() === 1 && await c.ev('!document.getElementById("ovBackdrop").classList.contains("show")'),
      '桌面切题：点总览遮罩只关闭总览');
    await c.ev('document.getElementById("discardQuizBtn").click()');
    await click(1240, 400);
    ok(await idx() === 1 && await c.ev('document.getElementById("confirmBackdrop").classList.contains("show")'),
      '桌面切题：退出确认挡住两侧快捷区');
    await c.ev('document.getElementById("confirmCancelBtn").click()');

    await c.ev('document.getElementById("tutorToggle").click()');
    ok(await hit(1240, 400) !== 'sideNextBtn', '桌面切题：助教占满视口时收起快捷区');
    await viewport(1920);
    ok(await hit(1800, 400) === 'sideNextBtn' && await hit(1600, 400) !== 'sideNextBtn',
      '桌面切题：宽屏助教双栏外的空白可切题，助教内部不切题');
    await c.ev('document.getElementById("tutorClose").click()');
    await c.ev('__quiz.openOverview(); Array.from(document.querySelectorAll("#ovContent .ov-item")).at(-1).click()');
    await click(1800, 400);
    ok(await c.ev('__quiz.session.idx === __quiz.session.queue.length - 1 && document.getElementById("nextBtn").disabled && document.getElementById("screen-quiz").classList.contains("active")')
      && await hit(1800, 400) !== 'sideNextBtn',
      '桌面切题：最后一题右侧停用，点击不会交卷');

    await viewport(850);
    ok(await hit(18, 400) !== 'sidePrevBtn', '桌面切题：边距过窄时不启用快捷区');
    for (const width of [320, 390, 430, 1280]) {
      await viewport(width, true);
      ok(await hit(18, 400) !== 'sidePrevBtn' && await hit(width - 18, 400) !== 'sideNextBtn',
        `触屏切题：${width}px 无鼠标时，两侧快捷区不启用`);
    }
  } finally {
    await viewport(390, true);
  }
}

module.exports = { runSideNav };