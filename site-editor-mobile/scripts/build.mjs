import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const WORKSPACE = path.resolve(ROOT, "..");
const EDITOR_SRC = path.join(WORKSPACE, "site-editor", "editor.js");
const DIST = path.join(ROOT, "dist");
const VERSION_NAME = "1.0.0";
const VERSION_CODE = "1";

// aapt2 не умеет работать с путями, где есть кириллица, поэтому собираем
// во временной папке с латинским путём, а готовый APK копируем в dist.
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), "se-mobile-build-"));
const WORK = path.join(STAGE, "work");
const BUILD = path.join(WORK, "build");

function fail(message) {
  console.error("Ошибка: " + message);
  try {
    fs.rmSync(STAGE, { recursive: true, force: true });
  } catch (_) {}
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: "inherit", cwd: opts.cwd || WORK, env: process.env });
  if (res.error) fail(`${cmd}: ${res.error.message}`);
  if (res.status !== 0) fail(`${cmd} завершился с кодом ${res.status}`);
}

function findSdk() {
  const home = os.homedir();
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(home, "AppData", "Local", "Android", "Sdk"),
    path.join(home, "Android", "Sdk"),
    "/usr/lib/android-sdk",
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "platforms")) && fs.existsSync(path.join(dir, "build-tools"))) return dir;
  }
  fail("Не найден Android SDK. Установите Android SDK или задайте ANDROID_HOME.");
}

function pickVersionDir(parent) {
  const dirs = fs.readdirSync(parent).filter((name) => fs.statSync(path.join(parent, name)).isDirectory());
  const nums = (s) => s.split(/[^0-9]+/).filter(Boolean).map(Number);
  dirs.sort((a, b) => {
    const na = nums(a);
    const nb = nums(b);
    for (let i = 0; i < Math.max(na.length, nb.length); i++) {
      const d = (nb[i] || 0) - (na[i] || 0);
      if (d !== 0) return d;
    }
    return 0;
  });
  return dirs[0];
}

function walk(dir, pred) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p, pred));
    else if (!pred || pred(p)) out.push(p);
  }
  return out;
}

if (!fs.existsSync(EDITOR_SRC)) fail("Не найден " + EDITOR_SRC);

