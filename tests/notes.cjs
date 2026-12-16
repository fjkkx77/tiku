// Exercises the ordinary quiz/home entries, using two separate browser profiles and the real API handlers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { open, sleep } = require("./cdp.cjs");

const root = process.env.TIKU_NOTES_TEST_ROOT || path.resolve(__dirname, "..");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css" };
const notes = new Map(), regular = new Map();
const code = "test-notes-practice";
const otherCode = "test-notes-isolated";
let checks = 0;
const layoutFailures = [];
function verifyLayout(result, name) {
  if (result) checks++;
  else layoutFailures.push(name);
}

function listen(server) {
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve("http://127.0.0.1:" + server.address().port)));
}
async function bodyOf(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
const redis = http.createServer(async (req, res) => {
  const [command, first, second, third, fourth, fifth, sixth, seventh] = JSON.parse(await bodyOf(req));
  let result;
  if (command === "GET") result = regular.get(first) || null;
  if (command === "HKEYS") result = [...(notes.get(first) || new Map()).keys()];
  if (command === "HGET") result = notes.get(first)?.get(second) || null;
  if (command === "EVAL" && first.includes("HSET")) {
    const group = notes.get(third) || new Map();
    const previous = group.get(fourth) || "";
    const current = previous ? JSON.parse(previous) : { version: 0 };
    if (current.op === sixth) result = [1, previous];
    else if (current.version !== Number(fifth)) result = [0, previous];
    else { group.set(fourth, seventh); notes.set(third, group); result = [1, seventh]; }
  } else if (command === "EVAL" && first.includes("return 'same'")) {
    const str = regular.get(third) ?? null, tag = str && /^\{"version":(\d+),"updatedAt":(\d+),/.exec(str);
    result = tag && tag[1] === fourth && tag[2] === fifth ? "same" : str;
  } else if (command === "EVAL") {
    const previous = regular.get(third) || "";
    const version = Number((/^\{"version":(\d+)/.exec(previous) || [])[1] || 0);
    if (version !== Number(fourth)) result = [0, version, previous];
    else { regular.set(third, fifth); result = [1, version + 1]; }
  }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ result }));
});

const site = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/tutor") {
    await bodyOf(req);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: "模拟回答" }, finish_reason: "stop" }] }) + "\n\ndata: [DONE]\n\n");
    return;
  }
  if (["/api/sync", "/api/notes"].includes(url.pathname)) {
    req.query = Object.fromEntries(url.searchParams);
    req.body = await bodyOf(req);
    res.status = status => { res.statusCode = status; return res; };
    return require(".." + url.pathname + ".js")(req, res);
  }
  let name = path.join(root, decodeURIComponent(url.pathname));
  if (fs.existsSync(name) && fs.statSync(name).isDirectory()) name = path.join(name, "index.html");
  fs.readFile(name, (error, content) => {
    if (error) { res.statusCode = 404; res.end(); return; }
    res.setHeader("Content-Type", types[path.extname(name)] || "application/octet-stream");
    res.end(content);
  });
});

async function until(browser, expression, name) {
  for (let i = 0; i < 95; i++) {
    if (await browser.ev(expression)) { checks++; return; }
    await sleep(80);
  }
  throw new Error(name + " timed out");
}

