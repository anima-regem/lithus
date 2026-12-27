package com.lithus.app

import java.io.IOException
import java.io.InputStream
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

const val CHUNK_BYTES = 128 * 1024
const val MAX_TEXT_LENGTH = 100_000
private const val CHUNK_WINDOW = 4

private val webLinkPattern = Regex("https?://[^\\s/]\\S*", RegexOption.IGNORE_CASE)

fun webLink(text: String): String? = text.trim().takeIf { it.length <= 8192 && webLinkPattern.matches(it) }

fun safeFileName(name: String): String {
    val base = name.substringAfterLast('/').substringAfterLast('\\')
        .replace(Regex("[\\x00-\\x1f\\x7f:]"), "_")
        .trimStart { it == '.' || it.isWhitespace() }
        .trim()
    val dot = base.lastIndexOf('.')
    val extension = if (dot > 0 && base.substring(dot).toByteArray().size <= 32) base.substring(dot) else ""
    var stem = base.dropLast(extension.length)
    while ((stem + extension).toByteArray().size > 200) stem = stem.substring(0, stem.offsetByCodePoints(stem.length, -1))
    return (stem + extension).ifEmpty { "file" }
}

/** Fills [buffer] unless the stream ends first; returns the number of bytes read. */
fun InputStream.readChunk(buffer: ByteArray): Int {
    var filled = 0
    while (filled < buffer.size) {
        val count = read(buffer, filled, buffer.size - filled)
        if (count < 0) break
        filled += count
    }
    return filled
}

/** Tracks the Mac's replies to one item sent from the phone. Blocks the sending thread. */
class Delivery(private val timeoutMs: Long = 30_000L) {
    private val replies = LinkedBlockingQueue<String>()
    private var unacknowledged = 0
    private var done = false

    fun reply(type: String) {
        replies.put(type)
    }

    fun chunkSent() {
        unacknowledged++
        while (unacknowledged >= CHUNK_WINDOW) take()
    }

    fun awaitDone() {
        while (!done) take()
    }

    private fun take() {
        when (replies.poll(timeoutMs, TimeUnit.MILLISECONDS)) {
            "ack" -> unacknowledged--
            "done" -> done = true
            else -> throw IOException("The Mac did not receive the item")
        }
    }
}
