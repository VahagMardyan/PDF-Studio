package com.pdfstudio.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Hosts the PDF Studio web app (bundled in assets/www) in a WebView and supplies the
 * native parts: Android file pickers, saving back to the opened file, the share sheet,
 * and receiving PDFs from other apps ("Open with" / "Share").
 */
public class MainActivity extends Activity {
    /** Fake https origin; every request to it is answered from the APK's assets. */
    static final String HOST = "app.pdfstudio.local";
    static final String ORIGIN = "https://" + HOST + "/";

    private static final int REQ_OPEN = 1, REQ_CHOOSER = 2, REQ_CREATE = 3;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private boolean pageReady = false;
    private final List<String> pendingJs = new ArrayList<>();

    /** Files offered to the page, by token: served at ORIGIN + "__file/" + token. */
    private final Map<String, Uri> incoming = new HashMap<>();
    private final Map<String, Boolean> incomingWritable = new HashMap<>();
    /** The document "Save" writes to (null = ask with a Save-as picker). */
    private Uri currentUri;

    private final Object saveLock = new Object();
    private ByteArrayOutputStream saveBuf;
    private String saveName = "document.pdf";
    private String saveMime = "application/pdf";
    private byte[] pendingSave;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new LocalClient());
        web.setWebChromeClient(new Chrome());
        web.loadUrl(ORIGIN + "index.html");

        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    /** A PDF opened from a file manager / browser / email, or shared to us. */
    private void handleIntent(Intent intent) {
        if (intent == null) return;
        Uri uri = null;
        boolean writable = false;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            uri = intent.getData();
            writable = (intent.getFlags() & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0;
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (uri != null) offerToPage(uri, writable);
    }

    private void offerToPage(Uri uri, boolean writable) {
        String token = UUID.randomUUID().toString();
        synchronized (incoming) {
            incoming.put(token, uri);
            incomingWritable.put(token, writable);
        }
        runJs("window.__nativeOpen(" + q(ORIGIN + "__file/" + token) + "," + q(displayName(uri)) + "," + q(token) + ")");
    }

    private void runJs(final String js) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (pageReady) web.evaluateJavascript(js, null);
                else pendingJs.add(js);
            }
        });
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) { }
        if (name == null) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "document";
        if (name.indexOf('.') < 0) {
            // no extension: borrow one from the MIME type so the page knows what it is
            String type = null;
            try { type = getContentResolver().getType(uri); } catch (Exception ignored) { }
            String ext = type == null ? null : android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
            if (ext != null) name += "." + ext;
        }
        return name;
    }

    /** JSON-style string literal for passing values into JavaScript. */
    private static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char ch : s.toCharArray()) {
            if (ch == '"' || ch == '\\') b.append('\\').append(ch);
            else if (ch < 0x20 || ch == 0x2028 || ch == 0x2029 || ch == '<') b.append(String.format("\\u%04x", (int) ch));
            else b.append(ch);
        }
        return b.append('"').toString();
    }

    // ---------------------------------------------------------------- JS bridge

    private class Bridge {
        @JavascriptInterface
        public void ready() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    pageReady = true;
                    for (String js : pendingJs) web.evaluateJavascript(js, null);
                    pendingJs.clear();
                }
            });
        }

        @JavascriptInterface
        public void openDocument() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*"); // PDFs, Office files, CSV, JSON, code, text…
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                    startForResult(i, REQ_OPEN);
                }
            });
        }

        /** The page finished opening the file offered under this token. */
        @JavascriptInterface
        public void opened(String token) {
            synchronized (incoming) {
                Uri uri = incoming.remove(token);
                Boolean w = incomingWritable.remove(token);
                currentUri = (uri != null && w != null && w) ? uri : null;
            }
        }

        @JavascriptInterface
        public void saveBegin(String name, String mime) {
            synchronized (saveLock) {
                saveBuf = new ByteArrayOutputStream();
                saveName = (name == null || name.isEmpty()) ? "document.pdf" : name;
                saveMime = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
            }
        }

        @JavascriptInterface
        public void saveChunk(String b64) {
            byte[] part = Base64.decode(b64, Base64.DEFAULT);
            synchronized (saveLock) {
                if (saveBuf != null) saveBuf.write(part, 0, part.length);
            }
        }

        @JavascriptInterface
        public void saveCommit(final boolean asNew) {
            final byte[] bytes = takeSaveBytes();
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (bytes == null) { saveResult(false, null, "no data"); return; }
                    if (!asNew && currentUri != null) {
                        try {
                            writeTo(currentUri, bytes);
                            saveResult(true, displayName(currentUri), null);
                            return;
                        } catch (Exception e) {
                            // no longer writable (e.g. temporary grant expired): fall back to Save as
                            currentUri = null;
                        }
                    }
                    pendingSave = bytes;
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(saveMime);
                    i.putExtra(Intent.EXTRA_TITLE, saveName);
                    startForResult(i, REQ_CREATE);
                }
            });
        }

        @JavascriptInterface
        public void shareCommit() {
            final byte[] bytes = takeSaveBytes();
            if (bytes == null) return;
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        File dir = new File(getCacheDir(), "share");
                        deleteRecursive(dir);
                        dir.mkdirs();
                        String safe = saveName.replaceAll("[\\\\/:*?\"<>|]", "_");
                        File f = new File(dir, safe);
                        try (OutputStream os = new FileOutputStream(f)) { os.write(bytes); }
                        Uri uri = new Uri.Builder().scheme("content").authority(ShareProvider.AUTHORITY)
                                .appendPath(safe).build();
                        Intent send = new Intent(Intent.ACTION_SEND);
                        send.setType(saveMime);
                        send.putExtra(Intent.EXTRA_STREAM, uri);
                        send.setClipData(ClipData.newRawUri(safe, uri));
                        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(Intent.createChooser(send, "Share " + safe));
                    } catch (Exception e) {
                        toast("Share failed: " + e.getMessage());
                    }
                }
            });
        }
    }

    private byte[] takeSaveBytes() {
        synchronized (saveLock) {
            if (saveBuf == null) return null;
            byte[] b = saveBuf.toByteArray();
            saveBuf = null;
            return b;
        }
    }

    private void writeTo(Uri uri, byte[] bytes) throws Exception {
        OutputStream os = null;
        try {
            try { os = getContentResolver().openOutputStream(uri, "wt"); }
            catch (Exception e) { os = getContentResolver().openOutputStream(uri, "w"); }
            if (os == null) throw new Exception("cannot open for writing");
            os.write(bytes);
            os.flush();
        } finally {
            if (os != null) os.close();
        }
    }

    private void saveResult(boolean ok, String name, String msg) {
        web.evaluateJavascript("window.__nativeSaveResult(" + ok + "," + (name == null ? "null" : q(name)) + ","
                + (msg == null ? "null" : q(msg)) + ")", null);
    }

    private void startForResult(Intent i, int req) {
        try {
            startActivityForResult(i, req);
        } catch (ActivityNotFoundException e) {
            toast("No file picker available");
            if (req == REQ_CREATE) { pendingSave = null; saveResult(false, null, "no file picker"); }
            if (req == REQ_CHOOSER && fileCallback != null) { fileCallback.onReceiveValue(null); fileCallback = null; }
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        Uri uri = (result == RESULT_OK && data != null) ? data.getData() : null;
        if (req == REQ_OPEN) {
            if (uri != null) {
                boolean writable = true;
                try {
                    getContentResolver().takePersistableUriPermission(uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (Exception e) {
                    writable = (data.getFlags() & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0;
                }
                offerToPage(uri, writable);
            }
        } else if (req == REQ_CREATE) {
            byte[] bytes = pendingSave;
            pendingSave = null;
            if (uri == null || bytes == null) { saveResult(false, null, "cancelled"); return; }
            try {
                writeTo(uri, bytes);
                try {
                    getContentResolver().takePersistableUriPermission(uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (Exception ignored) { }
                currentUri = uri;
                saveResult(true, displayName(uri), null);
            } catch (Exception e) {
                saveResult(false, null, String.valueOf(e.getMessage()));
            }
        } else if (req == REQ_CHOOSER) {
            if (fileCallback == null) return;
            Uri[] uris = null;
            if (result == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    uris = new Uri[clip.getItemCount()];
                    for (int k = 0; k < uris.length; k++) uris[k] = clip.getItemAt(k).getUri();
                } else if (uri != null) {
                    uris = new Uri[]{uri};
                }
            }
            fileCallback.onReceiveValue(uris);
            fileCallback = null;
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (!pageReady) { super.onBackPressed(); return; }
        web.evaluateJavascript("window.__nativeBack ? window.__nativeBack() : false", new ValueCallback<String>() {
            @Override public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) finish();
            }
        });
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
    }

    private static void deleteRecursive(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteRecursive(k);
        f.delete();
    }

    // ---------------------------------------------------------------- web plumbing

    /** Serves the bundled web app and the files offered to it. */
    private class LocalClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String path = u.getPath() == null ? "" : u.getPath();
            if (path.startsWith("/")) path = path.substring(1);
            if (path.isEmpty()) path = "index.html";
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            try {
                if (path.startsWith("__file/")) {
                    Uri src;
                    synchronized (incoming) { src = incoming.get(path.substring(7)); }
                    if (src == null) return notFound();
                    InputStream in = getContentResolver().openInputStream(src);
                    String type = null;
                    try { type = getContentResolver().getType(src); } catch (Exception ignored) { }
                    return new WebResourceResponse(type != null ? type : "application/octet-stream", null, 200, "OK", headers, in);
                }
                if (path.contains("..")) return notFound();
                InputStream in = getAssets().open("www/" + path);
                return new WebResourceResponse(mime(path), mime(path).startsWith("text/") ? "utf-8" : null, 200, "OK", headers, in);
            } catch (Exception e) {
                return notFound();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (HOST.equals(u.getHost())) return false;
            try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
            return true;
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    /** File inputs in the page (e.g. "+ Add PDF") use the system picker. */
    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("application/pdf");
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            startForResult(i, REQ_CHOOSER);
            return true;
        }
    }
}
