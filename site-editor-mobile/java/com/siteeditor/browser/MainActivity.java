package com.siteeditor.browser;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final String HOME_URL = "https://www.google.com/";
    private static final String PREFS = "site_editor_prefs";
    private static final int REQ_FILE_CHOOSER = 1001;

    private static final int BAR_BG = Color.rgb(2, 6, 23);
    private static final int TEXT_MAIN = Color.rgb(226, 232, 240);
    private static final int ACCENT = Color.rgb(56, 189, 248);

    private WebView webView;
    private EditText urlBar;
    private TextView btnBack;
    private TextView btnForward;
    private TextView btnEdit;
    private TextView btnReload;
    private TextView btnHome;
    private ProgressBar progressBar;

    private boolean editorInjected = false;
    private boolean pageLoading = false;
    private boolean urlBarFocused = false;
    private String editorScript = "";
    private String preludeScript = "";
    private ValueCallback<Uri[]> filePathCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.setStatusBarColor(BAR_BG);
        window.setNavigationBarColor(BAR_BG);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        buildUi();
        loadAssets();
        setupWebView();
        webView.loadUrl(HOME_URL);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable inputBackground() {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.rgb(15, 23, 42));
        d.setCornerRadius(dp(20));
        d.setStroke(dp(1), Color.rgb(51, 65, 85));
        return d;
    }

    private GradientDrawable buttonBackground(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(10));
        return d;
    }

    private TextView makeButton(String text, String desc, int widthDp) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        tv.setTextColor(TEXT_MAIN);
        tv.setGravity(Gravity.CENTER);
        tv.setContentDescription(desc);
        tv.setClickable(true);
        tv.setFocusable(true);
        tv.setBackground(buttonBackground(0x00000000));
        tv.setLayoutParams(new LinearLayout.LayoutParams(dp(widthDp), dp(48)));
        return tv;
    }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BAR_BG);
        root.setFitsSystemWindows(true);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(BAR_BG);
        int pad = dp(4);
        bar.setPadding(pad, pad, pad, pad);

        btnBack = makeButton("‹", "Назад", 36);
        btnForward = makeButton("›", "Вперёд", 36);
        btnEdit = makeButton("✎", "Включить редактор", 42);
        btnReload = makeButton("⟳", "Обновить", 36);
        btnHome = makeButton("⌂", "На главную", 36);

        urlBar = new EditText(this);
        urlBar.setSingleLine(true);
        urlBar.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        urlBar.setTextColor(Color.rgb(248, 250, 252));
        urlBar.setHintTextColor(Color.rgb(100, 116, 139));
        urlBar.setHint("Поиск в Google или адрес сайта");
        urlBar.setBackground(inputBackground());
        urlBar.setPadding(dp(12), 0, dp(10), 0);
        urlBar.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlBar.setImeOptions(EditorInfo.IME_ACTION_GO);
        urlBar.setSelectAllOnFocus(true);
        urlBar.setLayoutParams(new LinearLayout.LayoutParams(0, dp(40), 1f));
        urlBar.setOnEditorActionListener((v, actionId, event) -> {
            boolean enter = event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER && event.getAction() == KeyEvent.ACTION_DOWN;
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_SEARCH || enter) {
                goFromUrlBar();
                return true;
            }
            return false;
        });
        urlBar.setOnFocusChangeListener((v, hasFocus) -> {
            urlBarFocused = hasFocus;
            if (hasFocus) urlBar.selectAll();
        });

        bar.addView(btnBack);
        bar.addView(btnForward);
        bar.addView(urlBar);
        bar.addView(btnEdit);
        bar.addView(btnReload);
        bar.addView(btnHome);
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)));

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setProgressTintList(ColorStateList.valueOf(ACCENT));
        progressBar.setVisibility(View.GONE);
        root.addView(progressBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        FrameLayout webWrap = new FrameLayout(this);
        webWrap.setBackgroundColor(Color.WHITE);
        webView = new WebView(this);
        webWrap.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(webWrap, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        btnBack.setOnClickListener(v -> {
            if (webView != null && webView.canGoBack()) webView.goBack();
        });
        btnForward.setOnClickListener(v -> {
            if (webView != null && webView.canGoForward()) webView.goForward();
        });
        btnReload.setOnClickListener(v -> {
            if (webView != null) webView.reload();
        });
        btnHome.setOnClickListener(v -> {
            if (webView != null) webView.loadUrl(HOME_URL);
        });
        btnEdit.setOnClickListener(v -> toggleEditor());
    }

    private void loadAssets() {
        editorScript = readAsset("editor.js");
        preludeScript = readAsset("prelude.js");
    }

    private String readAsset(String name) {
        try (InputStream is = getAssets().open(name);
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line).append('\n');
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setTextZoom(100);
        String ua = s.getUserAgentString();
        if (ua != null) s.setUserAgentString(ua.replace("; wv", ""));

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.setBackgroundColor(Color.WHITE);
        webView.addJavascriptInterface(new EditorBridge(), "AndroidEditor");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                editorInjected = false;
                pageLoading = true;
                progressBar.setVisibility(View.VISIBLE);
                progressBar.setProgress(5);
                updateNav();
                setEditActive(false);
                if (!urlBarFocused) urlBar.setText(displayUrl(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoading = false;
                progressBar.setVisibility(View.GONE);
                updateNav();
                if (!urlBarFocused) urlBar.setText(displayUrl(url));
                injectEditor();
                maybeShowHint();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (!urlBarFocused) urlBar.setText(displayUrl(url));
                updateNav();
                super.doUpdateVisitedHistory(view, url, isReload);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                if (scheme.equals("http") || scheme.equals("https") || scheme.equals("file") || scheme.equals("about") || scheme.equals("data")) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    CharSequence desc = error == null ? null : error.getDescription();
                    showError(desc == null ? "Ошибка сети" : desc.toString());
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress >= 100) {
                    progressBar.setVisibility(View.GONE);
                } else {
                    progressBar.setVisibility(View.VISIBLE);
                    progressBar.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    if (intent.resolveActivity(getPackageManager()) == null) {
                        intent = new Intent(Intent.ACTION_GET_CONTENT);
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                        intent.setType("*/*");
                    }
                    startActivityForResult(Intent.createChooser(intent, "Выберите файл"), REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "Не удалось открыть выбор файла", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) ->
                handleDownload(url, userAgent, contentDisposition, mimetype));
    }

    private String displayUrl(String url) {
        if (url == null || url.equals("about:blank")) return "";
        return url;
    }

    private void injectEditor() {
        if (editorScript.isEmpty()) return;
        String js = "window.__siteEditorMobile = { startActive: false, openLink: function(u){ try { AndroidEditor.openLink(String(u)); } catch (e) { location.href = String(u); } } };\n"
                + preludeScript + "\n;\n" + editorScript;
        webView.evaluateJavascript(js, null);
        editorInjected = true;
    }

    private void maybeShowHint() {
        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (sp.getBoolean("hint_shown", false)) return;
        sp.edit().putBoolean("hint_shown", true).apply();
        Toast.makeText(this, "Нажмите ✎ наверху, чтобы включить редактор", Toast.LENGTH_LONG).show();
    }

    private void toggleEditor() {
        if (!editorInjected || webView == null || pageLoading) {
            Toast.makeText(this, "Страница ещё загружается", Toast.LENGTH_SHORT).show();
            return;
        }
        String js = "(function(){try{if(!window.__siteEditorInstance) return 0; window.__siteEditorInstance.toggle(); return window.__siteEditorInstance.isActive() ? 1 : 0;}catch(e){return 0;}})()";
        webView.evaluateJavascript(js, value -> setEditActive("1".equals(value)));
    }

    private void setEditActive(boolean active) {
        if (btnEdit == null) return;
        btnEdit.setBackground(buttonBackground(active ? ACCENT : 0x00000000));
        btnEdit.setTextColor(active ? Color.rgb(2, 6, 23) : TEXT_MAIN);
        btnEdit.setText(active ? "✓" : "✎");
        btnEdit.setContentDescription(active ? "Выключить редактор" : "Включить редактор");
    }

    private void updateNav() {
        if (webView == null || btnBack == null) return;
        boolean canBack = webView.canGoBack();
        boolean canForward = webView.canGoForward();
        btnBack.setAlpha(canBack ? 1f : 0.3f);
        btnForward.setAlpha(canForward ? 1f : 0.3f);
        btnBack.setEnabled(canBack);
        btnForward.setEnabled(canForward);
    }

    private void goFromUrlBar() {
        String input = urlBar.getText() == null ? "" : urlBar.getText().toString().trim();
        if (input.isEmpty()) return;
        String url = normalizeInput(input);
        urlBar.clearFocus();
        hideKeyboard();
        webView.loadUrl(url);
    }

    private String normalizeInput(String input) {
        String low = input.toLowerCase();
        if (low.startsWith("http://") || low.startsWith("https://") || low.startsWith("file://") || low.startsWith("about:") || low.startsWith("data:")) {
            return input;
        }
        if (!input.contains(" ")) {
            if (low.startsWith("localhost") || low.matches("^[0-9.]+(:\\d+)?(/.*)?$")) return "http://" + input;
            if (input.contains(".")) return "https://" + input;
        }
        return "https://www.google.com/search?q=" + Uri.encode(input);
    }

    private void hideKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(urlBar.getWindowToken(), 0);
        } catch (Exception ignored) {
        }
    }

    private void showError(String message) {
        String safe = message == null ? "" : message.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
        String html = "<html><head><meta name='viewport' content='width=device-width, initial-scale=1'></head>"
                + "<body style='margin:0;background:#0f172a;color:#e2e8f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:24px'>"
                + "<div><div style='font-size:40px'>⚡</div><h2>Не удалось открыть страницу</h2>"
                + "<p style='color:#94a3b8'>" + safe + "</p>"
                + "<p style='color:#94a3b8'>Проверьте интернет и адрес.</p></div></body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private String jsString(String s) {
        if (s == null) return "''";
        StringBuilder sb = new StringBuilder("'");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' || c == '\'') sb.append('\\').append(c);
            else if (c == '\n') sb.append("\\n");
            else if (c == '\r') sb.append("\\r");
            else if (c < 32 || c > 126) sb.append(String.format("\\u%04x", (int) c));
            else sb.append(c);
        }
        return sb.append('\'').toString();
    }

    private String safeName(String name) {
        String n = name == null ? "file" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (n.isEmpty()) n = "file";
        if (n.length() > 80) n = n.substring(0, 80);
        return n;
    }

    private void handleDownload(String url, String userAgent, String contentDisposition, String mimetype) {
        if (url == null) return;
        String name = safeName(URLUtil.guessFileName(url, contentDisposition, mimetype));
        if (url.startsWith("data:") || url.startsWith("blob:")) {
            String js = "(function(){var u=" + jsString(url) + ";fetch(u).then(function(r){return r.blob();}).then(function(b){"
                    + "var fr=new FileReader();fr.onload=function(){var s=String(fr.result||'');var i=s.indexOf(',');"
                    + "AndroidEditor.saveBase64(" + jsString(name) + ", b.type||" + jsString(mimetype == null ? "application/octet-stream" : mimetype) + ", i>=0?s.slice(i+1):'');};"
                    + "fr.readAsDataURL(b);}).catch(function(e){AndroidEditor.downloadFailed(String(e&&e.message||e));});})()";
            webView.evaluateJavascript(js, null);
            return;
        }
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            if (mimetype != null) req.setMimeType(mimetype);
            if (userAgent != null) req.addRequestHeader("User-Agent", userAgent);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            dm.enqueue(req);
            Toast.makeText(this, "Скачивание началось: " + name, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "Не удалось скачать файл", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    List<Uri> uris = new ArrayList<>();
                    for (int i = 0; i < count; i++) uris.add(data.getClipData().getItemAt(i).getUri());
                    results = uris.toArray(new Uri[0]);
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        String js = "(function(){try{return !!(window.__siteEditorInstance && window.__siteEditorInstance.handleBack && window.__siteEditorInstance.handleBack());}catch(e){return false;}})()";
        webView.evaluateJavascript(js, value -> {
            if ("true".equals(value)) return;
            if (webView != null && webView.canGoBack()) webView.goBack();
            else MainActivity.super.onBackPressed();
        });
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        if (editorInjected && webView != null) {
            webView.evaluateJavascript("(function(){try{return !!(window.__siteEditorInstance && window.__siteEditorInstance.isActive());}catch(e){return false;}})()",
                    value -> setEditActive("true".equals(value)));
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private class EditorBridge {
        @JavascriptInterface
        public String getStorage() {
            SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
            return sp.getString("editor_storage", "{}");
        }

        @JavascriptInterface
        public void setStorage(String json) {
            if (json == null) return;
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("editor_storage", json).apply();
        }

        @JavascriptInterface
        public void downloadUrl(String url, String filename) {
            if (url == null) return;
            runOnUiThread(() -> {
                if (!(url.startsWith("http://") || url.startsWith("https://"))) {
                    Toast.makeText(MainActivity.this, "Неподдерживаемая ссылка", Toast.LENGTH_SHORT).show();
                    return;
                }
                try {
                    String name = safeName(filename);
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    dm.enqueue(req);
                    Toast.makeText(MainActivity.this, "Скачивание началось: " + name, Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Не удалось скачать файл", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void saveBase64(String filename, String mime, String base64) {
            if (base64 == null) return;
            final String name = safeName(filename);
            final String type = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
            new Thread(() -> {
                String result;
                try {
                    byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues cv = new ContentValues();
                        cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
                        cv.put(MediaStore.Downloads.MIME_TYPE, type);
                        Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                        if (uri == null) throw new Exception("Хранилище недоступно");
                        try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                            if (os == null) throw new Exception("Хранилище недоступно");
                            os.write(bytes);
                        }
                        result = "Файл сохранён в «Загрузки»: " + name;
                    } else {
                        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                        if (!dir.exists()) dir.mkdirs();
                        File out = new File(dir, name);
                        try (FileOutputStream fos = new FileOutputStream(out)) {
                            fos.write(bytes);
                        }
                        result = "Файл сохранён: " + out.getAbsolutePath();
                    }
                } catch (Exception e) {
                    result = "Не удалось сохранить файл: " + e.getMessage();
                }
                final String msg = result;
                runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
            }).start();
        }

        @JavascriptInterface
        public void downloadFailed(String error) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, "Не удалось скачать: " + error, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void openLink(String url) {
            if (url == null) return;
            runOnUiThread(() -> {
                if (webView == null) return;
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    webView.loadUrl(url);
                } else {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception ignored) {
                    }
                }
            });
        }
    }
}
