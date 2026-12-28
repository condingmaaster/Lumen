package org.cousinsmp.lumen

import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.util.Log
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URI

/**
 * In-app update: at most once a day asks GitHub for the latest release. If it is newer than this
 * app and has a Lumen-Android.apk, the user is asked „Neue Version … – Jetzt laden?“. The APK is
 * downloaded with DownloadManager and handed to Android's installer, which asks again before
 * installing. Nothing is ever installed silently.
 */
class Updater(private val activity: Activity) {

    companion object {
        private const val RELEASE_API = "https://api.github.com/repos/condingmaaster/Lumen/releases/latest"
        private const val ASSET = "Lumen-Android.apk"
        private const val APK_MIME = "application/vnd.android.package-archive"
        private const val DAY_MS = 24L * 60 * 60 * 1000
        private const val KEY_LAST_CHECK = "update.lastCheck"
        private const val KEY_DOWNLOAD_ID = "update.downloadId"

        /** True if [candidate] (e.g. "0.2.0" or "v0.2.0") is a higher version than [current]. */
        fun isNewer(candidate: String, current: String): Boolean {
            fun parts(v: String) = v.trim().removePrefix("v").substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 }
            val a = parts(candidate)
            val b = parts(current)
            for (i in 0 until maxOf(a.size, b.size)) {
                val x = a.getOrElse(i) { 0 }
                val y = b.getOrElse(i) { 0 }
                if (x != y) return x > y
            }
            return false
        }
    }

    private val prefs = activity.getSharedPreferences("lumen", Context.MODE_PRIVATE)
    private val downloadManager = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    /** Set while the user is in the "install unknown apps" settings for Lumen. */
    private var waitingForInstallPermission = false

    private val apkFile: File
        get() = File(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), ASSET)

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1)
            if (id != -1L && id == prefs.getLong(KEY_DOWNLOAD_ID, -1)) finishDownload(id)
        }
    }

    fun register() {
        // Left over from an earlier update that is installed by now.
        if (prefs.getLong(KEY_DOWNLOAD_ID, -1) == -1L) apkFile.delete()
        ContextCompat.registerReceiver(
            activity, receiver, IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE), ContextCompat.RECEIVER_EXPORTED,
        )
    }

    fun unregister() {
        try {
            activity.unregisterReceiver(receiver)
        } catch (_: IllegalArgumentException) {
        }
    }

    fun onResume() {
        if (waitingForInstallPermission && canInstall()) {
            waitingForInstallPermission = false
            if (apkFile.exists()) install()
            return
        }
        // The download may have finished while Lumen was closed.
        val id = prefs.getLong(KEY_DOWNLOAD_ID, -1)
        if (id != -1L && status(id) == DownloadManager.STATUS_SUCCESSFUL) finishDownload(id)
    }

    fun checkDaily() {
        val now = System.currentTimeMillis()
        val last = prefs.getLong(KEY_LAST_CHECK, 0)
        if (now - last in 0 until DAY_MS) return
        Thread {
            try {
                val conn = URI(RELEASE_API).toURL().openConnection() as HttpURLConnection
                conn.connectTimeout = 10_000
                conn.readTimeout = 10_000
                conn.setRequestProperty("Accept", "application/vnd.github+json")
                conn.setRequestProperty("User-Agent", "Lumen-Android/${BuildConfig.VERSION_NAME}")
                val code = conn.responseCode
                if (code != 200) {
                    // e.g. no release yet or rate limited: try again tomorrow.
                    if (code in 400..499) prefs.edit().putLong(KEY_LAST_CHECK, now).apply()
                    conn.disconnect()
                    return@Thread
                }
                val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                conn.disconnect()
                prefs.edit().putLong(KEY_LAST_CHECK, now).apply()
                if (json.optBoolean("draft") || json.optBoolean("prerelease")) return@Thread
                val tag = json.optString("tag_name").removePrefix("v")
                if (tag.isEmpty() || !isNewer(tag, BuildConfig.VERSION_NAME)) return@Thread
                val assets = json.optJSONArray("assets") ?: return@Thread
                var url: String? = null
                for (i in 0 until assets.length()) {
                    val asset = assets.getJSONObject(i)
                    if (asset.optString("name") == ASSET) url = asset.optString("browser_download_url")
                }
                val apkUrl = url?.takeIf { it.startsWith("https://") } ?: return@Thread
                activity.runOnUiThread { offer(tag, apkUrl) }
            } catch (e: Exception) {
                Log.w("Lumen", "update check failed", e)
            }
        }.start()
    }

    private fun offer(version: String, url: String) {
        if (activity.isFinishing || activity.isDestroyed) return
        AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Update verfügbar")
            .setMessage("Neue Version $version – Jetzt laden?\n\nDu hast gerade Version ${BuildConfig.VERSION_NAME}.")
            .setPositiveButton("Jetzt laden") { _, _ -> download(version, url) }
            .setNegativeButton("Später", null)
            .show()
    }

    private fun download(version: String, url: String) {
        try {
            val old = prefs.getLong(KEY_DOWNLOAD_ID, -1)
            if (old != -1L) downloadManager.remove(old)
            apkFile.delete()
            val request = DownloadManager.Request(Uri.parse(url))
                .setTitle("Lumen $version")
                .setDescription("Update wird geladen")
                .setMimeType(APK_MIME)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, ASSET)
            prefs.edit().putLong(KEY_DOWNLOAD_ID, downloadManager.enqueue(request)).apply()
            Toast.makeText(activity, "Update wird geladen …", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Log.w("Lumen", "update download failed", e)
            Toast.makeText(activity, "Das Update konnte nicht geladen werden.", Toast.LENGTH_LONG).show()
        }
    }

    private fun status(id: Long): Int {
        downloadManager.query(DownloadManager.Query().setFilterById(id)).use { c ->
            if (!c.moveToFirst()) return -1
            return c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
        }
    }

    private fun finishDownload(id: Long) {
        prefs.edit().remove(KEY_DOWNLOAD_ID).apply()
        if (status(id) == DownloadManager.STATUS_SUCCESSFUL && apkFile.exists()) {
            install()
        } else {
            Toast.makeText(activity, "Das Update konnte nicht geladen werden.", Toast.LENGTH_LONG).show()
        }
    }

    private fun canInstall(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()

    private fun install() {
        if (activity.isFinishing || activity.isDestroyed) return
        if (!canInstall()) {
            AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Einmal erlauben")
                .setMessage("Damit sich Lumen aktualisieren kann, erlaube bitte einmal „Apps aus dieser Quelle installieren“ für Lumen. Danach geht es automatisch weiter.")
                .setPositiveButton("Einstellungen öffnen") { _, _ ->
                    waitingForInstallPermission = true
                    try {
                        activity.startActivity(
                            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")),
                        )
                    } catch (_: ActivityNotFoundException) {
                        waitingForInstallPermission = false
                    }
                }
                .setNegativeButton("Später", null)
                .show()
            return
        }
        try {
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", apkFile)
            activity.startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, APK_MIME)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (e: Exception) {
            Log.w("Lumen", "opening installer failed", e)
            Toast.makeText(activity, "Der Installer konnte nicht geöffnet werden.", Toast.LENGTH_LONG).show()
        }
    }
}
