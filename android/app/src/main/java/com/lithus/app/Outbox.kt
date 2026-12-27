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
    )

    private val entries = ArrayDeque(decode(stored))

    val first: Entry? get() = entries.firstOrNull()

    fun add(appName: String, packageName: String, title: String, text: String, timestamp: Long, now: Long) {
        // Apps often repost an unchanged notification; one pending copy is enough.
        if (entries.any { it.packageName == packageName && it.title == title && it.text == text }) return
        entries.addLast(Entry(UUID.randomUUID().toString(), appName, packageName, title, text, timestamp, now))
        while (entries.size > LIMIT) entries.removeFirst()
        persist()
    }

    fun remove(id: String) {
        if (entries.removeAll { it.id == id }) persist()
    }

    fun clear() {
        if (entries.isEmpty()) return
        entries.clear()
        persist()
    }

    private fun persist() {
        val array = JSONArray()
        entries.forEach {
            array.put(
                JSONObject().put("id", it.id).put("appName", it.appName).put("packageName", it.packageName)
                    .put("title", it.title).put("text", it.text).put("timestamp", it.timestamp)
                    .put("queuedAt", it.queuedAt),
            )
        }
        save(array.toString())
    }

    private fun decode(stored: String?): List<Entry> = runCatching {
        val array = JSONArray(stored ?: "[]")
        List(array.length()) { index ->
            array.getJSONObject(index).run {
                Entry(
                    getString("id"), getString("appName"), getString("packageName"), getString("title"),
                    getString("text"), getLong("timestamp"), getLong("queuedAt"),
                )
            }
        }
    }.getOrDefault(emptyList())

    companion object {
        const val LIMIT = 200
    }
}
