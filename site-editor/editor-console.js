/* Редактор страниц — запуск из консоли Chrome (F12). Вставьте весь файл в консоль и нажмите Enter. */
/* Подмена chrome.storage и chrome.runtime для запуска редактора из консоли (F12). */
(function () {
  "use strict";
  var NS = "siteEditorConsole:";
  function readStore() {
    var out = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(NS) === 0) {
          try {
            out[k.slice(NS.length)] = JSON.parse(localStorage.getItem(k));
          } catch (_) {}
        }
      }
    } catch (_) {}
    return out;
  }
  function storageGet(keys, cb) {
    var store = readStore();
    var out = {};
    if (keys == null) {
      for (var k in store) {
        if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
      }
    } else if (typeof keys === "string") {
      if (Object.prototype.hasOwnProperty.call(store, keys)) out[keys] = store[keys];
    } else if (Array.isArray(keys)) {
      keys.forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(store, key)) out[key] = store[key];
      });
    } else if (typeof keys === "object") {
      Object.keys(keys).forEach(function (key) {
        out[key] = Object.prototype.hasOwnProperty.call(store, key) ? store[key] : keys[key];
      });
    }
    setTimeout(function () {
      if (typeof cb === "function") cb(out);
    }, 0);
  }
  function storageSet(obj, cb) {
    if (obj && typeof obj === "object") {
      Object.keys(obj).forEach(function (k) {
        try {
          if (obj[k] === undefined) localStorage.removeItem(NS + k);
          else localStorage.setItem(NS + k, JSON.stringify(obj[k]));
        } catch (_) {}
      });
    }
    setTimeout(function () {
      if (typeof cb === "function") cb();
    }, 0);
  }
  function storageRemove(keys, cb) {
    var list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : [];
    list.forEach(function (k) {
      try {
        localStorage.removeItem(NS + k);
      } catch (_) {}
    });
    setTimeout(function () {
      if (typeof cb === "function") cb();
    }, 0);
  }
  function done(cb, res) {
    if (typeof cb === "function") cb(res);
  }
  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name || "file";
    a.rel = "noopener";
    a.style.display = "none";
    document.documentElement.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }, 30000);
  }
  function dataUrlToBlob(url) {
    var comma = url.indexOf(",");
    if (comma < 0) throw new Error("Плохая ссылка data:");
    var meta = url.slice(5, comma);
    var body = url.slice(comma + 1);
    var isBase64 = /;base64$/i.test(meta);
    var mime = meta.replace(/;base64$/i, "") || "application/octet-stream";
    if (!isBase64) {
      return new Blob([decodeURIComponent(body)], { type: mime });
    }
    var bin = atob(body);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  function downloadMedia(url, name, cb) {
    if (/^data:/i.test(url)) {
      try {
        saveBlob(dataUrlToBlob(url), name);
        done(cb, { ok: true });
      } catch (e) {
        done(cb, { ok: false, error: String((e && e.message) || e) });
      }
      return;
    }
    if (!/^(https?:|blob:)/i.test(url)) {
      done(cb, { ok: false, error: "Неподдерживаемая ссылка" });
      return;
    }
    fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.blob();
      })
      .then(function (blob) {
        if (blob.size > 500 * 1024 * 1024) {
          done(cb, { ok: false, error: "Файл больше 500 МБ" });
          return;
        }
        saveBlob(blob, name);
        done(cb, { ok: true });
      })
      .catch(function (e) {
        done(cb, { ok: false, error: "Сайт запретил скачивание (" + String((e && e.message) || e) + ")" });
      });
  }
  function sendMessage(msg, cb) {
    if (!msg || msg.type !== "site-editor:download-media") {
      done(cb, { ok: false, error: "Это действие доступно только в расширении" });
      return;
    }
    downloadMedia(String(msg.url || ""), String(msg.filename || "file"), cb);
  }
  function patch(obj, key, value) {
    try {
      obj[key] = value;
      if (obj[key] === value) return;
    } catch (_) {}
    try {
      Object.defineProperty(obj, key, { value: value, configurable: true, writable: true });
    } catch (_) {}
  }
  window.chrome = window.chrome || {};
  window.chrome.runtime = window.chrome.runtime || {};
  patch(window.chrome.runtime, "lastError", undefined);
  patch(window.chrome.runtime, "sendMessage", sendMessage);
  window.chrome.storage = window.chrome.storage || {};
  patch(window.chrome.storage, "local", { get: storageGet, set: storageSet, remove: storageRemove });
})();

