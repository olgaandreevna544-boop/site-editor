// Собирает один файл для вставки в консоль Chrome (F12):
// console-prelude.js + editor.js -> editor-console.js
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(dirname(fileURLToPath(import.meta.url)));
const prelude = await readFile(join(dir, "console-prelude.js"), "utf8");
const editor = await readFile(join(dir, "editor.js"), "utf8");
const header = "/* Редактор страниц — запуск из консоли Chrome (F12). Вставьте весь файл в консоль и нажмите Enter. */\n";
// Сайты с строгой CSP (Content-Security-Policy) запрещают тег <style> внутри страницы.
// Переносим таблицу стилей редактора в adoptedStyleSheets: так её нельзя заблокировать.
const postlude = `
(function () {
  try {
    var host = document.getElementById("page-editor-host");
    var sh = host && host.shadowRoot;
    if (!sh) return;
    var styles = Array.prototype.slice.call(sh.querySelectorAll("style"));
    if (!styles.length) return;
    var sheet = new CSSStyleSheet();
    sheet.replaceSync(styles.map(function (s) { return s.textContent || ""; }).join("\\n"));
    sh.adoptedStyleSheets = [sheet];
    styles.forEach(function (s) { s.remove(); });
  } catch (_) {}
})();
`;
const out = `${header}${prelude}\n${editor}\n${postlude}`;
await writeFile(join(dir, "editor-console.js"), out, "utf8");
console.log(`editor-console.js: ${Buffer.byteLength(out)} bytes`);
