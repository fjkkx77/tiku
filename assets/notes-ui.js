(function () {
  "use strict";
  const store = window.TikuNotes;
  if (!store) return;

  function dataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function prepareImage(file) {
    if (file.size <= 230 * 1024 && /^image\/(?:png|jpeg|webp)$/.test(file.type)) return dataURL(file);
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      let scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
      for (let attempt = 0; attempt < 7; attempt++, scale *= .8) {
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .87));
        if (blob && blob.size <= 230 * 1024) return dataURL(blob);
      }
      throw new Error("图片仍然太大，请裁小后再添加。");
    } finally { URL.revokeObjectURL(url); }
  }

  const excerptAttributes = ("class align start colspan rowspan xmlns encoding display mathvariant stretchy fence separator " +
    "accent accentunder linethickness width height depth columnalign rowalign columnspacing rowspacing lspace rspace").split(" ");
  const excerptOptions = {
    ALLOWED_TAGS: ("p br div span strong b em i del s u sub sup code pre blockquote h1 h2 h3 h4 h5 h6 hr ul ol li " +
      "table thead tbody tfoot tr th td a math semantics annotation mrow mi mn mo mtext mspace mfrac msqrt mroot " +
      "msub msup msubsup munder mover munderover mtable mtr mtd mstyle mpadded mphantom menclose").split(" "),
    ALLOWED_ATTR: ["href", ...excerptAttributes],
    ADD_URI_SAFE_ATTR: excerptAttributes,
    ALLOWED_URI_REGEXP: /^https?:\/\//i,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true
  };

  function cloneExcerpt(range, answer) {
    const container = document.createElement("div");
    container.append(range.cloneContents());
    // cloneContents omits common ancestors, including a partially selected cell or emphasis.
    const common = range.commonAncestorContainer;
    for (let parent = common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement;
         parent && parent !== answer; parent = parent.parentElement) {
      const wrapper = parent.cloneNode(false);
      wrapper.append(...container.childNodes);
      container.append(wrapper);
    }
    container.querySelectorAll("button, .tutor-copy-status").forEach(node => node.remove());
    for (const cell of container.querySelectorAll("th, td")) {
      if (/^(left|center|right)$/.test(cell.style.textAlign)) cell.align = cell.style.textAlign;
    }
    return container.innerHTML;
  }

  function create({ trigger, log, beforeOpen, loadSanitizer, addCodeCopyButtons }) {
    const panel = document.createElement("dialog");
    panel.className = "question-note";
    panel.id = "questionNote";
    panel.setAttribute("aria-labelledby", "questionNoteTitle");
    panel.innerHTML = `
      <section class="question-note-sheet">
        <div class="question-note-head">
          <button class="question-note-close" type="button" aria-label="关闭本题笔记" autofocus>×</button>
          <div><h2 id="questionNoteTitle">本题笔记</h2><p class="question-note-caption"></p></div>
          <button class="question-note-action" type="button">编辑</button>
          <select class="question-note-sort" aria-label="笔记排序" hidden>
            <option value="default">默认</option><option value="createdAt">创建时间</option><option value="updatedAt">修改时间</option>
          </select>
        </div>
        <div class="question-note-body"><div class="question-note-content"></div></div>
        <footer class="question-note-footer">
          <p class="question-note-status" role="status"></p>
          <button type="button" class="question-note-add" hidden>添加图片</button>
          <button type="button" class="question-note-create" aria-label="新建笔记" title="新建笔记" hidden>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M9 15l1-4 8-8 3 3-8 8z"/></svg>
          </button>
          <button type="button" class="question-note-save-new" hidden>新建笔记</button>
          <button type="button" class="question-note-delete" hidden>删除笔记</button>
          <input type="file" accept="image/*" multiple hidden>
        </footer>
      </section>`;
    const zoom = document.createElement("dialog");
    zoom.id = "zoom";
    zoom.className = "question-note-picture";
    zoom.setAttribute("aria-label", "查看笔记图片");
    zoom.innerHTML = '<div class="box"><img alt=""></div><div class="zbar"></div>';
    zoom.querySelector(".zbar").innerHTML = window.SGZoomBar ||
      '<button type="button" class="zclose" aria-label="关闭图片">×</button>';
    const capture = document.createElement("button");
    capture.type = "button";
    capture.className = "question-note-capture";
    capture.textContent = "添加到笔记";
    capture.hidden = true;
    const toast = document.createElement("div");
    toast.className = "question-note-toast";
    toast.setAttribute("role", "status");
    const confirm = document.createElement("dialog");
    confirm.className = "confirm-box question-note-confirm";
    confirm.setAttribute("aria-labelledby", "questionNoteConfirmMessage");
    confirm.innerHTML = '<div class="confirm-msg" id="questionNoteConfirmMessage"></div>' +
      '<div class="confirm-btns"><button type="button" class="confirm-cancel" autofocus>取消</button>' +
      '<button type="button" class="confirm-ok"></button></div>';
    document.body.append(panel, zoom, confirm, capture, toast);

    const close = panel.querySelector(".question-note-close");
    const action = panel.querySelector(".question-note-action");
    const scroller = panel.querySelector(".question-note-body");
    const body = scroller.firstElementChild;
    const sort = panel.querySelector(".question-note-sort");
    const title = panel.querySelector("#questionNoteTitle");
    const caption = panel.querySelector(".question-note-caption");
    const status = panel.querySelector(".question-note-status");
    const add = panel.querySelector(".question-note-add");
    const removeNote = panel.querySelector(".question-note-delete");
    const createNote = panel.querySelector(".question-note-create");
    const saveNew = panel.querySelector(".question-note-save-new");
    const file = panel.querySelector('input[type="file"]');
    const picture = zoom.querySelector("img");
    const zoomer = window.SGZoom?.mount(zoom);
    let imageMenu;
    let current, opened, ctx, record, selected, toastTimer, closeTimer, touchPoint;
    let activeId, pendingExcerpt, rows = [], listScroll = 0, reloadVersion = 0;
    let finishConfirm;
    confirm.querySelector(".confirm-cancel").onclick = () => finishConfirm?.(false);
    confirm.querySelector(".confirm-ok").onclick = () => finishConfirm?.(true);
    confirm.addEventListener("cancel", event => { event.preventDefault(); finishConfirm?.(false); });
    try { sort.value = localStorage.getItem("tiku_note_sort") || "default"; } catch {}
    if (!sort.value) sort.value = "default";
    sort.onchange = () => {
      try { localStorage.setItem("tiku_note_sort", sort.value); } catch {}
      listScroll = 0;
      showList();
    };

    function confirmNote(message, label) {
      if (confirm.open) return Promise.resolve(false);
      confirm.querySelector(".confirm-msg").textContent = message;
      confirm.querySelector(".confirm-ok").textContent = label;
      return new Promise(resolve => {
        finishConfirm = value => {
          finishConfirm = null;
          confirm.close();
          resolve(value);
        };
        confirm.showModal();
      });
    }

    function changedDraft() {
      return editing && JSON.stringify(gather()) !== JSON.stringify(record?.blocks || []);
    }
    let openActions, swipe, suppressRowClick = 0;
    let caret, editBase, editing = false, busy = false, heldPointer, frame = 0;
    const originalQuotes = new WeakMap();

    async function sanitizeExcerpt(html) {
      const purify = await loadSanitizer();
      if (!purify?.isSupported) return null;
      const fragment = purify.sanitize(html, excerptOptions);
      for (const node of fragment.querySelectorAll("[class]")) {
        const classes = [...node.classList].filter(name => /^(?:hljs-[\w-]+|katex(?:-mathml|-display)?|tutor-citation)$/.test(name));
        if (classes.length) node.setAttribute("class", classes.join(" "));
        else node.removeAttribute("class");
      }
      for (const link of fragment.querySelectorAll("a[href]")) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
      return fragment;
    }

    function measureInput(input) {
      input.nextElementSibling.textContent = input.value + " ";
    }

    function notify(message) {
      toast.textContent = message;
      toast.classList.add("visible");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove("visible"), 2300);
    }

    function preview(src, focusTarget) {
      // A save or sync can rebuild the note while the viewer is open.
      const owner = opened, noteId = activeId;
      const thumbnails = () => [...body.querySelectorAll(":scope > .image > .question-note-thumbnail")];
      const position = thumbnails().indexOf(focusTarget);
      if (zoomer) zoomer.open(src, "笔记图片");
      else {
        picture.src = src;
        picture.alt = "笔记图片";
        zoom.showModal();
      }
      zoom.addEventListener("close", () => {
        if (zoom.open) return;
        picture.removeAttribute("src");
        if (!panel.open || opened !== owner || activeId !== noteId) return;
        if (document.activeElement !== document.body && !zoom.contains(document.activeElement)) return;
        const target = focusTarget.isConnected ? focusTarget : thumbnails()[position];
        if (target?.querySelector("img")?.getAttribute("src") === src) {
          target.focus({ preventScroll: true });
        }
      }, { once: true });
    }
    zoom.querySelector(".zclose").onclick = () => zoom.close();

    function closeImageMenu() {
      if (imageMenu) imageMenu.remove();
      imageMenu = null;
    }

    function removeImage(item) {
      if (busy || !editing || !item?.isConnected) return;
      closeImageMenu();
      const focusField = item.nextElementSibling?.querySelector("textarea") ||
        item.previousElementSibling?.querySelector("textarea");
      item.remove();
      caret = null;
      status.textContent = "";
      (focusField || add).focus({ preventScroll: true });
    }

    function makeBlock(block, editable, index) {
      const item = document.createElement(block.type === "quote" ? "blockquote" : "div");
      item.className = "question-note-block " + block.type;
      if (block.type === "image") {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "question-note-thumbnail";
        button.setAttribute("aria-label", "放大笔记图片");
        const image = new Image();
        image.src = block.value;
        image.alt = "笔记图片";
        button.append(image);
        button.onclick = () => {
          if (imageMenu) { closeImageMenu(); return; }
          preview(block.value, button);
        };
        item.append(button);
        if (editable || index !== undefined) {
          button.oncontextmenu = event => {
            event.preventDefault();
            if (busy) return;
            closeImageMenu();
            const command = document.createElement("button");
            command.type = "button";
            command.className = "question-note-image-delete";
            command.textContent = "删除图片";
            command.onclick = () => removeImage(editable ? item : showEdit(index));
            imageMenu = command;
            item.append(command);
            command.focus({ preventScroll: true });
          };
        }
        if (editable) {
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "question-note-remove";
          remove.textContent = "移除图片";
          remove.onclick = () => removeImage(item);
          item.append(remove);
        }
      } else if (editable) {
        const input = document.createElement("textarea");
        input.rows = 1;
        input.value = block.value;
        item.classList.add("question-note-field");
        input.maxLength = store.limits.characters;
        input.placeholder = "写下你的理解或易错点…";
        input.setAttribute("aria-label", block.type === "quote" ? "AI 回答摘录" : "笔记文字");
        input.addEventListener("input", () => measureInput(input));
        for (const event of ["focus", "input", "click", "keyup", "select"]) input.addEventListener(event, () => remember(input));
        input.addEventListener("paste", event => {
          const pasted = [...event.clipboardData.files].filter(item => item.type.startsWith("image/"));
          if (!pasted.length) return;
          event.preventDefault();
          remember(input);
          insertImages(pasted);
        });
        const measure = document.createElement("div");
        measure.className = "question-note-measure";
        measure.setAttribute("aria-hidden", "true");
        item.append(input, measure);
        measureInput(input);
        if (block.html) originalQuotes.set(item, block);
      } else {
        item.textContent = block.value;
        if (block.type === "quote" && block.html) sanitizeExcerpt(block.html).then(fragment => {
          if (!fragment?.firstElementChild) return;
          const excerpt = document.createElement("div");
          excerpt.className = "tutor-answer";
          excerpt.append(fragment);
          item.replaceChildren(excerpt);
          if (excerpt.querySelector("pre > code")) addCodeCopyButtons(excerpt);
        });
      }
      item.dataset.type = block.type;
      return item;
    }

    function appendBlocks(blocks, editable) {
      blocks.forEach((block, index) => {
        const item = makeBlock(block, editable, index);
        if (!editable && block.type !== "image") {
          item.classList.add("question-note-editable-text");
          const editAt = event => {
            if (block.html && event.target.closest("a, table, pre, math, .tutor-code-frame")) return;
            const selection = getSelection();
            if (selection && !selection.isCollapsed && item.contains(selection.anchorNode)) return;
            const point = document.caretPositionFromPoint?.(event.clientX, event.clientY);
            const range = point ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
            const node = point?.offsetNode || range?.startContainer;
            const offset = !block.html && item.contains(node) && node.nodeType === Node.TEXT_NODE
              ? (point?.offset ?? range.startOffset) : block.value.length;
            showEdit(index, offset, item.offsetTop);
          };
          item.onclick = editAt;
          let touch;
          item.onpointerdown = event => {
            touch = event.pointerType === "touch" && event.isPrimary ?
              { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp } : null;
          };
          item.onpointercancel = () => { touch = null; };
          item.onpointerup = event => {
            const start = touch;
            touch = null;
            if (start?.id === event.pointerId && event.timeStamp - start.time < 450 &&
                Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8) editAt(event);
          };
        }
        body.append(item);
      });
    }

    function closeActions() {
      if (!openActions) return;
      const { item, controls } = openActions;
      item.classList.remove("show-note-actions", "note-actions-menu", "note-actions-drag");
      item.style.removeProperty("--note-swipe-x");
      controls.remove();
      openActions = null;
    }

    async function changeEntry(note, deletion) {
      if (!opened || busy || note.conflict) return;
      const owner = opened;
      if (deletion && !await confirmNote("删除这条笔记？", "删除")) return;
      if (opened !== owner || activeId || busy) return;
      listScroll = scroller.scrollTop;
      closeActions();
      busy = createNote.disabled = true;
      let message = "";
      try {
        await store.save(ctx, note.id, blocks => deletion ? [] : blocks, note.op, deletion ? undefined : !note.pinned);
        if (opened === owner) rows = sortNotes(await store.list(ctx, owner.id));
      } catch (error) { message = error.message || "操作未保存，请重试。"; }
      finally {
        busy = createNote.disabled = false;
        if (opened === owner && !activeId) {
          showList(note.id);
          if (message) status.textContent = message;
        }
      }
    }

    function rowActions(item, note, side) {
      closeActions();
      const controls = document.createElement("div");
      controls.className = "question-note-row-actions";
      for (const deletion of side === "menu" ? [false, true] : [side === "left"]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = deletion ? "note-row-delete" : "note-row-pin";
        button.textContent = deletion ? "删除" : note.pinned ? "取消置顶" : "置顶";
        button.disabled = Boolean(note.conflict);
        button.onclick = () => changeEntry(note, deletion);
        controls.append(button);
      }
      item.append(controls);
      openActions = { item, controls, side };
      item.classList.add(side === "menu" ? "note-actions-menu" : "show-note-actions");
      return controls;
    }

    function sortNotes(notes) {
      const date = note => sort.value === "createdAt" ? (note.createdAt || note.updatedAt) : note.updatedAt;
      return notes.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        date(b) - date(a) || a.id.localeCompare(b.id));
    }

    function showList(focusId) {
      closeActions();
      closeImageMenu();
      swipe = null;
      activeId = null;
      record = null;
      editing = false;
      panel.classList.add("note-list-view");
      close.textContent = "×";
      close.setAttribute("aria-label", pendingExcerpt ? "取消添加摘录" : "关闭本题笔记");
      action.hidden = true;
      sort.hidden = false;
      sort.disabled = !ctx || busy;
      action.disabled = createNote.disabled = saveNew.disabled = !ctx || busy;
      createNote.hidden = Boolean(pendingExcerpt);
      saveNew.hidden = !pendingExcerpt;
      add.hidden = removeNote.hidden = true;
      status.textContent = ctx && rows.some(row => row.pending) && ctx.code ? "有笔记等待同步" : "";
      body.replaceChildren();
      const list = document.createElement("ul");
      list.className = "question-note-list";
      let focusTarget;
      for (const note of sortNotes(rows)) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "question-note-row";
        const copy = document.createElement("span");
        const heading = document.createElement("strong");
        const summary = document.createElement("small");
        const images = note.blocks.filter(block => block.type === "image");
        const lines = note.blocks.filter(block => block.type !== "image")
          .flatMap(block => block.value.split(/\r?\n/)).map(line => line.trim()).filter(Boolean);
        heading.textContent = lines.shift() || (images.length ? "图片笔记" : "待处理的笔记");
        const timestamp = sort.value === "createdAt" ? note.createdAt || note.updatedAt : note.updatedAt;
        const date = timestamp ? new Date(timestamp).toLocaleDateString("zh-CN") : "";
        summary.textContent = [note.pinned ? "已置顶" : "", date, note.conflict ? "有同步冲突" : lines[0] ||
          (images.length ? images.length + " 张图片" : "")].filter(Boolean).join(" · ");
        copy.append(heading, summary);
        button.append(copy);
        if (images.length) {
          const thumb = new Image();
          thumb.src = images[0].value;
          thumb.alt = "";
          thumb.loading = "lazy";
          button.append(thumb);
        }
        button.dataset.noteId = note.id;
        button.disabled = Boolean(pendingExcerpt && note.conflict);
        button.onclick = () => {
          if (Date.now() < suppressRowClick || busy) return;
          if (pendingExcerpt) { commitExcerpt(note); return; }
          if (openActions) { closeActions(); return; }
          listScroll = scroller.scrollTop;
          activeId = note.id;
          record = note;
          showRead();
          scroller.scrollTop = 0;
          close.focus({ preventScroll: true });
        };
        button.oncontextmenu = event => {
          event.preventDefault();
          if (!busy && !pendingExcerpt) rowActions(item, note, "menu").querySelector("button:not(:disabled)")?.focus();
        };
        button.onkeydown = event => {
          if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
            event.preventDefault();
            if (!busy && !pendingExcerpt) rowActions(item, note, "menu").querySelector("button:not(:disabled)")?.focus();
          }
        };
        item.note = note;
        if (note.id === focusId) focusTarget = button;
        item.append(button);
        list.append(item);
      }
      if (rows.length) body.append(list);
      else if (ctx) {
        const empty = document.createElement("p");
        empty.className = "question-note-empty";
        empty.textContent = "这道题还没有笔记。";
        body.append(empty);
      }
      scroller.scrollTop = listScroll;
      if (focusId) (focusTarget || (pendingExcerpt ? saveNew : createNote)).focus({ preventScroll: true });
    }

    function showRead(note = record) {
      editing = false;
      sort.hidden = true;
      closeImageMenu();
      panel.classList.remove("note-list-view");
      close.textContent = "‹";
      close.setAttribute("aria-label", "返回笔记列表");
      body.replaceChildren();
      createNote.hidden = true;
      action.hidden = false;
      action.disabled = !ctx || busy;
      action.textContent = note?.blocks.length ? "编辑" : "写笔记";
      add.hidden = true;
      removeNote.hidden = !note?.blocks.length || Boolean(note.conflict);
      if (note?.blocks.length) appendBlocks(note.blocks, false);
      else {
        const empty = document.createElement("p");
        empty.className = "question-note-empty";
        empty.textContent = "这道题还没有笔记。";
        body.append(empty);
      }
      if (note?.conflict) renderConflict(note.conflict);
      status.textContent = ctx?.code && note?.pending && !note.conflict ? "已存本机 · 等待同步" : "";
    }

    function renderConflict(other) {
      const box = document.createElement("section");
      box.className = "question-note-conflict";
      const label = document.createElement("p");
      label.textContent = other.imported ? "备份里还有一个版本，请选择要保留的版本。" : "另一台设备也改了这条笔记，请选择要保留的版本。";
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = other.imported ? "查看备份里的另一个版本" : "查看另一台的版本";
      details.append(summary);
      other.blocks.forEach(block => details.append(makeBlock(block, false)));
      if (!other.blocks.length) details.append("另一台已删除本题笔记。");
      box.append(label, details);
      for (const [mine, name] of [[true, "保留本机版本"], [false, other.imported ? "使用备份里的另一个版本" : "使用另一台的版本"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = name;
        button.onclick = async () => {
          const owner = opened;
          const id = activeId;
          button.disabled = true;
          try {
            const updated = await store.resolveConflict(ctx, id, mine);
            if (opened === owner && activeId === id) {
              record = updated;
              if (updated?.blocks.length) showRead();
              else { rows = await store.list(ctx, owner.id); if (opened === owner) showList(id); }
            }
          } catch { status.textContent = "选择未保存，请稍后再试。"; }
          finally { button.disabled = false; }
        };
        box.append(button);
      }
      body.append(box);
    }

    function remember(input) {
      caret = { input, start: input.selectionStart, end: input.selectionEnd, value: input.value };
      if (document.activeElement === input) scheduleKeyboardFit();
    }

    function showEdit(targetIndex, offset, previousTop) {
      if (!ctx || busy) return;
      sort.hidden = true;
      closeActions();
      closeImageMenu();
      editing = true;
      panel.classList.remove("note-list-view");
      close.textContent = "‹";
      close.setAttribute("aria-label", "返回笔记列表");
      editBase = record?.op || "";
      caret = null;
      action.textContent = "保存";
      action.hidden = false;
      createNote.hidden = true;
      add.hidden = false;
      removeNote.hidden = true;
      const scroll = scroller.scrollTop;
      body.replaceChildren();
      const blank = { type: "text", value: "" };
      const blocks = record?.blocks || [];
      const editableBlocks = [];
      for (const block of blocks) {
        if (block.type === "image" && (!editableBlocks.length || editableBlocks.at(-1).type === "image")) {
          editableBlocks.push(blank);
        }
        editableBlocks.push(block);
      }
      if (!editableBlocks.length || editableBlocks.at(-1).type === "image") editableBlocks.push(blank);
      const target = blocks[targetIndex];
      appendBlocks(editableBlocks, true);
      status.textContent = "";
      const targetItem = target && body.children[editableBlocks.indexOf(target)];
      const matched = targetItem?.querySelector("textarea");
      const input = matched || body.querySelector("textarea");
      scroller.scrollTop = matched ? scroll + matched.parentElement.offsetTop - previousTop : 0;
      input.focus({ preventScroll: true });
      if (matched) { input.setSelectionRange(offset, offset); remember(input); }
      return targetItem;
    }

    function textBlocks(type, value, quote) {
      if (!quote) return [{ type, value }];
      const original = quote.value.replace(/\r\n?/g, "\n");
      const start = value.indexOf(original);
      if (start === -1) return [{ type, value }];
      // Store surrounding writing separately so the unchanged excerpt keeps its markup.
      return [
        { type: "text", value: value.slice(0, start).replace(/\n$/, "") },
        quote,
        { type: "text", value: value.slice(start + original.length).replace(/^\n/, "") }
      ].filter(block => block.value.trim());
    }

    function gather() {
      return [...body.children].flatMap(item => {
        const type = item.dataset.type;
        if (type === "image") return [{ type, value: item.querySelector("img").src }];
        return textBlocks(type, item.querySelector("textarea").value, originalQuotes.get(item));
      }).filter(block => block.value.trim());
    }

    async function insertImages(files) {
      if (!editing || busy || !files.length) return;
      if (body.querySelectorAll(".question-note-block.image").length + files.length > store.limits.images) {
        status.textContent = "一条笔记最多放 8 张图片。";
        return;
      }
      const owner = opened;
      const at = caret;
      busy = action.disabled = add.disabled = true;
      status.textContent = "正在处理图片…";
      try {
        const pictures = [];
        for (const item of files) {
          if (pictures.length) pictures.push(makeBlock({ type: "text", value: "" }, true));
          pictures.push(makeBlock({ type: "image", value: await prepareImage(item) }, true));
        }
        if (owner !== opened || !editing || !panel.open) return;
        const location = at?.input.isConnected ? at.input.parentElement : null;
        if (location && at.input.value === at.value) {
          const previous = at.value;
          const after = previous.slice(at.end);
          const end = textBlocks(location.dataset.type, after, originalQuotes.get(location)).map(block => makeBlock(block, true));
          if (!end.length) end.push(makeBlock({ type: "text", value: "" }, true));
          at.input.value = previous.slice(0, at.start);
          measureInput(at.input);
          location.after(...pictures, ...end);
          const next = end[0].querySelector("textarea");
          caret = { input: next, start: 0, end: 0, value: next.value };
        } else {
          body.append(...pictures, makeBlock({ type: "text", value: "" }, true));
        }
        revealInBody(pictures[0].getBoundingClientRect());
        status.textContent = "图片已插入";
      } catch { status.textContent = "这张图没有加进来。请试试较小的 JPG、PNG 或 WebP 图片。"; }
      finally { busy = action.disabled = add.disabled = false; }
    }

    add.onclick = () => file.click();
    file.onchange = () => {
      const files = [...file.files];
      file.value = "";
      insertImages(files);
    };
    async function saveBlocks(blocks, expectedOp) {
      const owner = opened;
      const id = activeId;
      busy = action.disabled = add.disabled = true;
      try {
        const next = await store.save(ctx, id, () => blocks, expectedOp);
        if (opened === owner) {
          busy = action.disabled = false;
          record = next;
          if (blocks.length || next.conflict) {
            rows = [next, ...rows.filter(row => row.id !== id)];
            showRead();
            action.focus({ preventScroll: true });
            if (!status.textContent) status.textContent = "本题笔记已保存";
          } else {
            rows = rows.filter(row => row.id !== id);
            showList(id);
            status.textContent = "笔记已删除";
          }
        }
      } catch (error) { status.textContent = error.message || "保存失败，编辑内容仍在。"; }
      finally { busy = action.disabled = add.disabled = false; }
    }

    function entryId(questionId) { return questionId + "~" + crypto.randomUUID().replaceAll("-", ""); }

    action.onclick = () => {
      if (!editing) {
        if (!activeId) {
          listScroll = scroller.scrollTop;
          activeId = entryId(opened.id);
          record = null;
        }
        showEdit();
        return;
      }
      const blocks = gather();
      if (!blocks.length) { status.textContent = "请先写点内容或添加图片。"; return; }
      saveBlocks(blocks, editBase);
    };
    createNote.onclick = () => action.click();
    saveNew.onclick = () => commitExcerpt();
    removeNote.onclick = async () => {
      const note = record;
      const owner = opened;
      if (!busy && note && await confirmNote("删除这条笔记？", "删除") &&
          opened === owner && record === note && !busy) saveBlocks([], note.op);
    };

    function revealInBody(rect) {
      const area = scroller.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
      if (rect.top < area.top + gap) scroller.scrollTop += rect.top - area.top - gap;
      else if (rect.bottom > area.bottom - gap) scroller.scrollTop += rect.bottom - area.bottom + gap;
    }

    let keyboardFrame = 0;
    function scheduleKeyboardFit() {
      if (!keyboardFrame) keyboardFrame = requestAnimationFrame(keyboardFit);
    }
    function keyboardFit() {
      keyboardFrame = 0;
      const viewport = window.visualViewport;
      const input = document.activeElement;
      const focused = input?.tagName === "TEXTAREA" && scroller.contains(input);
      const open = panel.open && viewport && Math.abs(viewport.scale - 1) < .01 && innerHeight - viewport.height > 1 &&
        (focused || panel.classList.contains("note-keyboard-open"));
      const top = open ? Math.max(0, viewport.offsetTop) : 0;
      const inset = open ? Math.max(0, innerHeight - viewport.height - viewport.offsetTop) : 0;
      panel.classList.toggle("note-keyboard-open", Boolean(open));
      panel.style.setProperty("--note-viewport-top", top + "px");
      panel.style.setProperty("--note-keyboard", inset + "px");
      if (panel.open) document.documentElement.style.setProperty("--note-keyboard-cover", inset + "px");
      if (!open || !focused) return;
      // Keep only the caret's line in view. A whole textarea can be far taller than the screen.
      const range = document.createRange();
      const measure = input.nextElementSibling.firstChild;
      const offset = input.selectionDirection === "backward" ? input.selectionStart : input.selectionEnd;
      range.setStart(measure, Math.min(offset, measure.length));
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (rect.height) revealInBody(rect);
    }
    window.visualViewport?.addEventListener("resize", scheduleKeyboardFit);
    window.visualViewport?.addEventListener("scroll", scheduleKeyboardFit);
    panel.addEventListener("focusout", scheduleKeyboardFit);
    body.addEventListener("touchstart", event => {
      swipe = null;
      if (busy || pendingExcerpt || activeId || event.touches.length !== 1) return;
      const item = event.target.closest(".question-note-list li");
      if (!item) { closeActions(); return; }
      const { clientX: x, clientY: y } = event.touches[0];
      if (openActions && openActions.item !== item) {
        closeActions();
        suppressRowClick = Date.now() + 360;
        return;
      }
      if (openActions?.side === "menu") closeActions();
      if (!openActions && (x < 24 || x > document.documentElement.clientWidth - 24)) return;
      swipe = { item, x, y, from: openActions?.side };
    }, { passive: true });
    body.addEventListener("touchmove", event => {
      if (!swipe) return;
      if (event.touches.length !== 1) { swipe = null; closeActions(); return; }
      const { item, x, y, from } = swipe;
      const dx = event.touches[0].clientX - x;
      const dy = event.touches[0].clientY - y;
      if (!swipe.side) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (Math.abs(dx) <= Math.abs(dy)) { swipe = null; closeActions(); return; }
        swipe.side = from || (dx < 0 ? "left" : "right");
        rowActions(item, item.note, swipe.side);
        item.classList.add("note-actions-drag");
      }
      if (event.cancelable) event.preventDefault();
      const width = openActions.controls.offsetWidth;
      const sign = swipe.side === "left" ? -1 : 1;
      swipe.pos = Math.max(0, Math.min(width, (from ? width : 0) + dx * sign));
      item.style.setProperty("--note-swipe-x", swipe.pos * sign + "px");
    }, { passive: false });
    body.addEventListener("touchend", () => {
      if (!swipe?.side) { swipe = null; return; }
      const { item, side, pos } = swipe;
      swipe = null;
      suppressRowClick = Date.now() + 360;
      item.classList.remove("note-actions-drag");
      const width = openActions.controls.offsetWidth;
      if (pos < width * .35) closeActions();
      else item.style.setProperty("--note-swipe-x", (side === "left" ? -width : width) + "px");
    }, { passive: true });
    body.addEventListener("touchcancel", () => { swipe = null; closeActions(); }, { passive: true });
    panel.addEventListener("touchstart", event => { touchPoint = event.touches[0]; }, { passive: true });
    panel.addEventListener("touchmove", event => {
      if (event.defaultPrevented) return;
      const point = event.touches[0];
      if (!point || event.touches.length !== 1 || !touchPoint) return;
      const dx = point.clientX - touchPoint.clientX;
      const dy = point.clientY - touchPoint.clientY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
      touchPoint = point;
      let target = document.elementFromPoint(point.clientX, point.clientY);
      while (target && panel.contains(target) && target !== panel) {
        const style = getComputedStyle(target);
        if (Math.abs(dx) > Math.abs(dy) && /(auto|scroll)/.test(style.overflowX) &&
            (dx > 0 ? target.scrollLeft > 0 : target.scrollLeft + target.clientWidth < target.scrollWidth - 1)) return;
        if (Math.abs(dy) >= Math.abs(dx) && /(auto|scroll)/.test(style.overflowY) &&
            (dy > 0 ? target.scrollTop > 0 : target.scrollTop + target.clientHeight < target.scrollHeight - 1)) return;
        target = target.parentElement;
      }
      if (event.cancelable) event.preventDefault();
    }, { passive: false });

    async function hide(force = false) {
      if (!panel.open || (busy && !force)) return;
      const owner = opened;
      if (!force && changedDraft() && !await confirmNote("放弃这次没有保存的修改？", "放弃修改")) return;
      if (opened !== owner) return;
      if (confirm.open) finishConfirm?.(false);
      if (zoom.open) zoom.close();
      closeActions();
      closeImageMenu();
      editing = false;
      pendingExcerpt = null;
      opened = null;
      panel.classList.remove("visible");
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (!opened && panel.open) {
          panel.close();
          panel.classList.remove("note-keyboard-open");
          scheduleKeyboardFit();
          document.documentElement.style.removeProperty("--note-scrollbar");
          document.documentElement.style.removeProperty("--note-keyboard-cover");
          trigger.focus({ preventScroll: true });
        }
      }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 160);
    }
    async function back() {
      if (imageMenu) { closeImageMenu(); return; }
      if (openActions) { closeActions(); return; }
      if (!activeId) { hide(); return; }
      const focusId = activeId;
      const owner = opened;
      if (busy || (changedDraft() && !await confirmNote("放弃这次没有保存的修改？", "放弃修改"))) return;
      if (opened !== owner || activeId !== focusId) return;
      showList(focusId);
      reloadOpen(opened, false).catch(() => {});
    }
    close.onclick = back;
    panel.addEventListener("cancel", event => { event.preventDefault(); back(); });
    panel.addEventListener("click", event => {
      if (openActions && !event.target.closest(".question-note-row-actions button")) {
        closeActions();
        return;
      }
      if (imageMenu && !event.target.closest(".question-note-image-delete")) {
        closeImageMenu();
        return;
      }
      if (event.target === panel) hide();
    });

    async function updateMarker(target = current) {
      if (!target || !store.hasCachedNotes()) return;
      const c = await store.context();
      const notes = await store.list(c, target.id);
      if (target === current) {
        const exists = notes.length > 0;
        trigger.classList.toggle("has-note", exists);
        trigger.setAttribute("aria-label", exists ? "本题笔记，已有内容" : "本题笔记");
      }
    }

    async function reloadOpen(target = opened, remote = true) {
      if (!target) return;
      const version = ++reloadVersion;
      const owner = await store.context();
      async function refresh() {
        const saved = await store.list(owner, target.id);
        if (target !== opened || version !== reloadVersion) return;
        const nextRows = sortNotes(saved);
        const sameRows = nextRows.length === rows.length && nextRows.every((note, index) =>
          note.id === rows[index].id && note.op === rows[index].op && note.pending === rows[index].pending &&
          note.conflict?.op === rows[index].conflict?.op);
        rows = nextRows;
        if (editing || busy) return;
        const firstLoad = !ctx;
        ctx = owner;
        if (activeId) {
          const next = rows.find(note => note.id === activeId);
          if (!next) { showList(activeId); return; }
          if (record?.op !== next.op || record?.pending !== next.pending ||
              record?.conflict?.op !== next.conflict?.op) { record = next; showRead(); }
        } else {
          if ((openActions || swipe) && sameRows) return;
          listScroll = scroller.scrollTop;
          showList(document.activeElement?.dataset.noteId);
          if (firstLoad && pendingExcerpt && document.activeElement === close) saveNew.focus({ preventScroll: true });
        }
      }
      await refresh();
      if (!remote || !owner.code || target !== opened) return;
      try {
        await store.syncQuestion(owner, target.id);
        await refresh();
      } catch {
        if (target === opened && !editing) status.textContent = "暂未连上云端，正在显示本机笔记。";
      }
    }

    function openNotes(excerpt) {
      if (!current || busy) return;
      beforeOpen();
      clearTimeout(closeTimer);
      opened = current;
      pendingExcerpt = excerpt;
      caret = record = ctx = activeId = null;
      rows = [];
      listScroll = 0;
      title.textContent = excerpt ? "添加到笔记" : "本题笔记";
      caption.textContent = current.caption;
      showList();
      status.textContent = "正在读取…";
      if (!panel.open) {
        document.documentElement.style.setProperty("--note-scrollbar", innerWidth - document.documentElement.clientWidth + "px");
        panel.showModal();
      }
      requestAnimationFrame(() => { if (opened) panel.classList.add("visible"); });
      reloadOpen().catch(() => { status.textContent = "无法读取笔记存储，请稍后再试。"; });
    }
    trigger.onclick = () => openNotes();

    function captureSelection() {
      if (heldPointer || capture.matches(":focus")) return;
      const selection = getSelection();
      if (!current || panel.open || !selection || selection.isCollapsed || !selection.rangeCount) {
        clearCapture();
        return;
      }
      const range = selection.getRangeAt(0);
      const messageOf = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)
        ?.closest(".tutor-answer, .tutor-user > .tutor-prompt");
      const message = messageOf(range.startContainer);
      if (!message || message !== messageOf(range.endContainer) || !log.contains(message)) { clearCapture(); return; }
      const text = selection.toString().trim();
      const clip = log.getBoundingClientRect();
      const vv = window.visualViewport;
      const topEdge = vv?.offsetTop || 0;
      const bottomEdge = topEdge + (vv?.height || innerHeight);
      const leftEdge = vv?.offsetLeft || 0;
      const rightEdge = leftEdge + (vv?.width || innerWidth);
      const ends = [...range.getClientRects()].filter(rect => rect.width && rect.height &&
        rect.bottom > Math.max(clip.top, topEdge) && rect.top < Math.min(clip.bottom, bottomEdge));
      if (!text || !ends.length) { clearCapture(); return; }
      const end = ends.at(-1);
      selected = { target: current, text, range: range.cloneRange(), message };
      capture.hidden = false;
      const width = capture.offsetWidth;
      const height = capture.offsetHeight;
      const touch = matchMedia("(pointer: coarse)").matches;
      const pad = 8;
      const side = end.right + pad;
      if (side + width + pad <= rightEdge && side + width <= clip.right) {
        const center = Math.max(topEdge + pad, Math.min(end.top + (end.height - height) / 2, bottomEdge - height - pad));
        capture.style.left = side + "px";
        capture.style.top = center + "px";
        return;
      }
      const below = Math.min(end.bottom, clip.bottom) + (touch ? 22 : pad);
      const y = below + height + pad <= bottomEdge ? below : Math.max(topEdge + pad, Math.max(end.top, clip.top) - height - pad);
      const anchor = touch ? end.left + (end.width - width) / 2 : end.right - width;
      capture.style.left = Math.max(leftEdge + pad, Math.min(anchor, rightEdge - width - pad)) + "px";
      capture.style.top = y + "px";
    }

    function clearCapture() { selected = null; capture.hidden = true; }
    function scheduleCapture() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(captureSelection);
    }
    document.addEventListener("selectionchange", scheduleCapture);
    document.addEventListener("scroll", scheduleCapture, { capture: true, passive: true });
    window.visualViewport?.addEventListener("resize", scheduleCapture);
    window.visualViewport?.addEventListener("scroll", scheduleCapture);
    capture.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      heldPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      event.preventDefault();
    });
    window.addEventListener("pointerup", event => {
      if (heldPointer?.id !== event.pointerId) return;
      const down = heldPointer;
      heldPointer = null;
      // WebKit 在文本选区仍高亮时只派发触摸松手，未必还会发 click。
      if (event.pointerType !== "mouse" && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 12 &&
          capture.contains(document.elementFromPoint(event.clientX, event.clientY))) chooseExcerptDestination();
      scheduleCapture();
    });
    window.addEventListener("pointercancel", event => {
      if (heldPointer?.id === event.pointerId) { heldPointer = null; scheduleCapture(); }
    });
    capture.addEventListener("blur", scheduleCapture);
    function chooseExcerptDestination() {
      const choice = selected;
      if (!choice || choice.target !== current || panel.open || !log.contains(choice.message)) return;
      const html = choice.message.matches(".tutor-answer") ? cloneExcerpt(choice.range, choice.message) : "";
      clearCapture();
      getSelection()?.removeAllRanges();
      if (choice.text.length > store.limits.characters) { notify("选中的文字太长，请分段添加。"); return; }
      openNotes({ text: choice.text, html });
    }
    capture.onclick = chooseExcerptDestination;

    async function commitExcerpt(note) {
      const excerpt = pendingExcerpt;
      const owner = opened;
      const scope = ctx;
      if (!excerpt || !owner || !scope || busy) return;
      const id = note?.id || entryId(owner.id);
      listScroll = scroller.scrollTop;
      busy = saveNew.disabled = true;
      status.textContent = "正在保存…";
      let message;
      try {
        const block = { type: "quote", value: excerpt.text };
        const fragment = excerpt.html && await sanitizeExcerpt(excerpt.html);
        if (fragment?.firstElementChild) {
          const container = document.createElement("div");
          container.append(fragment);
          const html = container.innerHTML;
          if (html.length > store.limits.excerptMarkup) throw new Error("选中的内容排版较多，请分段添加。");
          block.html = html;
        }
        if (pendingExcerpt !== excerpt) return;
        await store.save(scope, id, (blocks, latest) => {
          if (note && !blocks.length) throw new Error("这条笔记已删除，请选择其他笔记。");
          if (latest?.conflict) throw new Error("这条笔记有同步冲突，请选择其他笔记。");
          return [...blocks, block];
        });
      } catch (error) { message = error.message || "没有添加成功，请再试一次。"; }
      finally { busy = saveNew.disabled = false; }
      if (pendingExcerpt !== excerpt) return;
      if (message) {
        await reloadOpen(owner, false).catch(() => {});
        if (pendingExcerpt === excerpt) status.textContent = message;
        return;
      }
      hide();
      notify(note ? "已追加到所选笔记" : "已存为一条本题笔记");
    }

    window.addEventListener("tiku-note-changed", event => {
      const questionId = event.detail.id.split("~")[0];
      if (questionId === current?.id) updateMarker().catch(() => {});
      if (questionId === opened?.id && !editing && !busy) reloadOpen(opened, false).catch(() => {});
    });
    window.addEventListener("tiku-note-scope", () => {
      hide(true);
      updateMarker().catch(() => {});
    });
    function refreshOpen() { if (opened && !editing && !document.hidden) reloadOpen().catch(() => {}); }
    window.addEventListener("online", refreshOpen);
    window.addEventListener("focus", refreshOpen);
    document.addEventListener("visibilitychange", refreshOpen);
    setInterval(refreshOpen, 30000);

    return {
      setQuestion(id, name) {
        if (current && current.id === id && current.caption === name) return;
        if (opened) hide(true);
        heldPointer = null;
        clearCapture();
        current = id ? { id, caption: name } : null;
        trigger.hidden = !current;
        trigger.classList.remove("has-note");
        trigger.setAttribute("aria-label", "本题笔记");
        updateMarker().catch(() => {});
      }
    };
  }
  window.TikuNoteUI = { create };
})();
