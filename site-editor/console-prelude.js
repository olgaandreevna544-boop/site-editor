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
