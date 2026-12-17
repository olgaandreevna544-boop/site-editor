const DEFAULT_TITLE = "Редактор страниц: включить или выключить";

async function clearBadge(tabId) {
  try {
    await chrome.action.setBadgeText({ tabId, text: "" });
    await chrome.action.setTitle({ tabId, title: DEFAULT_TITLE });
  } catch (_) {
    // Вкладка уже закрыта — ничего не делаем.
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || tab.id == null) return;
  const tabId = tab.id;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["editor.js"],
    });
    await clearBadge(tabId);
  } catch (_) {
    // На служебных страницах (chrome://, магазин Chrome, PDF) внедрение запрещено.
    try {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#dc2626" });
      await chrome.action.setBadgeText({ tabId, text: "!" });
      await chrome.action.setTitle({
        tabId,
        title: "Здесь редактор не работает. Откройте обычный сайт и нажмите значок снова.",
      });
    } catch (_) {
      // Вкладка закрыта.
    }
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") clearBadge(tabId);
});

// Скачивание картинок, GIF и видео по кнопке «Скачать» в редакторе.
function safeFilename(name) {
  let n = String(name || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  if (!n) n = "image";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(n)) n = "_" + n;
  n = n.replace(/[. ]+$/, "");
  if (!n) n = "image";
  if (!/\.[a-z0-9]{2,5}$/i.test(n)) n += ".png";
  return n;
}

function startDownload(options) {
  return new Promise((resolve, reject) => {
    try {
      chrome.downloads.download(options, (id) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message || "Ошибка скачивания"));
        else resolve(id);
      });
    } catch (e) {
      reject(e);
    }
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "site-editor:download-media") return;

  const url = String(message.url || "");
  if (!/^(https?:\/\/|data:(?:image|video|audio)\/|data:application\/octet-stream)/i.test(url)) {
    sendResponse({ ok: false, error: "Неподдерживаемая ссылка" });
    return;
  }

  startDownload({
    url,
    filename: safeFilename(message.filename),
    conflictAction: "uniquify",
  })
    .then((id) => sendResponse({ ok: true, id }))
    .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));

  return true;
});
