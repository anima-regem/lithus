package com.lithus.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ActionRegistryTest {
    private var next = 0
    private val registry = ActionRegistry(limit = 2, newId = { "id${++next}" })

    @Test
    fun repostsOfTheSameConversationKeepTheirId() {
        val first = registry.register("key", "Alice", call = false)
        val again = registry.register("key", "Alice", call = false)
        assertTrue(first.added)
        assertFalse(again.added)
        assertEquals(first.id, again.id)
    }

    @Test
    fun reusedNotificationSlotRetiresTheOldId() {
        val alice = registry.register("key", "Alice", call = false)
        val bob = registry.register("key", "Bob", call = false)
        assertEquals(listOf(alice.id), bob.replaced)
        assertNull(registry.find(alice.id))
        assertNotNull(registry.find(bob.id))
    }

    @Test
    fun removalForgetsTheNotificationSoALaterCallGetsANewId() {
        val first = registry.register("call", "", call = true)
        assertTrue(registry.find("call", call = true))
        assertEquals(listOf(first.id), registry.remove("call"))
        assertFalse(registry.find("call", call = true))
        assertNull(registry.find(first.id))
        assertEquals("id2", registry.register("call", "", call = true).id)
    }

    @Test
    fun oldestEntriesAreEvicted() {
        val oldest = registry.register("a", "", call = false)
        registry.register("b", "", call = false)
        assertEquals(listOf(oldest.id), registry.register("c", "", call = false).replaced)
        assertNull(registry.find(oldest.id))
    }
}
