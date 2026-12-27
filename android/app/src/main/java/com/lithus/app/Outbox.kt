package com.lithus.app

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Notifications the Mac has not acknowledged yet, oldest first. */
class Outbox(stored: String?, private val save: (String) -> Unit) {
    data class Entry(
        val id: String,
        val appName: String,
        val packageName: String,
        val title: String,
        val text: String,
        val timestamp: Long,
        val queuedAt: Long,
        val source: String,
        val replyId: String? = null,
        val callId: String? = null,
    )

    private val entries = ArrayDeque(decode(stored))

    init {
        // What decoding discarded must not linger on disk.
        if (stored != null) persist()
    }

    val first: Entry? get() = entries.firstOrNull()

    fun add(
        appName: String, packageName: String, title: String, text: String, timestamp: Long, now: Long, source: String,
        replyId: String? = null, callId: String? = null,
    ) {
        // Apps often repost an unchanged notification; one pending copy is enough.
        if (entries.any { it.source == source && it.title == title && it.text == text }) return
        val id = UUID.randomUUID().toString()
        entries.addLast(Entry(id, appName, packageName, title, text, timestamp, now, source, replyId, callId))
        while (entries.size > LIMIT) entries.removeFirst()
        persist()
    }

    fun remove(id: String) {
        if (entries.removeAll { it.id == id }) persist()
    }

    /** Withdraws a reply offer, or a ringing call that can no longer be declined. */
    fun forget(actionId: String) {
        // Without its callId, a queued dialer call would reach the Mac as a missed call.
        var changed = entries.removeAll { it.callId == actionId }
        entries.indices.forEach { index ->
            if (entries[index].replyId != actionId) return@forEach
            entries[index] = entries[index].copy(replyId = null)
            changed = true
        }
        if (changed) persist()
    }

    fun clear() {
        entries.clear()
        persist()
    }

    private fun persist() {
        val array = JSONArray()
        entries.forEach {
            array.put(
                JSONObject().put("id", it.id).put("appName", it.appName).put("packageName", it.packageName)
                    .put("title", it.title).put("text", it.text).put("timestamp", it.timestamp)
                    .put("queuedAt", it.queuedAt).put("source", it.source)
                    .put("replyId", it.replyId).put("callId", it.callId),
            )
        }
        save(array.toString())
    }

    private fun decode(stored: String?): List<Entry> = runCatching {
        val array = JSONArray(stored ?: "[]")
        // Action IDs die with the process, so stored offers are unusable and stored calls are stale.
        List(array.length(), array::getJSONObject).filterNot { it.has("callId") }.map {
            it.run {
                Entry(
                    getString("id"), getString("appName"), getString("packageName"), getString("title"),
                    getString("text"), getLong("timestamp"), getLong("queuedAt"), getString("source"),
                )
            }
        }
    }.getOrDefault(emptyList())

    companion object {
        const val LIMIT = 200
    }
}
