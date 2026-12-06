(function () {
  "use strict";

  const limits = { images: 8, imageLength: 320 * 1024, characters: 16000, excerptMarkup: 192 * 1024 };
  const idPattern = /^[a-z0-9_-]{1,40}(\.[a-z0-9_-]{1,24}){3}(~[a-f0-9]{32})?$/;
  const imagePattern = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
  const activeRequests = new Map();
  const scopes = new Map();
  const cacheFlag = "tiku_note_cache";
  let database, opening, cancelOpen, pendingWork, pairedOnce = false;

  function hasCachedNotes() {
    try { return localStorage.getItem(cacheFlag) === "1"; }
    catch { return true; }
  }

  function markCachedNotes() {
    try { localStorage.setItem(cacheFlag, "1"); } catch {}
  }

  function getDatabase() {
    if (database) return Promise.resolve(database);
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open("tiku-question-notes", 1);
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        cancelOpen = null;
        if (error) reject(error);
        else resolve(database);
      };
      const timeout = setTimeout(() => finish(new Error("本机笔记存储响应超时")), 6000);
      cancelOpen = () => finish(new Error("页面已切换"));
      request.onupgradeneeded = () => {
        if (settled) { request.transaction.abort(); return; }
        const notes = request.result.createObjectStore("notes", { keyPath: ["scope", "id"] });
        notes.createIndex("scope", "scope");
        notes.createIndex("pending", ["scope", "pending"]);
        request.result.createObjectStore("settings");
      };
      request.onsuccess = () => {
        if (settled) { request.result.close(); return; }
        database = request.result;
        database.onversionchange = () => { database.close(); database = null; };
        finish();
      };
      request.onblocked = () => finish(new Error("本机笔记存储正在其他页面更新"));
      request.onerror = () => finish(request.error);
    }).finally(() => { opening = null; });
    return opening;
  }

  function transact(db, mode, run) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("notes", mode);
      let value, failure;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(failure || tx.error || new Error("笔记存储不可用"));
      const setResult = result => { value = result; };
      const fail = error => { failure = error; tx.abort(); };
      try { run(tx.objectStore("notes"), setResult, fail); }
      catch (error) { fail(error); }
    });
  }

  async function query(ctx, callback) {
    return transact(await getDatabase(), "readonly", (store, done) => {
      const request = callback(store);
      request.onsuccess = () => done(request.result);
    });
  }

  async function change(ctx, id, update) {
    const row = await transact(await getDatabase(), "readwrite", (store, done, fail) => {
      const request = store.get([ctx.scope, id]);
      request.onsuccess = () => {
        try {
          const before = request.result;
          const after = update(before);
          if (after !== before && after) store.put({ ...after, scope: ctx.scope, id });
          done(after);
        } catch (error) { fail(error); }
      };
    });
    return row;
  }

  function scopeFor(code) {
    if (!scopes.has(code)) {
      const digest = crypto.subtle.digest("SHA-256", new TextEncoder().encode("tiku-notes|" + code));
      scopes.set(code, digest.then(value => Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, "0")).join("")));
    }
    return scopes.get(code);
  }

  async function moveLocalNotes(ctx) {
    if (!ctx.code || pairedOnce) return;
    const db = await getDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(["notes", "settings"], "readwrite");
      const settings = tx.objectStore("settings"), notes = tx.objectStore("notes");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      const firstPair = settings.get("firstPairedScope");
      firstPair.onsuccess = () => {
        if (firstPair.result) return;
        const local = notes.index("scope").getAll("local");
        local.onsuccess = () => {
          for (const row of local.result) {
            const target = notes.get([ctx.scope, row.id]);
            target.onsuccess = () => {
              if (!target.result) notes.put({ ...row, scope: ctx.scope, version: 0, pending: 1 });
            };
          }
          settings.put(ctx.scope, "firstPairedScope");
        };
      };
    });
    pairedOnce = true;
  }

  async function context() {
    const client = window.TikuSync?.client;
    const knownCode = client?.code || "";
    const ctx = {
      scope: knownCode ? await scopeFor(knownCode) : "local",
      code: client?.active() && client.code === knownCode ? knownCode : ""
    };
    await moveLocalNotes(ctx);
    return ctx;
  }

  function announce(ctx, id) {
    markCachedNotes();
    window.dispatchEvent(new CustomEvent("tiku-note-changed", { detail: { scope: ctx.scope, id } }));
  }

  function validBlocks(blocks) {
    if (!Array.isArray(blocks) || blocks.length > limits.characters + limits.images) return false;
    let images = 0, characters = 0, markup = 0;
    return blocks.every(block => {
      if (!block || typeof block.value !== "string") return false;
      if (block.type === "image") {
        return ++images <= limits.images && block.value.length <= limits.imageLength && imagePattern.test(block.value);
      }
      if (block.html !== undefined && (block.type !== "quote" || typeof block.html !== "string" ||
          (markup += block.html.length) > limits.excerptMarkup)) return false;
      return (block.type === "text" || block.type === "quote") && Boolean(block.value.trim()) &&
        (characters += block.value.length) <= limits.characters;
    });
  }

  async function read(ctx, id) {
    const row = await query(ctx, store => store.get([ctx.scope, id]));
    if (row?.blocks.length && !hasCachedNotes()) markCachedNotes();
    return row;
  }

  async function list(ctx, questionId) {
    const range = IDBKeyRange.bound([ctx.scope, questionId], [ctx.scope, questionId + "~\uffff"]);
    const rows = await query(ctx, store => store.getAll(range));
    return rows.filter(row => (row.id === questionId || row.id.startsWith(questionId + "~")) &&
      (row.blocks.length || row.conflict));
  }

  async function syncQuestion(ctx, questionId) {
    if (!ctx.code || !navigator.onLine) return;
    const { ids } = await call(ctx, "list", { questionId });
    const noteIds = [...new Set([questionId, ...ids, ...(await list(ctx, questionId)).map(row => row.id)])];
    for (let start = 0; start < noteIds.length; start += 4) {
      await Promise.all(noteIds.slice(start, start + 4).map(id => sync(ctx, id)));
    }
  }

  async function save(ctx, id, edit, expectedOp, pinned) {
    const row = await change(ctx, id, before => {
      const newer = expectedOp !== undefined && (before?.op || "") !== expectedOp;
      if (newer && (before?.pending || pinned !== undefined)) {
        throw new Error("同一浏览器的另一个页面刚保存了这条笔记，当前草稿仍在。");
      }
      const blocks = edit(before?.blocks || [], before);
      if (!validBlocks(blocks)) throw new Error("一条笔记最多放 8 张图片、1.6 万字。请删减一些内容后再保存。");
      return {
        version: before?.version || 0, blocks, pinned: Boolean(blocks.length && (pinned ?? before?.pinned)),
        op: crypto.randomUUID(), createdAt: before?.createdAt || before?.updatedAt || Date.now(),
        updatedAt: pinned === undefined ? Date.now() : before?.updatedAt || Date.now(), pending: 1,
        conflict: newer ? before : before?.conflict
      };
    });
    announce(ctx, id);
    if (ctx.code && !row.conflict) sync(ctx, id).catch(() => {});
    return row;
  }

  async function call(ctx, action, fields = {}) {
    const client = window.TikuSync?.client;
    if (!client?.active() || client.code !== ctx.code) throw new Error("笔记同步已暂停");
    const url = new URL(window.TikuSync.api, location.href);
    url.pathname = url.pathname.replace(/\/sync\/?$/, "/notes");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(url, {
        method: "POST", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({ code: ctx.code, action, ...fields })
      });
      const result = await response.json();
      if (!result.ok && response.status !== 409) throw new Error(result.error || "笔记暂未同步");
      return result;
    } finally { clearTimeout(timeout); }
  }

  function sync(ctx, id) {
    if (!ctx.code || !navigator.onLine) return read(ctx, id);
    const key = ctx.scope + "/" + id;
    if (activeRequests.has(key)) return activeRequests.get(key);
    const task = (async () => {
      const before = await read(ctx, id);
      if (before?.conflict) return before;
      const write = before?.pending === 1;
      const result = write
        ? await call(ctx, "write", { id, version: before.version, op: before.op, blocks: before.blocks,
          pinned: before.pinned === true, createdAt: before.createdAt || before.updatedAt, updatedAt: before.updatedAt })
        : await call(ctx, "read", { id });
      const remote = result.note;
      if (!remote || !validBlocks(remote.blocks)) throw new Error("云端笔记无法读取");
      let changed = false;
      const after = await change(ctx, id, current => {
        if (!write && (current?.pending || remote.version <= (current?.version || 0))) return current;
        if (write && current?.op !== before.op) {
          if (result.ok && current?.pending && current.version === before.version) {
            return { ...current, version: remote.version };
          }
          return current;
        }
        changed = true;
        if (!result.ok) return { ...current, conflict: remote };
        return { ...remote, pending: 0 };
      });
      if (changed) announce(ctx, id);
      if (after?.pending && !after.conflict && after.op !== before?.op) {
        setTimeout(() => sync(ctx, id).catch(() => {}), 0);
      }
      return after;
    })().finally(() => { activeRequests.delete(key); });
    activeRequests.set(key, task);
    return task;
  }

  async function resolveConflict(ctx, id, useMine) {
    const row = await change(ctx, id, before => {
      if (!before?.conflict) return before;
      const remote = before.conflict;
      if (!useMine && !remote.imported) return { ...remote, pending: 0 };
      return { ...before, blocks: useMine ? before.blocks : remote.blocks,
        pinned: useMine ? before.pinned : remote.pinned, version: remote.version,
        op: crypto.randomUUID(), updatedAt: Date.now(), conflict: undefined };
    });
    announce(ctx, id);
    if (row?.pending) sync(ctx, id).catch(() => {});
    return row;
  }

  async function flushPending() {
    if (pendingWork) return pendingWork;
    pendingWork = (async () => {
      if (!window.TikuSync?.client.active() || !navigator.onLine) return;
      const ctx = await context();
      const keys = await query(ctx, store => store.index("pending").getAllKeys([ctx.scope, 1]));
      for (const [, id] of keys) {
        try { await sync(ctx, id); }
        catch { if (!navigator.onLine || window.TikuSync.client.code !== ctx.code) break; }
      }
    })().finally(() => { pendingWork = null; });
    return pendingWork;
  }

  async function exportNotes() {
    const ctx = await context();
    let complete = !ctx.code;
    if (ctx.code && navigator.onLine) {
      try {
        const { ids } = await call(ctx, "list", { includeEntries: true });
        for (let start = 0; start < ids.length; start += 4) {
          await Promise.all(ids.slice(start, start + 4).map(id => sync(ctx, id)));
        }
        complete = true;
      } catch { /* 仍然可以备份已经保存在本机的图文。 */ }
    }
    const rows = await query(ctx, store => store.index("scope").getAll(ctx.scope));
    return {
      complete,
      notes: rows.filter(row => row.blocks.length || row.updatedAt).map(row => ({
        id: row.id, updatedAt: row.updatedAt, createdAt: row.createdAt || row.updatedAt,
        blocks: row.blocks, pinned: row.pinned === true || undefined,
        alternate: row.conflict?.blocks.length ? row.conflict.blocks : undefined,
        alternatePinned: row.conflict?.pinned === true || undefined
      }))
    };
  }

  function checkBackup(notes) {
    if (!Array.isArray(notes) || !notes.every(note => note && idPattern.test(note.id) &&
        Number.isFinite(note.updatedAt) && validBlocks(note.blocks) &&
        (note.alternate === undefined || validBlocks(note.alternate)))) {
      throw new Error("备份里的笔记或图片格式有误");
    }
    return notes;
  }

  async function importNotes(notes) {
    const entries = checkBackup(notes);
    const ctx = await context();
    const newest = new Map();
    for (const note of entries) {
      if (!newest.has(note.id) || newest.get(note.id).updatedAt < note.updatedAt) newest.set(note.id, note);
    }
    const count = await transact(await getDatabase(), "readwrite", (store, done) => {
      let saved = 0;
      for (const note of newest.values()) {
        const request = store.get([ctx.scope, note.id]);
        request.onsuccess = () => {
          const current = request.result;
          if ((current?.updatedAt || 0) >= note.updatedAt) return;
          // 有冲突副本的备份把该副本也留在本机，用户打开本题时可查看和选择。
          const conflict = note.alternate ? { blocks: note.alternate, pinned: note.alternatePinned === true,
            version: current?.version || 0, imported: true } : undefined;
          store.put({ scope: ctx.scope, id: note.id, version: current?.version || 0, updatedAt: note.updatedAt,
            createdAt: Number.isSafeInteger(note.createdAt) && note.createdAt > 0 && note.createdAt <= note.updatedAt
              ? note.createdAt : current?.createdAt || note.updatedAt,
            blocks: note.blocks, pinned: note.pinned === true, pending: 1, op: crypto.randomUUID(), conflict });
          done(++saved);
        };
      }
      done(saved);
    });
    if (count) markCachedNotes();
    retry();
    return count;
  }

  function retry() { if (hasCachedNotes()) flushPending().catch(() => {}); }

  window.addEventListener("online", retry);
  window.addEventListener("focus", retry);
  window.addEventListener("pagehide", () => {
    cancelOpen?.();
    database?.close();
    database = null;
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) retry(); });
  let paired = window.TikuSync?.client.active() ? window.TikuSync.client.code : "";
  window.TikuSync?.client.onState(() => {
    const client = window.TikuSync.client;
    const code = client.active() ? client.code : "";
    if (paired === code) return;
    paired = code;
    retry();
    window.dispatchEvent(new Event("tiku-note-scope"));
  });
  setInterval(() => { if (!document.hidden) retry(); }, 30000);
  retry();

  window.TikuNotes = { limits, hasCachedNotes, context, read, list, save, sync, syncQuestion, resolveConflict, exportNotes, checkBackup, importNotes };
})();