async function click(browser, selector, touch = false) {
  const point = await browser.ev(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({block:'nearest'}); const r=el.getBoundingClientRect(); return { x:r.left+r.width/2,y:r.top+r.height/2 }; })()`
  );
  if (touch) {
    await browser.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await browser.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await browser.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  }
}

const sheet = "#questionNote";
const action = sheet + " .question-note-action";
const create = sheet + " .question-note-create";
const saveNew = sheet + " .question-note-save-new";
const close = sheet + " .question-note-close";
const body = "document.querySelector('#questionNote .question-note-body')";
const rendered = `document.querySelector('#questionNote.visible') && !document.querySelector('${action}').disabled`;

async function practice(browser, base) {
  await browser.goto(base + "/linux-network/");
  await until(browser, "document.readyState==='complete' && !!document.querySelector('#startBtn')", "quiz start");
  await browser.ev("document.querySelector('#startBtn').click()");
  assert.equal(await browser.ev("!!document.querySelector('#questionNoteEntry:not([hidden])')"), true, "the real study page exposes per-question notes");
  checks++;
}

async function openNote(browser, touch) {
  await click(browser, "#questionNoteEntry", touch);
  await until(browser, rendered, "note open");
}

async function closeNote(browser, touch) {
  if (await browser.ev("!document.querySelector('#questionNote').classList.contains('note-list-view')")) {
    await click(browser, close, touch);
    if (await browser.ev("document.querySelector('.question-note-confirm')?.open")) {
      await click(browser, ".question-note-confirm .confirm-ok", touch);
      await until(browser, "document.querySelector('#questionNote').classList.contains('note-list-view')", "discard returns to list");
    }
  }
  await click(browser, close, touch);
  await until(browser, "!document.querySelector('#questionNote').open", "note closed");
}

async function openEntry(browser, title, touch) {
  const selector = sheet + " .question-note-list button";
  const index = await browser.ev(`Array.from(document.querySelectorAll('${selector}')).findIndex(row =>
    row.querySelector('strong').textContent.startsWith(${JSON.stringify(title)}))`);
  assert.ok(index >= 0, "entry exists in the current question: " + title);
  await click(browser, sheet + " .question-note-list li:nth-child(" + (index + 1) + ") button", touch);
}

function savedCloud() {
  return [...notes.values()].flatMap(group => [...group.entries()].map(([id, value]) => ({ id, ...JSON.parse(value) })));
}

async function openExcerptPicker(browser, touch) {
  await until(browser, "!document.querySelector('.question-note-capture').hidden", "selection offers capture");
  await click(browser, ".question-note-capture", touch);
  await until(browser, `document.querySelector('${sheet}.visible #questionNoteTitle')?.textContent === '添加到笔记' &&
    document.querySelector('${saveNew}:not(:disabled)')?.getBoundingClientRect().height >= 44`, "excerpt offers a choice of destination");
}

async function saveExcerptAsNew(browser, touch) {
  await openExcerptPicker(browser, touch);
  await click(browser, saveNew, touch);
  await until(browser, "!document.querySelector('#questionNote').open && document.querySelector('.question-note-toast').textContent === '已存为一条本题笔记'", "capture creates a new note");
}

async function checkCodeCopy(base, browsers) {
  const codeBlocks = ["  -rwxr-xr--\n    第二行\n", "echo " + "a".repeat(150) + "\n"];
  const buttons = sheet + " .tutor-code-frame > .tutor-copy";
  for (const width of [1280, 320, 390, 430]) {
    const touch = width < 900;
    const browser = await open(width, 850, 1);
    browsers.push(browser);
    await browser.send("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await practice(browser, base);
    if (!touch) await browser.ev("TikuSync.client.enable('test-excerpt-destination')");
    await openNote(browser, touch);
    await click(browser, create, touch);
    await browser.ev(`${body}.querySelector('textarea').value = '原有笔记'`);
    await click(browser, action, touch);
    await until(browser, `${body}.querySelector('.question-note-editable-text')?.textContent === '原有笔记'`, "original note saves");
    await closeNote(browser, touch);
    const originalId = await browser.ev(`(async () => {
      const scope = await TikuNotes.context();
      const { notes } = await TikuNotes.exportNotes();
      const id = notes.find(note => note.blocks[0]?.value === '原有笔记').id;
      const otherId = id.split('~')[0] + '~' + 'e'.repeat(32);
      await TikuNotes.save(scope, otherId, () => [{
        type: 'text', value: ('已达上限' + String.fromCharCode(10)).padEnd(TikuNotes.limits.characters, '字')
      }]);
      return id;
    })()`);
    await click(browser, "#tutorToggle", touch);
    await browser.ev(`(() => {
      const log = document.querySelector('#tutorLog');
      const answer = document.createElement('div');
      answer.className = 'tutor-answer';
      answer.innerHTML = '<p>代码复制测试 <code>行内示例</code></p>' +
        '<div class="tutor-code-frame"><pre><code></code></pre><button>原回答按钮</button></div>' +
        '<pre><code></code></pre><p><strong>结束</strong></p>';
      [...answer.querySelectorAll('pre > code')].forEach((code, i) => {
        code.textContent = ${JSON.stringify(codeBlocks)}[i];
      });
      log.append(answer);
    })()`);
    async function selectExcerpt() {
      await browser.ev(`(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('#tutorLog > .tutor-answer'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      })()`);
      await openExcerptPicker(browser, touch);
    }
    await selectExcerpt();
    if (!touch) {
      await closeNote(browser, touch);
      assert.deepEqual(await browser.ev(`(async () => {
        const { notes } = await TikuNotes.exportNotes();
        return notes.map(note => note.blocks.length);
      })()`), [1, 1], "cancel leaves both notes alone");
      await selectExcerpt();
      await openEntry(browser, "已达上限", touch);
      await until(browser, "document.querySelector('.question-note-status').textContent.includes('1.6 万字')", "a rejected append keeps the picker open");
    }
    await openEntry(browser, "原有笔记", touch);
    await until(browser, "!document.querySelector('#questionNote').open && document.querySelector('.question-note-toast').textContent === '已追加到所选笔记'", "capture appends and returns to the AI answer");
    const saved = await browser.ev(`(async () => {
      const { notes } = await TikuNotes.exportNotes();
      return { count: notes.length, blocks: notes.find(note => note.id === ${JSON.stringify(originalId)}).blocks };
    })()`);
    assert.equal(saved.count, 2, "append creates no extra note");
    assert.deepEqual(saved.blocks.map(block => block.type), ["text", "quote"]);
    assert.equal(saved.blocks[0].value, "原有笔记");
    assert.ok(saved.blocks[1].html.includes("<pre>") && !saved.blocks[1].html.includes("<button"));
    if (!touch) {
      for (let attempt = 0; attempt < 40 && !savedCloud().some(row => row.id === originalId && row.blocks.length === 2); attempt++) await sleep(100);
      assert.deepEqual(savedCloud().find(row => row.id === originalId)?.blocks, saved.blocks, "the existing note syncs with the appended format");
    }
    checks += 4;
    await practice(browser, base);
    await openNote(browser, touch);
    await openEntry(browser, "原有笔记", touch);
    await until(browser, `${body}.querySelectorAll('pre > code').length === 2`, "saved code blocks render");
    await until(browser, `document.querySelectorAll('${buttons}').length === 2`, "one copy button per saved code block at " + width + "px");
    assert.ok(await browser.ev(`(() => {
      const box = ${body};
      const frames = [...box.querySelectorAll('.tutor-code-frame')];
      return frames.length === 2 && box.scrollWidth <= box.clientWidth + 1 &&
        !!box.querySelector('p > code') && !!box.querySelector('strong') && frames.every(frame => {
          const area = frame.getBoundingClientRect();
          const code = frame.querySelector('pre').getBoundingClientRect();
          const button = frame.querySelector('button').getBoundingClientRect();
          return button.width >= 44 && button.height >= 44 && code.right <= button.left + 1 &&
            button.right <= area.right && button.top <= area.top + 2;
        });
    })()`), "copy controls and long code fit the note at " + width + "px");
    await browser.ev(`Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async text => { if (window.copyDenied) throw new Error('denied'); (window.copied ??= []).push(text); }
    })`);
    if (!touch) {
      await browser.ev("window.copyDenied = true");
      await click(browser, buttons);
      await until(browser, `document.querySelector('${buttons}').dataset.copyState === 'error'`, "copy failure is reported");
      await browser.ev("window.copyDenied = false");
    }
    await click(browser, buttons, touch);
    await click(browser, sheet + " .tutor-code-frame:nth-last-child(2) > .tutor-copy", touch);
    assert.deepEqual(await browser.ev("window.copied"), codeBlocks, "each button copies only its exact code");
    assert.ok(await browser.ev(`!document.querySelector('${sheet} textarea') &&
      document.querySelectorAll('${buttons}[data-copy-state="done"]').length === 2`), "copy stays in the reading view and reports success");
    checks += 3;
    assert.deepEqual(browser.errors, []);
    browser.close();
  }
}


async function checkPromptCapture(browser, base, touch) {
  await practice(browser, base);
  await click(browser, "#tutorToggle", touch);
  const chosen = "如何判断<偏移>的方向？\n第二行";
  const prompt = "略过前缀\n" + chosen + "\n略过后缀";
  await browser.ev(`(() => {
    document.querySelector("#tutorAsk").value = ${JSON.stringify(prompt)};
  })()`);
  await click(browser, "#tutorSend", touch);
  await until(browser, 'document.querySelector(".tutor-answer p")?.textContent === "模拟回答" && !document.querySelector("#tutorSend").hidden', "mock conversation received");
  const selectPrompt = crossMessage => browser.ev(`(() => {
    const prompt = document.querySelector(".tutor-user > .tutor-prompt");
    prompt.scrollIntoView({ block: "center", behavior: "instant" });
    const node = prompt.firstChild;
    const range = document.createRange();
    const start = node.textContent.indexOf(${JSON.stringify(chosen)});
    range.setStart(node, start);
    if (${crossMessage}) range.setEnd(document.querySelector(".tutor-answer p").firstChild, 2);
    else range.setEnd(node, start + ${chosen.length});
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  })()`);
  await selectPrompt(false);
  await saveExcerptAsNew(browser, touch);
  const count = await browser.ev("(async () => (await TikuNotes.exportNotes()).notes.length)()");
  await selectPrompt(true);
  await browser.ev("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
  assert.ok(await browser.ev('document.querySelector(".question-note-capture").hidden'), "selection across messages has no capture button");
  await selectPrompt(false);
  await openExcerptPicker(browser, touch);
  await openEntry(browser, "如何判断", touch);
  await until(browser, "!document.querySelector('#questionNote').open", "prompt added to existing note");
  assert.deepEqual(await browser.ev(`(async () => {
    const notes = (await TikuNotes.exportNotes()).notes;
    return { count: notes.length, blocks: notes.find(note => note.blocks[0].value === ${JSON.stringify(chosen)}).blocks };
  })()`), { count, blocks: [{ type: "quote", value: chosen }, { type: "quote", value: chosen }] }, "only the selected prompt text is saved, with literal punctuation and line breaks");
  checks += 2;
}

async function checkExcerptEditing(browser, base, touch) {
  await practice(browser, base);
  await click(browser, "#tutorToggle", touch);
  await browser.ev(`(() => {
    const answer = document.createElement("div");
    answer.className = "tutor-answer";
    answer.innerHTML = '<p><strong>保留原来的重点</strong></p><pre><code>lseek(fd, 20, SEEK_SET)</code></pre>' +
      '<table><tbody><tr><td>基准点</td><td>文件头</td></tr></tbody></table>';
    document.querySelector("#tutorLog").append(answer);
    answer.scrollIntoView({ block: "start", behavior: "instant" });
    const range = document.createRange();
    range.selectNodeContents(answer);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  })()`);
  await saveExcerptAsNew(browser, touch);
  const before = await browser.ev("(async () => (await TikuNotes.exportNotes()).notes[0])()");
  assert.ok(before.blocks[0].html?.includes("<table>") && before.blocks[0].html?.includes("<pre>"), "fixture begins as a rich excerpt");
  await openNote(browser, touch);
  await openEntry(browser, "保留原来的重点", touch);
  await click(browser, action, touch);
  await browser.ev(`(() => {
    const input = document.querySelector("#questionNote textarea");
    input.value = ${JSON.stringify("我的提问\n\n")} + input.value + ${JSON.stringify("\n\n我的补充")};
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await click(browser, action, touch);
  await until(browser, "!document.querySelector('#questionNote textarea')", "surrounding text is saved");
  const saved = await browser.ev("(async () => (await TikuNotes.exportNotes()).notes[0])()");
  assert.equal(saved.id, before.id);
  assert.deepEqual(saved.blocks.map(({ type, value }) => ({ type, value: value.trim() })), [
    { type: "text", value: "我的提问" },
    { type: "quote", value: before.blocks[0].value.trim() },
    { type: "text", value: "我的补充" }
  ], "typing above and below does not flatten the excerpt");
  assert.deepEqual(saved.blocks[1], before.blocks[0], "original formatted block stays byte-for-byte intact");
  await practice(browser, base);
  await openNote(browser, touch);
  await openEntry(browser, "我的提问", touch);
  await until(browser, `${body}.querySelector("blockquote table") && ${body}.querySelector("blockquote strong") &&
    ${body}.querySelector("blockquote .tutor-copy")`, "reopened note displays its table, emphasis, and code copy control");
  checks += 4;
}

async function checkExcerptChanges(base, browsers) {
  const only = process.argv.find(arg => ["--prompt-only", "--edit-only"].includes(arg));
  const cases = only === "--prompt-only" ? [checkPromptCapture] :
    only === "--edit-only" ? [checkExcerptEditing] : [checkExcerptEditing, checkPromptCapture];
  for (const width of only ? [1280] : [1280, 320, 390, 430]) {
    for (const run of cases) {
      const touch = width < 900;
      const browser = await open(width, 850, 1);
      browsers.push(browser);
      try {
        await browser.send("Emulation.setTouchEmulationEnabled", { enabled: touch });
        await run(browser, base, touch);
        assert.deepEqual(browser.errors, []);
      } finally { browser.close(); }
    }
  }
}

async function main() {
  const browsers = [];
  try {
    process.env.KV_REST_API_URL = await listen(redis);
    process.env.KV_REST_API_TOKEN = "fixture";
    const base = await listen(site);
    if (process.argv.some(arg => ["--excerpt-changes", "--prompt-only", "--edit-only"].includes(arg))) {
      await checkExcerptChanges(base, browsers);
      console.log("本题笔记摘录专项通过 " + checks + " 项");
      return;
    }
    if (process.argv.includes("--layout")) {
      await checkMobileLayout(base, browsers);
      assert.deepEqual(layoutFailures, []);
      for (const browser of browsers) assert.deepEqual(browser.errors, []);
      console.log("本题笔记手机布局专项通过 " + checks + " 项");
      return;
    }
    await checkCodeCopy(base, browsers);
    if (process.argv.includes("--copy")) {
      console.log("本题笔记代码复制专项通过 " + checks + " 项");
      return;
    }
    await checkExcerptChanges(base, browsers);
    const desktop = await open(1280, 850, 1);
    browsers.push(desktop);
    await desktop.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await practice(desktop, base);
    await openNote(desktop, false);
    await until(desktop, `document.querySelector('${create}')?.hidden===false && document.querySelector('${action}').hidden`, "compose is in the footer");
    await click(desktop, create);
    await until(desktop, "document.activeElement.tagName==='TEXTAREA'", "edit focuses immediately");
    await until(desktop, `${body}.scrollHeight - ${body}.clientHeight >= 64`, "empty note has scrollable writing space");
    const singleLine = await desktop.ev("document.activeElement.getBoundingClientRect().height");
    assert.ok(singleLine < 40, "a new note starts at one line");
    await desktop.send("Input.insertText", { text: "第一行\n第二行\n第三行\n" });
    await until(desktop, `document.activeElement.getBoundingClientRect().height >= ${singleLine * 3.8}`,
      "typing and a trailing newline expand the editor");
    await desktop.ev(`(() => {
      const input = document.activeElement;
      input.value = ['第一段：从文件头算起', '第二段：注意偏移量'].join(String.fromCharCode(10));
      input.setSelectionRange(input.value.indexOf('第二段'), input.value.indexOf('第二段'));
      input.dispatchEvent(new Event('input'));
      const canvas = document.createElement('canvas');
      canvas.width = 40; canvas.height = 25;
      canvas.getContext('2d').fillRect(2, 2, 30, 12);
      const bytes = atob(canvas.toDataURL().split(',')[1]);
      const file = new File([Uint8Array.from(bytes, c=>c.charCodeAt(0))], 'screen.png', {type:'image/png'});
      const transfer = new DataTransfer(); transfer.items.add(file);
      input.dispatchEvent(new ClipboardEvent('paste', {clipboardData:transfer,cancelable:true,bubbles:true}));
    })()`);
    await until(desktop, `${body}.querySelectorAll('img').length===1 && ${body}.querySelectorAll('textarea').length===2`, "paste inserts between two paragraphs");
    assert.ok(await desktop.ev(`[...${body}.querySelectorAll('textarea')].every(field =>
      field.getBoundingClientRect().height <= ${singleLine * 2.1} &&
      getComputedStyle(field).borderTopWidth === '0px')`), "text around an image stays compact and borderless");
    checks += 2;
    // Hold completion until the editor thumbnail has opened. Saving replaces it with a read-only thumbnail.
    await desktop.ev(`(() => {
      const save = window.TikuNotes.save;
      window.TikuNotes.save = async (...args) => {
        window.TikuNotes.save = save;
        const saved = await save(...args);
        await new Promise(resolve => { window.finishNoteSave = resolve; });
        return saved;
      };
    })()`);
    await click(desktop, action);
    await until(desktop, "typeof window.finishNoteSave === 'function'", "save pending in the editor");
    await click(desktop, sheet + " .question-note-thumbnail");
    await until(desktop, "document.querySelector('#zoom')?.open", "preview during save");
    await desktop.ev("window.finishNoteSave()");
    await until(desktop, `!${body}.querySelector('textarea') && document.querySelector('${action}').textContent === '编辑'`, "saving replaces the editor while previewing");
    await until(desktop, `${body}.querySelector('.question-note-content > .text:first-child')?.textContent.startsWith('第一段') &&
      ${body}.querySelector('.question-note-content > .image:nth-child(2)') &&
      ${body}.querySelector('.question-note-content > .text:nth-child(3)')?.textContent.startsWith('第二段')`, "save preserves mixed content order");
    await until(desktop, `${body}.scrollHeight - ${body}.clientHeight >= 64`, "short read view remains scrollable");
    await click(desktop, ".question-note-picture button");
    await until(desktop, "!document.querySelector('#zoom').open && document.activeElement.matches('.question-note-thumbnail')",
      "focus returns to the replacement thumbnail after saving");
    await click(desktop, sheet + " .question-note-thumbnail");
    await until(desktop, "document.querySelector('#zoom')?.open && document.querySelector('#zoom img').naturalWidth>0", "shared viewer opens the image");
    const imagePoint = await desktop.ev(`(() => {
      const r = document.querySelector('#zoom img').getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    })()`);
    await desktop.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...imagePoint, deltaX: 0, deltaY: -200 });
    await until(desktop, "!!document.querySelector('#zoom .box.zoomed')", "desktop wheel zoom");
    for (const clickCount of [1,2]) {
      await desktop.send("Input.dispatchMouseEvent", { type: "mousePressed", ...imagePoint, button: "left", clickCount });
      await desktop.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...imagePoint, button: "left", clickCount });
    }
    await until(desktop, "document.querySelector('#zoom').open && !document.querySelector('#zoom .box.zoomed')",
      "double-click resets zoom without closing");
    await click(desktop, ".question-note-picture button");
    await until(desktop, "!document.querySelector('#zoom').open && document.activeElement.matches('.question-note-thumbnail')",
      "closing the viewer restores focus to the note image");
    const thumbnail = await desktop.ev(`(() => {
      const r = document.querySelector('${sheet} .question-note-thumbnail').getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    })()`);
    await desktop.send("Input.dispatchMouseEvent", { type: "mousePressed", ...thumbnail, button: "right", clickCount: 1 });
    await desktop.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...thumbnail, button: "right", clickCount: 1 });
    await until(desktop, "!!document.querySelector('.question-note-image-delete')", "right-clicking a note image reveals delete");
    await click(desktop, ".question-note-image-delete");
    await until(desktop, `!document.querySelector('.question-note-thumbnail') && document.querySelector('${action}').textContent==='保存'`,
      "right-click delete affects only the editable draft");
    await click(desktop, close);
    await until(desktop, "document.querySelector('.question-note-confirm').open", "dirty draft opens the site confirmation");
    await click(desktop, ".question-note-confirm .confirm-cancel");
    await until(desktop, `!document.querySelector('.question-note-confirm').open && document.querySelector('${action}').textContent==='保存'`,
      "cancel keeps the draft open");
    await closeNote(desktop, false);
    await openNote(desktop, false);
    const legacyId = await desktop.ev(`document.querySelector('${sheet} [data-note-id]').dataset.noteId.split('~')[0]`);
    await desktop.ev(`(async () => TikuNotes.save(await TikuNotes.context(), ${JSON.stringify(legacyId)},
      () => [{type:'text',value:['旧版图文笔记', ...Array(65).fill('用于检查滚动的正文')].join(String.fromCharCode(10))}]))()`);
    await until(desktop, `${body}.querySelectorAll('.question-note-list button').length===2 &&
      !${body}.querySelector('.question-note-block')`, "legacy note appears as its own list row");
    await openEntry(desktop, "旧版图文笔记", false);
    await until(desktop, `${body}.querySelector('.question-note-block').textContent.startsWith('旧版图文笔记')`, "legacy detail remains readable");
    await sleep(200);
    const scrollPoint = await desktop.ev(`(() => {
      const rect = ${body}.getBoundingClientRect();
      return {x:rect.left+35,y:rect.top+35,height:${body}.clientHeight,content:${body}.scrollHeight,
        top:document.querySelector('.question-note-head').getBoundingClientRect().top};
    })()`);
    assert.ok(scrollPoint.content > scrollPoint.height, JSON.stringify(scrollPoint));
    await desktop.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: scrollPoint.x, y: scrollPoint.y });
    await desktop.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: scrollPoint.x, y: scrollPoint.y, deltaX: 0, deltaY: 520 });
    await until(desktop, `${body}.scrollTop > 0 && Math.abs(document.querySelector('.question-note-head').getBoundingClientRect().top-${scrollPoint.top})<1`,
      "body scrolls while the note toolbar stays fixed");
    await click(desktop, close);
    await desktop.ev(`[...${body}.querySelectorAll('.question-note-row')].find(button => button.textContent.includes('旧版图文笔记'))
      .dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu',bubbles:true,cancelable:true}))`);
    await click(desktop, ".note-row-delete");
    await click(desktop, ".question-note-confirm .confirm-ok");
    await until(desktop, `${body}.querySelectorAll('.question-note-list button').length===1 &&
      ${body}.querySelector('strong').textContent.startsWith('第一段')`, "delete only removes the selected entry");
    await closeNote(desktop, false);

    await click(desktop, "#tutorToggle");
    await desktop.ev(`(() => {
      const node = document.createElement('div');
      node.className = 'tutor-row tutor-assistant';
      node.innerHTML = '<div class="tutor-answer"><p>上一句</p><p><strong>只摘这句</strong>，再包含 <code>SEEK_SET</code>。</p><p>下一句</p></div>';
      document.querySelector('#tutorLog').append(node);
      const range = document.createRange();
      const paragraph = node.querySelector('p:nth-child(2)');
      range.selectNodeContents(paragraph);
      getSelection().removeAllRanges(); getSelection().addRange(range);
    })()`);
    await saveExcerptAsNew(desktop, false);
    assert.ok(await desktop.ev("document.querySelector('#tutorToggle').getAttribute('aria-expanded')==='true'"), "capture leaves AI open");
    await openNote(desktop, false);
    await until(desktop, `${body}.querySelectorAll('.question-note-list button').length===2 &&
      !${body}.querySelector('blockquote')`, "manual note and AI quote have separate rows");
    await desktop.ev(`(async ()=>{
      const row=[...${body}.querySelectorAll('.question-note-row')].find(el=>el.textContent.includes('第一段'));
      await TikuNotes.save(await TikuNotes.context(),row.dataset.noteId,blocks=>blocks);
    })()`);
    for (const [mode, first] of [["createdAt", "只摘这句"], ["updatedAt", "第一段"], ["default", "第一段"]]) {
      await desktop.ev(`(() => {
        const select=document.querySelector('.question-note-sort');
        select.value=${JSON.stringify(mode)};
        select.dispatchEvent(new Event('change'));
      })()`);
      await until(desktop, `${body}.querySelector('.question-note-row strong')?.textContent.startsWith(${JSON.stringify(first)})`,
        "sort order follows " + mode);
    }
    const originalRow = sheet + " .question-note-row[data-note-id*='~']";
    const point = await desktop.ev(`(() => {
      const row = [...document.querySelectorAll(${JSON.stringify(originalRow)})].find(el => el.textContent.includes('第一段'));
      const bounds = row.getBoundingClientRect();
      return {x:bounds.left + 45,y:bounds.top + 24};
    })()`);
    await desktop.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "right", clickCount: 1 });
    await desktop.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "right", clickCount: 1 });
    await until(desktop, "!!document.querySelector('.note-actions-menu .note-row-pin')", "right-click opens both actions");
    await click(desktop, sheet + " .question-note-body");
    await until(desktop, "document.querySelector('#questionNote').open && !document.querySelector('.note-actions-menu')",
      "blank list space closes actions without closing the note list");
    await desktop.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "right", clickCount: 1 });
    await desktop.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "right", clickCount: 1 });
    await click(desktop, ".note-row-pin");
    await until(desktop, `${body}.querySelector('.question-note-row').textContent.includes('已置顶')`, "pinned note moves above newer notes");
    await openEntry(desktop, "只摘这句", false);
    await until(desktop, `${body}.querySelector('blockquote')?.textContent==='只摘这句，再包含 SEEK_SET。'`, "exact selected text saved");
    await sleep(500);
    verifyLayout(await desktop.ev(`${body}.querySelector('blockquote strong')?.textContent === '只摘这句' &&
      ${body}.querySelector('blockquote code')?.textContent === 'SEEK_SET'`), "selected bold and inline code survive reading");
    function plainQuote() {
      const style = getComputedStyle(document.querySelector(".question-note-block.quote"));
      return style.backgroundColor === "rgba(0, 0, 0, 0)" && style.paddingLeft === "0px" &&
        style.marginLeft === "0px" && style.borderLeftWidth === "0px";
    }
    assert.ok(await desktop.ev(`(${plainQuote})()`), "AI excerpts use the same plain body style while reading");
    await click(desktop, action);
    assert.ok(await desktop.ev(`(${plainQuote})()`) && await desktop.ev("document.activeElement.tagName==='TEXTAREA'"),
      "AI excerpts use the same plain body style while editing");
    await click(desktop, action);
    await until(desktop, `Boolean(${body}.querySelector('blockquote'))`, "excerpt saves from edit mode");
    await sleep(400);
    verifyLayout(await desktop.ev(`Boolean(${body}.querySelector('blockquote code'))`), "saving an unchanged excerpt retains its formatting");
    checks += 2;
    await closeNote(desktop, false);
    const firstQuestion = await desktop.ev("document.querySelector('#qText').textContent");
    await click(desktop, "#nextBtn");
    await openNote(desktop, false);
    await until(desktop, !!firstQuestion && `Boolean(${body}.querySelector('.question-note-empty'))`, "another question has its own note");
    await closeNote(desktop, false);
    await click(desktop, "#prevBtn");
    await until(desktop, "document.querySelector('#questionNoteEntry').classList.contains('has-note')", "first question keeps marker");

    const cloud = async (match, label) => {
      for (let i = 0; i < 95; i++) {
        const row = savedCloud().find(match);
        if (row) { checks++; return row; }
        await sleep(80);
      }
      throw new Error(label + " timed out");
    };
    await desktop.ev(`TikuSync.client.enable('${code}')`);
    const published = await cloud(row => row.blocks.length === 3 && row.pinned, "local pin and note move into first paired group");
    const phone = await open(390, 844, 1);
    browsers.push(phone);
    await practice(phone, base);
    await phone.ev(`TikuSync.client.enable('${code}')`);
    await until(phone, "TikuSync.client.status.state==='ok'", "phone pairs");
    await openNote(phone, true);
    await until(phone, `${body}.querySelectorAll('.question-note-list button').length===2 &&
      ${body}.querySelector('img')?.complete`, "phone discovers both entries and the thumbnail");
    for (const [dx, button, label] of [[-90, ".note-row-delete", "删除"], [105, ".note-row-pin", "取消置顶"]]) {
      const y = await phone.ev(`document.querySelector('${sheet} .question-note-row').getBoundingClientRect().top + 26`);
      await phone.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y }] });
      for (let step = 1; step <= 5; step++) {
        await phone.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 180 + dx * step/5, y }] });
      }
      await phone.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await until(phone, `document.querySelector('${button}')?.textContent===${JSON.stringify(label)}`, "touch swipe reveals " + label);
      await phone.ev("document.querySelector('.question-note-close').click()");
    }
    await sleep(380);
    await openEntry(phone, "第一段", true);
    await click(phone, sheet + " .question-note-thumbnail", true);
    await until(phone, "document.querySelector('#zoom').open && document.querySelector('#zoom img').naturalWidth>0", "phone opens the shared viewer");
    const fingers = spread => [{ id: 0, x: 195-spread, y: 422 }, { id: 1, x: 195+spread, y: 422 }];
    await phone.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(16) });
    for (const spread of [26, 42, 60, 84]) {
      await phone.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(spread) });
    }
    await phone.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await until(phone, "!!document.querySelector('#zoom .box.zoomed')", "touch pinch zooms without dismissing");
    await click(phone, "#zoom .zclose", true);
    await click(phone, sheet + " .question-note-thumbnail", true);
    await until(phone, "document.querySelector('#zoom').open && document.querySelector('#zoom img').naturalWidth>0 && !document.querySelector('#zoom .box.zoomed')", "reopen resets zoom");
    await phone.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{x:195,y:350}] });
    for (const y of [400, 465, 515, 550]) {
      await phone.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{x:195,y}] });
    }
    await phone.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await until(phone, "!document.querySelector('#zoom').open && document.activeElement.matches('.question-note-thumbnail')",
      "swiping the viewer down returns to the open note");
    await click(phone, sheet + " .question-note-editable-text.text:last-child", true);
    await until(phone, "document.activeElement.tagName==='TEXTAREA' && document.activeElement.value.startsWith('第二段')",
      "tapping the second paragraph edits there directly");
    await phone.ev(`document.querySelector('${sheet} textarea').value='手机离线修改'`);
    await phone.send("Network.enable");
    await phone.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await until(phone, "!navigator.onLine", "phone offline");
    await click(phone, action, true);
    await until(phone, `${body}.textContent.includes('手机离线修改')`, "offline edit saves locally");
    await openNote(desktop, false);
    await openEntry(desktop, "第一段", false);
    await click(desktop, action);
    await desktop.ev(`document.querySelector('${sheet} textarea').value='电脑修改'`);
    await click(desktop, action);
    await cloud(row => row.id === published.id && row.blocks[0].value === "电脑修改", "desktop uploads competing revision");
    await phone.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await until(phone, `${body}.textContent.includes('手机离线修改') && ${body}.textContent.includes('电脑修改') && Boolean(${body}.querySelector('.question-note-conflict'))`, "conflict offers both complete versions");
    await phone.ev(`Array.from(${body}.querySelectorAll('.question-note-conflict button')).find(button=>button.textContent==='保留本机版本').click()`);
    await cloud(row => row.id === published.id && row.blocks[0].value === "手机离线修改", "explicit conflict choice uploads phone version");

    await desktop.goto(base + "/");
    const backup = await desktop.ev(`(async () => {
      const create = URL.createObjectURL;
      let exported;
      URL.createObjectURL = blob => { exported = blob.text(); return create.call(URL,blob); };
      HTMLAnchorElement.prototype.click = function(){};
      await exportBackup();
      return await exported;
    })()`);
    const data = JSON.parse(backup);
    assert.ok(data.notes.some(note => note.id === published.id && note.blocks[0].value === "手机离线修改" &&
      note.blocks[1].value.startsWith("data:image/png;base64,") && note.pinned), "homepage backup includes the pin, image and text");
    assert.ok(data.notes.some(note => note.blocks[0]?.value === "只摘这句，再包含 SEEK_SET。"));
    verifyLayout(data.notes.some(note => note.blocks[0]?.html?.includes("<code>SEEK_SET</code>")), "formatted excerpt survives sync and backup");
    checks += 2;

    await closeNote(phone, true);
    await phone.ev(`TikuSync.client.enable('${otherCode}')`);
    await until(phone, "TikuSync.client.status.state==='ok'", "separate group pairs");
    await openNote(phone, true);
    await until(phone, `Boolean(${body}.querySelector('.question-note-empty'))`, "new sync group sees no previous private note");
    await closeNote(phone, true);
    await phone.goto(base + "/");
    await phone.ev(`window.testImport = importBackup(new File([${JSON.stringify(backup)}], 'tiku.json', {type:'application/json'})); true`);
    await until(phone, "document.querySelector('#confirmBackdrop').classList.contains('show')", "homepage import confirms backup");
    await click(phone, "#confirmOkBtn", true);
    await phone.ev("window.testImport");
    await practice(phone, base);
    await openNote(phone, true);
    await until(phone, `${body}.querySelectorAll('.question-note-list button').length===2`, "backup restores both entries");
    await openEntry(phone, "手机离线修改", true);
    await until(phone, `${body}.querySelector('img')?.complete && ${body}.textContent.includes('手机离线修改')`, "restored image and text reopen");

    await checkMobileLayout(base, browsers);
    // Chromium 曾在切完多个题库后迟迟不返回数据库打开事件。旧数据仍应可备份。
    await desktop.ev("TikuSync.client.disable()");
    await desktop.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "IDBFactory.prototype.open = function(){ return {}; };"
    });
    await desktop.goto(base + "/");
    const partial = await desktop.ev(`(async()=>{
      localStorage.setItem("osquiz_history",JSON.stringify([{date:1,total:3,correct:2}]));
      let blob;
      URL.createObjectURL = value => { blob = value; return "blob:fixture"; };
      HTMLAnchorElement.prototype.click = function(){};
      await exportBackup();
      return { data: JSON.parse(await blob.text()), warning: document.body.textContent.includes("本机笔记暂未读到") };
    })()`);
    assert.equal(JSON.parse(partial.data.items.osquiz_history)[0].correct, 2);
    assert.ok(partial.warning, "partial backup explicitly reports the missing notes");
    checks += 2;
    for (const browser of browsers) assert.deepEqual(browser.errors, []);
    assert.deepEqual(layoutFailures, []);
    console.log("本题笔记专项通过 " + checks + " 项");
  } finally {
    for (const browser of browsers) browser.close();
    site.close();
    redis.close();
  }
}