try {
  const sdk = findSdk();
  const platform = pickVersionDir(path.join(sdk, "platforms"));
  const buildTools = pickVersionDir(path.join(sdk, "build-tools"));
  const androidJar = path.join(sdk, "platforms", platform, "android.jar");
  const btDir = path.join(sdk, "build-tools", buildTools);
  const exe = (name) => {
    const p = path.join(btDir, name + (process.platform === "win32" ? ".exe" : ""));
    return fs.existsSync(p) ? p : name;
  };
  const aapt2 = exe("aapt2");
  const zipalign = exe("zipalign");
  const d8Jar = path.join(btDir, "lib", "d8.jar");
  const apksignerJar = path.join(btDir, "lib", "apksigner.jar");
  if (!fs.existsSync(androidJar)) fail("Не найден android.jar");
  if (!fs.existsSync(d8Jar) || !fs.existsSync(apksignerJar)) fail("Не найдены d8.jar/apksigner.jar в build-tools");

  console.log(`SDK: ${sdk}`);
  console.log(`Платформа: ${platform}, build-tools: ${buildTools}`);
  console.log(`Сборка во временной папке: ${WORK}`);

  fs.mkdirSync(WORK, { recursive: true });
  fs.cpSync(path.join(ROOT, "res"), path.join(WORK, "res"), { recursive: true });
  fs.cpSync(path.join(ROOT, "java"), path.join(WORK, "java"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "AndroidManifest.xml"), path.join(WORK, "AndroidManifest.xml"));
  fs.mkdirSync(path.join(WORK, "assets"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "assets", "prelude.js"), path.join(WORK, "assets", "prelude.js"));

  // Свежая копия редактора из основной папки расширения.
  fs.copyFileSync(EDITOR_SRC, path.join(ROOT, "assets", "editor.js"));
  fs.copyFileSync(EDITOR_SRC, path.join(WORK, "assets", "editor.js"));
  console.log("editor.js скопирован в assets");

  fs.mkdirSync(path.join(BUILD, "gen"), { recursive: true });
  fs.mkdirSync(path.join(BUILD, "classes"), { recursive: true });
  fs.mkdirSync(path.join(BUILD, "dex"), { recursive: true });
  fs.mkdirSync(path.join(WORK, "dist"), { recursive: true });

  // 1. Ресурсы.
  const resZip = path.join(BUILD, "res.zip");
  run(aapt2, ["compile", "--dir", path.join(WORK, "res"), "-o", resZip]);

  // 2. Манифест, ресурсы и assets.
  const baseApk = path.join(BUILD, "base.apk");
  run(aapt2, [
    "link",
    "-o", baseApk,
    "-I", androidJar,
    "--manifest", path.join(WORK, "AndroidManifest.xml"),
    "-A", path.join(WORK, "assets"),
    "--java", path.join(BUILD, "gen"),
    "--min-sdk-version", "26",
    "--target-sdk-version", "34",
    "--version-code", VERSION_CODE,
    "--version-name", VERSION_NAME,
    "--auto-add-overlay",
    resZip,
  ]);

  // 3. Java -> классы.
  const javaFiles = walk(path.join(WORK, "java"), (p) => p.endsWith(".java"));
  if (!javaFiles.length) fail("Нет Java-файлов");
  const classesDir = path.join(BUILD, "classes");
  run("javac", [
    "-encoding", "UTF-8",
    "-source", "8",
    "-target", "8",
    "-Xlint:-options",
    "-classpath", androidJar,
    "-d", classesDir,
    ...javaFiles,
  ]);

  // 4. Классы -> classes.dex.
  const classFiles = walk(classesDir, (p) => p.endsWith(".class"));
  const dexDir = path.join(BUILD, "dex");
  run("java", [
    "-Xmx1024M",
    "-cp", d8Jar,
    "com.android.tools.r8.D8",
    "--release",
    "--min-api", "26",
    "--lib", androidJar,
    "--output", dexDir,
    ...classFiles,
  ]);
  if (!fs.existsSync(path.join(dexDir, "classes.dex"))) fail("classes.dex не создан");

  // 5. Добавляем classes.dex в APK.
  const withDex = path.join(BUILD, "with-dex.apk");
  fs.copyFileSync(baseApk, withDex);
  run("jar", ["uf", withDex, "-C", dexDir, "classes.dex"]);

  // 6. Выравнивание.
  const alignedApk = path.join(BUILD, "aligned.apk");
  run(zipalign, ["-f", "-p", "4", withDex, alignedApk]);

  // 7. Подпись. Ключ создаётся один раз, чтобы новые версии ставились поверх старых.
  const projectKeystore = path.join(ROOT, "keystore", "editor.keystore");
  const workKeystore = path.join(WORK, "keystore", "editor.keystore");
  fs.mkdirSync(path.dirname(workKeystore), { recursive: true });
  const hadKeystore = fs.existsSync(projectKeystore);
  if (hadKeystore) fs.copyFileSync(projectKeystore, workKeystore);
  if (!hadKeystore) {
    run("keytool", [
      "-genkeypair",
      "-keystore", workKeystore,
      "-alias", "editor",
      "-keyalg", "RSA",
      "-keysize", "2048",
      "-validity", "10000",
      "-storepass", "android",
      "-keypass", "android",
      "-dname", "CN=Site Editor Browser, O=Local, C=RU",
    ]);
  }

  const outApk = path.join(WORK, "dist", `SiteEditorBrowser-${VERSION_NAME}.apk`);
  run("java", [
    "-Xmx1024M",
    "-jar", apksignerJar,
    "sign",
    "--ks", workKeystore,
    "--ks-key-alias", "editor",
    "--ks-pass", "pass:android",
    "--key-pass", "pass:android",
    "--v1-signing-enabled", "true",
    "--v2-signing-enabled", "true",
    "--v3-signing-enabled", "true",
    "--out", outApk,
    alignedApk,
  ]);

  run("java", ["-Xmx1024M", "-jar", apksignerJar, "verify", "--print-certs", outApk]);
  run(aapt2, ["dump", "badging", outApk]);

  if (!hadKeystore) {
    fs.mkdirSync(path.dirname(projectKeystore), { recursive: true });
    fs.copyFileSync(workKeystore, projectKeystore);
    console.log("Создан ключ подписи: " + projectKeystore);
  }

  fs.mkdirSync(DIST, { recursive: true });
  const finalApk = path.join(DIST, `SiteEditorBrowser-${VERSION_NAME}.apk`);
  fs.copyFileSync(outApk, finalApk);
  const stat = fs.statSync(finalApk);
  console.log(`\nГотово: ${finalApk}`);
  console.log(`Размер: ${(stat.size / 1024 / 1024).toFixed(2)} МБ`);
} catch (e) {
  fail(e && e.stack ? e.stack : String(e));
} finally {
  try {
    fs.rmSync(STAGE, { recursive: true, force: true });
  } catch (_) {}
}
