(function () {
  "use strict";
  var bridge = window.AndroidEditor || null;
  var store = {};
  try {
    store = JSON.parse((bridge && bridge.getStorage()) || "{}") || {};
  } catch (e) {
    store = {};
  }
  function persist() {
    try {
      if (bridge) bridge.setStorage(JSON.stringify(store));
    } catch (e) {}
  }
  function storageGet(keys, cb) {
    var out = {};
    if (keys == null) {
      for (var k in store) {
        if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
      }
    } else if (typeof keys === "string") {
      if (Object.prototype.hasOwnProperty.call(store, keys)) out[keys] = store[keys];
    } else if (Array.isArray(keys)) {
      keys.forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
      });
    } else if (typeof keys === "object") {
      Object.keys(keys).forEach(function (k) {
        out[k] = Object.prototype.hasOwnProperty.call(store, k) ? store[k] : keys[k];
      });
    }
    setTimeout(function () {
      if (typeof cb === "function") cb(out);
    }, 0);
  }
  function storageSet(obj, cb) {
    if (obj && typeof obj === "object") {
      Object.keys(obj).forEach(function (k) {
        store[k] = obj[k];
      });
      persist();
    }
    setTimeout(function () {
      if (typeof cb === "function") cb();
    }, 0);
  }
  function done(cb, res) {
    if (typeof cb === "function") cb(res);
  }
  function downloadMedia(url, name, cb) {
    try {
      if (/^https?:\/\//i.test(url)) {
        if (bridge && bridge.downloadUrl) {
          bridge.downloadUrl(url, name);
          done(cb, { ok: true });
        } else done(cb, { ok: false, error: "Скачивание недоступно" });
        return;
      }
      if (/^(data:|blob:)/i.test(url) && typeof fetch === "function") {
        fetch(url)
          .then(function (r) { return r.blob(); })
          .then(function (blob) {
            if (blob.size > 30 * 1024 * 1024) {
              done(cb, { ok: false, error: "Файл больше 30 МБ — на телефоне сохраните его по прямой ссылке" });
              return;
            }
            var reader = new FileReader();
            reader.onload = function () {
              var s = String(reader.result || "");
              var i = s.indexOf(",");
              var b64 = i >= 0 ? s.slice(i + 1) : "";
              try {
                if (bridge && bridge.saveBase64) {
                  bridge.saveBase64(name, blob.type || "application/octet-stream", b64);
                  done(cb, { ok: true });
                } else done(cb, { ok: false, error: "Сохранение недоступно" });
              } catch (e) {
                done(cb, { ok: false, error: String((e && e.message) || e) });
              }
            };
            reader.onerror = function () {
              done(cb, { ok: false, error: "Не удалось прочитать файл" });
            };
            reader.readAsDataURL(blob);
          })
          .catch(function (e) {
            done(cb, { ok: false, error: String((e && e.message) || e) });
          });
        return;
      }
      done(cb, { ok: false, error: "Неподдерживаемая ссылка" });
    } catch (e) {
      done(cb, { ok: false, error: String((e && e.message) || e) });
    }
  }
  function sendMessage(msg, cb) {
    if (!msg || msg.type !== "site-editor:download-media") {
      done(cb, { ok: false, error: "Это действие недоступно в мобильном браузере" });
      return;
    }
    downloadMedia(String(msg.url || ""), String(msg.filename || "file"), cb);
  }
  window.chrome = window.chrome || {};
  window.chrome.runtime = window.chrome.runtime || {};
  window.chrome.runtime.lastError = undefined;
  window.chrome.runtime.sendMessage = sendMessage;
  window.chrome.storage = window.chrome.storage || {};
  window.chrome.storage.local = { get: storageGet, set: storageSet };
})();
