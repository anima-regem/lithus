package com.lithus.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.FilterInputStream
import java.io.IOException

class TransferTest {
    @Test
    fun onlyAWholeWebAddressIsALink() {
        assertEquals("https://example.com/a?b=1", webLink(" https://example.com/a?b=1\n"))
        listOf("see https://example.com", "file:///sdcard/x", "intent://x", "https://", "plain text")
            .forEach { assertNull(it, webLink(it)) }
    }

    @Test
    fun fileNamesCannotEscapeTheDownloadFolder() {
        assertEquals("passwd", safeFileName("../../etc/passwd"))
        assertEquals("profile", safeFileName("..\\.profile"))
        assertEquals("a_b_.txt", safeFileName("a:b\n.txt"))
        assertEquals("file", safeFileName(".."))
        val long = safeFileName("é".repeat(300) + ".jpg")
        assertTrue(long.toByteArray().size <= 200 && long.endsWith(".jpg"))
    }

    @Test
    fun chunksAreFilledEvenWhenTheStreamReturnsShortReads() {
        val source = ByteArray(10) { it.toByte() }
        val trickle = object : FilterInputStream(ByteArrayInputStream(source)) {
            override fun read(b: ByteArray, off: Int, len: Int) = super.read(b, off, minOf(len, 3))
        }
        val buffer = ByteArray(8)
        assertEquals(8, trickle.readChunk(buffer))
        assertArrayEquals(source.copyOf(8), buffer)
        assertEquals(2, trickle.readChunk(buffer))
        assertEquals(0, trickle.readChunk(buffer))
    }

    @Test
    fun deliveryAllowsFourChunksInFlightAndFailsWithoutReplies() {
        val delivery = Delivery(timeoutMs = 50)
        repeat(3) { delivery.chunkSent() }
        assertThrows(IOException::class.java) { delivery.chunkSent() }

        val answered = Delivery(timeoutMs = 50)
        repeat(3) { answered.chunkSent() }
        answered.reply("ack")
        answered.chunkSent()
        answered.reply("done")
        answered.awaitDone()

        val refused = Delivery(timeoutMs = 50)
        refused.reply("failed")
        assertThrows(IOException::class.java) { refused.awaitDone() }
    }
}
