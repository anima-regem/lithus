package com.lithus.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class PairingInfoTest {
    private val sampleToken = "0123456789abcdef0123456789abcdef"

    @Test
    fun parsesDashboardUriAndPreservesPairingValues() {
        val result = parsePairingUri(" lithus://192.0.2.10:8765?token=$sampleToken ")
        assertNotNull(result)
        assertEquals("192.0.2.10", result?.host)
        assertEquals(8765, result?.port)
        assertEquals(sampleToken, result?.token)
    }

    @Test
    fun acceptsTrimmedManualFieldsAndLocalHostnames() {
        val result = PairingInfo.fromFields(" macbook.local ", " 8765 ", " $sampleToken ")
        assertNotNull(result)
        assertEquals("macbook.local", result?.host)
    }

    @Test
    fun rejectsEmptyOrMalformedPairingDetails() {
        for (uri in listOf(
            "",
            "lithus://",
            "https://192.0.2.10:8765?token=$sampleToken",
            "lithus://192.0.2.10?token=$sampleToken",
            "lithus://192.0.2.10:8765",
            "lithus://192.0.2.10:65536?token=$sampleToken",
            "lithus://192.0.2.10:8765?token=too-short",
            "lithus://192.0.2.10:8765?token=$sampleToken&token=$sampleToken",
            "lithus://user@192.0.2.10:8765?token=$sampleToken",
            "lithus://192.0.2.10:8765/other?token=$sampleToken",
            "lithus://192.0.2.10:8765?token=$sampleToken#other",
        )) {
            assertNull(uri, parsePairingUri(uri))
        }
        assertNull(PairingInfo.fromFields("192.0.2.10/other", "8765", sampleToken))
        assertNull(PairingInfo.fromFields("192.0.2.10", "0", sampleToken))
        assertNull(PairingInfo.fromFields("192.0.2.10", "8765", ""))
    }
}
