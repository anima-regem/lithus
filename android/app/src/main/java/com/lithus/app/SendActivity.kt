package com.lithus.app

import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import com.lithus.app.databinding.ActivitySendBinding
import org.json.JSONObject
import java.io.IOException
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask

/** Connects to the Mac if needed, sends one item with visible progress, then closes. */
abstract class SendActivity : AppCompatActivity() {
    protected sealed interface Item {
        data class Text(val text: String, val opensLink: Boolean = true) : Item
        data class Files(val uris: List<Uri>) : Item
    }

    private lateinit var binding: ActivitySendBinding
    private val handler = Handler(Looper.getMainLooper())
    private var item: Item? = null
    private var worker: Thread? = null
    private var listening = false
    private val unreachable = Runnable { showResult(R.string.send_unreachable) }
    private val connection: (ConnectionState) -> Unit = { state ->
        if (state == ConnectionState.CONNECTED) LithusRelayClient.whenVerified(::startSending)
        if (state == ConnectionState.REJECTED) showResult(R.string.connection_rejected)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySendBinding.inflate(layoutInflater)
        setContentView(binding.root)
        setFinishOnTouchOutside(false)
        binding.close.setOnClickListener { finish() }
    }

    protected fun send(next: Item?) {
        if (next == null) return showResult(R.string.nothing_to_send)
        if (next is Item.Text && next.text.length > MAX_TEXT_LENGTH) return showResult(R.string.text_too_long)
        val config = LithusConfig(this)
        if (!config.connectionRequested) return showResult(R.string.send_connect_first)
        item = next
        handler.postDelayed(unreachable, CONNECT_TIMEOUT_MS)
        LithusRelayClient.refresh(this, config)
        LithusRelayClient.retryNow()
        listening = true
        LithusRelayClient.addListener(connection)
    }

    private fun startSending() {
        val current = item ?: return
        if (isDestroyed || worker != null) return
        handler.removeCallbacks(unreachable)
        worker = Thread {
            val result = try {
                when (current) {
                    is Item.Text -> sendText(current)
                    is Item.Files -> current.uris.forEach(::sendFile)
                }
                R.string.sent_to_mac
            } catch (_: InterruptedException) {
                return@Thread
            } catch (_: Exception) {
                R.string.send_failed
            }
            handler.post { showResult(result) }
        }.apply { start() }
    }

    private fun sendText(item: Item.Text) {
        val link = if (item.opensLink) webLink(item.text) else null
        val message = if (link != null) {
            JSONObject().put("type", "link").put("url", link)
        } else {
            JSONObject().put("type", "clipboard").put("text", item.text)
        }
        tracked { id, delivery ->
            post(message.put("id", id))
            delivery.awaitDone()
        }
    }

    private fun sendFile(uri: Uri) = tracked { id, delivery ->
        val name = displayName(uri)
        handler.post { binding.status.text = getString(R.string.sending_file, name) }
        try {
            contentResolver.openInputStream(uri).use { input ->
                checkNotNull(input)
                post(JSONObject().put("type", "file_start").put("id", id).put("name", name))
                val buffer = ByteArray(CHUNK_BYTES)
                var size = 0L
                while (true) {
                    if (Thread.interrupted()) throw InterruptedException()
                    val count = input.readChunk(buffer)
                    if (count == 0) break
                    size += count
                    val data = Base64.getEncoder().encodeToString(buffer.copyOf(count))
                    post(JSONObject().put("type", "file_chunk").put("id", id).put("data", data))
                    delivery.chunkSent()
                }
                post(JSONObject().put("type", "file_end").put("id", id).put("size", size))
                delivery.awaitDone()
            }
        } catch (error: Exception) {
            handler.post { LithusRelayClient.send(JSONObject().put("type", "file_abort").put("id", id)) }
            throw error
        }
    }

    private fun tracked(block: (String, Delivery) -> Unit) {
        val id = UUID.randomUUID().toString()
        val delivery = Delivery()
        onMain { LithusRelayClient.expectReplies(id, delivery::reply) }
        try {
            block(id, delivery)
        } finally {
            handler.post { LithusRelayClient.forgetReplies(id) }
        }
    }

    private fun post(message: JSONObject) {
        if (!onMain { LithusRelayClient.send(message) }) throw IOException("Not connected")
    }

    private fun <T> onMain(block: () -> T): T {
        val task = FutureTask(block)
        handler.post(task)
        try {
            return task.get()
        } catch (error: ExecutionException) {
            throw IOException(error.cause)
        }
    }

    private fun displayName(uri: Uri): String {
        val queried = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
        return queried ?: uri.lastPathSegment ?: "file"
    }

    private fun showResult(message: Int) {
        handler.removeCallbacks(unreachable)
        item = null
        binding.status.setText(message)
        binding.progress.visibility = View.GONE
        binding.close.setText(R.string.close)
        if (message == R.string.sent_to_mac) handler.postDelayed(::finish, 1200L)
    }

    override fun onDestroy() {
        handler.removeCallbacks(unreachable)
        if (listening) LithusRelayClient.removeListener(connection)
        worker?.interrupt()
        super.onDestroy()
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 20_000L
    }
}

/** Target of Android's share sheet. */
class ShareActivity : SendActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        send(sharedItem(intent))
    }

    @Suppress("DEPRECATION")
    private fun sharedItem(intent: Intent): Item? {
        val streams: List<Uri> = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> return null
        }
        // Only other apps' content: a file:// or own-provider URI could point at Lithus's private data.
        val files = streams.filter { it.scheme == "content" && it.authority?.startsWith(packageName) == false }
        if (files.isNotEmpty()) return Item.Files(files)
        if (streams.isNotEmpty()) return null
        return intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.takeIf { it.isNotBlank() }?.let(Item::Text)
    }
}

/** Sends the phone's clipboard. Android only lets the focused app read it, hence a window of its own. */
class ClipboardActivity : SendActivity() {
    private var read = false

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus || read) return
        read = true
        val clip = getSystemService(ClipboardManager::class.java).primaryClip
        val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()
        send(text?.takeIf { it.isNotBlank() }?.let { Item.Text(it, opensLink = false) })
    }
}
