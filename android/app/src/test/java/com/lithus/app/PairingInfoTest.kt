package com.lithus.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class PairingInfoTest {
    private val key = "A".repeat(43)
    private val pin = "B".repeat(42) + "A"
    private val query = "key=$key&pin=$pin"

    @Test
    fun parsesDashboardUriAndPreservesPairingValues() {
        val result = parsePairingUri(" lithus://192.0.2.10:8765?$query ")
        assertNotNull(result)
        assertEquals("192.0.2.10", result?.host)
        assertEquals(8765, result?.port)
        assertEquals(key, result?.key)
        assertEquals(pin, result?.pin)
    }

    @Test
    fun acceptsTrimmedManualFieldsAndLocalHostnames() {
        val result = PairingInfo.fromFields(" macbook.local ", " 8765 ", " $key ", " $pin ")
        assertNotNull(result)
        assertEquals("macbook.local", result?.host)
    }

    @Test
    fun rejectsEmptyOrMalformedPairingDetails() {
        for (uri in listOf(
            "",
            "lithus://",
            "https://192.0.2.10:8765?$query",
            "lithus://192.0.2.10?$query",
            "lithus://192.0.2.10:8765",
            "lithus://192.0.2.10:65536?$query",
            "lithus://192.0.2.10:8765?key=too-short&pin=$pin",
            "lithus://192.0.2.10:8765?key=$key&key=$key",
            "lithus://192.0.2.10:8765?token=$key",
            "lithus://192.0.2.10:8765?key=$key",
            "lithus://user@192.0.2.10:8765?$query",
            "lithus://192.0.2.10:8765/other?$query",
            "lithus://192.0.2.10:8765?$query#other",
        )) {
            assertNull(uri, parsePairingUri(uri))
        }
        assertNull(PairingInfo.fromFields("192.0.2.10/other", "8765", key, pin))
        assertNull(PairingInfo.fromFields("192.0.2.10", "0", key, pin))
        assertNull(PairingInfo.fromFields("192.0.2.10", "8765", "", pin))
        assertNull(PairingInfo.fromFields("192.0.2.10", "8765", key, pin + "="))
    }
}
