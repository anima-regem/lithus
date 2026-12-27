package com.lithus.app

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.Executors

/** Receives clipboard text, links and files sent by the Mac. Nothing here runs unless the Mac sends something. */
internal class LithusInbox(private val context: Context) {
    private class Download(val uri: Uri, val output: OutputStream, val file: File?, val name: String, val mime: String) {
        var received = 0L
    }

    private val handler = Handler(Looper.getMainLooper())
    private val files = Executors.newSingleThreadExecutor()
    private val downloads = mutableMapOf<String, Download>()
    private var watchingScreen = false
    private var notificationId = (System.currentTimeMillis() / 1000).toInt()

    // Lets the Mac hold clipboard updates while the screen is off, so they never wake the phone.
    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            sendScreen(intent.action == Intent.ACTION_SCREEN_ON)
        }
    }

    fun start() {
        LithusRelayClient.inbox = ::receive
        LithusRelayClient.addListener(::connectionChanged)
    }

    private fun connectionChanged(state: ConnectionState) {
        val connected = state == ConnectionState.CONNECTED
        if (connected && !watchingScreen) {
            val filter = IntentFilter(Intent.ACTION_SCREEN_ON).apply { addAction(Intent.ACTION_SCREEN_OFF) }
            ContextCompat.registerReceiver(context, screen, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            watchingScreen = true
            sendScreen(context.getSystemService(PowerManager::class.java).isInteractive)
        } else if (!connected && watchingScreen) {
            context.unregisterReceiver(screen)
            watchingScreen = false
            files.execute {
                downloads.values.forEach(::discard)
                downloads.clear()
            }
        }
    }

    private fun sendScreen(on: Boolean) {
        LithusRelayClient.send(JSONObject().put("type", "screen").put("on", on))
    }

    private fun receive(message: JSONObject) {
        val type = message.optString("type")
        val id = message.optString("id")
        if (id.isEmpty()) return
        when (type) {
            "clipboard" -> attempt(id) {
                val clip = ClipData.newPlainText("From Mac", message.getString("text"))
                context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
                reply("done", id)
            }
            "link" -> attempt(id) {
                val url = requireNotNull(webLink(message.getString("url")))
                notify(context.getString(R.string.link_from_mac), url, Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                reply("done", id)
            }
            "file_start", "file_chunk", "file_end", "file_abort" -> files.execute {
                attempt(id) { receiveFile(type, id, message) }
            }
        }
    }

    private fun attempt(id: String, block: () -> Unit) {
        try {
            block()
        } catch (_: Exception) {
            files.execute { downloads.remove(id)?.let(::discard) }
            reply("failed", id)
        }
    }

    private fun reply(type: String, id: String) {
        handler.post { LithusRelayClient.send(JSONObject().put("type", type).put("id", id)) }
    }

    private fun receiveFile(type: String, id: String, message: JSONObject) {
        if (type == "file_start") {
            notifications()
            downloads[id] = create(safeFileName(message.getString("name")))
            return
        }
        if (type == "file_abort") {
            downloads.remove(id)?.let(::discard)
            return
        }
        val download = checkNotNull(downloads[id])
        if (type == "file_chunk") {
            val data = java.util.Base64.getDecoder().decode(message.getString("data"))
            download.output.write(data)
            download.received += data.size
            reply("ack", id)
        } else {
            check(message.getLong("size") == download.received)
            download.output.close()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                check(context.contentResolver.update(download.uri, values, null, null) == 1)
            }
            downloads.remove(id)
            val view = Intent(Intent.ACTION_VIEW)
                .setDataAndType(download.uri, download.mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            notify(context.getString(R.string.file_from_mac), download.name, view)
            reply("done", id)
        }
    }

    private fun create(name: String): Download {
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
            ?: "application/octet-stream"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = checkNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values))
            return Download(uri, checkNotNull(resolver.openOutputStream(uri)), null, name, mime)
        }
        val directory = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: throw IOException("No storage")
        var file = File(directory, name)
        var copy = 1
        while (file.exists()) file = File(directory, "${copy++}-$name")
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        return Download(uri, file.outputStream(), file, file.name, mime)
    }

    private fun discard(download: Download) {
        runCatching { download.output.close() }
        if (download.file != null) download.file.delete() else context.contentResolver.delete(download.uri, null, null)
    }

    /** Fails when a notification would be dropped: it is the only way to open what arrived. */
    private fun notifications(): NotificationManagerCompat {
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.from_mac), NotificationManager.IMPORTANCE_HIGH),
        )
        check(manager.areNotificationsEnabled())
        check(manager.getNotificationChannelCompat(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
        return manager
    }

    @SuppressLint("MissingPermission")
    private fun notify(title: String, text: String, open: Intent) {
        val manager = notifications()
        synchronized(this) {
            val id = ++notificationId
            val pending = PendingIntent.getActivity(
                context, id, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            manager.notify(
                id,
                NotificationCompat.Builder(context, CHANNEL)
                    .setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setContentIntent(pending)
                    .setAutoCancel(true)
                    // Ungrouped, Android bundles them and a tap on the bundle dismisses every link unopened.
                    .setGroup("$CHANNEL:$id")
                    .build(),
            )
        }
    }

    private companion object {
        const val CHANNEL = "from_mac"
    }
}
