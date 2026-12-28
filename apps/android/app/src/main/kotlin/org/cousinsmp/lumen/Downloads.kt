package org.cousinsmp.lumen

import android.app.Activity
import android.app.DownloadManager
import android.content.ContentValues
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.URLUtil
import android.widget.Toast
import java.io.File

/**
 * Saves files from the page into the shared "Downloads" folder:
 *  - http(s) links through Android's DownloadManager (with the page's cookies),
 *  - blob:/data: files (Lumen's attachments) handed over by the page script as data URLs.
 * Android 8/9 need the storage permission for that; Android 10+ doesn't.
 */
class Downloads(
    private val activity: Activity,
    private val hasStoragePermission: () -> Boolean,
    private val requestStoragePermission: () -> Unit,
) {

    fun toast(text: String) {
        activity.runOnUiThread { Toast.makeText(activity, text, Toast.LENGTH_LONG).show() }
    }

    private fun ensurePermission(): Boolean {
        if (hasStoragePermission()) return true
        activity.runOnUiThread { requestStoragePermission() }
        toast("Bitte erlaube den Speicherzugriff und tippe dann noch einmal auf Herunterladen.")
        return false
    }

    fun enqueue(url: String, userAgent: String?, contentDisposition: String?, mimeType: String?) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return
        if (!ensurePermission()) return
        val name = cleanName(URLUtil.guessFileName(url, contentDisposition, mimeType))
        try {
            val request = DownloadManager.Request(uri)
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            if (!mimeType.isNullOrBlank()) request.setMimeType(mimeType)
            CookieManager.getInstance().getCookie(url)?.let { request.addRequestHeader("Cookie", it) }
            if (!userAgent.isNullOrBlank()) request.addRequestHeader("User-Agent", userAgent)
            (activity.getSystemService(Activity.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
            toast("Download gestartet: $name")
        } catch (e: Exception) {
            Log.w("Lumen", "download failed", e)
            toast("Der Download konnte nicht gestartet werden.")
        }
    }

    /** Runs on the JavaScript bridge thread (not the UI thread). */
    fun saveDataUrl(dataUrl: String, name: String?, mimeType: String?) {
        if (!ensurePermission()) return
        try {
            val comma = dataUrl.indexOf(',')
            if (!dataUrl.startsWith("data:") || comma < 0) throw IllegalArgumentException("not a data URL")
            val header = dataUrl.substring(5, comma)
            val payload = dataUrl.substring(comma + 1)
            val bytes = if (header.endsWith(";base64")) Base64.decode(payload, Base64.DEFAULT)
            else Uri.decode(payload).toByteArray()
            val fileName = cleanName(name)
            val type = mimeType?.takeIf { it.isNotBlank() }
                ?: header.substringBefore(';').takeIf { it.isNotBlank() }
                ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(fileName.substringAfterLast('.', "").lowercase())
                ?: "application/octet-stream"
            val saved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) saveMediaStore(bytes, fileName, type)
            else saveLegacy(bytes, fileName, type)
            toast("Gespeichert unter „Downloads“: $saved")
        } catch (e: Exception) {
            Log.w("Lumen", "save failed", e)
            toast("Die Datei konnte nicht gespeichert werden.")
        }
    }

    private fun saveMediaStore(bytes: ByteArray, name: String, type: String): String {
        val resolver = activity.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, type)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val item = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("MediaStore insert failed")
        try {
            resolver.openOutputStream(item)!!.use { it.write(bytes) }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(item, values, null, null)
        } catch (e: Exception) {
            resolver.delete(item, null, null)
            throw e
        }
        return name
    }

    @Suppress("DEPRECATION")
    private fun saveLegacy(bytes: ByteArray, name: String, type: String): String {
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        dir.mkdirs()
        var file = File(dir, name)
        val base = name.substringBeforeLast('.')
        val ext = name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
        var n = 1
        while (file.exists()) {
            file = File(dir, "$base ($n)$ext")
            n++
        }
        file.writeBytes(bytes)
        MediaScannerConnection.scanFile(activity, arrayOf(file.absolutePath), arrayOf(type), null)
        return file.name
    }

    private fun cleanName(name: String?): String {
        val cleaned = (name ?: "").replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim().trim('.')
        return cleaned.take(120).ifBlank { "Lumen-Datei" }
    }
}