(() => {
  "use strict";

  if (window.__siteEditorInstance) {
    window.__siteEditorInstance.toggle();
    return;
  }

  const MIN_SIZE = 8;
  const HISTORY_LIMIT = 150;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const VOID_NO_TEXT = new Set([
    "IMG", "BR", "HR", "AREA", "BASE", "COL", "EMBED", "PARAM", "SOURCE", "TRACK", "WBR", "META", "LINK", "VIDEO", "AUDIO",
  ]);
  const TABS = [
    ["text", "Текст"],
    ["image", "Медиа"],
    ["style", "Стиль"],
    ["block", "Блок"],
    ["html", "HTML"],
  ];
  const MAX_IMAGE_FILE = 20 * 1024 * 1024;
  const MAX_VIDEO_FILE = 250 * 1024 * 1024;
  const XLINK_NS = "http://www.w3.org/1999/xlink";

  const ICON_PATHS = {
    sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>',
    cursor: '<path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    type: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    move: '<path d="M12 2v20"/><path d="m15 19-3 3-3-3"/><path d="m19 9 3 3-3 3"/><path d="M2 12h20"/><path d="m5 9-3 3 3 3"/><path d="m9 5 3-3 3 3"/>',
    edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 12.5-9.17 4.16a2 2 0 0 1-1.66 0L2 12.5"/><path d="m22 17.5-9.17 4.16a2 2 0 0 1-1.66 0L2 17.5"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
    blocks: '<rect width="7" height="7" x="14" y="3" rx="1"/><path d="M10 21V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H3"/>',
  };

  function icon(name, size = 16) {
    const s = size || 16;
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ""}</svg>`;
  }

  const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
button, input, select, textarea { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; }
.wrap { position: fixed; inset: 0; pointer-events: none; color-scheme: dark; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 13px; line-height: 1.4; color: #e2e8f0; -webkit-font-smoothing: antialiased; text-align: left; }
.ui { pointer-events: auto; }
[hidden] { display: none !important; }
svg { display: block; flex: none; }

/* Рамки на странице */
.hover-box, .sel-box { position: fixed; left: 0; top: 0; pointer-events: none; will-change: transform, width, height; }
.hover-box { display: none; z-index: 1; border: 2px solid #f59e0b; border-radius: 3px; background: rgba(245, 158, 11, 0.09); }
.hover-box.show { display: block; }
.sel-box { display: none; z-index: 2; border: 2px solid #38bdf8; border-radius: 3px; box-shadow: 0 0 0 1px rgba(2, 6, 23, 0.45); }
.sel-box.show { display: block; }
.sel-box.editing { border-color: #34d399; border-style: dashed; }
.sel-box.editing .rh, .sel-box.editing .move-pill, .sel-box.no-handles .rh, .sel-box.no-handles .move-pill { display: none; }
.sel-box .rh, .sel-box .move-pill { pointer-events: auto; touch-action: none; }
.move-pill { position: absolute; left: 50%; bottom: calc(100% + 11px); transform: translateX(-50%); display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 11px; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 8px; background: #0ea5e9; color: #fff; font-size: 12px; font-weight: 700; white-space: nowrap; box-shadow: 0 6px 16px rgba(2, 6, 23, 0.35); cursor: grab; user-select: none; }
.move-pill:hover { background: #38bdf8; color: #082f49; }
.move-pill:active { cursor: grabbing; }
.sel-box.below .move-pill { bottom: auto; top: calc(100% + 11px); }
.rh { position: absolute; width: 12px; height: 12px; border-radius: 3px; background: #f8fafc; border: 2px solid #0284c7; box-shadow: 0 1px 3px rgba(2, 6, 23, 0.45); z-index: 3; }
.rh:hover { background: #7dd3fc; }
.rh.nw { left: -7px; top: -7px; cursor: nwse-resize; }
.rh.n { left: 50%; top: -7px; margin-left: -6px; cursor: ns-resize; }
.rh.ne { right: -7px; top: -7px; cursor: nesw-resize; }
.rh.e { right: -7px; top: 50%; margin-top: -6px; cursor: ew-resize; }
.rh.se { right: -7px; bottom: -7px; cursor: nwse-resize; }
.rh.s { left: 50%; bottom: -7px; margin-left: -6px; cursor: ns-resize; }
.rh.sw { left: -7px; bottom: -7px; cursor: nesw-resize; }
.rh.w { left: -7px; top: 50%; margin-top: -6px; cursor: ew-resize; }

/* Верхняя панель */
.toolbar { position: fixed; top: 14px; left: 14px; z-index: 20; display: flex; align-items: center; flex-wrap: wrap; gap: 3px; max-width: calc(100vw - 28px); padding: 6px; background: rgba(15, 23, 42, 0.97); border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 14px; box-shadow: 0 14px 36px rgba(2, 6, 23, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.06); backdrop-filter: blur(14px); }
.brand { display: flex; align-items: center; gap: 7px; padding: 0 7px 0 3px; color: #f8fafc; font-weight: 700; white-space: nowrap; }
.brand-mark { width: 25px; height: 25px; border-radius: 7px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #6366f1, #0ea5e9); box-shadow: 0 4px 10px rgba(14, 165, 233, 0.35); }
.brand-name { font-size: 13px; letter-spacing: -0.01em; }
.sep { width: 1px; height: 22px; margin: 0 3px; background: rgba(148, 163, 184, 0.2); flex: none; }
.tbtn { appearance: none; border: 1px solid transparent; background: transparent; color: #cbd5e1; height: 32px; padding: 0 9px; border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 12.5px; font-weight: 600; white-space: nowrap; transition: background 0.15s, color 0.15s, border-color 0.15s; }
.tbtn.icon { width: 32px; padding: 0; }
.tbtn:hover:not(:disabled) { background: rgba(148, 163, 184, 0.15); color: #f8fafc; }
.tbtn:active:not(:disabled) { transform: translateY(1px); }
.tbtn.active { background: rgba(56, 189, 248, 0.16); color: #7dd3fc; border-color: rgba(56, 189, 248, 0.32); }
.tbtn.danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
.tbtn.done { margin-left: 3px; padding: 0 12px; background: #f8fafc; color: #0f172a; border-color: #f8fafc; }
.tbtn.done:hover:not(:disabled) { background: #e2e8f0; color: #0f172a; }
.tbtn:disabled { opacity: 0.35; cursor: default; }

/* Боковая панель */
.panel { position: fixed; top: 14px; right: 14px; bottom: 14px; z-index: 15; width: 356px; max-width: calc(100vw - 28px); display: flex; flex-direction: column; overflow: hidden; overflow: clip; background: #0f172a; border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 16px; box-shadow: 0 24px 60px rgba(2, 6, 23, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.05); color: #e2e8f0; user-select: text; }
.panel.hidden { display: none; }
.panel-head { flex: none; padding: 14px 14px 12px; background: linear-gradient(155deg, rgba(99, 102, 241, 0.2), rgba(14, 165, 233, 0.06) 55%, transparent); border-bottom: 1px solid rgba(148, 163, 184, 0.12); }
.head-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.head-main { min-width: 0; flex: 1; }
.eyebrow { margin-bottom: 4px; color: #7dd3fc; font-size: 10.5px; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; }
.head-on { display: flex; align-items: center; gap: 7px; color: #f8fafc; font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
.head-on svg { color: #7dd3fc; }
.sel-name { color: #f8fafc; font-size: 13.5px; font-weight: 700; line-height: 1.45; overflow-wrap: anywhere; }
.sel-name .punc { color: #64748b; font-weight: 500; }
.sel-name .tag { color: #a5b4fc; font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: 12.5px; }
.sel-name .sel-id { color: #fbbf24; font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: 12.5px; }
.sel-name .sel-class { color: #94a3b8; font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: 12.5px; font-weight: 500; }
.head-actions { display: flex; gap: 3px; flex: none; }
.icon-btn { appearance: none; width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border: 1px solid transparent; border-radius: 8px; background: transparent; color: #94a3b8; transition: background 0.15s, color 0.15s; }
.icon-btn:hover:not(:disabled) { background: rgba(148, 163, 184, 0.16); color: #f8fafc; }
.icon-btn.danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
.icon-btn:disabled { opacity: 0.3; cursor: default; }
.crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 1px 2px; margin-top: 7px; font-size: 11px; color: #64748b; }
.crumb { appearance: none; border: 0; background: transparent; color: #94a3b8; padding: 2px 5px; border-radius: 5px; font-size: 11px; max-width: 112px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crumb:hover { color: #f8fafc; background: rgba(148, 163, 184, 0.16); }
.crumb.current { color: #7dd3fc; font-weight: 700; cursor: default; }
.crumb-sep { color: #475569; font-size: 10px; }
.tabs { flex: none; display: flex; gap: 2px; padding: 8px 8px 0; background: rgba(2, 6, 23, 0.28); border-bottom: 1px solid rgba(148, 163, 184, 0.12); }
.tab { appearance: none; flex: 1; border: 0; border-bottom: 2px solid transparent; border-radius: 8px 8px 0 0; background: transparent; color: #94a3b8; padding: 8px 4px 9px; font-size: 12.5px; font-weight: 600; white-space: nowrap; transition: color 0.15s, background 0.15s, border-color 0.15s; }
.tab:hover { color: #f8fafc; background: rgba(148, 163, 184, 0.09); }
.tab.active { color: #f8fafc; border-bottom-color: #38bdf8; background: linear-gradient(180deg, transparent, rgba(56, 189, 248, 0.1)); }
.panel-body { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 13px 14px 18px; scrollbar-width: thin; scrollbar-color: #334155 transparent; }
.panel-body::-webkit-scrollbar { width: 8px; }
.panel-body::-webkit-scrollbar-thumb { background: #334155; border-radius: 8px; border: 2px solid #0f172a; }
.panel-body::-webkit-scrollbar-track { background: transparent; }
.panel-foot { flex: none; display: flex; align-items: center; gap: 8px; padding: 9px 14px; border-top: 1px solid rgba(148, 163, 184, 0.12); background: rgba(2, 6, 23, 0.35); color: #748399; font-size: 11px; line-height: 1.45; }
.foot-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: #34d399; box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.14); }

/* Элементы формы */
.section { margin-bottom: 15px; }
.section:last-child { margin-bottom: 0; }
.section-title { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; color: #8090a6; font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.field.full { grid-column: 1 / -1; }
.lbl { color: #98a7ba; font-size: 11.5px; font-weight: 500; line-height: 1.35; }
.input { width: 100%; height: 32px; padding: 0 9px; border: 1px solid #2a384d; border-radius: 8px; background: #0b1220; color: #f8fafc; font-size: 12.5px; outline: none; transition: border-color 0.15s, box-shadow 0.15s; }
.input:hover { border-color: #3b4b63; }
.input:focus { border-color: #38bdf8; box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.16); }
.input::placeholder { color: #526176; }
select.input { padding-right: 4px; cursor: pointer; }
.area { height: auto; min-height: 96px; padding: 8px 9px; line-height: 1.5; resize: vertical; }
.code { min-height: 240px; font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: 12px; line-height: 1.55; white-space: pre; tab-size: 2; }
.color-row { display: flex; align-items: center; gap: 6px; }
.color-pick { flex: none; width: 34px; height: 32px; padding: 2px; border: 1px solid #2a384d; border-radius: 8px; background: #0b1220; cursor: pointer; }
.color-pick::-webkit-color-swatch-wrapper { padding: 0; }
.color-pick::-webkit-color-swatch { border: 0; border-radius: 5px; }
.color-row .input { flex: 1; min-width: 0; }
.range-row { display: flex; align-items: center; gap: 10px; height: 32px; }
.range-row input[type="range"] { flex: 1; min-width: 0; accent-color: #38bdf8; cursor: pointer; }
.range-val { min-width: 34px; text-align: right; color: #cbd5e1; font-size: 12px; font-variant-numeric: tabular-nums; }
.btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px; border: 1px solid #33445c; border-radius: 8px; background: #1e293b; color: #e2e8f0; font-size: 12.5px; font-weight: 600; white-space: nowrap; transition: background 0.15s, border-color 0.15s, filter 0.15s; }
.btn:hover { background: #28364b; border-color: #475b76; }
.btn.primary { border-color: transparent; background: linear-gradient(135deg, #4f46e5, #0284c7); color: #fff; box-shadow: 0 4px 12px rgba(2, 132, 199, 0.25); }
.btn.primary:hover { filter: brightness(1.1); background: linear-gradient(135deg, #4f46e5, #0284c7); }
.btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 9px; }
.btn-row.top { margin: 0 0 10px; }
.file-btn { position: relative; overflow: hidden; cursor: pointer; }
.file-btn input[type="file"] { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.file-btn:focus-within { border-color: #38bdf8; box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.16); }
.img-preview { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 112px; max-height: 158px; margin-bottom: 9px; padding: 8px; border: 1px solid #2a384d; border-radius: 10px; background: #0b1220; color: #7e8ea4; font-size: 11.5px; line-height: 1.45; text-align: center; overflow: hidden; }
.img-preview img { display: block; max-width: 100%; max-height: 140px; object-fit: contain; border-radius: 5px; }
.img-preview.none { border-style: dashed; }
.video-preview { display: flex; align-items: center; justify-content: center; min-height: 112px; max-height: 190px; margin-bottom: 9px; border: 1px solid #2a384d; border-radius: 10px; background: #000; overflow: hidden; }
.video-preview video { display: block; max-width: 100%; max-height: 188px; }
.hint { margin: 7px 0 0; color: #7e8ea4; font-size: 11.5px; line-height: 1.55; }
.hint strong { color: #cbd5e1; font-weight: 600; }
.warn { color: #fbbf24; }
.divider { height: 1px; margin: 14px 0; background: rgba(148, 163, 184, 0.12); }
.note { display: flex; gap: 8px; padding: 9px 10px; border: 1px solid rgba(56, 189, 248, 0.2); border-radius: 10px; background: rgba(56, 189, 248, 0.07); color: #a9c1dc; font-size: 11.5px; line-height: 1.5; }
.note svg { margin-top: 2px; color: #7dd3fc; }
.check-row { display: flex; align-items: center; gap: 8px; }
.check-row input { width: 15px; height: 15px; accent-color: #38bdf8; }

/* Пустое состояние */
.empty { display: flex; flex-direction: column; gap: 13px; }
.empty-art { height: 118px; display: grid; place-items: center; border: 1px dashed rgba(148, 163, 184, 0.28); border-radius: 14px; background: radial-gradient(circle at 28% 18%, rgba(99, 102, 241, 0.28), transparent 56%), radial-gradient(circle at 82% 84%, rgba(14, 165, 233, 0.22), transparent 56%), #0b1220; color: #7dd3fc; }
.empty h2 { margin: 0; color: #f8fafc; font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
.empty p { margin: 0; color: #94a3b8; font-size: 12.5px; line-height: 1.55; }
.steps { display: flex; flex-direction: column; gap: 9px; margin: 0; padding: 0; list-style: none; counter-reset: step; }
.steps li { display: flex; align-items: flex-start; gap: 9px; color: #cbd5e1; font-size: 12.5px; line-height: 1.5; }
.steps li::before { counter-increment: step; content: counter(step); flex: none; width: 20px; height: 20px; margin-top: 1px; display: grid; place-items: center; border-radius: 6px; background: rgba(56, 189, 248, 0.14); color: #7dd3fc; font-size: 11px; font-weight: 700; }
.steps li > span { min-width: 0; flex: 1; }
.steps li strong { color: #f8fafc; font-weight: 600; }
.keys { display: flex; flex-direction: column; gap: 7px; padding-top: 2px; }
.keyrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: #94a3b8; font-size: 11.5px; }
.keyrow > span:last-child { flex: none; text-align: right; line-height: 1.9; }
kbd { display: inline-block; padding: 1px 5px; border: 1px solid #2a384d; border-bottom-width: 2px; border-radius: 5px; background: #0b1220; color: #cbd5e1; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 10.5px; white-space: nowrap; }

/* Блочное программирование: мастерская, окно программы и панель запуска */
.bw { position: fixed; inset: 0; z-index: 35; display: flex; flex-direction: column; gap: 9px; padding: 12px; background: radial-gradient(circle at 12% 8%, rgba(99, 102, 241, 0.2), transparent 42%), radial-gradient(circle at 88% 92%, rgba(14, 165, 233, 0.16), transparent 44%), rgba(2, 6, 23, 0.9); backdrop-filter: blur(5px); color: #e2e8f0; }
.bw-top, .bw-progbar, .bw-bar { flex: none; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 9px 12px; background: #0f172a; border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 14px; box-shadow: 0 12px 30px rgba(2, 6, 23, 0.35); }
.bw-top { justify-content: space-between; }
.bw-brand { display: flex; align-items: center; gap: 8px; color: #f8fafc; font-size: 14px; font-weight: 700; min-width: 0; }
.bw-brand svg { color: #7dd3fc; }
.bw-sub { color: #7dd3fc; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: rgba(56, 189, 248, 0.12); white-space: nowrap; }
.bw-top-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.bw-top-actions .btn, .bw-progbar .btn, .bw-bar .btn, .bw-runbar .btn { height: 30px; padding: 0 11px; font-size: 12px; }
.bw-prog-label { color: #98a7ba; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.bw-progbar .input, .bw-bar .input { width: 210px; height: 30px; font-size: 12px; }
.bw-bar .color-pick { width: 32px; height: 30px; }
.bw-hint { color: #7e8ea4; font-size: 11.5px; line-height: 1.5; margin: 0; }
.bw-main { flex: 1; min-height: 0; display: flex; gap: 9px; }
.bw-side { flex: none; width: 280px; min-height: 0; display: flex; flex-direction: column; background: #0f172a; border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 14px; overflow: hidden; }
.bw-side-head { flex: none; padding: 10px 12px; color: #8090a6; font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; border-bottom: 1px solid rgba(148, 163, 184, 0.12); }
.bw-palette { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 5px; padding: 9px 10px 12px; scrollbar-width: thin; scrollbar-color: #334155 transparent; }
.bw-palette::-webkit-scrollbar, .bw-script::-webkit-scrollbar, .bw-win-body::-webkit-scrollbar { width: 8px; }
.bw-palette::-webkit-scrollbar-thumb, .bw-script::-webkit-scrollbar-thumb, .bw-win-body::-webkit-scrollbar-thumb { background: #334155; border-radius: 8px; border: 2px solid #0f172a; }
.bw-palette::-webkit-scrollbar-track, .bw-script::-webkit-scrollbar-track, .bw-win-body::-webkit-scrollbar-track { background: transparent; }
.bw-group-title { margin: 8px 0 1px; color: #8090a6; font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; }
.bw-group-title:first-child { margin-top: 0; }
.bw-pal-item { appearance: none; flex: none; width: 100%; min-width: 0; padding: 7px 10px; border: 1px solid #33445c; border-radius: 9px; background: #1e293b; color: #e2e8f0; font-size: 12.5px; font-weight: 600; text-align: left; cursor: grab; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; user-select: none; transition: filter 0.15s, background 0.15s, border-color 0.15s; }
.bw-pal-item:hover:not(:disabled) { filter: brightness(1.18); }
.bw-pal-item:active:not(:disabled) { cursor: grabbing; }
.bw-pal-item:disabled { opacity: 0.4; cursor: default; }
.bw-pal-item.tone-blue { background: rgba(56, 189, 248, 0.13); border-color: rgba(56, 189, 248, 0.34); color: #e0f2fe; }
.bw-pal-item.tone-green { background: rgba(52, 211, 153, 0.12); border-color: rgba(52, 211, 153, 0.34); color: #d1fae5; }
.bw-pal-item.tone-purple { background: rgba(167, 139, 250, 0.14); border-color: rgba(167, 139, 250, 0.36); color: #ede9fe; }
.bw-new-custom { border-style: dashed; border-color: rgba(148, 163, 184, 0.4); background: rgba(148, 163, 184, 0.08); color: #cbd5e1; text-align: center; cursor: pointer; }
.bw-custom-item { display: flex; align-items: center; gap: 4px; flex: none; }
.bw-custom-item .bw-pal-item { flex: 1; }
.bw-mini { appearance: none; flex: none; width: 24px; height: 24px; padding: 0; display: inline-grid; place-items: center; border: 1px solid #33445c; border-radius: 6px; background: #1e293b; color: #cbd5e1; font-size: 11px; line-height: 1; transition: background 0.15s, color 0.15s; }
.bw-mini:hover:not(:disabled) { background: #2b3b53; color: #f8fafc; }
.bw-mini.danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.25); color: #fca5a5; }
.bw-mini:disabled { opacity: 0.3; cursor: default; }
.bw-canvas { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: #0b1220; border: 1px solid rgba(148, 163, 184, 0.18); border-radius: 14px; overflow: hidden; }
.bw-canvas-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 13px; background: rgba(15, 23, 42, 0.7); border-bottom: 1px solid rgba(148, 163, 184, 0.12); }
#bwCanvasTitle { color: #f8fafc; font-size: 12.5px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bw-tip { color: #64748b; font-size: 11px; white-space: nowrap; }
.bw-script { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 12px; scrollbar-width: thin; scrollbar-color: #334155 transparent; }
.bw-script.drag-over { background: rgba(56, 189, 248, 0.06); box-shadow: inset 0 0 0 2px rgba(56, 189, 248, 0.4); }
.bw-empty { margin: auto; width: 100%; padding: 34px 12px; border: 1px dashed rgba(148, 163, 184, 0.28); border-radius: 12px; color: #64748b; font-size: 12.5px; line-height: 1.5; text-align: center; }
.bw-block { flex: none; display: flex; align-items: flex-start; gap: 6px; padding: 8px 8px 8px 6px; border: 1px solid; border-left-width: 6px; border-radius: 10px; background: #0f172a; box-shadow: 0 6px 16px rgba(2, 6, 23, 0.25); }
.bw-block.tone-blue { background: #0f2033; border-color: rgba(56, 189, 248, 0.32); border-left-color: #38bdf8; }
.bw-block.tone-green { background: #0e241b; border-color: rgba(52, 211, 153, 0.32); border-left-color: #34d399; }
.bw-block.tone-purple { background: #1a1633; border-color: rgba(167, 139, 250, 0.34); border-left-color: #a78bfa; }
.bw-block.tone-custom { background: #161b2e; border-color: rgba(148, 163, 184, 0.28); }
.bw-block.tone-unknown { background: #2a1a1a; border-color: rgba(248, 113, 113, 0.35); border-left-color: #f87171; }
.bw-block.tone-blue .bw-block-name { color: #7dd3fc; }
.bw-block.tone-green .bw-block-name { color: #6ee7b7; }
.bw-block.tone-purple .bw-block-name { color: #c4b5fd; }
.bw-block.tone-unknown .bw-block-name { color: #fca5a5; }
.bw-grip { flex: none; padding: 3px 2px; color: #64748b; font-size: 11px; line-height: 1.2; letter-spacing: -1px; cursor: grab; user-select: none; }
.bw-grip:active { cursor: grabbing; }
.bw-block-main { flex: 1; min-width: 0; display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.bw-block-row { flex: 1; min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 5px 6px; color: #cbd5e1; font-size: 12.5px; }
.bw-block-name { font-weight: 700; white-space: nowrap; }
.bw-pre { color: #94a3b8; font-size: 11.5px; white-space: nowrap; }
.bw-in { width: 138px; max-width: 100%; height: 26px; padding: 0 7px; border: 1px solid #2a384d; border-radius: 6px; background: #0b1220; color: #f8fafc; font-size: 12px; outline: none; transition: border-color 0.15s, box-shadow 0.15s; }
.bw-in:focus { border-color: #38bdf8; box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.16); }
.bw-in.bw-wide { width: 200px; }
.bw-in.bw-num { width: 58px; }
.bw-in.bw-sel { width: auto; max-width: 160px; padding-right: 2px; cursor: pointer; }
.bw-color { flex: none; width: 28px; height: 26px; padding: 1px; border: 1px solid #2a384d; border-radius: 6px; background: #0b1220; cursor: pointer; }
.bw-chip { display: inline-block; max-width: 190px; padding: 2px 8px; border-radius: 6px; color: #fff; font-size: 11.5px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bw-block-tools { flex: none; display: flex; gap: 3px; }
.bw-stage { position: fixed; z-index: 30; display: none; flex-direction: column; color: #e2e8f0; overflow: hidden; text-align: left; }
.bw-stage.open { display: flex; }
.bw-stage.full { inset: 0; }
.bw-stage.float { left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(430px, calc(100vw - 24px)); max-height: min(82vh, 660px); border: 1px solid rgba(148, 163, 184, 0.35); border-radius: 16px; box-shadow: 0 30px 80px rgba(0, 0, 0, 0.55); }
.bw-win-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; height: 38px; padding: 0 8px 0 14px; background: rgba(15, 23, 42, 0.96); border-bottom: 1px solid rgba(148, 163, 184, 0.18); cursor: grab; user-select: none; touch-action: none; }
.bw-win-head:active { cursor: grabbing; }
.bw-win-title { color: #cbd5e1; font-size: 12px; font-weight: 700; }
.bw-win-close { appearance: none; width: 26px; height: 26px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 7px; background: transparent; color: #94a3b8; font-size: 12px; cursor: pointer; }
.bw-win-close:hover { background: rgba(239, 68, 68, 0.22); color: #fca5a5; }
.bw-stage.full .bw-win-head { display: none; }
.bw-win-body { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; align-items: flex-start; gap: 14px; padding: 30px 34px; }
.bw-stage.float .bw-win-body { padding: 16px 18px; gap: 11px; }
.bw-win-body h2.bw-h { margin: 0; color: #f8fafc; font-size: clamp(26px, 4vw, 46px); font-weight: 800; line-height: 1.15; letter-spacing: -0.02em; overflow-wrap: anywhere; max-width: 100%; }
.bw-win-body p.bw-p { margin: 0; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; max-width: 100%; }
.bw-win-body img.bw-img { display: block; max-width: 100%; height: auto; border-radius: 12px; }
.bw-win-body video.bw-vid { display: block; max-width: 100%; height: auto; border-radius: 12px; background: #000; }
.bw-win-body button.bw-btn { appearance: none; padding: 10px 20px; border: 0; border-radius: 11px; background: linear-gradient(135deg, #6366f1, #0ea5e9); color: #fff; font-size: 14px; font-weight: 700; cursor: pointer; box-shadow: 0 6px 18px rgba(14, 165, 233, 0.3); }
.bw-win-body button.bw-btn:hover { filter: brightness(1.1); }
.bw-win-body button.bw-btn:active { transform: translateY(1px); }
.bw-runbar { position: fixed; left: 50%; bottom: 16px; z-index: 31; transform: translateX(-50%); display: flex; align-items: center; gap: 7px; padding: 7px 9px 7px 13px; border: 1px solid rgba(148, 163, 184, 0.3); border-radius: 999px; background: rgba(15, 23, 42, 0.97); box-shadow: 0 14px 36px rgba(2, 6, 23, 0.5); color: #e2e8f0; font-size: 12px; font-weight: 600; white-space: nowrap; }
.bw-run-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #34d399; box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.18); }
.bw-runbar:not([hidden]) ~ .toast { bottom: 72px; }

/* Уведомление */
.toast { position: fixed; left: 50%; bottom: 22px; z-index: 40; max-width: min(540px, calc(100vw - 32px)); padding: 9px 14px; border-radius: 10px; background: #f8fafc; color: #0f172a; font-size: 12.5px; font-weight: 600; text-align: center; box-shadow: 0 14px 34px rgba(2, 6, 23, 0.4); opacity: 0; transform: translate(-50%, 10px); pointer-events: none; transition: opacity 0.18s ease, transform 0.18s ease; }
.toast.show { opacity: 1; transform: translate(-50%, 0); }
.toast.ok { background: #dcfce7; color: #14532d; }
.toast.error { background: #fee2e2; color: #7f1d1d; }

@media (max-width: 1120px) {
  .toolbar { right: 14px; max-width: none; }
  .panel { top: 76px; }
}
@media (max-width: 820px) {
  .bw { padding: 6px; gap: 6px; }
  .bw-main { flex-direction: column; }
  .bw-side { width: auto; max-height: 36vh; }
  .bw-tip { display: none; }
  .bw-win-body { padding: 22px 18px; }
  .bw-in.bw-wide { width: 160px; }
}
@media (max-width: 640px) {
  .brand-name, .brand, .tbtn .tlabel, .sep { display: none; }
  .toolbar { left: 8px; right: 8px; top: 8px; max-width: none; flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; gap: 2px; padding: 5px; scrollbar-width: none; }
  .toolbar::-webkit-scrollbar { display: none; }
  .tbtn { flex: none; height: 36px; padding: 0 9px; }
  .tbtn.icon { width: 34px; }
  .tbtn.done { padding: 0 12px; margin-left: 0; }
  .panel { top: 60px; right: 8px; bottom: 8px; left: 8px; width: auto; max-width: none; }
  .panel-head { padding: 12px 11px 10px; }
  .panel-body { padding: 11px 11px 16px; }
  .input { height: 36px; font-size: 14px; }
  .btn { height: 36px; }
  .rh { width: 18px; height: 18px; border-width: 3px; }
  .rh.nw { left: -10px; top: -10px; }
  .rh.n { top: -10px; margin-left: -9px; }
  .rh.ne { right: -10px; top: -10px; }
  .rh.e { right: -10px; margin-top: -9px; }
  .rh.se { right: -10px; bottom: -10px; }
  .rh.s { bottom: -10px; margin-left: -9px; }
  .rh.sw { left: -10px; bottom: -10px; }
  .rh.w { left: -10px; margin-top: -9px; }
  .move-pill { height: 34px; padding: 0 14px; font-size: 13px; }
  .bw { padding: 6px; gap: 6px; }
  .bw-top, .bw-progbar, .bw-bar { padding: 7px 8px; gap: 6px; }
  .bw-prog-label, .bw-progbar .bw-hint, .bw-bar .bw-hint { display: none; }
  .bw-progbar .input, .bw-bar .input { width: auto; flex: 1 1 110px; min-width: 0; }
  .bw-progbar .btn, .bw-bar .btn { height: 34px; }
  .bw-top-actions { width: 100%; }
  .bw-top-actions .btn { flex: 1; height: 36px; }
  .bw-side { max-height: 25vh; }
  .bw-side-head { padding: 8px 10px; }
  .bw-palette { padding: 7px 8px 9px; gap: 4px; }
  .bw-script { padding: 8px; }
  .bw-mini { width: 32px; height: 32px; font-size: 13px; }
  .bw-in { height: 32px; font-size: 13px; }
  .bw-color { height: 32px; width: 34px; }
  .bw-win-body button.bw-btn { padding: 12px 22px; font-size: 15px; }
  .bw-win-body { padding: 20px 16px; }
  .toast { bottom: 14px; }
}
`;

  const UI_HTML = `
<div class="wrap">
  <div class="hover-box" id="hoverBox"></div>
  <div class="sel-box" id="selBox">
    <button class="move-pill" id="movePill" type="button" title="Тяните, чтобы переместить элемент">${icon("move", 14)}<span>Двигать</span></button>
    ${["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((d) => `<div class="rh ${d}" data-dir="${d}" title="Изменить размер"></div>`).join("")}
  </div>

  <div class="toolbar ui" id="toolbar">
    <div class="brand" title="Редактор страниц">
      <span class="brand-mark">${icon("sparkles", 15)}</span>
      <span class="brand-name">Редактор</span>
    </div>
    <span class="sep"></span>
    <button class="tbtn active" id="btnSelect" type="button" title="Выбирайте элементы кликом на странице">${icon("cursor", 16)}<span class="tlabel">Выбрать</span></button>
    <span class="sep"></span>
    <button class="tbtn icon" id="btnUndo" type="button" title="Отменить (Ctrl+Z)" disabled>${icon("undo", 16)}</button>
    <button class="tbtn icon" id="btnRedo" type="button" title="Повторить (Ctrl+Shift+Z)" disabled>${icon("redo", 16)}</button>
    <span class="sep"></span>
    <button class="tbtn" id="btnText" type="button" title="Редактировать текст (Enter или двойной клик)" data-keep-editing disabled>${icon("type", 16)}<span class="tlabel">Текст</span></button>
    <button class="tbtn" id="btnImage" type="button" title="Медиа: картинки, GIF и видео — заменить, скачать, скопировать ссылку или вставить">${icon("image", 16)}<span class="tlabel">Медиа</span></button>
    <button class="tbtn" id="btnBlocks" type="button" title="Блочное программирование: собирайте окна, кнопки и действия для сайта из блоков">${icon("blocks", 16)}<span class="tlabel">Блоки</span></button>
    <span class="sep"></span>
    <button class="tbtn icon" id="btnParent" type="button" title="Выбрать родителя (Alt+↑)" disabled>${icon("up", 16)}</button>
    <button class="tbtn icon" id="btnDup" type="button" title="Дублировать (Ctrl+D)" disabled>${icon("copy", 16)}</button>
    <button class="tbtn icon danger" id="btnDel" type="button" title="Удалить (Delete)" disabled>${icon("trash", 16)}</button>
    <span class="sep"></span>
    <button class="tbtn" id="btnPanel" type="button" title="Скрыть панель свойств" aria-pressed="false">${icon("panel", 16)}<span class="tlabel">Панель</span></button>
    <button class="tbtn done" id="btnDone" type="button" title="Закрыть редактор. Правки останутся на странице">${icon("check", 16)}<span>Готово</span></button>
  </div>

  <aside class="panel ui" id="panel">
    <div class="panel-head" id="panelHead"></div>
    <div class="tabs" id="tabs"></div>
    <div class="panel-body" id="panelBody"></div>
    <div class="panel-foot"><span class="foot-dot"></span><span>Правки временные. Перезагрузите страницу, чтобы вернуть всё как было.</span></div>
  </aside>

  <div class="bw-stage ui" id="bwStage" aria-hidden="true"></div>

  <div class="bw-runbar ui" id="bwRunbar" hidden>
    <span class="bw-run-dot"></span>
    <span>Программа работает</span>
    <button class="btn" type="button" data-bw="open-ws">Мастерская</button>
    <button class="btn" type="button" data-bw="stop">Стоп</button>
  </div>

  <div class="bw ui" id="bwWorkspace" hidden>
    <div class="bw-top">
      <div class="bw-brand">${icon("blocks", 18)}<span>Блочное программирование</span><span class="bw-sub" id="bwSubTitle">программа</span></div>
      <div class="bw-top-actions">
        <button class="btn primary" type="button" id="bwRun" data-bw="run" title="Запустить программу на этом сайте">▶ Запустить</button>
        <button class="btn" type="button" id="bwStop" data-bw="stop" title="Остановить и убрать окно">■ Стоп</button>
        <button class="btn" type="button" id="bwClose" data-bw="close-ws" title="Закрыть мастерскую">✕ Закрыть</button>
      </div>
    </div>
    <div class="bw-progbar" id="bwProgBar">
      <span class="bw-prog-label">Программа:</span>
      <input id="bwProgName" class="input" type="text" placeholder="Название программы" autocomplete="off" spellcheck="false">
      <button class="btn" type="button" id="bwSaveProg" data-bw="save-prog" title="Сохранить программу в расширении">Сохранить</button>
      <select id="bwSavedProgs" class="input" title="Загрузить сохранённую программу"></select>
      <button class="btn" type="button" id="bwDelProg" data-bw="del-prog" title="Удалить выбранную программу" disabled>Удалить</button>
      <span class="bw-hint">Программы хранятся в расширении и открываются на любом сайте.</span>
    </div>
    <div class="bw-bar" id="bwCustomBar" hidden>
      <span class="bw-prog-label">Свой блок:</span>
      <input id="bwCustomName" class="input" type="text" placeholder="Название блока" autocomplete="off" spellcheck="false">
      <input id="bwCustomColor" class="color-pick" type="color" value="#8b5cf6" title="Цвет блока" aria-label="Цвет блока">
      <button class="btn primary" type="button" id="bwSaveCustom" data-bw="save-custom">Сохранить блок</button>
      <button class="btn" type="button" id="bwCancelCustom" data-bw="cancel-custom">Отмена</button>
      <span class="bw-hint">Соберите тело блока из блоков ниже. Сохранённый блок появится в «Моих блоках» и будет доступен на всех сайтах.</span>
    </div>
    <div class="bw-main">
      <aside class="bw-side">
        <div class="bw-side-head">Блоки — кликните или перетащите</div>
        <div class="bw-palette" id="bwPalette"></div>
      </aside>
      <div class="bw-canvas">
        <div class="bw-canvas-head"><span id="bwCanvasTitle">Программа</span><span class="bw-tip">Блоки выполняются сверху вниз</span></div>
        <div class="bw-script" id="bwScript"></div>
      </div>
    </div>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>
</div>`;

  const state = {
    active: false,
    selected: null,
    hoverTarget: null,
    editing: null,
    editingField: null,
    drag: null,
    lastClick: null,
    tab: "text",
    panelHidden: false,
    raf: 0,
    toastTimer: 0,
    overlayScheduled: false,
    workspaceOpen: false,
    bwMode: "program",
    bwCustoms: [],
    bwSavedPrograms: [],
    bwProgram: [],
    bwProgName: "",
    bwSelectedProg: "",
    bwDraftCustom: null,
    bwDrag: null,
    bwTouched: false,
  };
  const history = { undo: [], redo: [] };
  const els = {};
  let host = null;
  let shadow = null;
  const mediaFileNames = new Map();
  const blockRuntime = { token: 0, running: false, stageVisible: false, mode: "full", bg: "#0f172a", floatPos: null, siteClicking: false };
  let bwStorageTimer = 0;

  // ───────────────────────── Утилиты DOM ─────────────────────────

  function esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function snapStyle(el) {
    try {
      return el.getAttribute("style");
    } catch (_) {
      return null;
    }
  }

  function restoreStyle(el, snapshot) {
    try {
      if (snapshot === null) el.removeAttribute("style");
      else el.setAttribute("style", snapshot);
    } catch (_) {
      // Элемент мог быть удалён страницей.
    }
  }

  function isUiEvent(e) {
    try {
      return typeof e.composedPath === "function" && e.composedPath().includes(host);
    } catch (_) {
      return false;
    }
  }

  function blurPanelFocus() {
    try {
      const active = shadow && shadow.activeElement;
      if (active && active !== shadow && typeof active.blur === "function") active.blur();
    } catch (_) {}
  }

  function isFormField(el) {
    return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
  }

  function isInlineField(el) {
    if (!el || el.tagName !== "INPUT") return el && (el.tagName === "TEXTAREA" || el.tagName === "SELECT");
    return !["button", "submit", "reset", "hidden", "file", "image"].includes(el.type);
  }

  function canEditText(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "BODY" || tag === "HTML") return false;
    if (tag === "INPUT") return !["hidden", "file", "image"].includes(el.type);
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (VOID_NO_TEXT.has(tag)) return false;
    return true;
  }

  function getPanelText(el) {
    if (isFormField(el)) return el.value;
    if (el.children.length === 0) return el.textContent || "";
    return el.innerText || el.textContent || "";
  }

  function setPlainText(el, text) {
    const norm = String(text).replace(/\r\n?/g, "\n");
    el.textContent = "";
    if (norm === "") return;
    const lines = norm.split("\n");
    lines.forEach((line, index) => {
      if (index > 0) el.appendChild(document.createElement("br"));
      if (line !== "") el.appendChild(document.createTextNode(line));
    });
  }

  function getComputed(el) {
    try {
      return getComputedStyle(el);
    } catch (_) {
      return null;
    }
  }

  function getDisplayValue(el, prop) {
    const cs = getComputed(el);
    if (!cs) return "";
    if (prop === "border") return borderValue(cs);
    if (prop === "text-decoration") return cs.textDecorationLine || cs.getPropertyValue("text-decoration");
    let v = cs.getPropertyValue(prop);
    if (prop === "transform" && v === "none") v = "";
    if (["left", "top", "right", "bottom", "z-index"].includes(prop) && v === "auto") v = "";
    return v || "";
  }

  function borderValue(cs) {
    if (cs.border) return cs.border;
    return `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`;
  }

  function toHex(color) {
    if (!color) return null;
    let c = String(color).trim();
    if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(c)) {
      return ("#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3]).toLowerCase();
    }
    const m = c.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (!m) return null;
    const h = (n) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, "0");
    return "#" + h(m[1]) + h(m[2]) + h(m[3]);
  }

  function isStyleValueValid(prop, value) {
    if (prop.startsWith("--")) return true;
    try {
      return CSS.supports(prop, value);
    } catch (_) {
      return true;
    }
  }

  function elementTagText(el) {
    const tag = el.tagName.toLowerCase();
    const cls = Array.from(el.classList || []).slice(0, 3).join(".");
    return tag + (el.id ? "#" + el.id : "") + (cls ? "." + cls : "");
  }

  function elementHtml(el) {
    const tag = el.tagName.toLowerCase();
    const classes = Array.from(el.classList || []).slice(0, 4);
    const cls = classes.length ? "." + classes.join(".") : "";
    return `<span class="punc">&lt;</span><span class="tag">${esc(tag)}</span>${el.id ? `<span class="sel-id">#${esc(el.id)}</span>` : ""}${cls ? `<span class="sel-class">${esc(cls)}</span>` : ""}<span class="punc">&gt;</span>`;
  }

  // ───────────────────────── Выделение ─────────────────────────

  function pickElement(target) {
    let node = target;
    while (node && node.nodeType !== 1) node = node.parentNode;
    if (!node) return null;
    if (node === document.documentElement) return null;
    if (node === host || (shadow && shadow.contains(node))) return null;
    return node;
  }

  function getSelectedLive() {
    if (state.selected && (!state.selected.isConnected || state.selected === document.documentElement)) {
      state.selected = null;
    }
    return state.selected;
  }

  function selectElement(el, opts = {}) {
    if (el && el.nodeType !== 1) el = el.parentElement;
    if (el === document.documentElement || el === host) el = null;
    if (el && !el.isConnected) el = null;
    if (state.selected === el) {
      if (opts.forceRender) renderPanel({ keepScroll: false });
      updateOverlay();
      updateToolbar();
      return;
    }
    if (state.editing || state.editingField) finishEditingAll();
    state.selected = el;
    state.hoverTarget = null;
    updateOverlay();
    renderPanel({ keepScroll: false });
    updateToolbar();
  }

  function getSelectableParent(el) {
    if (!el || el === document.body) return null;
    const p = el.parentElement;
    if (!p || p === document.documentElement) return null;
    return p;
  }

  function selectParent() {
    const el = getSelectedLive();
    const p = getSelectableParent(el);
    if (p) selectElement(p);
  }

  function selectFirstChild() {
    const el = getSelectedLive();
    if (!el) return;
    const skip = new Set(["SCRIPT", "STYLE", "LINK", "META", "TITLE"]);
    const child = Array.from(el.children).find((n) => n !== host && !skip.has(n.tagName));
    if (child) selectElement(child);
    else showToast("Внутри этого элемента нет дочерних блоков", "ok");
  }

  // ───────────────────────── История ─────────────────────────

  function pushHistory(entry) {
    history.undo.push(entry);
    if (history.undo.length > HISTORY_LIMIT) history.undo.shift();
    history.redo.length = 0;
    updateToolbar();
  }

  function pushStyleHistory(el, before, after, label) {
    if (before === after) return false;
    pushHistory({
      label,
      element: el,
      undo() {
        restoreStyle(el, before);
      },
      redo() {
        restoreStyle(el, after);
      },
    });
    return true;
  }

  function setStyleWithHistory(el, prop, value, label) {
    const before = snapStyle(el);
    if (value === "") el.style.removeProperty(prop);
    else el.style.setProperty(prop, value, "important");
    const after = snapStyle(el);
    if (!pushStyleHistory(el, before, after, label)) return false;
    scheduleOverlay();
    return true;
  }

  function afterHistory(entry) {
    let target = null;
    if (entry.element && entry.element.isConnected) target = entry.element;
    else if (entry.fallback && entry.fallback.isConnected) target = entry.fallback;
    else if (state.selected && state.selected.isConnected) target = state.selected;
    state.selected = target && target !== document.documentElement ? target : null;
    state.lastClick = null;
    updateOverlay();
    renderPanel({ keepScroll: true });
    updateToolbar();
  }

  function undo() {
    if (state.editing || state.editingField) finishEditingAll();
    const entry = history.undo.pop();
    if (!entry) {
      showToast("Отменять нечего", "ok");
      return;
    }
    entry.undo();
    history.redo.push(entry);
    afterHistory(entry);
    showToast("Отменено: " + entry.label, "ok");
  }

  function redo() {
    if (state.editing || state.editingField) finishEditingAll();
    const entry = history.redo.pop();
    if (!entry) {
      showToast("Повторять нечего", "ok");
      return;
    }
    entry.redo();
    history.undo.push(entry);
    afterHistory(entry);
    showToast("Повторено: " + entry.label, "ok");
  }

  // ───────────────────────── Уведомления и статус ─────────────────────────

  function showToast(message, kind = "ok") {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.className = "toast show " + kind;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.className = "toast " + kind;
    }, 2400);
  }

  function updateToolbar() {
    if (!els.btnUndo) return;
    const el = getSelectedLive();
    els.btnUndo.disabled = history.undo.length === 0;
    els.btnRedo.disabled = history.redo.length === 0;
    els.btnUndo.title = history.undo.length ? "Отменить: " + history.undo[history.undo.length - 1].label + " (Ctrl+Z)" : "Отменить (Ctrl+Z)";
    els.btnRedo.title = history.redo.length ? "Повторить: " + history.redo[history.redo.length - 1].label + " (Ctrl+Shift+Z)" : "Повторить (Ctrl+Shift+Z)";
    const isBody = !!el && el === document.body;
    els.btnText.disabled = !el || !canEditText(el);
    els.btnText.classList.toggle("active", !!(state.editing || state.editingField));
    els.btnText.title = state.editing || state.editingField ? "Закончить редактирование текста (Esc)" : "Редактировать текст (Enter или двойной клик)";
    els.btnParent.disabled = !getSelectableParent(el);
    els.btnDup.disabled = !el || isBody || !el.parentNode;
    els.btnDel.disabled = !el || isBody;
    if (els.btnImage) els.btnImage.classList.toggle("active", state.tab === "image" && !state.panelHidden && state.active);
    if (els.btnBlocks) els.btnBlocks.classList.toggle("active", state.workspaceOpen);
    if (els.btnPanel) {
      els.btnPanel.classList.toggle("active", state.panelHidden);
      els.btnPanel.title = state.panelHidden ? "Показать панель свойств" : "Скрыть панель свойств";
      els.btnPanel.setAttribute("aria-pressed", String(state.panelHidden));
    }
  }

  // ───────────────────────── Оверлей ─────────────────────────

  function scheduleOverlay() {
    if (state.overlayScheduled) return;
    state.overlayScheduled = true;
    requestAnimationFrame(() => {
      state.overlayScheduled = false;
      updateOverlay();
    });
  }

  function setBoxClass(node, cls, on) {
    const key = "_cls_" + cls;
    if (node[key] !== on) {
      node[key] = on;
      node.classList.toggle(cls, on);
    }
  }

  function placeBox(box, r) {
    const x = Math.round(r.left * 10) / 10;
    const y = Math.round(r.top * 10) / 10;
    const w = Math.max(1, Math.round(r.width * 10) / 10);
    const h = Math.max(1, Math.round(r.height * 10) / 10);
    const tr = `translate(${x}px, ${y}px)`;
    const ws = w + "px";
    const hs = h + "px";
    if (box._tr !== tr) {
      box._tr = tr;
      box.style.transform = tr;
    }
    if (box._w !== ws) {
      box._w = ws;
      box.style.width = ws;
    }
    if (box._h !== hs) {
      box._h = hs;
      box.style.height = hs;
    }
  }

  function updateOverlay() {
    if (!els.selBox) return;
    if (!state.active) {
      setBoxClass(els.hoverBox, "show", false);
      setBoxClass(els.selBox, "show", false);
      return;
    }

    if (state.selected && !state.selected.isConnected) {
      const gone = state.selected;
      if (state.editing && state.editing.el === gone) state.editing = null;
      if (state.editingField && state.editingField.el === gone) state.editingField = null;
      state.selected = null;
      renderPanel({ keepScroll: false });
      updateToolbar();
    }

    const selected = state.selected;
    if (selected) {
      const r = selected.getBoundingClientRect();
      placeBox(els.selBox, r);
      setBoxClass(els.selBox, "show", true);
      setBoxClass(els.selBox, "below", r.top < 92);
      setBoxClass(els.selBox, "editing", !!state.editing);
      setBoxClass(els.selBox, "no-handles", selected === document.body || selected === document.documentElement);
    } else {
      setBoxClass(els.selBox, "show", false);
    }

    const hover = state.hoverTarget;
    const showHover =
      !!hover &&
      hover.isConnected &&
      hover !== selected &&
      !state.editing &&
      !state.editingField &&
      !state.drag;
    if (showHover) {
      placeBox(els.hoverBox, hover.getBoundingClientRect());
      setBoxClass(els.hoverBox, "show", true);
    } else {
      setBoxClass(els.hoverBox, "show", false);
    }
  }

  function overlayLoop() {
    if (!state.active) return;
    updateOverlay();
    state.raf = requestAnimationFrame(overlayLoop);
  }

  // ───────────────────────── Перемещение и размер ─────────────────────────

  function startMoveDrag(e) {
    const el = getSelectedLive();
    if (!el) return;
    if (el === document.body || el === document.documentElement) {
      showToast("Корень страницы двигать нельзя. Выберите блок внутри.", "error");
      return;
    }
    if (state.editing || state.editingField) finishEditingAll();
    e.preventDefault();
    e.stopPropagation();

    blurPanelFocus();
    const before = snapStyle(el);
    const cs = getComputed(el);
    let baseLeft = 0;
    let baseTop = 0;
    if (cs.position === "static") {
      el.style.setProperty("position", "relative", "important");
      el.style.setProperty("left", "0px", "important");
      el.style.setProperty("top", "0px", "important");
    } else {
      baseLeft = parseFloat(cs.left);
      baseTop = parseFloat(cs.top);
      if (!Number.isFinite(baseLeft)) baseLeft = 0;
      if (!Number.isFinite(baseTop)) baseTop = 0;
      if ((cs.position === "absolute" || cs.position === "fixed") && cs.right !== "auto") {
        el.style.setProperty("width", cs.width, "important");
        el.style.setProperty("right", "auto", "important");
      }
      el.style.setProperty("left", baseLeft + "px", "important");
      el.style.setProperty("top", baseTop + "px", "important");
    }

    state.hoverTarget = null;
    state.drag = {
      kind: "move",
      el,
      before,
      baseLeft,
      baseTop,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      dy: 0,
      moved: false,
      pointerId: e.pointerId,
    };
    try {
      els.movePill.setPointerCapture(e.pointerId);
    } catch (_) {}
    updateOverlay();
  }

  function startResize(e, dir) {
    const el = getSelectedLive();
    if (!el) return;
    if (el === document.body || el === document.documentElement) return;
    if (state.editing || state.editingField) finishEditingAll();
    e.preventDefault();
    e.stopPropagation();

    blurPanelFocus();
    const before = snapStyle(el);
    const needsMove = dir.includes("w") || dir.includes("n");
    let cs = getComputed(el);

    if (needsMove) {
      if (cs.position === "static") {
        el.style.setProperty("position", "relative", "important");
        el.style.setProperty("left", "0px", "important");
        el.style.setProperty("top", "0px", "important");
      } else {
        let l = parseFloat(cs.left);
        let t = parseFloat(cs.top);
        if (!Number.isFinite(l)) l = 0;
        if (!Number.isFinite(t)) t = 0;
        if ((cs.position === "absolute" || cs.position === "fixed") && cs.right !== "auto") {
          el.style.setProperty("width", cs.width, "important");
          el.style.setProperty("right", "auto", "important");
        }
        el.style.setProperty("left", l + "px", "important");
        el.style.setProperty("top", t + "px", "important");
      }
    }

    cs = getComputed(el);
    if (cs.display === "inline") {
      el.style.setProperty("display", "inline-block", "important");
      cs = getComputed(el);
    }
    el.style.setProperty("max-width", "none", "important");
    el.style.setProperty("min-width", "0px", "important");
    el.style.setProperty("max-height", "none", "important");
    el.style.setProperty("min-height", "0px", "important");
    cs = getComputed(el);

    const rect = el.getBoundingClientRect();
    const startW = parseFloat(cs.width);
    const startH = parseFloat(cs.height);
    const startLeft = parseFloat(cs.left);
    const startTop = parseFloat(cs.top);

    state.hoverTarget = null;
    state.drag = {
      kind: "resize",
      el,
      before,
      dir,
      startX: e.clientX,
      startY: e.clientY,
      startW: Number.isFinite(startW) ? startW : rect.width,
      startH: Number.isFinite(startH) ? startH : rect.height,
      startLeft: Number.isFinite(startLeft) ? startLeft : 0,
      startTop: Number.isFinite(startTop) ? startTop : 0,
      pointerId: e.pointerId,
      dx: 0,
      dy: 0,
      moved: false,
    };
    try {
      const handle = e.currentTarget;
      if (handle && handle.setPointerCapture) handle.setPointerCapture(e.pointerId);
    } catch (_) {}
    updateOverlay();
  }

  function applyResize(d) {
    let w = d.startW;
    let h = d.startH;
    if (d.dir.includes("e")) w = d.startW + d.dx;
    if (d.dir.includes("w")) w = d.startW - d.dx;
    if (d.dir.includes("s")) h = d.startH + d.dy;
    if (d.dir.includes("n")) h = d.startH - d.dy;
    w = Math.max(MIN_SIZE, w);
    h = Math.max(MIN_SIZE, h);

    d.el.style.setProperty("width", w + "px", "important");
    d.el.style.setProperty("height", h + "px", "important");
    if (d.dir.includes("w")) d.el.style.setProperty("left", d.startLeft + d.dx + "px", "important");
    if (d.dir.includes("n")) d.el.style.setProperty("top", d.startTop + d.dy + "px", "important");
  }

  function onWindowPointerMove(e) {
    const d = state.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (dx === d.dx && dy === d.dy) return;
    d.dx = dx;
    d.dy = dy;
    if (Math.abs(dx) + Math.abs(dy) >= 1) d.moved = true;

    if (d.kind === "move") {
      d.el.style.setProperty("left", d.baseLeft + dx + "px", "important");
      d.el.style.setProperty("top", d.baseTop + dy + "px", "important");
    } else {
      applyResize(d);
    }
    updateOverlay();
  }

  function finishDrag() {
    const d = state.drag;
    if (!d) return;
    state.drag = null;
    const el = d.el;

    if (!d.moved) {
      restoreStyle(el, d.before);
    } else {
      const label = d.kind === "move" ? "Переместить элемент" : "Изменить размер";
      pushStyleHistory(el, d.before, snapStyle(el), label);
    }
    updateOverlay();
    renderPanel({ keepScroll: true });
    updateToolbar();
  }

  function onWindowPointerUp(e) {
    const d = state.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    finishDrag();
  }

  function nudgeSelected(dx, dy) {
    const el = getSelectedLive();
    if (!el || el === document.body || el === document.documentElement) return;
    if (state.drag) return;
    const before = snapStyle(el);
    const cs = getComputed(el);
    if (cs.position === "static") {
      el.style.setProperty("position", "relative", "important");
      el.style.setProperty("left", dx + "px", "important");
      el.style.setProperty("top", dy + "px", "important");
    } else {
      let l = parseFloat(cs.left);
      let t = parseFloat(cs.top);
      if (!Number.isFinite(l)) l = 0;
      if (!Number.isFinite(t)) t = 0;
      if ((cs.position === "absolute" || cs.position === "fixed") && cs.right !== "auto") {
        el.style.setProperty("width", cs.width, "important");
        el.style.setProperty("right", "auto", "important");
      }
      el.style.setProperty("left", l + dx + "px", "important");
      el.style.setProperty("top", t + dy + "px", "important");
    }
    const after = snapStyle(el);
    if (!pushStyleHistory(el, before, after, "Переместить элемент")) return;
    scheduleOverlay();
    renderPanel({ keepScroll: true });
  }

  // ───────────────────────── Текстовое редактирование на странице ─────────────────────────

  function inEditingTarget(target) {
    let t = target;
    while (t && t.nodeType !== 1) t = t.parentNode;
    if (!t) return false;
    if (state.editing) return t === state.editing.el || state.editing.el.contains(t);
    if (state.editingField) return t === state.editingField.el || state.editingField.el.contains(t);
    return false;
  }

  function syncFieldToPanel(el) {
    if (state.tab !== "text") return;
    const ta = els.panelBody.querySelector("#textInput");
    if (ta) ta.value = getPanelText(el);
  }

  function startFieldEditing(el) {
    if (state.editing || state.editingField) finishEditingAll();
    selectElement(el);
    const onEdit = () => syncFieldToPanel(el);
    state.editingField = { el, oldValue: el.value, oldChecked: !!el.checked, onEdit };
    el.addEventListener("input", onEdit);
    el.addEventListener("change", onEdit);
    try {
      el.focus({ preventScroll: true });
      if (el instanceof HTMLInputElement && /^(text|search|url|tel|email|password|number)$/.test(el.type)) {
        el.select();
      }
    } catch (_) {}
    updateToolbar();
    updateOverlay();
  }

  function startTextEditing(el) {
    if (!el) return;
    if (state.editing || state.editingField) finishEditingAll();

    if (isInlineField(el)) {
      startFieldEditing(el);
      return;
    }

    if (el.tagName === "INPUT") {
      state.tab = "text";
      selectElement(el, { forceRender: true });
      const ta = els.panelBody.querySelector("#textInput");
      if (ta) {
        try {
          ta.focus();
          ta.select();
        } catch (_) {}
      }
      return;
    }

    if (!canEditText(el)) {
      showToast(el === document.body ? "Выберите элемент внутри страницы: текст у body менять нельзя" : "У этого элемента нет текста. Используйте вкладки «Стиль» и «Блок».", "error");
      return;
    }

    selectElement(el);
    const oldHTML = el.innerHTML;
    const prevCE = el.getAttribute("contenteditable");
    const prevSpell = el.getAttribute("spellcheck");
    const onEdit = () => {
      if (state.tab !== "text") return;
      const ta = els.panelBody.querySelector("#textInput");
      if (ta) ta.value = getPanelText(el);
    };
    el.setAttribute("contenteditable", "true");
    el.setAttribute("spellcheck", "false");
    el.addEventListener("input", onEdit);
    state.editing = { el, oldHTML, prevCE, prevSpell, onEdit };

    try {
      el.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(el);
      const winSel = window.getSelection();
      winSel.removeAllRanges();
      winSel.addRange(range);
    } catch (_) {}

    updateOverlay();
    updateToolbar();
  }

  function finishTextEditing(render = true) {
    const ed = state.editing;
    if (!ed) return;
    state.editing = null;
    const el = ed.el;
    try {
      el.removeEventListener("input", ed.onEdit);
      if (ed.prevCE === null) el.removeAttribute("contenteditable");
      else el.setAttribute("contenteditable", ed.prevCE);
      if (ed.prevSpell === null) el.removeAttribute("spellcheck");
      else el.setAttribute("spellcheck", ed.prevSpell);
    } catch (_) {}

    if (el.isConnected && el.innerHTML !== ed.oldHTML) {
      const oldHTML = ed.oldHTML;
      const newHTML = el.innerHTML;
      pushHistory({
        label: "Изменить текст",
        element: el,
        undo() {
          el.innerHTML = oldHTML;
        },
        redo() {
          el.innerHTML = newHTML;
        },
      });
    }
    updateToolbar();
    scheduleOverlay();
    if (render) renderPanel({ keepScroll: true });
  }

  function finishFieldEditing(render = true) {
    const f = state.editingField;
    if (!f) return;
    state.editingField = null;
    const el = f.el;
    try {
      el.removeEventListener("input", f.onEdit);
      el.removeEventListener("change", f.onEdit);
      el.blur();
    } catch (_) {}

    if (el.isConnected) {
      const newValue = el.value;
      const newChecked = !!el.checked;
      if (newValue !== f.oldValue || newChecked !== f.oldChecked) {
        const oldValue = f.oldValue;
        const oldChecked = f.oldChecked;
        pushHistory({
          label: "Изменить значение",
          element: el,
          undo() {
            el.value = oldValue;
            el.checked = oldChecked;
          },
          redo() {
            el.value = newValue;
            el.checked = newChecked;
          },
        });
      }
    }
    updateToolbar();
    scheduleOverlay();
    if (render) renderPanel({ keepScroll: true });
  }

  function finishEditingAll(render = true) {
    if (state.editing) finishTextEditing(render);
    if (state.editingField) finishFieldEditing(render);
  }

  // ───────────────────────── Действия с элементами ─────────────────────────

  function deleteSelected() {
    const el = getSelectedLive();
    if (!el) return;
    if (el === document.body || el === document.documentElement) {
      showToast("Корень body удалить нельзя. Выберите элемент внутри страницы.", "error");
      return;
    }
    if (state.editing || state.editingField) finishEditingAll();
    const parent = el.parentElement;
    const next = el.nextSibling;
    if (!parent) return;
    el.remove();
    pushHistory({
      label: "Удалить элемент",
      element: el,
      fallback: parent,
      undo() {
        parent.insertBefore(el, next && next.parentNode === parent ? next : null);
      },
      redo() {
        el.remove();
      },
    });
    state.selected = parent === document.documentElement ? document.body : parent;
    state.lastClick = null;
    updateOverlay();
    renderPanel({ keepScroll: false });
    updateToolbar();
    showToast("Элемент удалён. Ctrl+Z — вернуть.", "ok");
  }

  function duplicateSelected() {
    const el = getSelectedLive();
    if (!el) return;
    if (el === document.body || el === document.documentElement) {
      showToast("Корень страницы дублировать нельзя. Выберите элемент внутри.", "error");
      return;
    }
    if (state.editing || state.editingField) finishEditingAll();
    const parent = el.parentNode;
    if (!parent) return;
    const next = el.nextSibling;
    const clone = el.cloneNode(true);
    clone.removeAttribute("contenteditable");
    clone.removeAttribute("spellcheck");
    parent.insertBefore(clone, next);
    pushHistory({
      label: "Дублировать элемент",
      element: clone,
      fallback: el,
      undo() {
        clone.remove();
      },
      redo() {
        parent.insertBefore(clone, next && next.parentNode === parent ? next : null);
      },
    });
    state.lastClick = null;
    selectElement(clone);
    showToast("Элемент дублирован. Ctrl+Z — отменить.", "ok");
  }

  function handleAction(action) {
    switch (action) {
      case "done":
        setActive(false);
        break;
      case "parent":
        selectParent();
        break;
      case "duplicate":
        duplicateSelected();
        break;
      case "delete":
        deleteSelected();
        break;
      case "inline-edit":
        if (state.editing || state.editingField) {
          finishEditingAll();
          updateToolbar();
        } else {
          const el = getSelectedLive();
          if (el) startTextEditing(el);
        }
        break;
      case "apply-text":
        applyTextFromPanel();
        break;
      case "apply-html":
        applyHtmlFromPanel();
        break;
      case "apply-custom":
        applyCustomProperty();
        break;
      case "open-image-tab":
        openImagePanel();
        break;
      case "close-image-tab":
        state.tab = "text";
        renderPanel({ keepScroll: false });
        updateToolbar();
        break;
      case "apply-img-url":
        applyImageUrlFromPanel();
        break;
      case "download-img": {
        const el = getSelectedLive();
        if (el) downloadImage(getImageSource(el), (el.getAttribute("alt") || "").trim() || "image");
        break;
      }
      case "copy-img": {
        const el = getSelectedLive();
        if (el) copyImageLink(getImageSource(el));
        break;
      }
      case "apply-video-url":
        applyVideoUrlFromPanel();
        break;
      case "download-video": {
        const el = getSelectedLive();
        if (el) downloadVideoFromElement(el);
        break;
      }
      case "copy-video": {
        const el = getSelectedLive();
        if (el) copyImageLink(getVideoSource(el), "видео");
        break;
      }
      case "insert-video-url":
        insertVideoFromPanelUrl();
        break;
      case "apply-bg-url":
        applyBackgroundUrlFromPanel();
        break;
      case "download-bg": {
        const el = getSelectedLive();
        if (el) downloadImage(getBackgroundSource(el), "background-image");
        break;
      }
      case "copy-bg": {
        const el = getSelectedLive();
        if (el) copyImageLink(getBackgroundSource(el));
        break;
      }
      case "clear-bg":
        clearBackgroundImage();
        break;
      case "insert-image-url":
        insertImageFromPanelUrl();
        break;
      case "toggle-italic": {
        const el = getSelectedLive();
        if (!el) break;
        const cur = getComputed(el).fontStyle === "italic" || getComputed(el).fontStyle === "oblique";
        if (setStyleWithHistory(el, "font-style", cur ? "normal" : "italic", "Курсив")) {
          renderPanel({ keepScroll: true });
        }
        break;
      }
      case "layer-up":
        shiftLayer(1);
        break;
      case "layer-down":
        shiftLayer(-1);
        break;
      default:
        break;
    }
  }

  // ───────────────────────── Панель: рендер ─────────────────────────

  function renderPanel(opts = {}) {
    if (!els.panel) return;
    const el = getSelectedLive();
    const prevScroll = els.panelBody.scrollTop || 0;
    renderHeader(el);
    if (!el) {
      els.tabs.style.display = "none";
      els.tabs.innerHTML = "";
      if (state.tab === "image") {
        els.panelBody.innerHTML = renderImageTab(null);
        els.panelBody.scrollTop = opts.keepScroll ? prevScroll : 0;
        bindPanelBody(null);
        return;
      }
      els.panelBody.innerHTML = renderEmptyHtml();
      els.panelBody.scrollTop = 0;
      return;
    }
    els.tabs.style.display = "";
    els.tabs.innerHTML = TABS.map(([id, label]) => `<button class="tab${state.tab === id ? " active" : ""}" type="button" data-tab="${id}">${label}</button>`).join("");
    els.panelBody.innerHTML = renderTab(el, state.tab);
    els.panelBody.scrollTop = opts.keepScroll ? prevScroll : 0;
    bindPanelBody(el);
  }

  function renderHeader(el) {
    if (!el) {
      els.panelHead.innerHTML = `
        <div class="eyebrow">Редактор страниц</div>
        <div class="head-on">${icon("sparkles", 17)}<span>Режим редактирования включён</span></div>`;
      return;
    }

    const chain = [];
    let node = el;
    while (node && node.nodeType === 1) {
      chain.unshift(node);
      if (node === document.body) break;
      node = node.parentElement;
    }
    const crumbs = chain
      .map((n, i) => {
        const current = n === el;
        const label = elementTagText(n);
        return `${i > 0 ? '<span class="crumb-sep">›</span>' : ""}<button class="crumb${current ? " current" : ""}" type="button" data-goto="${i}" title="${esc(label)}">${esc(label)}</button>`;
      })
      .join("");

    els.panelHead.innerHTML = `
      <div class="head-top">
        <div class="head-main">
          <div class="eyebrow">Выбранный элемент</div>
          <div class="sel-name" title="${esc(elementTagText(el))}">${elementHtml(el)}</div>
        </div>
        <div class="head-actions">
          <button class="icon-btn" type="button" data-action="parent" title="Выбрать родителя (Alt+↑)" ${getSelectableParent(el) ? "" : "disabled"}>${icon("up", 16)}</button>
          <button class="icon-btn" type="button" data-action="duplicate" title="Дублировать (Ctrl+D)" ${el === document.body ? "disabled" : ""}>${icon("copy", 16)}</button>
          <button class="icon-btn danger" type="button" data-action="delete" title="Удалить (Delete)" ${el === document.body ? "disabled" : ""}>${icon("trash", 16)}</button>
        </div>
      </div>
      <div class="crumbs">${crumbs}</div>`;
    els.panelHead._chain = chain;
  }

  function renderEmptyHtml() {
    return `
      <div class="empty">
        <div class="empty-art">${icon("cursor", 42)}</div>
        <h2>Выберите элемент на странице</h2>
        <p>Наведите курсор на любой блок, текст или картинку и кликните. Выбранный элемент обведётся голубой рамкой.</p>
        <ol class="steps">
          <li><span>Тяните плашку <strong>«Двигать»</strong> или уголки рамки, чтобы менять положение и размер.</span></li>
          <li><span>Двойной клик по элементу — редактирование текста прямо на странице.</span></li>
          <li><span>Справа — стили, картинки, отступы, ссылки и HTML. Кнопка <strong>«Панель»</strong> скрывает и показывает панель.</span></li>
        </ol>
        <div class="keys">
          <div class="keyrow"><span>Отменить / повторить</span><span><kbd>Ctrl</kbd> <kbd>Z</kbd> / <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Z</kbd></span></div>
          <div class="keyrow"><span>Сдвинуть на 1 или 10 пикселей</span><span><kbd>← ↑ ↓ →</kbd> / <kbd>Shift</kbd> + стрелки</span></div>
          <div class="keyrow"><span>Родитель / первый дочерний элемент</span><span><kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></span></div>
          <div class="keyrow"><span>Дублировать / удалить</span><span><kbd>Ctrl</kbd> <kbd>D</kbd> / <kbd>Delete</kbd></span></div>
          <div class="keyrow"><span>Снять выделение</span><span><kbd>Esc</kbd></span></div>
        </div>
        <p class="hint">Значок расширения выключает редактор. Все правки остаются на странице до её перезагрузки.</p>
      </div>`;
  }

  function renderTab(el, tab) {
    if (tab === "image") return renderImageTab(el);
    if (tab === "style") return renderStyleTab(el);
    if (tab === "block") return renderBlockTab(el);
    if (tab === "html") return renderHtmlTab(el);
    return renderTextTab(el);
  }

  function section(title, body) {
    return `<section class="section"><h3 class="section-title">${title}</h3>${body}</section>`;
  }

  function renderTextTab(el) {
    const tag = el.tagName;
    let html = "";

    if (isImageLike(el)) {
      return section("Картинка или GIF", `
        <div class="note">${icon("info", 15)}<span>Это изображение или GIF. Заменить его по ссылке или файлом, скачать, скопировать ссылку и вставить новое медиа можно во вкладке <strong>«Медиа»</strong>.</span></div>
        <div class="btn-row"><button class="btn primary" type="button" data-action="open-image-tab">${icon("image", 15)} Открыть вкладку «Медиа»</button></div>`);
    }

    if (isVideoElement(el)) {
      return section("Видео", `
        <div class="note">${icon("info", 15)}<span>Это видео. Заменить его, скачать, скопировать ссылку или вставить другое видео можно во вкладке <strong>«Медиа»</strong>.</span></div>
        <div class="btn-row"><button class="btn primary" type="button" data-action="open-image-tab">${icon("image", 15)} Открыть вкладку «Медиа»</button></div>`);
    }

    if (isFormField(el)) {
      const fieldHint = tag === "SELECT"
        ? "Значение выбранного пункта. Пункты и их подписи удобно менять во вкладке «HTML»."
        : tag === "TEXTAREA"
          ? "Текст внутри поля ввода. Для правки прямо на странице нажмите кнопку ниже или дважды кликните по полю."
          : (el.type === "checkbox" || el.type === "radio")
            ? "У флажка значение обычно равно on. Состояние и подпись меняйте кнопкой ниже, двойным кликом или во вкладке «HTML»."
            : "Значение поля ввода. Его можно применить здесь или дважды кликнуть по полю на странице и печатать напрямую.";
      html += section("Значение поля", `
        <label class="field"><span class="lbl">Текст или значение</span><textarea id="textInput" class="input area" rows="5" spellcheck="false">${esc(getPanelText(el))}</textarea></label>
        <p class="hint">${fieldHint}</p>
        <div class="btn-row">
          <button class="btn primary" type="button" data-action="apply-text">${icon("check", 15)} Применить</button>
          <button class="btn" type="button" data-action="inline-edit" data-keep-editing>${icon("edit", 15)} Редактировать на странице</button>
        </div>`);
    } else if (canEditText(el)) {
      const hasChildren = el.children.length > 0;
      html += section("Текст", `
        <div class="btn-row top"><button class="btn primary" type="button" data-action="inline-edit" data-keep-editing>${icon("edit", 15)} Редактировать на странице</button></div>
        <label class="field"><span class="lbl">Текст элемента</span><textarea id="textInput" class="input area" rows="5" spellcheck="false" placeholder="Введите текст…">${esc(getPanelText(el))}</textarea></label>
        <p class="hint">Двойной клик по элементу тоже открывает текст. ${hasChildren ? '<span class="warn">Внутри есть вложенные теги: кнопка «Применить» заменит их обычным текстом. Для аккуратной правки используйте режим на странице.</span>' : 'После ввода нажмите «Применить» или <strong>Ctrl+Enter</strong>.'}</p>
        <div class="btn-row"><button class="btn primary" type="button" data-action="apply-text">${icon("check", 15)} Применить текст</button></div>`);
    } else if (el === document.body) {
      html += section("Страница", `<div class="note">${icon("info", 15)}<span>У <strong>body</strong> нет текста для правки: он содержит всю страницу. Выберите элемент внутри страницы кликом. Менять оформление фона и размеры можно во вкладках «Стиль» и «Блок», а HTML — во вкладке «HTML».</span></div>`);
    } else {
      html += section("Текст", `<div class="note">${icon("info", 15)}<span>У этого элемента нет текста. Его можно двигать, менять размер и оформление на вкладках «Стиль» и «Блок».</span></div>`);
    }

    if (tag === "A") {
      const target = el.getAttribute("target") || "";
      const targets = [["", "По умолчанию"], ["_self", "В этом же окне"], ["_blank", "В новой вкладке"]];
      if (target && !targets.some(([v]) => v === target)) targets.push([target, target]);
      html += section("Ссылка", `
        <div class="field">
          <span class="lbl">Адрес ссылки (href)</span>
          <input id="attrHref" class="input" type="text" value="${esc(el.getAttribute("href") || "")}" placeholder="https://example.com/page" spellcheck="false" autocomplete="off">
        </div>
        <div class="field" style="margin-top:8px">
          <span class="lbl">Открывать</span>
          <select id="attrTarget" class="input">${targets.map(([v, l]) => `<option value="${esc(v)}"${v === target ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
        </div>
        <p class="hint">Новый адрес применится после нажатия <strong>Enter</strong> или когда вы уберёте фокус с поля.</p>`);
    }

    return html;
  }

  function renderInsertImageSection() {
    const info = insertTargetInfo("Картинка или GIF");
    return section("Вставить картинку или GIF", `
      <div class="grid">
        <label class="field full"><span class="lbl">Ссылка на картинку или GIF (URL)</span><input id="imgInsertUrl" class="input" type="text" placeholder="https://... или путь /photo.jpg, /anim.gif" spellcheck="false" autocomplete="off"></label>
        <label class="field full"><span class="lbl">Подпись (alt), необязательно</span><input id="imgInsertAlt" class="input" type="text" placeholder="Что изображено" autocomplete="off"></label>
      </div>
      <div class="btn-row">
        <button class="btn primary" type="button" data-action="insert-image-url">${icon("image", 15)} Вставить по ссылке</button>
        <label class="btn file-btn">${icon("upload", 15)}<span>Вставить картинку или GIF с компьютера</span><input id="imgInsertFile" type="file" accept="image/*"></label>
      </div>
      <p class="hint">${esc(info.hint)} GIF останется анимированным. <span class="warn">Новую картинку можно двигать, менять размер и слои.</span></p>`);
  }

  function renderInsertVideoSection() {
    const info = insertTargetInfo("Видео");
    return section("Вставить видео или GIF", `
      <label class="field full"><span class="lbl">Ссылка на видео или GIF (URL)</span><input id="videoInsertUrl" class="input" type="text" placeholder="https://... или путь /clip.mp4, /anim.gif" spellcheck="false" autocomplete="off"></label>
      <div class="btn-row">
        <button class="btn primary" type="button" data-action="insert-video-url">${icon("image", 15)} Вставить по ссылке</button>
        <label class="btn file-btn">${icon("upload", 15)}<span>Вставить видео или GIF с компьютера</span><input id="videoInsertFile" type="file" accept="video/*,image/gif"></label>
      </div>
      <p class="hint">${esc(info.hint)} Если вставить GIF, редактор сам сделает его картинкой — GIF будет двигаться. Видео лучше всего работает в MP4 (H.264), WebM и OGG; файл — до 250 МБ.</p>`);
  }

  function renderImageTab(el) {
    if (!el) {
      return `<div class="btn-row top"><button class="btn" type="button" data-action="close-image-tab">← Назад</button></div>` + renderInsertImageSection() + renderInsertVideoSection();
    }

    const cs = getComputed(el) || {};
    let html = "";

    if (isImageLike(el)) {
      const src = getImageSource(el);
      html += section("Картинка или GIF на элементе", `
        ${imagePreviewHtml(src, "У картинки нет адреса")}
        <div class="grid">
          <label class="field full"><span class="lbl">Адрес картинки или GIF (URL)</span><input id="imageUrl" class="input" type="text" value="${esc(imageUrlValue(src))}" placeholder="${esc(imageUrlPlaceholder(src, "https://... или путь /img.png, /anim.gif"))}" spellcheck="false" autocomplete="off"></label>
          ${el.tagName === "IMG" ? `<label class="field full"><span class="lbl">Подпись (alt)</span><input id="attrAlt" class="input" type="text" value="${esc(el.getAttribute("alt") || "")}" placeholder="Короткое описание картинки" autocomplete="off"></label>` : ""}
          ${el.tagName === "IMG" ? fieldHtml("Вписывание в размер (object-fit)", selectStyle("object-fit", ["fill", "contain", "cover", "none", "scale-down"], cs.objectFit || "fill"), true) : ""}
        </div>
        <div class="btn-row">
          <button class="btn primary" type="button" data-action="apply-img-url">${icon("check", 15)} Применить ссылку</button>
          <button class="btn" type="button" data-action="download-img">${icon("download", 15)} Скачать</button>
          <button class="btn" type="button" data-action="copy-img">${icon("link", 15)} Копировать ссылку</button>
        </div>
        <div class="btn-row">
          <label class="btn file-btn">${icon("upload", 15)}<span>Загрузить картинку или GIF с компьютера</span><input id="imageFile" type="file" accept="image/*"></label>
        </div>
        <p class="hint">Можно вставить полный адрес, относительный путь или загрузить картинку либо GIF с компьютера (до 20 МБ). Файл заменит текущую картинку и будет жить до перезагрузки страницы.</p>`);
    }

    if (isVideoElement(el)) {
      const src = getVideoSource(el);
      html += section("Видео на элементе", `
        ${videoPreviewHtml(src)}
        <label class="field full" style="margin-bottom:8px"><span class="lbl">Адрес видео или GIF (URL)</span><input id="videoUrl" class="input" type="text" value="${esc(imageUrlValue(src))}" placeholder="${esc(imageUrlPlaceholder(src, "https://... или путь /clip.mp4, /anim.gif"))}" spellcheck="false" autocomplete="off"></label>
        <div class="btn-row">
          <button class="btn primary" type="button" data-action="apply-video-url">${icon("check", 15)} Применить ссылку</button>
          <button class="btn" type="button" data-action="download-video">${icon("download", 15)} Скачать видео</button>
          <button class="btn" type="button" data-action="copy-video">${icon("link", 15)} Копировать ссылку</button>
        </div>
        <div class="btn-row">
          <label class="btn file-btn">${icon("upload", 15)}<span>Загрузить видео или GIF с компьютера</span><input id="videoFile" type="file" accept="video/*,image/gif"></label>
        </div>
        <p class="hint">Скачивается текущее видео из тега <strong>video</strong>. Если вставить GIF, он заменит видео картинкой и будет двигаться. Видео лучше всего работает в MP4 (H.264), WebM и OGG; файл — до 250 МБ. YouTube и другие плееры внутри iframe скачать нельзя.</p>`);
    }

    const bg = getBackgroundSource(el);
    if (bg) {
      html += section("Фоновая картинка или GIF", `
        ${imagePreviewHtml(bg, "")}
        <div class="grid">
          <label class="field full"><span class="lbl">Адрес фоновой картинки или GIF (URL)</span><input id="bgImageUrl" class="input" type="text" value="${esc(imageUrlValue(bg))}" placeholder="${esc(imageUrlPlaceholder(bg, "https://... или путь /bg.png, /bg.gif"))}" spellcheck="false" autocomplete="off"></label>
          ${fieldHtml("Размер фона (background-size)", selectStyle("background-size", ["auto", "cover", "contain", "100% 100%"], cs.backgroundSize || "auto"), true)}
        </div>
        <div class="btn-row">
          <button class="btn primary" type="button" data-action="apply-bg-url">${icon("check", 15)} Применить ссылку</button>
          <button class="btn" type="button" data-action="download-bg">${icon("download", 15)} Скачать</button>
          <button class="btn" type="button" data-action="copy-bg">${icon("link", 15)} Копировать ссылку</button>
          <button class="btn" type="button" data-action="clear-bg">${icon("x", 15)} Убрать</button>
        </div>
        <div class="btn-row">
          <label class="btn file-btn">${icon("upload", 15)}<span>Загрузить картинку или GIF с компьютера</span><input id="bgImageFile" type="file" accept="image/*"></label>
        </div>
        <p class="hint">Фоновая картинка или GIF есть у любого элемента с <strong>background-image</strong>. Если фонов несколько, замена оставит один.</p>`);
    }

    html += renderInsertImageSection() + renderInsertVideoSection();
    return html;
  }

  function optionLabel(prop, value) {
    const dict = {
      display: {
        block: "block — блок", inline: "inline — строка", "inline-block": "inline-block",
        flex: "flex — гибкий", "inline-flex": "inline-flex", grid: "grid — сетка", "inline-grid": "inline-grid",
        none: "none — скрыть", contents: "contents", "flow-root": "flow-root", table: "table", "table-cell": "table-cell",
      },
      position: {
        static: "static — в потоке", relative: "relative — сдвиг", absolute: "absolute — координаты",
        fixed: "fixed — к экрану", sticky: "sticky — липкий",
      },
      overflow: {
        visible: "visible — видно", hidden: "hidden — обрезать", clip: "clip — обрезать",
        auto: "auto — прокрутка", scroll: "scroll — всегда прокрутка",
      },
      "box-sizing": {
        "border-box": "border-box — с рамкой", "content-box": "content-box — без рамки",
      },
      "text-align": {
        left: "left — слева", center: "center — по центру", right: "right — справа", justify: "justify — по ширине", start: "start", end: "end",
      },
      "font-weight": { normal: "normal (400)", bold: "bold (700)" },
      "font-style": { normal: "normal — обычный", italic: "italic — курсив", oblique: "oblique — наклонный" },
      "text-decoration": { none: "нет", underline: "подчёркнутый", "line-through": "зачёркнутый", overline: "линия сверху" },
      "text-transform": { none: "как есть", uppercase: "ВСЕ ПРОПИСНЫЕ", lowercase: "все строчные", capitalize: "Каждое Слово" },
    };
    return (dict[prop] && dict[prop][value]) || value;
  }

  function selectStyle(prop, options, current) {
    const list = options.slice();
    const cur = String(current ?? "");
    if (!list.includes(cur)) list.unshift(cur);
    return `<select class="input" data-style="${prop}">${list.map((v) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(optionLabel(prop, v))}</option>`).join("")}</select>`;
  }

  function textStyle(prop, value, placeholder = "") {
    return `<input class="input" type="text" data-style="${prop}" value="${esc(value ?? "")}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off">`;
  }

  function colorPairHtml(prop, computedColor) {
    const hex = toHex(computedColor) || "#000000";
    return `<div class="color-row"><input class="color-pick" type="color" data-color="${prop}" value="${hex}" aria-label="Выбрать цвет"><input class="input" type="text" data-color-text="${prop}" value="${esc(computedColor || "")}" spellcheck="false" autocomplete="off"></div>`;
  }

  function fieldHtml(label, controlHtml, full = false) {
    return `<label class="field${full ? " full" : ""}"><span class="lbl">${esc(label)}</span>${controlHtml}</label>`;
  }

  function colorField(label, prop, computedColor, full = false) {
    return `<div class="field${full ? " full" : ""}"><span class="lbl">${esc(label)}</span>${colorPairHtml(prop, computedColor)}</div>`;
  }

  function rangeField(label, prop, value) {
    const v = Math.max(0, Math.min(1, Number.isFinite(parseFloat(value)) ? parseFloat(value) : 1));
    return `<div class="field full"><span class="lbl">${esc(label)}</span><div class="range-row"><input type="range" data-style="${prop}" data-range-label="${prop}" min="0" max="1" step="0.01" value="${v}"><output class="range-val" data-range-label="${prop}">${v.toFixed(2)}</output></div></div>`;
  }

  function renderStyleTab(el) {
    const cs = getComputed(el);
    const font = section("Шрифт и текст", `
      <div class="grid">
        ${fieldHtml("Шрифт", textStyle("font-family", cs.fontFamily, "Arial, sans-serif"), true)}
        ${fieldHtml("Размер", textStyle("font-size", cs.fontSize))}
        ${fieldHtml("Насыщенность", selectStyle("font-weight", ["300", "400", "500", "600", "700", "800", "900"], cs.fontWeight))}
        ${fieldHtml("Начертание", selectStyle("font-style", ["normal", "italic", "oblique"], cs.fontStyle))}
        ${fieldHtml("Выравнивание", selectStyle("text-align", ["left", "center", "right", "justify", "start"], cs.textAlign))}
        ${fieldHtml("Межстрочный интервал", textStyle("line-height", cs.lineHeight, "обычный"))}
        ${fieldHtml("Межбуквенный интервал", textStyle("letter-spacing", cs.letterSpacing, "обычный"))}
        ${fieldHtml("Оформление", selectStyle("text-decoration", ["none", "underline", "line-through", "overline"], cs.textDecorationLine))}
        ${fieldHtml("Регистр", selectStyle("text-transform", ["none", "uppercase", "lowercase", "capitalize"], cs.textTransform))}
        ${colorField("Цвет текста", "color", cs.color, true)}
      </div>`);

    const decor = section("Фон и оформление", `
      <div class="grid">
        ${colorField("Цвет фона", "background-color", cs.backgroundColor, true)}
        ${fieldHtml("Рамка (CSS border)", textStyle("border", borderValue(cs), "нет"), true)}
        ${fieldHtml("Скругление углов", textStyle("border-radius", cs.borderRadius, "0px"))}
        ${fieldHtml("Тень (box-shadow)", textStyle("box-shadow", cs.boxShadow, "нет"))}
        ${fieldHtml("Фильтр (CSS filter)", textStyle("filter", cs.filter, "нет"), true)}
        ${rangeField("Прозрачность", "opacity", cs.opacity)}
      </div>`);

    const custom = section("Своё CSS-свойство", `
      <div class="grid">
        <label class="field"><span class="lbl">Свойство</span><input id="customProp" class="input" type="text" placeholder="например, backdrop-filter" spellcheck="false" autocomplete="off"></label>
        <label class="field"><span class="lbl">Значение</span><input id="customVal" class="input" type="text" placeholder="blur(8px)" spellcheck="false" autocomplete="off"></label>
      </div>
      <div class="btn-row"><button class="btn primary" type="button" data-action="apply-custom">${icon("check", 15)} Задать свойство</button></div>
      <p class="hint">Подойдёт любое CSS-свойство: от <strong>cursor</strong> до <strong>background-image</strong>. Оно применится к выбранному элементу с приоритетом <strong>!important</strong>.</p>`);

    return font + decor + custom;
  }

  function renderBlockTab(el) {
    const cs = getComputed(el);
    return section("Раскладка", `
      <div class="grid">
        ${fieldHtml("Поток (display)", selectStyle("display", ["block", "inline", "inline-block", "flex", "inline-flex", "grid", "inline-grid", "none", "contents", "flow-root", "table", "table-cell"], cs.display))}
        ${fieldHtml("Позиция (position)", selectStyle("position", ["static", "relative", "absolute", "fixed", "sticky"], cs.position))}
        ${fieldHtml("Ширина", textStyle("width", cs.width, "авто"))}
        ${fieldHtml("Высота", textStyle("height", cs.height, "авто"))}
        ${fieldHtml("Сдвиг слева (left)", textStyle("left", cs.left === "auto" ? "" : cs.left, "авто"))}
        ${fieldHtml("Сдвиг сверху (top)", textStyle("top", cs.top === "auto" ? "" : cs.top, "авто"))}
        ${fieldHtml("Сдвиг справа (right)", textStyle("right", cs.right === "auto" ? "" : cs.right, "авто"))}
        ${fieldHtml("Сдвиг снизу (bottom)", textStyle("bottom", cs.bottom === "auto" ? "" : cs.bottom, "авто"))}
      </div>
      <p class="hint">Двигайте элемент плашкой <strong>«Двигать»</strong> над рамкой или стрелками клавиатуры. Для точной подгонки используйте поля выше.</p>`)
      + section("Отступы и слои", `
      <div class="grid">
        ${fieldHtml("Внутренние отступы (padding)", textStyle("padding", cs.padding), true)}
        ${fieldHtml("Внешние отступы (margin)", textStyle("margin", cs.margin), true)}
        ${fieldHtml("Слой (z-index)", textStyle("z-index", cs.zIndex === "auto" ? "" : cs.zIndex, "авто"))}
        ${fieldHtml("Обрезка (overflow)", selectStyle("overflow", ["visible", "hidden", "clip", "auto", "scroll"], cs.overflow))}
        ${fieldHtml("Модель размеров", selectStyle("box-sizing", ["border-box", "content-box"], cs.boxSizing))}
        ${fieldHtml("Поворот и масштаб (transform)", textStyle("transform", cs.transform === "none" ? "" : cs.transform, "без изменений"), true)}
      </div>
      <div class="btn-row">
        <button class="btn" type="button" data-action="layer-up">${icon("layers", 15)} На слой выше</button>
        <button class="btn" type="button" data-action="layer-down">${icon("layers", 15)} На слой ниже</button>
      </div>
      <p class="hint">Слой управляет тем, какой элемент сверху. Для <strong>transform</strong> пишите значение с единицами, например <strong>rotate(5deg) scale(1.05)</strong>.</p>`);
  }

  function renderHtmlTab(el) {
    const isBody = el === document.body;
    const code = isBody ? el.innerHTML : el.outerHTML;
    return section(isBody ? "HTML страницы (body)" : "Внешний HTML элемента", `
      <label class="field"><span class="lbl">${isBody ? "Содержимое body" : "Код элемента"}</span><textarea id="htmlInput" class="input area code" rows="14" spellcheck="false" autocomplete="off">${esc(code)}</textarea></label>
      <div class="btn-row"><button class="btn primary" type="button" data-action="apply-html">${icon("check", 15)} Применить HTML</button></div>
      <p class="hint">${isBody ? "Можно менять и добавлять любые теги внутри <strong>body</strong>." : "Меняйте теги, атрибуты, стили и вложенные элементы. После применения элемент заменится новым."} <span class="warn">Скрипты не выполняются, а обработчики событий старого элемента не сохранятся.</span></p>`);
  }

  // ───────────────────────── Панель: привязка полей ─────────────────────────

  function bindPanelBody(el) {
    const body = els.panelBody;

    body.querySelectorAll("[data-style]").forEach((control) => {
      bindStyleControl(el, control, control.dataset.style);
    });

    body.querySelectorAll("[data-color]").forEach((picker) => {
      const prop = picker.dataset.color;
      const text = body.querySelector(`[data-color-text="${prop}"]`);
      bindColorPair(el, picker, text, prop);
    });

    const attrBindings = [
      ["#attrHref", "href", "Изменить ссылку", true],
      ["#attrTarget", "target", "Изменить target ссылки", false],
      ["#attrAlt", "alt", "Изменить подпись изображения", false],
    ];
    attrBindings.forEach(([selector, attr, label, trim]) => {
      const control = body.querySelector(selector);
      if (control) bindAttrInput(control, el, attr, label, trim);
    });

    const textInput = body.querySelector("#textInput");
    if (textInput) {
      textInput.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          applyTextFromPanel();
        }
      });
    }

    const htmlInput = body.querySelector("#htmlInput");
    if (htmlInput) {
      htmlInput.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          applyHtmlFromPanel();
        }
      });
    }

    const customVal = body.querySelector("#customVal");
    if (customVal) {
      customVal.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyCustomProperty();
        }
      });
    }

    const imageFile = body.querySelector("#imageFile");
    if (imageFile) {
      imageFile.addEventListener("change", () => {
        const target = getSelectedLive();
        if (target) replaceImageFromFile(imageFile, target);
      });
    }
    const bgImageFile = body.querySelector("#bgImageFile");
    if (bgImageFile) {
      bgImageFile.addEventListener("change", () => {
        const target = getSelectedLive();
        if (target) replaceBackgroundFromFile(bgImageFile, target);
      });
    }
    const insertImageFile = body.querySelector("#imgInsertFile");
    if (insertImageFile) {
      insertImageFile.addEventListener("change", () => insertImageFromFile(insertImageFile));
    }
    const videoFile = body.querySelector("#videoFile");
    if (videoFile) {
      videoFile.addEventListener("change", () => {
        const target = getSelectedLive();
        if (target) replaceVideoFromFile(videoFile, target);
      });
    }
    const insertVideoFile = body.querySelector("#videoInsertFile");
    if (insertVideoFile) {
      insertVideoFile.addEventListener("change", () => insertVideoFromFile(insertVideoFile));
    }

    body.querySelectorAll("#imageUrl, #bgImageUrl, #imgInsertUrl, #videoUrl, #videoInsertUrl").forEach((input) => {
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (input.id === "imageUrl") applyImageUrlFromPanel();
        else if (input.id === "bgImageUrl") applyBackgroundUrlFromPanel();
        else if (input.id === "imgInsertUrl") insertImageFromPanelUrl();
        else if (input.id === "videoUrl") applyVideoUrlFromPanel();
        else insertVideoFromPanelUrl();
      });
    });
  }

  function bindStyleControl(el, control, prop) {
    let base = snapStyle(el);

    const applyValue = () => {
      const value = control.value.trim();
      el.style.removeProperty(prop);
      if (value !== "") el.style.setProperty(prop, value, "important");
    };

    control.addEventListener("focus", () => {
      base = snapStyle(el);
    });

    if (control.type === "range") {
      const out = els.panelBody.querySelector(`output[data-range-label="${prop}"]`);
      control.addEventListener("input", () => {
        el.style.setProperty(prop, control.value, "important");
        if (out) out.textContent = Number(control.value).toFixed(2);
        scheduleOverlay();
      });
    }

    control.addEventListener("change", () => {
      if (control.tagName !== "SELECT" && control.type !== "range") {
        const value = control.value.trim();
        if (value !== "" && !isStyleValueValid(prop, value)) {
          showToast("Браузер не понимает такое значение", "error");
          control.value = getDisplayValue(el, prop);
          base = snapStyle(el);
          return;
        }
      }
      if (control.tagName === "SELECT" || control.type !== "range") applyValue();
      const after = snapStyle(el);
      pushStyleHistory(el, base, after, "Стиль: " + prop);
      base = after;
      scheduleOverlay();
    });
  }

  function bindColorPair(el, picker, textInput, prop) {
    let base = snapStyle(el);

    picker.addEventListener("focus", () => {
      base = snapStyle(el);
    });
    picker.addEventListener("input", () => {
      el.style.setProperty(prop, picker.value, "important");
      if (textInput) textInput.value = picker.value;
      scheduleOverlay();
    });
    picker.addEventListener("change", () => {
      const after = snapStyle(el);
      pushStyleHistory(el, base, after, "Стиль: " + prop);
      base = after;
      scheduleOverlay();
    });

    if (!textInput) return;
    textInput.addEventListener("focus", () => {
      base = snapStyle(el);
    });
    textInput.addEventListener("change", () => {
      const value = textInput.value.trim();
      if (value === "" || !isStyleValueValid(prop, value)) {
        showToast("Браузер не понимает такой цвет", "error");
        const cur = getComputed(el).getPropertyValue(prop);
        textInput.value = cur;
        const hex = toHex(cur);
        if (hex) picker.value = hex;
        base = snapStyle(el);
        return;
      }
      el.style.setProperty(prop, value, "important");
      const cur = getComputed(el).getPropertyValue(prop);
      const hex = toHex(cur);
      if (hex) picker.value = hex;
      const after = snapStyle(el);
      pushStyleHistory(el, base, after, "Стиль: " + prop);
      base = after;
      scheduleOverlay();
    });
  }

  function bindAttrInput(control, el, attr, label, trim) {
    let base = el.getAttribute(attr);
    control.addEventListener("focus", () => {
      base = el.getAttribute(attr);
    });
    control.addEventListener("change", () => {
      let val = trim ? control.value.trim() : control.value;
      if (val === "" && (attr === "href" || attr === "src" || attr === "target")) val = null;
      if (val === base) return;
      const oldVal = base;
      const newVal = val;
      if (newVal === null) el.removeAttribute(attr);
      else el.setAttribute(attr, newVal);
      base = newVal;
      pushHistory({
        label,
        element: el,
        undo() {
          if (oldVal === null) el.removeAttribute(attr);
          else el.setAttribute(attr, oldVal);
        },
        redo() {
          if (newVal === null) el.removeAttribute(attr);
          else el.setAttribute(attr, newVal);
        },
      });
      scheduleOverlay();
    });
  }

  // ───────────────────────── Панель: действия с текстом, HTML, CSS ─────────────────────────

  function applyTextFromPanel() {
    const el = getSelectedLive();
    if (!el) return;
    if (state.editing) finishTextEditing();
    if (state.editingField) finishFieldEditing();
    const ta = els.panelBody.querySelector("#textInput");
    if (!ta) return;

    if (isFormField(el)) {
      const oldValue = el.value;
      const newValue = ta.value;
      if (oldValue === newValue) {
        showToast("Значение не изменилось", "ok");
        return;
      }
      el.value = newValue;
      pushHistory({
        label: "Изменить значение",
        element: el,
        undo() {
          el.value = oldValue;
        },
        redo() {
          el.value = newValue;
        },
      });
      scheduleOverlay();
      showToast("Значение применено. Ctrl+Z — отменить.", "ok");
      return;
    }

    const oldText = getPanelText(el);
    const newText = ta.value;
    if (newText === oldText) {
      showToast("Текст не изменился", "ok");
      return;
    }
    const oldHTML = el.innerHTML;
    setPlainText(el, newText);
    const newHTML = el.innerHTML;
    if (oldHTML === newHTML) {
      showToast("Текст не изменился", "ok");
      return;
    }
    pushHistory({
      label: "Изменить текст",
      element: el,
      undo() {
        el.innerHTML = oldHTML;
      },
      redo() {
        el.innerHTML = newHTML;
      },
    });
    scheduleOverlay();
    renderPanel({ keepScroll: true });
    showToast("Текст применён. Ctrl+Z — отменить.", "ok");
  }

  function meaningfulNodes(parent) {
    return Array.from(parent.childNodes).filter((n) => {
      if (n.nodeType === 1) return true;
      if (n.nodeType === 3) return n.textContent.trim() !== "";
      return false;
    });
  }

  function parseHtmlElement(html, refEl) {
    if (refEl.namespaceURI === SVG_NS) {
      try {
        const doc = new DOMParser().parseFromString(`<svg xmlns="${SVG_NS}">${html}</svg>`, "image/svg+xml");
        if (doc.getElementsByTagName("parsererror").length) return null;
        const nodes = meaningfulNodes(doc.documentElement);
        if (nodes.length !== 1 || nodes[0].nodeType !== 1) return null;
        return document.importNode(nodes[0], true);
      } catch (_) {
        return null;
      }
    }

    const tag = refEl.tagName;
    const tpl = document.createElement("template");
    let root = tpl.content;
    if (tag === "TR") {
      tpl.innerHTML = `<table><tbody>${html}</tbody></table>`;
      root = tpl.content.querySelector("tbody");
    } else if (tag === "TD" || tag === "TH") {
      tpl.innerHTML = `<table><tbody><tr>${html}</tr></tbody></table>`;
      root = tpl.content.querySelector("tr");
    } else if (tag === "THEAD" || tag === "TBODY" || tag === "TFOOT" || tag === "CAPTION" || tag === "COLGROUP") {
      tpl.innerHTML = `<table>${html}</table>`;
      root = tpl.content.querySelector("table");
    } else if (tag === "COL") {
      tpl.innerHTML = `<table><colgroup>${html}</colgroup></table>`;
      root = tpl.content.querySelector("colgroup");
    } else if (tag === "LI") {
      tpl.innerHTML = `<ul>${html}</ul>`;
      root = tpl.content.querySelector("ul");
    } else if (tag === "DT" || tag === "DD") {
      tpl.innerHTML = `<dl>${html}</dl>`;
      root = tpl.content.querySelector("dl");
    } else if (tag === "OPTION" || tag === "OPTGROUP") {
      tpl.innerHTML = `<select>${html}</select>`;
      root = tpl.content.querySelector("select");
    } else if (tag === "SUMMARY") {
      tpl.innerHTML = `<details>${html}</details>`;
      root = tpl.content.querySelector("details");
    } else {
      tpl.innerHTML = html;
    }
    if (!root) return null;
    const nodes = meaningfulNodes(root);
    if (nodes.length !== 1 || nodes[0].nodeType !== 1) return null;
    return nodes[0];
  }

  function applyHtmlFromPanel() {
    const el = getSelectedLive();
    if (!el) return;
    if (state.editing || state.editingField) finishEditingAll();
    const ta = els.panelBody.querySelector("#htmlInput");
    if (!ta) return;
    const code = ta.value;

    if (el === document.body) {
      const oldHTML = el.innerHTML;
      const newHTML = code;
      if (oldHTML === newHTML) {
        showToast("HTML не изменился", "ok");
        return;
      }
      el.innerHTML = newHTML;
      pushHistory({
        label: "Изменить HTML страницы",
        element: el,
        undo() {
          el.innerHTML = oldHTML;
        },
        redo() {
          el.innerHTML = newHTML;
        },
      });
      scheduleOverlay();
      renderPanel({ keepScroll: true });
      showToast("HTML страницы применён. Ctrl+Z — отменить.", "ok");
      return;
    }

    const oldHTML = el.outerHTML;
    if (code.trim() === oldHTML.trim()) {
      showToast("HTML не изменился", "ok");
      return;
    }

    const newEl = parseHtmlElement(code.trim(), el);
    if (!newEl) {
      showToast("Нужен ровно один элемент. Например: <div class=\"box\">Привет</div>", "error");
      ta.focus();
      return;
    }
    if (["HTML", "HEAD", "BODY"].includes(newEl.tagName)) {
      showToast("Тег html, head или body здесь не подойдёт", "error");
      ta.focus();
      return;
    }
    const parent = el.parentNode;
    if (!parent) return;
    try {
      parent.replaceChild(newEl, el);
    } catch (err) {
      showToast("Не удалось применить HTML: " + (err && err.message ? err.message : "неизвестная ошибка"), "error");
      return;
    }

    const entry = {
      label: "Изменить HTML элемента",
      element: newEl,
      fallback: parent,
      undo() {
        if (newEl.parentNode) newEl.replaceWith(el);
        entry.element = el;
      },
      redo() {
        if (el.parentNode) el.replaceWith(newEl);
        entry.element = newEl;
      },
    };
    pushHistory(entry);
    state.selected = newEl;
    state.lastClick = null;
    updateOverlay();
    renderPanel({ keepScroll: true });
    updateToolbar();
    showToast("HTML применён. Ctrl+Z — отменить.", "ok");
  }

  function applyCustomProperty() {
    const el = getSelectedLive();
    if (!el) return;
    const propInput = els.panelBody.querySelector("#customProp");
    const valInput = els.panelBody.querySelector("#customVal");
    if (!propInput || !valInput) return;
    const prop = propInput.value.trim();
    const value = valInput.value.trim();

    if (!prop) {
      showToast("Напишите название CSS-свойства", "error");
      propInput.focus();
      return;
    }
    if (!/^(--[a-zA-Z0-9_-]+|-?[a-zA-Z][a-zA-Z0-9-]*)$/.test(prop)) {
      showToast("Неверное название CSS-свойства", "error");
      propInput.focus();
      return;
    }
    if (!value) {
      showToast("Напишите значение свойства", "error");
      valInput.focus();
      return;
    }
    if (!prop.startsWith("--") && !isStyleValueValid(prop, value)) {
      showToast("Браузер не понимает такое значение", "error");
      valInput.focus();
      return;
    }
    if (setStyleWithHistory(el, prop, value, "Своё CSS-свойство: " + prop)) {
      showToast("CSS: " + prop + " = " + value, "ok");
    } else {
      showToast("Значение уже такое", "ok");
    }
  }

  function shiftLayer(delta) {
    const el = getSelectedLive();
    if (!el) return;
    const z = parseInt(getComputed(el).zIndex, 10);
    const next = (Number.isFinite(z) ? z : 0) + delta;
    if (setStyleWithHistory(el, "z-index", String(next), "Слой: z-index")) {
      renderPanel({ keepScroll: true });
      showToast("z-index: " + next, "ok");
    } else {
      showToast("Слой не изменился", "ok");
    }
  }

  // ───────────────────────── Картинки и панель ─────────────────────────

  function setPanelHidden(hidden) {
    state.panelHidden = !!hidden;
    if (els.panel) setBoxClass(els.panel, "hidden", state.panelHidden);
    updateToolbar();
    if (!state.panelHidden && state.active) renderPanel({ keepScroll: false });
  }

  function openImagePanel() {
    state.tab = "image";
    if (state.panelHidden) setPanelHidden(false);
    else if (state.active) renderPanel({ keepScroll: false });
    updateToolbar();
  }

  function isSvgImage(el) {
    return !!el && el.namespaceURI === SVG_NS && String(el.localName || "").toLowerCase() === "image";
  }

  function isImageLike(el) {
    if (!el) return false;
    if (el.tagName === "IMG") return true;
    if (el.tagName === "INPUT" && el.type === "image") return true;
    return isSvgImage(el);
  }

  function absoluteUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      return new URL(raw, document.baseURI).href;
    } catch (_) {
      return raw;
    }
  }

  function getImageSource(el) {
    if (!el) return "";
    if (isSvgImage(el)) {
      return absoluteUrl(el.getAttribute("href") || el.getAttributeNS(XLINK_NS, "href") || "");
    }
    if (el.tagName === "IMG") {
      const parentPicture = el.parentElement && el.parentElement.tagName === "PICTURE" ? el.parentElement : null;
      const ownSrcset = (el.getAttribute("srcset") || "").trim();
      const pictureSource = parentPicture ? parentPicture.querySelector("source[srcset], source[media]") : null;
      if (ownSrcset || pictureSource) {
        const cur = el.currentSrc || el.src || "";
        if (cur) return cur;
      }
      const raw = el.getAttribute("src") || "";
      if (raw) return absoluteUrl(raw);
      return el.currentSrc || el.src || "";
    }
    if (el.tagName === "INPUT" && el.type === "image") {
      const raw = el.getAttribute("src") || "";
      if (raw) return absoluteUrl(raw);
      return el.currentSrc || el.src || "";
    }
    return "";
  }

  function getBackgroundSource(el) {
    const cs = getComputed(el);
    if (!cs) return "";
    const v = cs.backgroundImage || "";
    if (!v || v === "none") return "";
    const m = v.match(/url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*))\s*\)/i);
    if (!m) return "";
    const raw = (m[1] ?? m[2] ?? m[3] ?? "").trim().replace(/\\(.)/g, "$1");
    return absoluteUrl(raw);
  }

  function normalizeMediaUrl(raw, kind = "image") {
    const value = String(raw || "").trim();
    const isVideo = kind === "video";
    const what = isVideo ? "видео" : "картинку";
    if (!value) return { error: "Вставьте ссылку на " + what };
    let u;
    try {
      u = new URL(value, document.baseURI);
    } catch (_) {
      return { error: "Это не похоже на ссылку" };
    }
    if (u.protocol === "data:") {
      const ok = isVideo ? /^data:video\//i.test(u.href) : /^data:image\//i.test(u.href);
      if (!ok) return { error: isVideo ? "Подойдёт только data:URL с видео" : "Подойдёт только data:URL с картинкой" };
      return { url: u.href };
    }
    if (!["http:", "https:", "blob:", "file:"].includes(u.protocol)) {
      return { error: isVideo ? "Нужна ссылка http(s)://, data:video/… или файл" : "Нужна ссылка http(s)://, data:image/… или файл" };
    }
    return { url: u.href };
  }

  function normalizeImageUrl(raw) {
    return normalizeMediaUrl(raw, "image");
  }

  function looksLikeImageUrl(raw) {
    const value = String(raw || "").trim();
    if (!value) return false;
    if (/^data:image\//i.test(value)) return true;
    try {
      const u = new URL(value, document.baseURI);
      if (/\.(gif|png|jpe?g|webp|svg|avif|bmp|ico|apng)$/i.test(u.pathname)) return true;
    } catch (_) {}
    return /\.(gif|png|jpe?g|webp|svg|avif|bmp|apng)(?:$|[?#&])/i.test(value);
  }

  function cssUrl(value) {
    return `url("${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]/g, "")}")`;
  }

  function formatBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1024) return n + " Б";
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0).replace(".", ",") + " КБ";
    return (n / 1048576).toFixed(1).replace(".", ",") + " МБ";
  }

  function dataUrlInfo(src) {
    const mime = (String(src).match(/^data:([^;,]+)/i) || [])[1] || "";
    const comma = src.indexOf(",");
    let bytes = 0;
    if (comma >= 0 && /;base64/i.test(src.slice(0, comma))) bytes = Math.floor(((src.length - comma - 1) * 3) / 4);
    else if (comma >= 0) bytes = src.length - comma - 1;
    const type = mime.startsWith("image/") ? mime.slice(6).replace("+xml", "").toUpperCase() : mime;
    return [type, formatBytes(bytes)].filter(Boolean).join(" · ");
  }

  function imagePreviewHtml(src, emptyText) {
    if (!src) return `<div class="img-preview none"><span>${esc(emptyText || "Картинки пока нет")}</span></div>`;
    if (/^data:/i.test(src)) {
      const info = dataUrlInfo(src);
      return `<div class="img-preview none">${icon("image", 24)}<span>Файл с компьютера${info ? " · " + esc(info) : ""}</span></div>`;
    }
    return `<div class="img-preview"><img src="${esc(src)}" alt=""></div>`;
  }

  function imageUrlValue(src) {
    return /^data:/i.test(src || "") ? "" : src || "";
  }

  function imageUrlPlaceholder(src, normal) {
    return /^data:/i.test(src || "") ? "Файл с компьютера. Вставьте ссылку, чтобы заменить." : normal;
  }

  const MIME_EXTENSIONS = {
    jpeg: "jpg", "svg+xml": "svg", "x-icon": "ico", quicktime: "mov", "x-matroska": "mkv", "x-msvideo": "avi",
    ogg: "ogv", mpeg: "mp3", "x-wav": "wav", "x-m4a": "m4a",
  };

  function extensionFromMime(mime) {
    const raw = String(mime || "").split(";")[0].trim().toLowerCase();
    if (!raw) return "";
    const slash = raw.indexOf("/");
    if (slash < 0) return "";
    const type = raw.slice(0, slash);
    const sub = raw.slice(slash + 1);
    if (!["image", "video", "audio"].includes(type)) return "";
    const ext = MIME_EXTENSIONS[sub] || sub.replace(/[^a-z0-9]/g, "");
    return ext ? "." + ext : "";
  }

  function imageExtension(url, fallback = ".png") {
    if (/^data:/i.test(url)) {
      const mime = (String(url).match(/^data:([^;,]+)/i) || [])[1] || "";
      return extensionFromMime(mime) || fallback;
    }
    try {
      const m = new URL(url, document.baseURI).pathname.match(/\.([a-z0-9]{2,5})$/i);
      if (m && /^(png|jpe?g|gif|webp|svg|avif|bmp|ico|mp4|m4v|webm|ogv|ogg|mov|mkv|mp3|wav|flac|aac|m4a)$/i.test(m[1])) {
        return "." + m[1].toLowerCase().replace("jpeg", "jpg");
      }
    } catch (_) {}
    return fallback;
  }

  function makeImageFilename(url, base, fallbackExt = ".png") {
    let name = "";
    try {
      if (!/^(data|blob):/i.test(url)) name = decodeURIComponent(new URL(url, document.baseURI).pathname.split("/").pop() || "");
    } catch (_) {}
    if (!name) name = String(base || "image").trim();
    name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 70) || "image";
    if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += imageExtension(url, fallbackExt);
    return name;
  }

  function snapshotAttrs(el, attrs) {
    return attrs.map(([ns, name]) => ({ ns, name, value: ns ? el.getAttributeNS(ns, name) : el.getAttribute(name) }));
  }

  function restoreAttrs(el, snap) {
    snap.forEach(({ ns, name, value }) => {
      try {
        if (value === null) {
          if (ns) el.removeAttributeNS(ns, name);
          else el.removeAttribute(name);
        } else if (ns) {
          el.setAttributeNS(ns, "xlink:" + name, value);
        } else {
          el.setAttribute(name, value);
        }
      } catch (_) {}
    });
  }

  function setImageElementSrc(el, url) {
    if (isSvgImage(el)) {
      el.setAttribute("href", url);
      if (el.hasAttributeNS(XLINK_NS, "href")) el.setAttributeNS(XLINK_NS, "xlink:href", url);
      return;
    }
    el.setAttribute("src", url);
    el.removeAttribute("srcset");
    el.removeAttribute("sizes");
  }

  function replacePictureImage(el, url, label) {
    const picture = el.parentElement;
    const parent = picture ? picture.parentNode : null;
    if (!parent) return false;
    const imgChildren = Array.from(picture.children).filter((c) => c.tagName === "IMG");
    const index = imgChildren.indexOf(el);
    const clonePic = picture.cloneNode(true);
    const cloneImgs = Array.from(clonePic.children).filter((c) => c.tagName === "IMG");
    const cloneImg = cloneImgs[index >= 0 ? index : 0];
    if (!cloneImg) return false;
    Array.from(clonePic.children).forEach((c) => {
      if (c.tagName === "SOURCE") c.remove();
    });
    setImageElementSrc(cloneImg, url);
    const entry = {
      label: label || "Заменить картинку",
      element: cloneImg,
      fallback: parent,
      undo() {
        if (clonePic.parentNode) clonePic.replaceWith(picture);
        entry.element = el;
      },
      redo() {
        if (picture.parentNode) picture.replaceWith(clonePic);
        entry.element = cloneImg;
      },
    };
    try {
      parent.replaceChild(clonePic, picture);
    } catch (_) {
      showToast("Не удалось заменить картинку", "error");
      return false;
    }
    pushHistory(entry);
    state.selected = cloneImg;
    state.lastClick = null;
    updateOverlay();
    renderPanel({ keepScroll: true });
    updateToolbar();
    showToast("Картинка заменена. Ctrl+Z — отменить.", "ok");
    return true;
  }

  function replaceImageSource(el, url, label) {
    if (!el || !el.isConnected) return false;
    if (el.tagName === "IMG" && el.parentElement && el.parentElement.tagName === "PICTURE") {
      return replacePictureImage(el, url, label || "Заменить картинку");
    }
    const attrs = isSvgImage(el) ? [[XLINK_NS, "href"], [null, "href"]] : [[null, "src"], [null, "srcset"], [null, "sizes"]];
    const before = snapshotAttrs(el, attrs);
    setImageElementSrc(el, url);
    const after = snapshotAttrs(el, attrs);
    if (JSON.stringify(before) === JSON.stringify(after)) {
      showToast("Ссылка не изменилась", "ok");
      return false;
    }
    pushHistory({
      label: label || "Заменить картинку",
      element: el,
      undo() {
        restoreAttrs(el, before);
      },
      redo() {
        restoreAttrs(el, after);
      },
    });
    scheduleOverlay();
    renderPanel({ keepScroll: true });
    showToast("Картинка заменена. Ctrl+Z — отменить.", "ok");
    return true;
  }

  function applyImageUrlFromPanel() {
    const el = getSelectedLive();
    if (!el) return;
    const input = els.panelBody.querySelector("#imageUrl");
    if (!input) return;
    const norm = normalizeImageUrl(input.value);
    if (norm.error) {
      showToast(norm.error, "error");
      input.focus();
      return;
    }
    replaceImageSource(el, norm.url, "Заменить картинку по ссылке");
  }

  function applyBackgroundUrlFromPanel() {
    const el = getSelectedLive();
    if (!el) return;
    const input = els.panelBody.querySelector("#bgImageUrl");
    if (!input) return;
    const norm = normalizeImageUrl(input.value);
    if (norm.error) {
      showToast(norm.error, "error");
      input.focus();
      return;
    }
    if (setStyleWithHistory(el, "background-image", cssUrl(norm.url), "Фоновая картинка")) {
      scheduleOverlay();
      renderPanel({ keepScroll: true });
      showToast("Фоновая картинка заменена. Ctrl+Z — отменить.", "ok");
    } else {
      showToast("Ссылка не изменилась", "ok");
    }
  }

  function clearBackgroundImage() {
    const el = getSelectedLive();
    if (!el) return;
    if (setStyleWithHistory(el, "background-image", "none", "Убрать фоновую картинку")) {
      renderPanel({ keepScroll: true });
      showToast("Фоновая картинка убрана. Ctrl+Z — вернуть.", "ok");
    } else {
      showToast("Фоновой картинки уже нет", "ok");
    }
  }

  function isVideoElement(el) {
    return !!el && el.tagName === "VIDEO";
  }

  function getVideoSource(el) {
    if (!isVideoElement(el)) return "";
    const raw = el.getAttribute("src") || "";
    if (raw) return absoluteUrl(raw);
    const cur = el.currentSrc || el.src || "";
    if (cur) return cur;
    const source = Array.from(el.children).find((c) => c.tagName === "SOURCE" && (c.getAttribute("src") || ""));
    return source ? absoluteUrl(source.getAttribute("src") || "") : "";
  }

  function sourceTypeExtension(el) {
    const types = [];
    if (el) {
      const own = el.getAttribute("type");
      if (own) types.push(own);
      Array.from(el.children).forEach((c) => {
        if (c.tagName === "SOURCE" && c.getAttribute("type")) types.push(c.getAttribute("type"));
      });
    }
    for (const t of types) {
      const ext = extensionFromMime(t);
      if (ext) return ext;
    }
    return "";
  }

  function videoPreviewHtml(src) {
    if (!src) return `<div class="img-preview none"><span>У видео нет адреса</span></div>`;
    if (/^data:/i.test(src)) {
      const info = dataUrlInfo(src);
      return `<div class="img-preview none">${icon("image", 24)}<span>Файл с компьютера${info ? " · " + esc(info) : ""}</span></div>`;
    }
    return `<div class="video-preview"><video src="${esc(src)}" controls muted preload="metadata" playsinline></video></div>`;
  }

  function snapshotVideoSources(el) {
    return Array.from(el.children)
      .filter((c) => c.tagName === "SOURCE")
      .map((node) => ({ node, next: node.nextSibling }));
  }

  function removeVideoSources(el) {
    Array.from(el.children).forEach((c) => {
      if (c.tagName === "SOURCE") c.remove();
    });
  }

  function restoreVideoSources(el, snap) {
    snap.forEach(({ node, next }) => {
      try {
        el.insertBefore(node, next && next.parentNode === el ? next : null);
      } catch (_) {}
    });
  }

  function replaceVideoSource(el, url, label) {
    if (!el || !el.isConnected) return false;
    const oldSrc = el.getAttribute("src");
    const sources = snapshotVideoSources(el);
    removeVideoSources(el);
    el.setAttribute("src", url);
    const newSrc = el.getAttribute("src");
    if (oldSrc === newSrc && sources.length === 0) {
      showToast("Ссылка не изменилась", "ok");
      return false;
    }
    pushHistory({
      label: label || "Заменить видео",
      element: el,
      undo() {
        removeVideoSources(el);
        if (oldSrc === null) el.removeAttribute("src");
        else el.setAttribute("src", oldSrc);
        restoreVideoSources(el, sources);
      },
      redo() {
        removeVideoSources(el);
        el.setAttribute("src", newSrc);
      },
    });
    scheduleOverlay();
    renderPanel({ keepScroll: true });
    showToast("Видео заменено. Ctrl+Z — отменить.", "ok");
    return true;
  }

  function replaceVideoWithImage(el, url, label) {
    if (!el || !el.isConnected) return false;
    const parent = el.parentNode;
    if (!parent) return false;
    const img = document.createElement("img");
    ["id", "class", "style", "title", "width", "height", "dir", "lang", "role"].forEach((name) => {
      if (el.hasAttribute(name)) img.setAttribute(name, el.getAttribute(name));
    });
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith("aria-") || attr.name.startsWith("data-")) img.setAttribute(attr.name, attr.value);
    }
    img.setAttribute("src", url);
    img.setAttribute("alt", el.getAttribute("aria-label") || "");
    const entry = {
      label: label || "Заменить видео на картинку или GIF",
      element: img,
      fallback: parent,
      undo() {
        if (img.parentNode) img.replaceWith(el);
        entry.element = el;
      },
      redo() {
        if (el.parentNode) el.replaceWith(img);
        entry.element = img;
      },
    };
    try {
      parent.replaceChild(img, el);
    } catch (_) {
      showToast("Не удалось заменить видео на картинку", "error");
      return false;
    }
    pushHistory(entry);
    state.selected = img;
    state.lastClick = null;
    state.tab = "image";
    updateOverlay();
    renderPanel({ keepScroll: true });
    updateToolbar();
    showToast("Картинка или GIF вставлены вместо видео и теперь двигаются. Ctrl+Z — вернуть видео.", "ok");
    return true;
  }

  function applyVideoUrlFromPanel() {
    const el = getSelectedLive();
    if (!el || !isVideoElement(el)) return;
    const input = els.panelBody.querySelector("#videoUrl");
    if (!input) return;
    const raw = input.value.trim();
    if (looksLikeImageUrl(raw)) {
      const imgNorm = normalizeMediaUrl(raw, "image");
      if (imgNorm.error) {
        showToast(imgNorm.error, "error");
        input.focus();
        return;
      }
      replaceVideoWithImage(el, imgNorm.url, "Заменить видео на GIF или картинку");
      return;
    }
    const norm = normalizeMediaUrl(raw, "video");
    if (norm.error) {
      showToast(norm.error, "error");
      input.focus();
      return;
    }
    replaceVideoSource(el, norm.url, "Заменить видео по ссылке");
  }

  function canContainInsertedImage(el) {
    if (!el || el === document.documentElement) return false;
    if (VOID_NO_TEXT.has(el.tagName)) return false;
    if (el.tagName === "PICTURE") return false;
    if (el.namespaceURI === SVG_NS) return false;
    return true;
  }

  function insertTargetInfo(what = "Картинка") {
    const el = getSelectedLive();
    if (!el) return { hint: `${what} встанет в конец страницы.` };
    const tag = el.tagName.toLowerCase();
    if (canContainInsertedImage(el)) return { hint: `${what} встанет внутрь выбранного элемента <${tag}>.` };
    return { hint: `${what} встанет сразу после выбранного элемента <${tag}>.` };
  }

  function insertNodeIntoPage(node, label) {
    const selected = getSelectedLive();
    let parent;
    let where;
    let before = null;
    if (!selected) {
      parent = document.body;
      where = "inside";
    } else if (canContainInsertedImage(selected)) {
      parent = selected;
      where = "inside";
    } else {
      parent = selected.parentNode || document.body;
      where = "after";
      before = selected.nextSibling;
    }
    try {
      parent.insertBefore(node, where === "after" ? before : null);
    } catch (_) {
      parent = document.body;
      where = "inside";
      before = null;
      parent.appendChild(node);
    }

    pushHistory({
      label,
      element: node,
      fallback: parent === document.documentElement ? document.body : parent,
      undo() {
        node.remove();
      },
      redo() {
        parent.insertBefore(node, where === "inside" ? null : before && before.parentNode === parent ? before : null);
      },
    });
    state.lastClick = null;
    state.tab = "image";
    selectElement(node);
    updateToolbar();
  }

  function insertImageIntoPage(url, alt) {
    const img = document.createElement("img");
    img.setAttribute("src", url);
    img.setAttribute("alt", alt || "");
    img.style.setProperty("max-width", "100%");
    img.style.setProperty("height", "auto");
    insertNodeIntoPage(img, "Вставить картинку");
    showToast("Картинка вставлена. Её можно двигать и менять размер.", "ok");
  }

  function insertImageFromPanelUrl() {
    const urlInput = els.panelBody.querySelector("#imgInsertUrl");
    if (!urlInput) return;
    const norm = normalizeImageUrl(urlInput.value);
    if (norm.error) {
      showToast(norm.error, "error");
      urlInput.focus();
      return;
    }
    const altInput = els.panelBody.querySelector("#imgInsertAlt");
    insertImageIntoPage(norm.url, altInput ? altInput.value.trim() : "");
  }

  function insertVideoIntoPage(url, downloadName) {
    const video = document.createElement("video");
    video.setAttribute("src", url);
    video.setAttribute("controls", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("preload", "metadata");
    video.style.setProperty("max-width", "100%");
    video.style.setProperty("height", "auto");
    if (downloadName) mediaFileNames.set(url, downloadName);
    insertNodeIntoPage(video, "Вставить видео");
    showToast("Видео вставлено. Его можно двигать и менять размер.", "ok");
  }

  function insertVideoFromPanelUrl() {
    const input = els.panelBody.querySelector("#videoInsertUrl");
    if (!input) return;
    const raw = input.value.trim();
    if (looksLikeImageUrl(raw)) {
      const imgNorm = normalizeMediaUrl(raw, "image");
      if (imgNorm.error) {
        showToast(imgNorm.error, "error");
        input.focus();
        return;
      }
      insertImageIntoPage(imgNorm.url, "");
      return;
    }
    const norm = normalizeMediaUrl(raw, "video");
    if (norm.error) {
      showToast(norm.error, "error");
      input.focus();
      return;
    }
    insertVideoIntoPage(norm.url, "");
  }

  function checkVideoFile(file) {
    if (!file) throw new Error("Файл не выбран");
    const type = String(file.type || "");
    const name = file.name || "";
    const okType = type.startsWith("video/") || ((!type || type === "application/octet-stream") && /\.(mp4|m4v|webm|ogv|ogg|mov|mkv)$/i.test(name));
    if (!okType) throw new Error("Это не видео. Выберите MP4, WebM, OGG или MOV.");
    if (file.size > MAX_VIDEO_FILE) throw new Error("Видео больше 250 МБ. Выберите файл поменьше.");
  }

  function replaceVideoFromFile(input, el) {
    let blobUrl = "";
    try {
      const file = input.files && input.files[0];
      if (isImageFile(file)) {
        readImageFile(file)
          .then((dataUrl) => {
            if (!state.active) return;
            if (!el.isConnected) {
              showToast("Элемент уже удалён со страницы", "error");
              return;
            }
            replaceVideoWithImage(el, dataUrl, "Заменить видео на GIF или картинку файлом");
          })
          .catch((e) => showToast((e && e.message) || "Не удалось прочитать файл", "error"));
        return;
      }
      checkVideoFile(file);
      blobUrl = URL.createObjectURL(file);
      if (!state.active) {
        URL.revokeObjectURL(blobUrl);
        return;
      }
      if (!el.isConnected) {
        URL.revokeObjectURL(blobUrl);
        showToast("Элемент уже удалён со страницы", "error");
        return;
      }
      mediaFileNames.set(blobUrl, file.name || "video");
      if (!replaceVideoSource(el, blobUrl, "Заменить видео файлом")) {
        URL.revokeObjectURL(blobUrl);
        mediaFileNames.delete(blobUrl);
      }
    } catch (e) {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      showToast((e && e.message) || "Не удалось открыть видео", "error");
    } finally {
      try {
        input.value = "";
      } catch (_) {}
    }
  }

  function insertVideoFromFile(input) {
    let blobUrl = "";
    try {
      const file = input.files && input.files[0];
      if (isImageFile(file)) {
        readImageFile(file)
          .then((dataUrl) => {
            if (!state.active) return;
            insertImageIntoPage(dataUrl, "");
          })
          .catch((e) => showToast((e && e.message) || "Не удалось прочитать файл", "error"));
        return;
      }
      checkVideoFile(file);
      blobUrl = URL.createObjectURL(file);
      if (!state.active) {
        URL.revokeObjectURL(blobUrl);
        return;
      }
      const name = file.name || "video";
      mediaFileNames.set(blobUrl, name);
      insertVideoIntoPage(blobUrl, name);
    } catch (e) {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      showToast((e && e.message) || "Не удалось открыть видео", "error");
    } finally {
      try {
        input.value = "";
      } catch (_) {}
    }
  }

  function isImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith("image/")) return true;
    return /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(file.name || "") && (!file.type || file.type === "application/octet-stream");
  }

  function readImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file) {
        reject(new Error("Файл не выбран"));
        return;
      }
      if (!isImageFile(file)) {
        reject(new Error("Это не картинка. Выберите PNG, JPG, GIF, WebP или SVG."));
        return;
      }
      if (file.size > MAX_IMAGE_FILE) {
        reject(new Error("Файл больше 20 МБ. Выберите картинку поменьше."));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
      reader.readAsDataURL(file);
    });
  }

  async function replaceImageFromFile(input, el) {
    try {
      const dataUrl = await readImageFile(input.files && input.files[0]);
      if (!state.active) return;
      if (!el.isConnected) {
        showToast("Элемент уже удалён со страницы", "error");
        return;
      }
      replaceImageSource(el, dataUrl, "Заменить картинку файлом");
    } catch (e) {
      showToast((e && e.message) || "Не удалось прочитать файл", "error");
    } finally {
      try {
        input.value = "";
      } catch (_) {}
    }
  }

  async function replaceBackgroundFromFile(input, el) {
    try {
      const dataUrl = await readImageFile(input.files && input.files[0]);
      if (!state.active) return;
      if (!el.isConnected) {
        showToast("Элемент уже удалён со страницы", "error");
        return;
      }
      if (setStyleWithHistory(el, "background-image", cssUrl(dataUrl), "Фоновая картинка из файла")) {
        scheduleOverlay();
        renderPanel({ keepScroll: true });
        showToast("Фоновая картинка заменена файлом. Ctrl+Z — отменить.", "ok");
      }
    } catch (e) {
      showToast((e && e.message) || "Не удалось прочитать файл", "error");
    } finally {
      try {
        input.value = "";
      } catch (_) {}
    }
  }

  async function insertImageFromFile(input) {
    try {
      const dataUrl = await readImageFile(input.files && input.files[0]);
      if (!state.active) return;
      const altInput = els.panelBody.querySelector("#imgInsertAlt");
      insertImageIntoPage(dataUrl, altInput ? altInput.value.trim() : "");
    } catch (e) {
      showToast((e && e.message) || "Не удалось прочитать файл", "error");
    } finally {
      try {
        input.value = "";
      } catch (_) {}
    }
  }

  function sendBackgroundMessage(message) {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve({ ok: false, error: "Скачивание работает только внутри расширения" });
        return;
      }
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const err = chrome.runtime.lastError;
          if (err) resolve({ ok: false, error: err.message || "Нет связи с расширением" });
          else resolve(response || { ok: false, error: "Расширение не ответило" });
        });
      } catch (e) {
        resolve({ ok: false, error: (e && e.message) || String(e) });
      }
    });
  }

  async function blobUrlToDataUrl(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    return await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error("Не удалось прочитать файл"));
      fr.readAsDataURL(blob);
    });
  }

  function downloadViaAnchor(url, filename) {
    let a = null;
    try {
      a = document.createElement("a");
      a.href = url;
      a.download = filename || "";
      a.rel = "noopener";
      a.style.display = "none";
      shadow.appendChild(a);
      a.click();
      a.remove();
      return true;
    } catch (_) {
      if (a) a.remove();
      return false;
    }
  }

  async function downloadMediaSource(src, filename) {
    if (/^blob:/i.test(src) && downloadViaAnchor(src, filename)) {
      showToast("Скачивание началось: " + filename, "ok");
      return;
    }
    let target = src;
    try {
      if (/^blob:/i.test(src)) target = await blobUrlToDataUrl(src);
    } catch (e) {
      showToast("Не удалось прочитать файл: " + ((e && e.message) || "ошибка"), "error");
      return;
    }
    const res = await sendBackgroundMessage({ type: "site-editor:download-media", url: target, filename });
    if (res && res.ok) showToast("Скачивание началось: " + filename, "ok");
    else showToast("Не удалось скачать: " + ((res && res.error) || "ошибка"), "error");
  }

  async function downloadImage(src, baseName) {
    if (!src) {
      showToast("У картинки нет ссылки для скачивания", "error");
      return;
    }
    const filename = makeImageFilename(src, baseName || "image");
    await downloadMediaSource(src, filename);
  }

  async function downloadVideoFromElement(el) {
    const src = getVideoSource(el);
    if (!src) {
      showToast("У видео нет ссылки для скачивания", "error");
      return;
    }
    const fallbackExt = sourceTypeExtension(el) || ".mp4";
    const supplied = /^blob:/i.test(src) ? mediaFileNames.get(src) || "" : "";
    let filename;
    if (supplied) {
      filename = supplied.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 70) || "video";
      if (!/\.[a-z0-9]{2,5}$/i.test(filename)) filename += fallbackExt;
    } else {
      const base = (el.getAttribute("aria-label") || "").trim() || "video";
      filename = makeImageFilename(src, base, fallbackExt);
    }
    await downloadMediaSource(src, filename);
  }

  async function copyImageLink(src, what = "картинку") {
    if (!src) {
      showToast(what === "видео" ? "У видео нет ссылки" : "У картинки нет ссылки", "error");
      return;
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(src);
      ok = true;
    } catch (_) {}
    if (!ok) {
      let ta = null;
      try {
        ta = document.createElement("textarea");
        ta.value = src;
        ta.setAttribute("readonly", "");
        ta.style.cssText = "position:fixed !important;left:-9999px !important;top:0 !important;width:1px !important;height:1px !important;opacity:0 !important;";
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, src.length);
        ok = !!document.execCommand("copy");
      } catch (_) {
        ok = false;
      } finally {
        if (ta) ta.remove();
      }
    }
    showToast(ok ? `Ссылка на ${what} скопирована` : "Не удалось скопировать ссылку. Попробуйте ещё раз.", ok ? "ok" : "error");
  }

  // ───────────────────────── События страницы ─────────────────────────

  function onDocPointerMove(e) {
    if (!state.active || state.drag) return;
    if (isUiEvent(e) || state.editing || state.editingField) {
      if (state.hoverTarget) {
        state.hoverTarget = null;
        scheduleOverlay();
      }
      return;
    }
    const el = pickElement(e.target);
    const next = el && el !== state.selected ? el : null;
    if (next !== state.hoverTarget) {
      state.hoverTarget = next;
      scheduleOverlay();
    }
  }

  function onDocPointerDown(e) {
    if (!state.active || isUiEvent(e)) return;

    if (state.editing || state.editingField) {
      if (inEditingTarget(e.target)) return;
      finishEditingAll();
    }

    blurPanelFocus();

    if (e.button !== 0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }

    e.preventDefault();
    e.stopImmediatePropagation();

    const el = pickElement(e.target);
    if (!el) return;
    const now = performance.now();
    const last = state.lastClick;
    selectElement(el);
    if (last && last.el === el && now - last.time < 380) {
      state.lastClick = null;
      startTextEditing(el);
    } else {
      state.lastClick = { el, time: now };
    }
  }

  function blockPageEvent(e) {
    if (!state.active || isUiEvent(e)) return;
    if (blockRuntime.siteClicking) return;
    if ((state.editing || state.editingField) && inEditingTarget(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function onKeyDown(e) {
    if (!state.active) return;
    if (isUiEvent(e)) return;

    if (state.editing) {
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopImmediatePropagation();
        finishTextEditing();
      } else {
        e.stopImmediatePropagation();
      }
      return;
    }

    if (state.editingField) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        finishFieldEditing();
      } else if (e.key === "Tab") {
        finishFieldEditing();
      }
      return;
    }

    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key;

    if (ctrl && !e.altKey && ["z", "Z", "я", "Я"].includes(key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (ctrl && !e.altKey && ["y", "Y", "н", "Н"].includes(key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      redo();
      return;
    }
    if (ctrl && !e.altKey && ["d", "D", "в", "В"].includes(key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      duplicateSelected();
      return;
    }

    if (key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (state.selected) selectElement(null);
      else if (state.tab === "image" && !state.panelHidden) {
        state.tab = "text";
        renderPanel({ keepScroll: false });
        updateToolbar();
      } else setActive(false);
      return;
    }
    if (key === "Delete" || key === "Backspace") {
      if (state.selected) {
        e.preventDefault();
        e.stopImmediatePropagation();
        deleteSelected();
      }
      return;
    }
    if (key === "Enter") {
      if (state.selected) {
        e.preventDefault();
        e.stopImmediatePropagation();
        startTextEditing(state.selected);
      }
      return;
    }
    if (e.altKey && key === "ArrowUp") {
      e.preventDefault();
      e.stopImmediatePropagation();
      selectParent();
      return;
    }
    if (e.altKey && key === "ArrowDown") {
      e.preventDefault();
      e.stopImmediatePropagation();
      selectFirstChild();
      return;
    }
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key) && !e.altKey) {
      if (state.selected) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = e.shiftKey ? 10 : 1;
        const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
        const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
        nudgeSelected(dx, dy);
      }
      return;
    }

    // Не мешаем перезагрузке и вкладкам браузера.
    const isReload = key === "F5" || (ctrl && ["r", "R", "к", "К"].includes(key));
    const isDevtools = key === "F12";
    const isBrowserTab = ctrl && !e.shiftKey && ["w", "W", "t", "T", "n", "N", "l", "L", "ц", "Ц", "е", "Е", "т", "Т", "д", "Д"].includes(key);
    if (isReload || isDevtools || isBrowserTab) return;

    if (!ctrl && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  function onWindowBlur() {
    if (!state.active) return;
    if (state.editing || state.editingField) finishEditingAll();
  }

  // ───────────────────────── Блочное программирование ─────────────────────────

  const BW_GROUPS = [
    ["window", "Окно и экран"],
    ["site", "Что сделать с сайтом"],
    ["time", "Пауза"],
  ];

  const BW_BUTTON_ACTIONS = [
    ["close", "закрыть окно"],
    ["message", "показать сообщение"],
    ["link", "открыть ссылку"],
    ["site-click", "нажать на элемент сайта"],
    ["site-scroll", "прокрутить к элементу сайта"],
    ["site-select", "выбрать элемент в редакторе"],
  ];

  const BW_SELECTOR_FIELD = { key: "selector", kind: "text", def: "", wide: true, placeholder: "CSS-селектор или @selected" };

  const BW_DEFS = {
    show_app: {
      group: "window", tone: "blue", title: "показать окно",
      fields: [{ key: "mode", kind: "select", pre: "режим", def: "full", options: [["full", "на весь экран"], ["float", "плавающее окно"]] }],
    },
    set_bg: {
      group: "window", tone: "blue", title: "фон окна",
      fields: [{ key: "color", kind: "color", def: "#0f172a" }],
    },
    heading: {
      group: "window", tone: "blue", title: "заголовок",
      fields: [{ key: "text", kind: "text", wide: true, def: "Мой заголовок", placeholder: "Текст заголовка" }],
    },
    text: {
      group: "window", tone: "blue", title: "надпись",
      fields: [
        { key: "text", kind: "text", wide: true, def: "Привет!", placeholder: "Текст" },
        { key: "color", kind: "color", def: "#e2e8f0" },
        { key: "size", kind: "number", def: 18, min: 8, max: 120, suffix: "px" },
      ],
    },
    button: {
      group: "window", tone: "blue", title: "кнопка",
      fields: [
        { key: "text", kind: "text", def: "Нажми меня", placeholder: "Надпись на кнопке" },
        { key: "action", kind: "select", pre: "действие", def: "message", options: BW_BUTTON_ACTIONS },
        { key: "value", kind: "text", wide: true, def: "Привет!", placeholder: "текст, ссылка или селектор" },
      ],
    },
    image: {
      group: "window", tone: "blue", title: "картинка или GIF",
      fields: [
        { key: "url", kind: "text", wide: true, def: "", placeholder: "https://... или /photo.png" },
        { key: "width", kind: "number", def: 60, min: 5, max: 100, suffix: "%" },
      ],
    },
    video: {
      group: "window", tone: "blue", title: "видео",
      fields: [
        { key: "url", kind: "text", wide: true, def: "", placeholder: "https://... или /clip.mp4" },
        { key: "width", kind: "number", def: 70, min: 5, max: 100, suffix: "%" },
      ],
    },
    close_app: { group: "window", tone: "blue", title: "закрыть окно", fields: [] },
    wait: {
      group: "time", tone: "purple", title: "подождать",
      fields: [{ key: "seconds", kind: "number", def: 1, min: 0, max: 60, step: 0.5, suffix: "сек" }],
    },
    site_hide: { group: "site", tone: "green", title: "скрыть на сайте", fields: [BW_SELECTOR_FIELD] },
    site_show: { group: "site", tone: "green", title: "показать на сайте", fields: [BW_SELECTOR_FIELD] },
    site_text: {
      group: "site", tone: "green", title: "заменить текст на сайте",
      fields: [BW_SELECTOR_FIELD, { key: "text", kind: "text", wide: true, def: "", placeholder: "Новый текст" }],
    },
    site_style: {
      group: "site", tone: "green", title: "изменить стиль на сайте",
      fields: [
        BW_SELECTOR_FIELD,
        { key: "property", kind: "text", pre: "свойство", def: "background-color", placeholder: "color" },
        { key: "value", kind: "text", pre: "=", def: "#fde047", placeholder: "значение" },
      ],
    },
    site_scroll: { group: "site", tone: "green", title: "прокрутить к элементу", fields: [BW_SELECTOR_FIELD] },
    site_click: { group: "site", tone: "green", title: "нажать на элемент сайта", fields: [BW_SELECTOR_FIELD] },
  };

  function bwSafeColor(value) {
    return toHex(value) || "#8b5cf6";
  }

  function bwHexAlpha(hex, alpha) {
    const h = bwSafeColor(hex);
    const r = parseInt(h.slice(1, 3), 16);
    const g = parseInt(h.slice(3, 5), 16);
    const b = parseInt(h.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function bwClampNumber(value, min, max, fallback) {
    const n = parseFloat(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function bwMakeId(prefix) {
    return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function bwDefaultParams(type) {
    const def = BW_DEFS[type];
    const params = {};
    if (!def) return params;
    def.fields.forEach((f) => {
      params[f.key] = f.def !== undefined ? f.def : "";
    });
    return params;
  }

  function bwMakeBlock(type, ref) {
    if (type === "call") return { type: "call", params: { ref: String(ref || "") } };
    if (!BW_DEFS[type]) return null;
    return { type, params: bwDefaultParams(type) };
  }

  function findCustom(id) {
    return state.bwCustoms.find((c) => c.id === id) || null;
  }

  function currentBwBlocks() {
    if (state.bwMode === "custom" && state.bwDraftCustom) return state.bwDraftCustom.blocks;
    return state.bwProgram;
  }

  // ── Сохранение своих блоков и программ в расширении ──

  function bwStorageArea() {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) return chrome.storage.local;
    } catch (_) {}
    return null;
  }

  function bwReadLastError() {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime) return chrome.runtime.lastError;
    } catch (_) {}
    return null;
  }

  function sanitizeBwBlocks(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    raw.slice(0, 300).forEach((b) => {
      if (!b || typeof b !== "object") return;
      const type = String(b.type || "");
      if (type === "call") {
        out.push({ type: "call", params: { ref: String((b.params && b.params.ref) || "") } });
        return;
      }
      const def = BW_DEFS[type];
      if (!def) return;
      const src = b.params && typeof b.params === "object" ? b.params : {};
      const params = bwDefaultParams(type);
      def.fields.forEach((f) => {
        if (typeof src[f.key] === "string" || typeof src[f.key] === "number") params[f.key] = String(src[f.key]);
      });
      out.push({ type, params });
    });
    return out;
  }

  function sanitizeBwCustoms(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    raw.slice(0, 100).forEach((c) => {
      if (!c || typeof c !== "object") return;
      const id = String(c.id || "").trim();
      const name = String(c.name || "").trim();
      if (!id || !name || seen.has(id)) return;
      seen.add(id);
      out.push({ id, name: name.slice(0, 60), color: bwSafeColor(c.color), blocks: sanitizeBwBlocks(c.blocks) });
    });
    return out;
  }

  function sanitizeBwPrograms(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    raw.slice(0, 100).forEach((p) => {
      if (!p || typeof p !== "object") return;
      const id = String(p.id || "").trim();
      const name = String(p.name || "").trim();
      if (!id || !name || seen.has(id)) return;
      seen.add(id);
      out.push({ id, name: name.slice(0, 60), blocks: sanitizeBwBlocks(p.blocks) });
    });
    return out;
  }

  function loadBlockStorage() {
    const area = bwStorageArea();
    if (!area) return;
    try {
      area.get(["siteEditorBlocksV1", "siteEditorProgramsV1", "siteEditorDraftV1"], (data) => {
        if (bwReadLastError()) return;
        if (state.bwTouched) return;
        applyLoadedBlockStorage(data || {});
      });
    } catch (_) {}
  }

  function applyLoadedBlockStorage(data) {
    state.bwCustoms = sanitizeBwCustoms(data.siteEditorBlocksV1);
    state.bwSavedPrograms = sanitizeBwPrograms(data.siteEditorProgramsV1);
    const draft = data.siteEditorDraftV1 && typeof data.siteEditorDraftV1 === "object" ? data.siteEditorDraftV1 : null;
    if (draft) {
      if (Array.isArray(draft.blocks)) state.bwProgram = sanitizeBwBlocks(draft.blocks);
      if (typeof draft.name === "string") state.bwProgName = draft.name;
    }
    if (state.workspaceOpen) {
      renderSavedPrograms();
      renderBwWorkspace();
    }
  }

  function scheduleBlockStorageSave() {
    state.bwTouched = true;
    clearTimeout(bwStorageTimer);
    bwStorageTimer = setTimeout(saveBlockStorageNow, 250);
  }

  function saveBlockStorageNow() {
    const area = bwStorageArea();
    if (!area) return;
    try {
      area.set(
        {
          siteEditorBlocksV1: state.bwCustoms,
          siteEditorProgramsV1: state.bwSavedPrograms,
          siteEditorDraftV1: { name: state.bwProgName || "", blocks: state.bwProgram },
        },
        () => {
          bwReadLastError();
        }
      );
    } catch (_) {}
  }

  // ── Отрисовка мастерской ──

  function bwFieldHtml(f, params) {
    const raw = params[f.key] !== undefined && params[f.key] !== null ? String(params[f.key]) : String(f.def !== undefined ? f.def : "");
    const pre = f.pre ? `<span class="bw-pre">${esc(f.pre)}</span>` : "";
    const post = f.suffix ? `<span class="bw-pre">${esc(f.suffix)}</span>` : "";
    if (f.kind === "select") {
      const options = f.options
        .map(([v, l]) => `<option value="${esc(v)}"${raw === String(v) ? " selected" : ""}>${esc(l)}</option>`)
        .join("");
      return `${pre}<select class="bw-in bw-sel" data-field="${esc(f.key)}" title="${esc(f.key)}">${options}</select>${post}`;
    }
    if (f.kind === "color") {
      return `${pre}<input class="bw-color" type="color" data-field="${esc(f.key)}" value="${esc(toHex(raw) || "#0f172a")}" title="Цвет">${post}`;
    }
    if (f.kind === "number") {
      const extra = `${f.min !== undefined ? ` min="${f.min}"` : ""}${f.max !== undefined ? ` max="${f.max}"` : ""}${f.step !== undefined ? ` step="${f.step}"` : ""}`;
      return `${pre}<input class="bw-in bw-num" type="number" data-field="${esc(f.key)}" value="${esc(raw)}"${extra} autocomplete="off">${post}`;
    }
    return `${pre}<input class="bw-in${f.wide ? " bw-wide" : ""}" type="text" data-field="${esc(f.key)}" value="${esc(raw)}" placeholder="${esc(f.placeholder || "")}" spellcheck="false" autocomplete="off">${post}`;
  }

  function renderBwBlock(block, i, total) {
    if (!block || typeof block !== "object") return "";
    const tools = `<div class="bw-block-tools">
        <button class="bw-mini" type="button" data-bw="move-up" data-index="${i}" title="Выше" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="bw-mini" type="button" data-bw="move-down" data-index="${i}" title="Ниже" ${i === total - 1 ? "disabled" : ""}>↓</button>
        <button class="bw-mini danger" type="button" data-bw="del-block" data-index="${i}" title="Удалить блок">✕</button>
      </div>`;
    const grip = `<span class="bw-grip" draggable="true" data-block-index="${i}" title="Перетащить блок">⋮⋮</span>`;
    const params = block.params && typeof block.params === "object" ? block.params : {};
    if (block.type === "call") {
      const c = findCustom(String(params.ref || ""));
      const color = c ? bwSafeColor(c.color) : "#64748b";
      const label = c ? c.name : "блок удалён";
      return `<div class="bw-block tone-custom" data-block-index="${i}" style="border-left-color:${color}">
        ${grip}
        <div class="bw-block-main">
          <div class="bw-block-row"><span class="bw-block-name" style="color:${color}">мой блок</span><span class="bw-chip" style="background:${color}">${esc(label)}</span></div>
          ${tools}
        </div>
      </div>`;
    }
    const def = BW_DEFS[block.type];
    if (!def) {
      return `<div class="bw-block tone-unknown" data-block-index="${i}">
        ${grip}
        <div class="bw-block-main"><div class="bw-block-row"><span class="bw-block-name">неизвестный блок</span><span class="bw-pre">${esc(String(block.type || ""))}</span></div>${tools}</div>
      </div>`;
    }
    const fields = def.fields.map((f) => bwFieldHtml(f, params)).join("");
    return `<div class="bw-block tone-${def.tone}" data-block-index="${i}">
      ${grip}
      <div class="bw-block-main">
        <div class="bw-block-row"><span class="bw-block-name">${esc(def.title)}</span>${fields}</div>
        ${tools}
      </div>
    </div>`;
  }

  function renderBwPalette() {
    if (!els.bwPalette) return;
    let html = "";
    BW_GROUPS.forEach(([gid, gtitle]) => {
      html += `<div class="bw-group-title">${esc(gtitle)}</div>`;
      Object.entries(BW_DEFS).forEach(([type, def]) => {
        if (def.group !== gid) return;
        html += `<button class="bw-pal-item tone-${def.tone}" type="button" draggable="true" data-palette="${esc(type)}" title="Кликните или перетащите в программу">${esc(def.title)}</button>`;
      });
    });
    html += `<div class="bw-group-title">Мои блоки</div>`;
    html += `<button class="bw-pal-item bw-new-custom" type="button" data-bw="new-custom" title="Создать свой блок из блоков">＋ Новый блок</button>`;
    if (!state.bwCustoms.length) {
      html += `<p class="bw-hint">Своих блоков пока нет. Создайте блок — он сохранится в расширении и будет доступен на всех сайтах.</p>`;
    }
    state.bwCustoms.forEach((c) => {
      const color = bwSafeColor(c.color);
      const selfEditing = state.bwMode === "custom" && state.bwDraftCustom && state.bwDraftCustom.id === c.id;
      html += `<div class="bw-custom-item">
        <button class="bw-pal-item" type="button" draggable="true" data-palette="call" data-ref="${esc(c.id)}" style="background:${bwHexAlpha(color, 0.16)};border-color:${bwHexAlpha(color, 0.45)};color:#f8fafc" title="Кликните или перетащите в программу" ${selfEditing ? "disabled" : ""}>${esc(c.name)}</button>
        <button class="bw-mini" type="button" data-bw="edit-custom" data-id="${esc(c.id)}" title="Изменить блок">✎</button>
        <button class="bw-mini danger" type="button" data-bw="del-custom" data-id="${esc(c.id)}" title="Удалить блок">✕</button>
      </div>`;
    });
    html += `<p class="bw-hint">Свои блоки и программы сохраняются в расширении. На сайте правки живут до перезагрузки страницы.</p>`;
    els.bwPalette.innerHTML = html;
  }

  function renderBwScript() {
    if (!els.bwScript) return;
    const blocks = currentBwBlocks() || [];
    if (!blocks.length) {
      els.bwScript.innerHTML = `<div class="bw-empty">Пока пусто. Кликните по блоку слева или перетащите его сюда.</div>`;
      return;
    }
    els.bwScript.innerHTML = blocks.map((b, i) => renderBwBlock(b, i, blocks.length)).join("");
  }

  function syncBwBars() {
    if (!els.bwWorkspace) return;
    const customMode = state.bwMode === "custom" && !!state.bwDraftCustom;
    els.bwProgBar.hidden = customMode;
    els.bwCustomBar.hidden = !customMode;
    if (customMode) {
      const d = state.bwDraftCustom;
      if (els.bwCustomName.value !== (d.name || "")) els.bwCustomName.value = d.name || "";
      els.bwCustomColor.value = bwSafeColor(d.color);
      els.bwSubTitle.textContent = d.id ? "изменение своего блока" : "новый свой блок";
      els.bwCanvasTitle.textContent = d.id ? `Тело блока «${d.name || "без названия"}»` : "Тело нового блока";
      els.bwSaveCustom.textContent = d.id ? "Сохранить изменения" : "Сохранить блок";
    } else {
      if (els.bwProgName.value !== (state.bwProgName || "")) els.bwProgName.value = state.bwProgName || "";
      els.bwSubTitle.textContent = "программа";
      els.bwCanvasTitle.textContent = "Программа";
    }
  }

  function renderBwWorkspace() {
    if (!els.bwWorkspace) return;
    renderBwPalette();
    renderBwScript();
    syncBwBars();
  }

  function renderSavedPrograms() {
    if (!els.bwSavedProgs) return;
    const opts = [`<option value="">Сохранённые программы…</option>`];
    state.bwSavedPrograms.forEach((p) => opts.push(`<option value="${esc(p.id)}">${esc(p.name)}</option>`));
    els.bwSavedProgs.innerHTML = opts.join("");
    const keep = state.bwSelectedProg && state.bwSavedPrograms.some((p) => p.id === state.bwSelectedProg) ? state.bwSelectedProg : "";
    els.bwSavedProgs.value = keep;
    if (els.bwDelProg) els.bwDelProg.disabled = !keep;
  }

  // ── Мастерская: открытие, блоки, свои блоки, программы ──

  function updateBlockChrome() {
    if (els.bwRunbar) els.bwRunbar.hidden = !((blockRuntime.running || blockRuntime.stageVisible) && !state.workspaceOpen);
    if (els.bwStop) els.bwStop.disabled = !(blockRuntime.running || blockRuntime.stageVisible);
  }

  function openBlockWorkspace() {
    if (state.workspaceOpen || !els.bwWorkspace) return;
    if (state.editing || state.editingField) finishEditingAll();
    stopBlockProgram(false);
    state.workspaceOpen = true;
    state.bwMode = "program";
    state.bwDraftCustom = null;
    els.bwWorkspace.hidden = false;
    renderSavedPrograms();
    renderBwWorkspace();
    updateToolbar();
    updateBlockChrome();
  }

  function closeBlockWorkspace() {
    if (!state.workspaceOpen || !els.bwWorkspace) return;
    if (state.bwMode === "custom") {
      state.bwMode = "program";
      state.bwDraftCustom = null;
    }
    state.workspaceOpen = false;
    state.bwDrag = null;
    els.bwWorkspace.hidden = true;
    updateToolbar();
    updateBlockChrome();
  }

  function toggleBlockWorkspace() {
    if (state.workspaceOpen) closeBlockWorkspace();
    else openBlockWorkspace();
  }

  function addBlockFromPalette(type, ref) {
    const blocks = currentBwBlocks();
    if (!blocks) return;
    if (type === "call" && !findCustom(ref)) return;
    const block = bwMakeBlock(type, ref);
    if (!block) return;
    blocks.push(block);
    afterBwBlocksChanged();
  }

  function afterBwBlocksChanged() {
    renderBwScript();
    scheduleBlockStorageSave();
  }

  function applyBwField(input) {
    const card = input.closest("[data-block-index]");
    const blocks = currentBwBlocks();
    if (!card || !blocks) return;
    const block = blocks[Number(card.dataset.blockIndex)];
    if (!block) return;
    const key = input.dataset.field;
    if (!block.params || typeof block.params !== "object") block.params = {};
    block.params[key] = input.value;
    scheduleBlockStorageSave();
  }

  function onBwInput(e) {
    if (!state.workspaceOpen) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.id === "bwProgName") {
      state.bwProgName = t.value;
      scheduleBlockStorageSave();
      return;
    }
    if (t.id === "bwCustomName" && state.bwDraftCustom) {
      state.bwDraftCustom.name = t.value;
      els.bwCanvasTitle.textContent = state.bwDraftCustom.id ? `Тело блока «${t.value || "без названия"}»` : "Тело нового блока";
      return;
    }
    if (t.id === "bwCustomColor" && state.bwDraftCustom) {
      state.bwDraftCustom.color = t.value;
      return;
    }
    const field = t.closest("[data-field]");
    if (field) applyBwField(field);
  }

  function newCustomBlock() {
    state.bwMode = "custom";
    state.bwDraftCustom = { id: null, name: "", color: "#8b5cf6", blocks: [] };
    renderBwWorkspace();
  }

  function editCustomBlock(id) {
    const c = findCustom(id);
    if (!c) return;
    state.bwMode = "custom";
    state.bwDraftCustom = {
      id: c.id,
      name: c.name,
      color: bwSafeColor(c.color),
      blocks: JSON.parse(JSON.stringify(c.blocks || [])),
    };
    renderBwWorkspace();
  }

  function cancelCustomBlock() {
    state.bwMode = "program";
    state.bwDraftCustom = null;
    renderBwWorkspace();
  }

  function saveCustomBlock() {
    const draft = state.bwDraftCustom;
    if (!draft) return;
    const name = String(draft.name || "").trim();
    if (!name) {
      showToast("Введите название блока", "error");
      try {
        els.bwCustomName.focus();
      } catch (_) {}
      return;
    }
    const rec = {
      id: draft.id || bwMakeId("cb"),
      name: name.slice(0, 60),
      color: bwSafeColor(draft.color),
      blocks: JSON.parse(JSON.stringify(draft.blocks || [])),
    };
    const idx = state.bwCustoms.findIndex((c) => c.id === rec.id);
    if (idx >= 0) state.bwCustoms[idx] = rec;
    else state.bwCustoms.push(rec);
    state.bwMode = "program";
    state.bwDraftCustom = null;
    renderBwWorkspace();
    scheduleBlockStorageSave();
    showToast(idx >= 0 ? `Свой блок «${rec.name}» обновлён` : `Свой блок «${rec.name}» создан и сохранён`, "ok");
  }

  function deleteCustomBlock(id) {
    const c = findCustom(id);
    if (!c) return;
    state.bwCustoms = state.bwCustoms.filter((x) => x.id !== id);
    if (state.bwMode === "custom" && state.bwDraftCustom && state.bwDraftCustom.id === id) {
      state.bwMode = "program";
      state.bwDraftCustom = null;
      renderBwWorkspace();
    } else {
      renderBwPalette();
      renderBwScript();
    }
    scheduleBlockStorageSave();
    showToast(`Свой блок «${c.name}» удалён`, "ok");
  }

  function moveBwBlock(index, delta) {
    const blocks = currentBwBlocks();
    if (!blocks || !(index >= 0 && index < blocks.length)) return;
    const j = index + delta;
    if (j < 0 || j >= blocks.length) return;
    [blocks[index], blocks[j]] = [blocks[j], blocks[index]];
    afterBwBlocksChanged();
  }

  function removeBwBlock(index) {
    const blocks = currentBwBlocks();
    if (!blocks || !(index >= 0 && index < blocks.length)) return;
    blocks.splice(index, 1);
    afterBwBlocksChanged();
  }

  function saveProgramNamed() {
    if (state.bwMode !== "program") return;
    const name = String((els.bwProgName && els.bwProgName.value) || state.bwProgName || "").trim() || "Программа";
    state.bwProgName = name;
    els.bwProgName.value = name;
    let rec = state.bwSavedPrograms.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!rec) {
      rec = { id: bwMakeId("pr"), name: name.slice(0, 60), blocks: [] };
      state.bwSavedPrograms.push(rec);
    }
    rec.blocks = JSON.parse(JSON.stringify(state.bwProgram));
    state.bwSelectedProg = rec.id;
    renderSavedPrograms();
    scheduleBlockStorageSave();
    showToast(`Программа «${rec.name}» сохранена и доступна на других сайтах`, "ok");
  }

  function loadSavedProgram(id) {
    const rec = state.bwSavedPrograms.find((p) => p.id === id);
    if (!rec) return;
    state.bwMode = "program";
    state.bwDraftCustom = null;
    state.bwProgram = JSON.parse(JSON.stringify(rec.blocks || []));
    state.bwProgName = rec.name;
    state.bwSelectedProg = rec.id;
    renderBwWorkspace();
    renderSavedPrograms();
    scheduleBlockStorageSave();
    showToast(`Загружена программа «${rec.name}»`, "ok");
  }

  function deleteSavedProgram() {
    const id = els.bwSavedProgs.value;
    if (!id) return;
    const rec = state.bwSavedPrograms.find((p) => p.id === id);
    if (!rec) return;
    state.bwSavedPrograms = state.bwSavedPrograms.filter((p) => p.id !== id);
    if (state.bwSelectedProg === id) state.bwSelectedProg = "";
    renderSavedPrograms();
    scheduleBlockStorageSave();
    showToast(`Сохранённая программа «${rec.name}» удалена`, "ok");
  }

  function computeBwDropIndex(y) {
    if (!els.bwScript) return 0;
    const cards = Array.from(els.bwScript.querySelectorAll(".bw-block"));
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return cards.length;
  }

  // ── Запуск программы и окно на сайте ──

  function ensureStage() {
    if (!els.bwStage) return;
    if (els.bwStage.dataset.ready === "1") return;
    els.bwStage.innerHTML = `<div class="bw-win-head" id="bwWinHead">
        <span class="bw-win-title">Окно программы</span>
        <button class="bw-win-close" type="button" data-bw="win-close" title="Закрыть окно">✕</button>
      </div>
      <div class="bw-win-body" id="bwWinBody"></div>`;
    els.bwStage.dataset.ready = "1";
  }

  function bwWinBody() {
    ensureStage();
    return els.bwStage.querySelector("#bwWinBody");
  }

  function applyStageLook() {
    if (!els.bwStage) return;
    const stage = els.bwStage;
    const mode = blockRuntime.mode === "float" ? "float" : "full";
    stage.classList.toggle("open", !!blockRuntime.stageVisible);
    stage.classList.toggle("full", mode === "full");
    stage.classList.toggle("float", mode === "float");
    stage.style.background = blockRuntime.bg || "#0f172a";
    if (mode === "float" && blockRuntime.floatPos) {
      stage.style.left = blockRuntime.floatPos.left + "px";
      stage.style.top = blockRuntime.floatPos.top + "px";
      stage.style.transform = "none";
    } else {
      stage.style.left = "";
      stage.style.top = "";
      stage.style.transform = "";
    }
  }

  function showStage() {
    ensureStage();
    blockRuntime.stageVisible = true;
    applyStageLook();
    updateBlockChrome();
  }

  function hideStage(clear) {
    blockRuntime.stageVisible = false;
    if (els.bwStage) {
      els.bwStage.classList.remove("open");
      if (clear) {
        ensureStage();
        const body = els.bwStage.querySelector("#bwWinBody");
        if (body) body.innerHTML = "";
      }
    }
    updateBlockChrome();
  }

  function stopBlockProgram(notify) {
    blockRuntime.token++;
    const wasActive = blockRuntime.running || blockRuntime.stageVisible;
    blockRuntime.running = false;
    blockRuntime.floatPos = null;
    hideStage(true);
    if (notify && wasActive) showToast("Программа остановлена", "ok");
    updateBlockChrome();
  }

  function appendBwNote(text) {
    const p = document.createElement("p");
    p.className = "bw-p";
    p.style.color = "#94a3b8";
    p.style.fontSize = "13px";
    p.textContent = text;
    bwWinBody().appendChild(p);
  }

  function bwResolveSite(selector) {
    const raw = String(selector || "").trim();
    if (!raw || raw === "@selected") {
      const sel = getSelectedLive();
      if (!sel) showToast("Сначала выберите элемент в редакторе или укажите CSS-селектор", "error");
      return null;
    }
    let el = null;
    try {
      el = document.querySelector(raw);
    } catch (_) {
      showToast("Селектор записан с ошибкой: " + raw, "error");
      return null;
    }
    if (!el || el === host || (shadow && shadow.contains(el))) {
      showToast("Элемент не найден: " + raw, "error");
      return null;
    }
    return el;
  }

  function runBwButtonAction(action, value) {
    const raw = String(value || "").trim();
    if (action === "close") {
      hideStage(true);
      return;
    }
    if (action === "message") {
      showToast(raw || "Привет!", "ok");
      return;
    }
    if (action === "link") {
      if (!raw) {
        showToast("Укажите ссылку в поле значения кнопки", "error");
        return;
      }
      let url = raw;
      if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
      if (!/^(https?:|mailto:|tel:)/i.test(url)) {
        showToast("Можно открыть только ссылку http(s), mailto или tel", "error");
        return;
      }
      try {
        const mobile = window.__siteEditorMobile;
        if (mobile && typeof mobile.openLink === "function") mobile.openLink(url);
        else window.open(url, "_blank", "noopener,noreferrer");
      } catch (_) {}
      return;
    }
    if (action === "site-click") {
      const el = bwResolveSite(raw);
      if (!el) return;
      blockRuntime.siteClicking = true;
      try {
        if (typeof el.click === "function") el.click();
        else el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
      } catch (_) {}
      blockRuntime.siteClicking = false;
      return;
    }
    if (action === "site-scroll") {
      const el = bwResolveSite(raw);
      if (!el) return;
      try {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (_) {}
      return;
    }
    if (action === "site-select") {
      const el = bwResolveSite(raw);
      if (!el) return;
      stopBlockProgram(false);
      setPanelHidden(false);
      selectElement(el);
      showToast("Элемент выбран в редакторе", "ok");
    }
  }

  async function executeBwBlock(block, token, depth) {
    if (!block || typeof block !== "object") return;
    const params = block.params && typeof block.params === "object" ? block.params : {};
    switch (block.type) {
      case "show_app": {
        blockRuntime.mode = params.mode === "float" ? "float" : "full";
        blockRuntime.floatPos = null;
        showStage();
        return;
      }
      case "set_bg": {
        blockRuntime.bg = toHex(params.color) || "#0f172a";
        ensureStage();
        applyStageLook();
        return;
      }
      case "heading": {
        if (!blockRuntime.stageVisible) showStage();
        const h = document.createElement("h2");
        h.className = "bw-h";
        h.textContent = String(params.text || "Заголовок");
        bwWinBody().appendChild(h);
        return;
      }
      case "text": {
        if (!blockRuntime.stageVisible) showStage();
        const p = document.createElement("p");
        p.className = "bw-p";
        p.textContent = String(params.text !== undefined ? params.text : "");
        p.style.color = toHex(params.color) || "#e2e8f0";
        p.style.fontSize = bwClampNumber(params.size, 8, 120, 18) + "px";
        bwWinBody().appendChild(p);
        return;
      }
      case "button": {
        if (!blockRuntime.stageVisible) showStage();
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "bw-btn";
        btn.textContent = String(params.text || "Кнопка");
        const action = String(params.action || "message");
        const value = String(params.value !== undefined ? params.value : "");
        btn.addEventListener("click", () => runBwButtonAction(action, value));
        bwWinBody().appendChild(btn);
        return;
      }
      case "image": {
        if (!blockRuntime.stageVisible) showStage();
        const url = String(params.url || "").trim();
        if (!url) {
          appendBwNote("Картинка не добавлена: укажите ссылку в блоке «картинка или GIF».");
          return;
        }
        const img = document.createElement("img");
        img.className = "bw-img";
        img.alt = "";
        img.src = url;
        img.style.width = bwClampNumber(params.width, 5, 100, 60) + "%";
        img.addEventListener("error", () => {
          img.style.display = "none";
          appendBwNote("Картинка не загрузилась: " + url);
        }, { once: true });
        bwWinBody().appendChild(img);
        return;
      }
      case "video": {
        if (!blockRuntime.stageVisible) showStage();
        const url = String(params.url || "").trim();
        if (!url) {
          appendBwNote("Видео не добавлено: укажите ссылку в блоке «видео».");
          return;
        }
        const video = document.createElement("video");
        video.className = "bw-vid";
        video.controls = true;
        video.playsInline = true;
        video.src = url;
        video.style.width = bwClampNumber(params.width, 5, 100, 70) + "%";
        bwWinBody().appendChild(video);
        return;
      }
      case "close_app": {
        hideStage(true);
        return;
      }
      case "wait": {
        const ms = Math.round(bwClampNumber(params.seconds, 0, 60, 1) * 1000);
        if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
        return;
      }
      case "site_hide": {
        const el = bwResolveSite(params.selector);
        if (!el) return;
        if (setStyleWithHistory(el, "display", "none", "Блок: скрыть элемент")) {
          renderPanel({ keepScroll: true });
        }
        return;
      }
      case "site_show": {
        const el = bwResolveSite(params.selector);
        if (!el) return;
        if (setStyleWithHistory(el, "display", "revert", "Блок: показать элемент")) {
          renderPanel({ keepScroll: true });
        }
        return;
      }
      case "site_text": {
        const el = bwResolveSite(params.selector);
        if (!el) return;
        const next = String(params.text !== undefined ? params.text : "");
        if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
          const before = el.value;
          if (before === next) return;
          el.value = next;
          pushHistory({
            label: "Блок: текст на сайте",
            element: el,
            undo() { el.value = before; },
            redo() { el.value = next; },
          });
        } else {
          const before = el.textContent;
          if (before === next) return;
          el.textContent = next;
          pushHistory({
            label: "Блок: текст на сайте",
            element: el,
            undo() { el.textContent = before; },
            redo() { el.textContent = next; },
          });
        }
        renderPanel({ keepScroll: true });
        return;
      }
      case "site_style": {
        const el = bwResolveSite(params.selector);
        if (!el) return;
        const prop = String(params.property || "").trim();
        const value = String(params.value || "").trim();
        if (!prop || !value) {
          showToast("В блоке «изменить стиль» укажите CSS-свойство и значение", "error");
          return;
        }
        if (!/^(--[a-z0-9-]+|-?[a-z][a-z0-9-]*)$/i.test(prop)) {
          showToast("CSS-свойство записано с ошибкой: " + prop, "error");
          return;
        }
        if (!isStyleValueValid(prop, value)) {
          showToast("Браузер не понимает значение: " + value, "error");
          return;
        }
        if (setStyleWithHistory(el, prop, value, "Блок: стиль на сайте")) {
          renderPanel({ keepScroll: true });
        }
        return;
      }
      case "site_scroll": {
        const el = bwResolveSite(params.selector);
        if (!el) return;
        try {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        } catch (_) {}
        return;
      }
      case "site_click": {
        const el = bwResolveSite(params.selector);
        if (!el) return;
        blockRuntime.siteClicking = true;
        try {
          if (typeof el.click === "function") el.click();
          else el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        } catch (_) {}
        blockRuntime.siteClicking = false;
        return;
      }
      case "call": {
        const c = findCustom(String(params.ref || ""));
        if (!c) {
          showToast("Свой блок удалён и пропущен", "error");
          return;
        }
        await executeBwBlocks(c.blocks || [], token, depth + 1);
        return;
      }
      default:
        return;
    }
  }

  async function executeBwBlocks(blocks, token, depth) {
    if (depth > 8) {
      showToast("Слишком много вложенных своих блоков", "error");
      return;
    }
    for (const block of blocks || []) {
      if (token !== blockRuntime.token) return;
      await executeBwBlock(block, token, depth);
    }
  }

  async function runBlockProgram() {
    if (state.bwMode === "custom") {
      showToast("Сначала сохраните свой блок или нажмите «Отмена»", "error");
      return;
    }
    if (!state.bwProgram.length) {
      showToast("Добавьте блоки в программу, потом запускайте", "error");
      return;
    }
    stopBlockProgram(false);
    const token = ++blockRuntime.token;
    blockRuntime.running = true;
    blockRuntime.mode = "full";
    blockRuntime.bg = "#0f172a";
    blockRuntime.floatPos = null;
    ensureStage();
    const body = els.bwStage.querySelector("#bwWinBody");
    if (body) body.innerHTML = "";
    const blocks = JSON.parse(JSON.stringify(state.bwProgram));
    const hasShow = blocks.some((b) => b && b.type === "show_app");
    const hasContent = blocks.some((b) => b && ["heading", "text", "button", "image", "video"].includes(b.type));
    closeBlockWorkspace();
    updateBlockChrome();
    if (!hasShow && hasContent) showStage();
    await executeBwBlocks(blocks, token, 0);
    if (token !== blockRuntime.token) return;
    blockRuntime.running = false;
    updateBlockChrome();
    if (!blockRuntime.stageVisible) {
      showToast("Программа выполнена", "ok");
    } else if (!bwWinBody().children.length) {
      showToast("Окно открыто, но в нём пока нет содержимого", "ok");
    }
  }

  function handleBlockAction(name, btn) {
    switch (name) {
      case "run": runBlockProgram(); break;
      case "stop": stopBlockProgram(true); break;
      case "open-ws": openBlockWorkspace(); break;
      case "close-ws": closeBlockWorkspace(); break;
      case "win-close": hideStage(true); break;
      case "save-prog": saveProgramNamed(); break;
      case "del-prog": deleteSavedProgram(); break;
      case "new-custom": newCustomBlock(); break;
      case "edit-custom": editCustomBlock(btn.dataset.id); break;
      case "del-custom": deleteCustomBlock(btn.dataset.id); break;
      case "save-custom": saveCustomBlock(); break;
      case "cancel-custom": cancelCustomBlock(); break;
      case "move-up": moveBwBlock(Number(btn.dataset.index), -1); break;
      case "move-down": moveBwBlock(Number(btn.dataset.index), 1); break;
      case "del-block": removeBwBlock(Number(btn.dataset.index)); break;
      default: break;
    }
  }

  // ───────────────────────── Включение и выключение ─────────────────────────

  function setActive(on) {
    const next = !!on;
    if (state.active === next) return;
    state.active = next;

    if (next) {
      if (!host.isConnected) document.documentElement.appendChild(host);
      host.style.setProperty("display", "block", "important");
      state.lastClick = null;
      state.hoverTarget = null;
      updateOverlay();
      renderPanel({ keepScroll: false });
      updateToolbar();
      updateBlockChrome();
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = requestAnimationFrame(overlayLoop);
      showToast("Редактор включён. Кликните по элементу на странице.", "ok");
    } else {
      if (state.editing || state.editingField) finishEditingAll();
      if (state.workspaceOpen) closeBlockWorkspace();
      stopBlockProgram(false);
      if (state.raf) {
        cancelAnimationFrame(state.raf);
        state.raf = 0;
      }
      state.drag = null;
      state.hoverTarget = null;
      setBoxClass(els.hoverBox, "show", false);
      setBoxClass(els.selBox, "show", false);
      host.style.setProperty("display", "none", "important");
      try {
        const winSel = window.getSelection();
        if (winSel) winSel.removeAllRanges();
      } catch (_) {}
    }
  }

  // ───────────────────────── Запуск ─────────────────────────

  function init() {
    host = document.createElement("div");
    host.id = "page-editor-host";
    host.setAttribute("data-page-editor", "1");
    host.style.cssText =
      "all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483647 !important; pointer-events: none !important; display: block !important;";

    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${CSS}</style>${UI_HTML}`;

    els.hoverBox = shadow.querySelector("#hoverBox");
    els.selBox = shadow.querySelector("#selBox");
    els.movePill = shadow.querySelector("#movePill");
    els.toolbar = shadow.querySelector("#toolbar");
    els.panel = shadow.querySelector("#panel");
    els.panelHead = shadow.querySelector("#panelHead");
    els.tabs = shadow.querySelector("#tabs");
    els.panelBody = shadow.querySelector("#panelBody");
    els.toast = shadow.querySelector("#toast");
    els.btnUndo = shadow.querySelector("#btnUndo");
    els.btnRedo = shadow.querySelector("#btnRedo");
    els.btnText = shadow.querySelector("#btnText");
    els.btnImage = shadow.querySelector("#btnImage");
    els.btnPanel = shadow.querySelector("#btnPanel");
    els.btnParent = shadow.querySelector("#btnParent");
    els.btnDup = shadow.querySelector("#btnDup");
    els.btnDel = shadow.querySelector("#btnDel");
    els.btnDone = shadow.querySelector("#btnDone");
    els.btnBlocks = shadow.querySelector("#btnBlocks");
    els.bwWorkspace = shadow.querySelector("#bwWorkspace");
    els.bwStage = shadow.querySelector("#bwStage");
    els.bwRunbar = shadow.querySelector("#bwRunbar");
    els.bwPalette = shadow.querySelector("#bwPalette");
    els.bwScript = shadow.querySelector("#bwScript");
    els.bwProgBar = shadow.querySelector("#bwProgBar");
    els.bwCustomBar = shadow.querySelector("#bwCustomBar");
    els.bwProgName = shadow.querySelector("#bwProgName");
    els.bwSavedProgs = shadow.querySelector("#bwSavedProgs");
    els.bwDelProg = shadow.querySelector("#bwDelProg");
    els.bwSubTitle = shadow.querySelector("#bwSubTitle");
    els.bwCanvasTitle = shadow.querySelector("#bwCanvasTitle");
    els.bwCustomName = shadow.querySelector("#bwCustomName");
    els.bwCustomColor = shadow.querySelector("#bwCustomColor");
    els.bwSaveCustom = shadow.querySelector("#bwSaveCustom");
    els.bwRun = shadow.querySelector("#bwRun");
    els.bwStop = shadow.querySelector("#bwStop");

    // Кнопки верхней панели.
    els.btnDone.addEventListener("click", () => setActive(false));
    els.btnUndo.addEventListener("click", () => undo());
    els.btnRedo.addEventListener("click", () => redo());
    els.btnText.addEventListener("click", () => {
      if (state.editing || state.editingField) {
        finishEditingAll();
        updateToolbar();
      } else {
        const el = getSelectedLive();
        if (el) startTextEditing(el);
      }
    });
    els.btnImage.addEventListener("click", () => openImagePanel());
    els.btnBlocks.addEventListener("click", () => toggleBlockWorkspace());
    els.btnPanel.addEventListener("click", () => setPanelHidden(!state.panelHidden));
    els.btnParent.addEventListener("click", () => selectParent());
    els.btnDup.addEventListener("click", () => duplicateSelected());
    els.btnDel.addEventListener("click", () => deleteSelected());

    // Перетаскивание и изменение размера.
    els.movePill.addEventListener("pointerdown", startMoveDrag);
    shadow.querySelectorAll(".rh").forEach((handle) => {
      handle.addEventListener("pointerdown", (e) => startResize(e, handle.dataset.dir));
    });

    // Клики по панели: вкладки, кнопки действий, «хлебные крошки».
    els.panel.addEventListener("click", (e) => {
      const tabBtn = e.target.closest ? e.target.closest("[data-tab]") : null;
      if (tabBtn) {
        state.tab = tabBtn.dataset.tab;
        renderPanel({ keepScroll: false });
        return;
      }
      const crumb = e.target.closest ? e.target.closest("[data-goto]") : null;
      if (crumb && els.panelHead._chain) {
        const target = els.panelHead._chain[Number(crumb.dataset.goto)];
        if (target && target.isConnected) selectElement(target);
        return;
      }
      const btn = e.target.closest ? e.target.closest("[data-action]") : null;
      if (!btn || btn.disabled) return;
      handleAction(btn.dataset.action);
    });

    // Блочное программирование: кнопки, палитра, поля блоков, перетаскивание.
    shadow.addEventListener("click", (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      const bwBtn = t.closest("[data-bw]");
      if (bwBtn) {
        if (bwBtn.disabled) return;
        handleBlockAction(bwBtn.dataset.bw, bwBtn);
        return;
      }
      if (state.workspaceOpen) {
        const pal = t.closest("[data-palette]");
        if (pal && !pal.disabled) addBlockFromPalette(pal.dataset.palette, pal.dataset.ref || "");
      }
    });

    shadow.addEventListener("input", onBwInput);
    shadow.addEventListener("change", onBwInput);

    shadow.addEventListener("dragstart", (e) => {
      if (!state.workspaceOpen) return;
      const t = e.target;
      if (!t || !t.closest) return;
      const pal = t.closest("[data-palette]");
      if (pal) {
        if (pal.disabled) {
          e.preventDefault();
          return;
        }
        state.bwDrag = { kind: "new", type: pal.dataset.palette, ref: pal.dataset.ref || "" };
      } else {
        const grip = t.closest(".bw-grip[data-block-index]");
        if (!grip) return;
        state.bwDrag = { kind: "move", index: Number(grip.dataset.blockIndex) };
      }
      try {
        e.dataTransfer.effectAllowed = "copyMove";
        e.dataTransfer.setData("text/plain", "site-editor-block");
      } catch (_) {}
    });

    shadow.addEventListener("dragover", (e) => {
      if (!state.workspaceOpen || !state.bwDrag) return;
      const t = e.target;
      const script = t && t.closest ? t.closest("#bwScript") : null;
      if (!script) return;
      e.preventDefault();
      try {
        e.dataTransfer.dropEffect = state.bwDrag.kind === "move" ? "move" : "copy";
      } catch (_) {}
      script.classList.add("drag-over");
    });

    shadow.addEventListener("drop", (e) => {
      if (!state.workspaceOpen || !state.bwDrag) return;
      const t = e.target;
      const script = t && t.closest ? t.closest("#bwScript") : null;
      if (!script) return;
      e.preventDefault();
      const drag = state.bwDrag;
      state.bwDrag = null;
      script.classList.remove("drag-over");
      const blocks = currentBwBlocks();
      if (!blocks) return;
      let index = computeBwDropIndex(e.clientY);
      if (drag.kind === "new") {
        if (drag.type === "call" && !findCustom(drag.ref)) return;
        const block = bwMakeBlock(drag.type, drag.ref);
        if (!block) return;
        blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, block);
      } else {
        const from = drag.index;
        if (!(from >= 0 && from < blocks.length)) return;
        const [blk] = blocks.splice(from, 1);
        if (index > from) index--;
        blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, blk);
      }
      afterBwBlocksChanged();
    });

    shadow.addEventListener("dragend", () => {
      state.bwDrag = null;
      if (els.bwScript) els.bwScript.classList.remove("drag-over");
    });

    els.bwSavedProgs.addEventListener("change", () => {
      state.bwSelectedProg = els.bwSavedProgs.value || "";
      els.bwDelProg.disabled = !state.bwSelectedProg;
      if (state.bwSelectedProg) loadSavedProgram(state.bwSelectedProg);
    });

    // Перетаскивание плавающего окна программы за заголовок.
    els.bwStage.addEventListener("pointerdown", (e) => {
      if (!blockRuntime.stageVisible || blockRuntime.mode !== "float" || e.button !== 0) return;
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest("[data-bw]")) return;
      const head = t.closest("#bwWinHead");
      if (!head) return;
      e.preventDefault();
      const rect = els.bwStage.getBoundingClientRect();
      const d = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
      try {
        head.setPointerCapture(e.pointerId);
      } catch (_) {}
      const move = (ev) => {
        if (ev.pointerId !== d.pointerId) return;
        const left = Math.min(Math.max(4, d.left + ev.clientX - d.startX), Math.max(4, window.innerWidth - d.w - 4));
        const top = Math.min(Math.max(4, d.top + ev.clientY - d.startY), Math.max(4, window.innerHeight - d.h - 4));
        blockRuntime.floatPos = { left, top };
        els.bwStage.style.left = left + "px";
        els.bwStage.style.top = top + "px";
        els.bwStage.style.transform = "none";
      };
      const up = (ev) => {
        if (ev.pointerId !== d.pointerId) return;
        head.removeEventListener("pointermove", move);
        head.removeEventListener("pointerup", up);
        head.removeEventListener("pointercancel", up);
      };
      head.addEventListener("pointermove", move);
      head.addEventListener("pointerup", up);
      head.addEventListener("pointercancel", up);
    });

    // Перед кликом по любому элементу панели завершаем правку на странице,
    // кроме кнопок, которые сами переключают режим редактирования текста.
    shadow.addEventListener(
      "pointerdown",
      (e) => {
        if (!state.active) return;
        if (!(state.editing || state.editingField)) return;
        const target = e.target;
        if (target && target.closest && target.closest("[data-keep-editing]")) return;
        // Кнопки верхней панели и вкладки сами перерисуют панель после клика.
        // Если перерисовать её сейчас, кнопка исчезнет до отпускания мыши и клик не сработает.
        const selfRendering = !!(target && target.closest && (target.closest("#toolbar") || target.closest("[data-tab]")));
        finishEditingAll(!selfRendering);
      },
      true
    );

    // Горячие клавиши работают и тогда, когда фокус остался на кнопке панели.
    // Поля ввода, списки и редактируемые области не перехватываем.
    shadow.addEventListener("keydown", (e) => {
      if (!state.active) return;
      const t = e.target;
      if (t && t.closest && t.closest("input, textarea, select, [contenteditable]")) return;
      if (state.workspaceOpen) {
        if (e.key === "Escape") {
          e.preventDefault();
          closeBlockWorkspace();
        }
        return;
      }
      if (t && t.closest && (t.closest("#bwStage") || t.closest("#bwRunbar"))) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key;
      if (ctrl && !e.altKey && ["z", "Z", "я", "Я"].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) redo();
        else undo();
      } else if (ctrl && !e.altKey && ["y", "Y", "н", "Н"].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        redo();
      } else if (ctrl && !e.altKey && ["d", "D", "в", "В"].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        duplicateSelected();
      } else if (key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (state.selected) selectElement(null);
        else if (state.tab === "image" && !state.panelHidden) {
          state.tab = "text";
          renderPanel({ keepScroll: false });
          updateToolbar();
        } else setActive(false);
      }
    });

    // Не даём событиям интерфейса уходить в скрипты сайта.
    const stopUiEvents = [
      "pointerdown", "pointerup", "pointermove", "mousedown", "mouseup", "click", "dblclick",
      "auxclick", "contextmenu", "input", "change", "keydown", "keyup", "keypress", "wheel",
      "touchstart", "touchend", "submit", "paste", "copy", "cut", "focusin", "focusout",
    ];
    stopUiEvents.forEach((type) => {
      shadow.addEventListener(type, (e) => e.stopPropagation());
    });

    // События страницы.
    document.addEventListener("pointermove", onDocPointerMove, true);
    document.addEventListener("pointerdown", onDocPointerDown, true);
    ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "submit", "dragstart"].forEach((type) => {
      document.addEventListener(type, blockPageEvent, true);
    });
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointermove", onWindowPointerMove, true);
    window.addEventListener("pointerup", onWindowPointerUp, true);
    window.addEventListener("pointercancel", onWindowPointerUp, true);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("resize", scheduleOverlay);
    document.addEventListener("scroll", scheduleOverlay, true);

    window.__siteEditorInstance = {
      toggle(force) {
        setActive(typeof force === "boolean" ? force : !state.active);
        return state.active;
      },
      isActive() {
        return state.active;
      },
      handleBack() {
        if (state.workspaceOpen) {
          closeBlockWorkspace();
          return true;
        }
        if (!state.active) return false;
        if (state.editing || state.editingField) {
          finishEditingAll();
          return true;
        }
        if (state.selected) {
          selectElement(null);
          return true;
        }
        setActive(false);
        return true;
      },
      version: "1.3.0",
    };

    loadBlockStorage();
    const mobileSettings = window.__siteEditorMobile;
    setActive(!(mobileSettings && mobileSettings.startActive === false));
  }

  init();
})();


(function () {
  try {
    var host = document.getElementById("page-editor-host");
    var sh = host && host.shadowRoot;
    if (!sh) return;
    var styles = Array.prototype.slice.call(sh.querySelectorAll("style"));
    if (!styles.length) return;
    var sheet = new CSSStyleSheet();
    sheet.replaceSync(styles.map(function (s) { return s.textContent || ""; }).join("\n"));
    sh.adoptedStyleSheets = [sheet];
    styles.forEach(function (s) { s.remove(); });
  } catch (_) {}
})();
