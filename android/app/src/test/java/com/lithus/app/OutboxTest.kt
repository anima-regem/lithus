package com.lithus.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class OutboxTest {
    private var stored: String? = null

    private fun outbox() = Outbox(stored) { stored = it }

    private fun Outbox.add(title: String, source: String = "key") =
        add("App", "com.example", title, "text", 1L, 2L, source)

    private fun Outbox.drain(): List<String> {
        val titles = mutableListOf<String>()
        while (true) {
            val entry = first ?: return titles
            titles.add(entry.title)
            remove(entry.id)
        }
    }

    @Test
    fun keepsUnacknowledgedEntriesInOrderAcrossRestarts() {
        outbox().apply {
            add("first")
            add("second")
        }
        assertEquals(listOf("first", "second"), outbox().drain())
        assertNull(outbox().first)
    }

    @Test
    fun collapsesRepostsAndDropsTheOldestBeyondTheLimit() {
        val queue = outbox()
        queue.add("0")
        queue.add("0")
        repeat(Outbox.LIMIT) { queue.add("${it + 1}") }
        assertEquals((1..Outbox.LIMIT).map(Int::toString), queue.drain())
    }

    @Test
    fun keepsDistinctNotificationsWithIdenticalText() {
        val queue = outbox()
        queue.add("Sensitive", "first")
        queue.add("Sensitive", "second")
        assertEquals(listOf("Sensitive", "Sensitive"), queue.drain())
    }

    @Test
    fun dropsAQueuedCallThatEndedBeforeDelivery() {
        val queue = outbox()
        queue.add("App", "com.example", "call", "Incoming call", 1L, 2L, "key", callId = "call-1")
        queue.add("other")
        queue.forget("call-1")
        assertEquals(listOf("other"), outbox().drain())
    }

    @Test
    fun withdrawsAReplyOfferButKeepsTheMessage() {
        val queue = outbox()
        queue.add("App", "com.example", "message", "Hello", 1L, 2L, "key", replyId = "reply-1")
        queue.forget("reply-1")
        assertNull(queue.first?.replyId)
        assertEquals(listOf("message"), queue.drain())
    }

    @Test
    fun discardsActionsFromAPreviousProcess() {
        val queue = outbox()
        queue.add("App", "com.example", "call", "Incoming call", 1L, 2L, "call", callId = "call-1")
        queue.add("App", "com.example", "message", "Hello", 1L, 2L, "message", replyId = "reply-1")
        val restored = outbox()
        assertNull(restored.first?.replyId)
        assertEquals(listOf("message"), restored.drain())
    }

    @Test
    fun erasesDiscardedDetailsFromStorage() {
        val queue = outbox()
        queue.add("App", "com.example", "caller", "Incoming call", 1L, 2L, "call", callId = "call-1")
        queue.add("App", "com.example", "message", "Hello", 1L, 2L, "message", replyId = "reply-1")
        outbox()
        listOf("caller", "call-1", "reply-1").forEach { assertFalse(it, stored.orEmpty().contains(it)) }
        assertEquals(listOf("message"), outbox().drain())
    }

    @Test
    fun clearsAndIgnoresCorruptStorage() {
        outbox().add("first")
        outbox().clear()
        assertNull(outbox().first)
        stored = "not json"
        assertNull(outbox().first)
    }
}