async function checkMobileLayout(base, browsers) {
    for (const width of [320, 390, 430]) {
      const narrow = await open(width, 844, 1);
      browsers.push(narrow);
      await practice(narrow, base);
      await openNote(narrow, true);
      await click(narrow, create, true);
      await narrow.ev(`(() => {
        const vv=visualViewport;
        Object.defineProperty(vv,'height',{configurable:true,value:innerHeight-350});
        vv.dispatchEvent(new Event('resize'));
      })()`);
      await until(narrow, `(() => {
        const panel=document.querySelector('#questionNote');
        return getComputedStyle(panel).getPropertyValue('--note-keyboard')==='350px' &&
          getComputedStyle(panel,'::backdrop').backgroundImage.includes('350px') &&
          panel.getBoundingClientRect().bottom <= innerHeight-349;
      })()`, "keyboard leaves an opaque cover and a visible footer");
      await narrow.ev("delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize'))");
      await narrow.send("Input.insertText", { text: "手机上的笔记正文".repeat(15) });
      assert.ok(await narrow.ev(`(() => {
        const sheet = document.querySelector('#questionNote');
        const rect = sheet.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= innerWidth+1 &&
          document.documentElement.scrollWidth <= innerWidth && document.activeElement.tagName==='TEXTAREA' &&
          document.activeElement.getBoundingClientRect().height > 90 &&
          document.activeElement.scrollHeight <= document.activeElement.clientHeight + 2;
      })()`), "editor fits a " + width + "px touch viewport");
      checks++;
      await narrow.ev(`(() => {
        const field = document.activeElement;
        field.value = Array.from({length: 48}, (_, i) => '第 ' + (i+1) + ' 行').join(String.fromCharCode(10));
        field.setSelectionRange(0, 0);
        field.dispatchEvent(new Event('input'));
        Object.defineProperties(visualViewport, {
          height: {configurable:true,value:340}, offsetTop: {configurable:true,value:125}
        });
        visualViewport.dispatchEvent(new Event('resize'));
      })()`);
      async function keyboardPosition(index) {
        await sleep(230);
        return narrow.ev(`(() => {
          const field = document.activeElement;
          const note = document.querySelector('#questionNote');
          const head = note.querySelector('.question-note-head').getBoundingClientRect();
          const footer = note.querySelector('.question-note-footer').getBoundingClientRect();
          const area = (${body}).getBoundingClientRect();
          const row = parseFloat(getComputedStyle(field).lineHeight);
          const caret = field.getBoundingClientRect().top + ${index} * row;
          return {head:head.top, footer:footer.bottom, top:area.top, bottom:area.bottom, caret, row,
            visible: head.top >= 124 && footer.bottom <= 466 && caret >= area.top-1 && caret+row <= area.bottom+1};
        })()`);
      }
      const first = await keyboardPosition(0);
      verifyLayout(first.visible, "keyboard offset and first caret line at " + width + "px: " + JSON.stringify(first));
      await narrow.ev(`(() => {
        const field = document.activeElement;
        field.setSelectionRange(field.value.length, field.value.length);
        field.dispatchEvent(new Event('keyup'));
      })()`);
      const last = await keyboardPosition(47);
      verifyLayout(last.visible, "keyboard and last caret line at " + width + "px: " + JSON.stringify(last));
      await narrow.ev("delete visualViewport.height; delete visualViewport.offsetTop; visualViewport.dispatchEvent(new Event('resize'))");
      await until(narrow, `!document.querySelector('${sheet}').classList.contains('note-keyboard-open')`, "note refits when the keyboard closes");
      await click(narrow, action, true);
      await until(narrow, `${body}.querySelector('.question-note-editable-text')?.textContent.includes('第 48 行')`,
        "all lines save from the mobile editor");
      await closeNote(narrow, true);
      await click(narrow, "#tutorToggle", true);
      await narrow.ev(`(() => {
        const reply = document.createElement('div');
        reply.className = 'tutor-row tutor-assistant';
        reply.innerHTML = '<div class="tutor-answer"><p>略过：Linux/POSIX 标准文件描述符</p>' +
          '<table><thead><tr><th>流</th><th>含义</th><th>文件描述符</th></tr></thead><tbody>' +
          '<tr><td><code>stdin</code></td><td>标准输入</td><td style="text-align:right">0</td></tr>' +
          '<tr><td><code>stdout</code></td><td>标准输出</td><td>1</td></tr>' +
          '<tr><td><code>stderr</code></td><td>标准错误输出</td><td>2</td></tr></tbody></table>' +
          '<p>所以 <code>stderr</code> 对应 <strong>文件描述符 2</strong>。略过</p></div>';
        const log = document.querySelector('#tutorLog');
        log.append(reply);
        const [first, last] = reply.querySelectorAll('p');
        const range = document.createRange();
        range.setStart(first.firstChild, 3);
        range.setEnd(last.lastChild, 1);
        getSelection().removeAllRanges(); getSelection().addRange(range);
      })()`);
      await saveExcerptAsNew(narrow, true);
      await openNote(narrow, true);
      await openEntry(narrow, "Linux/POSIX", true);
      await until(narrow, `Boolean((${body}).querySelector('blockquote table'))`, "formatted table loads at " + width + "px");
      const excerpt = await narrow.ev(`(() => {
        const quote = (${body}).querySelector('blockquote');
        const table = quote.querySelector('table');
        return { rows: table.rows.length, code: table.rows[3]?.cells[0]?.querySelector('code')?.textContent,
          fd: table.rows[3]?.cells[2]?.textContent, aligned: getComputedStyle(table.rows[1].cells[2]).textAlign.endsWith('right'),
          emphasis: quote.querySelector('strong')?.textContent, cropped: !quote.textContent.includes('略过'),
          contained: table.getBoundingClientRect().right <= quote.getBoundingClientRect().right + 1 };
      })()`);
      assert.deepEqual(excerpt, { rows: 4, code: 'stderr', fd: '2', aligned: true, emphasis: '文件描述符 2', cropped: true, contained: true },
        "selected table, code, alignment and emphasis stay inside the " + width + "px note");
      checks++;
      narrow.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
