package org.cousinsmp.lumen

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import kotlin.math.max

/**
 * Lumen for Android: a full-screen WebView showing https://lumen.cousinsmp.de/app/.
 * Only our own site (plus Discord's login pages for "Mit Discord anmelden") stays in the app;
 * every other link opens in the browser.
 */
class MainActivity : ComponentActivity() {

    companion object {
        const val HOST = "lumen.cousinsmp.de"
        const val START_URL = "https://lumen.cousinsmp.de/app/"
    }

    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var downloads: Downloads
    private lateinit var updater: Updater
    private lateinit var share: Share

    /** Host of the page currently shown (read from the JavaScript bridge thread). */
    @Volatile
    private var pageHost: String? = null

    /** True while the page holds a live microphone track (a call): keep the screen on, don't pause. */
    private var inCall = false

    private var pendingPermission: PermissionRequest? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    private val backCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            when {
                customView != null -> hideCustomView()
                webView.canGoBack() -> webView.goBack()
                else -> {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        }
    }

    private val mediaPermissions =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { onMediaPermissionResult() }

    private val storagePermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    private val fileChooser =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val data = result.data
            val uris: Array<Uri>? = if (result.resultCode != RESULT_OK || data == null) {
                null
            } else {
                val clip = data.clipData
                when {
                    clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                    data.data != null -> arrayOf(data.data!!)
                    else -> null
                }
            }
            // Must always be answered (also with null), otherwise the page can never open the picker again.
            fileCallback?.onReceiveValue(uris)
            fileCallback = null
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)

        val background = ContextCompat.getColor(this, R.color.lumen_bg)
        root = FrameLayout(this).apply { setBackgroundColor(background) }
        webView = WebView(this).apply { setBackgroundColor(background) }
        root.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)

        // Keep the page clear of status bar, navigation bar, display cutout and the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            if (customView == null) v.setPadding(bars.left, bars.top, bars.right, max(bars.bottom, ime.bottom))
            else v.setPadding(0, 0, 0, 0)
            WindowInsetsCompat.CONSUMED
        }

        downloads = Downloads(this, ::hasLegacyStoragePermission) {
            storagePermission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
        updater = Updater(this)
        share = Share(this)
        // Opened through "Teilen → Lumen": the page picks it up once someone is signed in. (Not again when
        // Android recreates the screen: that intent was handled already.)
        if (savedInstanceState == null) share.take(intent)

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        CookieManager.getInstance().setAcceptCookie(true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            allowFileAccess = false
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString LumenAndroid/${BuildConfig.VERSION_NAME}"
        }
        webView.addJavascriptInterface(Bridge(), "LumenAndroid")
        webView.webViewClient = Client()
        webView.webChromeClient = Chrome()
        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                // Normally caught by the injected click handler; this is the fallback.
                webView.evaluateJavascript(
                    "window.__lumenSave && window.__lumenSave(${JSONObject.quote(url)}, null)", null,
                )
            } else {
                downloads.enqueue(url, userAgent, contentDisposition, mimeType)
            }
        }

        onBackPressedDispatcher.addCallback(this, backCallback)

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(START_URL)
        }

        updater.register()
        updater.checkDaily()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Shared again while Lumen is open: tell the page (if it isn't listening yet, it asks on sign-in).
        if (share.take(intent)) webView.evaluateJavascript("window.lumenSharePoke && window.lumenSharePoke()", null)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        updater.onResume()
    }

    override fun onPause() {
        // During a call the page keeps running in the background (as far as Android allows).
        if (!inCall) webView.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        updater.unregister()
        pendingPermission?.deny()
        pendingPermission = null
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        root.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    private fun hasLegacyStoragePermission(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    // ---- navigation -------------------------------------------------------------------------

    /** Pages that stay inside the app: Lumen itself and Discord's login/authorize pages. */
    private fun isInApp(uri: Uri): Boolean {
        if (uri.scheme != "https") return false
        val host = uri.host ?: return false
        if (host == HOST) return true
        if (host == "discord.com" || host == "www.discord.com") {
            val path = uri.path ?: ""
            return path.startsWith("/oauth2") || path.startsWith("/api/oauth2") ||
                path.startsWith("/login") || path.startsWith("/register")
        }
        return false
    }

    private fun openExternal(uri: Uri) {
        val scheme = uri.scheme?.lowercase() ?: return
        if (scheme !in setOf("http", "https", "mailto", "tel")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            if (isInApp(request.url)) return false
            openExternal(request.url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            pageHost = url?.let { Uri.parse(it).host }
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            share.intercept(request.url)

        override fun onPageFinished(view: WebView, url: String?) {
            pageHost = url?.let { Uri.parse(it).host }
            if (pageHost == HOST) view.evaluateJavascript(PAGE_SCRIPT, null)
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            backCallback.isEnabled = view.canGoBack() || customView != null
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) {
                view.loadDataWithBaseURL(null, OFFLINE_PAGE, "text/html", "utf-8", null)
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // The page's renderer crashed or was killed: start fresh instead of crashing the app.
            recreate()
            return true
        }
    }

    // ---- permissions, file picker, fullscreen, popups ---------------------------------------

    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread { handlePermissionRequest(request) }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pendingPermission == request) pendingPermission = null
        }

        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val intent = params.createIntent()
            if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            return try {
                fileChooser.launch(intent)
                true
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) {
                callback.onCustomViewHidden()
                return
            }
            customView = view
            customViewCallback = callback
            root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            WindowInsetsControllerCompat(window, root).apply {
                hide(WindowInsetsCompat.Type.systemBars())
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
            ViewCompat.requestApplyInsets(root)
            backCallback.isEnabled = true
        }

        override fun onHideCustomView() {
            hideCustomView()
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            // window.open / target=_blank: catch the first URL of the would-be popup and route it.
            val popup = WebView(this@MainActivity)
            popup.webViewClient = object : WebViewClient() {
                private var handled = false

                private fun route(uri: Uri) {
                    if (handled) return
                    handled = true
                    if (isInApp(uri)) webView.loadUrl(uri.toString()) else openExternal(uri)
                    popup.post { popup.destroy() }
                }

                override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                    route(request.url)
                    return true
                }

                override fun onPageStarted(v: WebView, url: String?, favicon: Bitmap?) {
                    if (url != null && url != "about:blank") route(Uri.parse(url))
                }
            }
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
            transport.webView = popup
            resultMsg.sendToTarget()
            return true
        }
    }

    private fun hideCustomView() {
        val view = customView ?: return
        root.removeView(view)
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        WindowInsetsControllerCompat(window, root).show(WindowInsetsCompat.Type.systemBars())
        ViewCompat.requestApplyInsets(root)
        backCallback.isEnabled = webView.canGoBack()
    }

    /** Camera/microphone only for our own site; Android's runtime permission is asked first if needed. */
    private fun handlePermissionRequest(request: PermissionRequest) {
        val origin = request.origin
        if (origin.scheme != "https" || origin.host != HOST) {
            request.deny()
            return
        }
        val wanted = request.resources.filter {
            it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
        }
        if (wanted.isEmpty()) {
            request.deny()
            return
        }
        val missing = wanted.map(::androidPermissionFor).filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        // Asked along with the microphone, but optional: refusing it only means no Bluetooth headset.
        val bluetooth = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            PermissionRequest.RESOURCE_AUDIO_CAPTURE in wanted &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        // Users who granted the microphone before Bluetooth support existed get asked once on their next call.
        val prefs = getSharedPreferences("lumen", MODE_PRIVATE)
        val askBluetooth = bluetooth && (missing.isNotEmpty() || !prefs.getBoolean("asked_bluetooth", false))
        if (askBluetooth) {
            prefs.edit().putBoolean("asked_bluetooth", true).apply()
            pendingPermission?.deny()
            pendingPermission = request
            mediaPermissions.launch((missing + Manifest.permission.BLUETOOTH_CONNECT).toTypedArray())
            return
        }
        if (missing.isEmpty()) {
            request.grant(wanted.toTypedArray())
            return
        }
        pendingPermission?.deny()
        pendingPermission = request
        mediaPermissions.launch(missing.toTypedArray())
    }

    private fun onMediaPermissionResult() {
        val request = pendingPermission ?: return
        pendingPermission = null
        val granted = request.resources.filter {
            (it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
                ContextCompat.checkSelfPermission(this, androidPermissionFor(it)) == PackageManager.PERMISSION_GRANTED
        }
        if (granted.isEmpty()) request.deny() else request.grant(granted.toTypedArray())
    }

    private fun androidPermissionFor(resource: String): String =
        if (resource == PermissionRequest.RESOURCE_VIDEO_CAPTURE) Manifest.permission.CAMERA else Manifest.permission.RECORD_AUDIO

    private fun setInCall(live: Boolean) {
        if (live == inCall) return
        inCall = live
        if (live) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    /** Called from the page script (only while our own site is shown). */
    private inner class Bridge {
        @JavascriptInterface
        fun saveFile(dataUrl: String, name: String?, mimeType: String?) {
            if (pageHost != HOST) return
            downloads.saveDataUrl(dataUrl, name, mimeType)
        }

        @JavascriptInterface
        fun saveFailed() {
            if (pageHost != HOST) return
            downloads.toast("Die Datei konnte nicht gespeichert werden.")
        }

        /** What was shared to Lumen and not yet picked up (JSON), or "". */
        @JavascriptInterface
        fun takeShared(): String {
            if (pageHost != HOST) return ""
            return share.takeJson()
        }

        @JavascriptInterface
        fun setInCall(live: Boolean) {
            if (pageHost != HOST) return
            runOnUiThread { this@MainActivity.setInCall(live) }
        }
    }
}

/**
 * Injected into every Lumen page:
 *  - attachments are blob: URLs, which Android's DownloadManager can't fetch, so clicks on
 *    <a download href="blob:…"> are caught here and the file is handed to the app as a data URL;
 *  - getUserMedia() is wrapped to tell the app whether a microphone is live (a call is running).
 */
private val PAGE_SCRIPT = """
(function () {
  if (window.__lumenAndroid) return;
  window.__lumenAndroid = true;
  function save(href, name) {
    fetch(href).then(function (r) { return r.blob(); }).then(function (b) {
      var fr = new FileReader();
      fr.onload = function () { LumenAndroid.saveFile(String(fr.result), name || '', b.type || ''); };
      fr.onerror = function () { LumenAndroid.saveFailed(); };
      fr.readAsDataURL(b);
    }).catch(function () { LumenAndroid.saveFailed(); });
  }
  window.__lumenSave = save;
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a) return;
    var href = a.href || '';
    if (!/^(blob|data):/i.test(href)) return;
    e.preventDefault();
    save(href, a.getAttribute('download'));
  }, true);
  var md = navigator.mediaDevices;
  if (md && md.getUserMedia) {
    var streams = [];
    var last = false;
    var orig = md.getUserMedia.bind(md);
    var check = function () {
      streams = streams.filter(function (s) {
        return s.getTracks().some(function (t) { return t.readyState === 'live'; });
      });
      var live = streams.some(function (s) {
        return s.getAudioTracks().some(function (t) { return t.readyState === 'live'; });
      });
      if (live !== last) { last = live; LumenAndroid.setInCall(live); }
    };
    md.getUserMedia = function (c) {
      return orig(c).then(function (s) { streams.push(s); check(); return s; });
    };
    setInterval(check, 3000);
  }
})();
""".trimIndent()

private val OFFLINE_PAGE = """
<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #100f18; color: #ecebf5;
         font: 16px/1.5 system-ui, sans-serif; text-align: center; padding: 24px; box-sizing: border-box; }
  p { color: #a3a0b8; }
  a { display: inline-block; margin-top: 16px; padding: 12px 20px; border-radius: 12px; background: #8b5cf6;
      color: #fff; text-decoration: none; font-weight: 600; }
</style></head><body><div>
  <h2>Keine Verbindung</h2>
  <p>Lumen ist gerade nicht erreichbar. Prüfe dein Internet.</p>
  <a href="${MainActivity.START_URL}">Erneut versuchen</a>
</div></body></html>
""".trimIndent()
