package org.cousinsmp.lumen

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.WebResourceResponse
import androidx.core.content.IntentCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * "Teilen → Lumen" from other apps. Android hands over text and/or content:// files; the page asks for them
 * (LumenAndroid.takeShared) once someone is signed in and then shows "Wohin?" (apps/client/src/lib/shareIn.ts).
 * The files themselves the page fetches from https://lumen.cousinsmp.de/app/__shared/<id>, which this class
 * answers straight from the other app's file (nothing is copied, nothing goes to the server for this).
 */
class Share(private val context: Context) {

    private class Pending(val text: String, val uris: List<Uri>)

    @Volatile
    private var pending: Pending? = null

    /** Files handed to the page, by the id in their URL. */
    private val served = ConcurrentHashMap<String, Uri>()

    /** Keeps what an ACTION_SEND / ACTION_SEND_MULTIPLE intent carries; true if there was something. */
    @Synchronized
    fun take(intent: Intent?): Boolean {
        if (intent == null) return false
        val uris = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return false
        // content:// only: a file:// path would be read with Lumen's own rights (its cookies, its storage).
        }.filter { it.scheme == "content" }.take(MAX_FILES)
        val text = listOfNotNull(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .joinToString("\n")
        if (text.isEmpty() && uris.isEmpty()) return false
        pending = Pending(text, uris)
        return true
    }

    /** What is waiting, as JSON for the page ({ text, files: [{ name, type, url }] }), or "" when nothing. */
    @Synchronized
    fun takeJson(): String {
        val p = pending ?: return ""
        pending = null
        val files = JSONArray()
        for (uri in p.uris) {
            val id = UUID.randomUUID().toString()
            served[id] = uri
            files.put(
                JSONObject()
                    .put("name", nameOf(uri))
                    .put("type", context.contentResolver.getType(uri) ?: "")
                    .put("url", "${MainActivity.START_URL}$PATH$id"),
            )
        }
        return JSONObject().put("text", p.text).put("files", files).toString()
    }

    /** Answers the page's request for a shared file (each one once). */
    fun intercept(url: Uri): WebResourceResponse? {
        if (url.host != MainActivity.HOST) return null
        val path = url.path ?: return null
        if (!path.startsWith("/app/$PATH")) return null
        val uri = served.remove(path.substringAfterLast('/')) ?: return WebResourceResponse("text/plain", null, 404, "Not Found", null, null)
        return try {
            val stream = context.contentResolver.openInputStream(uri) ?: return null
            WebResourceResponse(context.contentResolver.getType(uri) ?: "application/octet-stream", null, stream)
        } catch (_: Exception) {
            WebResourceResponse("text/plain", null, 404, "Not Found", null, null)
        }
    }

    private fun nameOf(uri: Uri): String {
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0)?.let { if (it.isNotBlank()) return it }
            }
        } catch (_: Exception) {
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() } ?: "datei"
    }

    companion object {
        private const val PATH = "__shared/"
        private const val MAX_FILES = 10
    }
}
