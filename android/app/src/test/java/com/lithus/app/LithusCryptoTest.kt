package com.lithus.app

import java.util.Base64
import javax.crypto.AEADBadTagException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class LithusCryptoTest {
    private val key = ByteArray(32)

    @Test
    fun computesInteroperableHmacProof() {
        assertEquals(
            "hTx0A5N9i2I5VpsYTreZP8X3Ua786ijyyGOFji0pxQs=",
            LithusCrypto.proof(key, Base64.getEncoder().encodeToString(ByteArray(16))),
        )
        assertThrows(IllegalArgumentException::class.java) { LithusCrypto.proof(key, "") }
    }

    @Test
    fun authenticatesCiphertextAndSequence() {
        val message = """{"type":"notification","text":"始め 🐱"}"""
        val box = LithusCrypto.seal(key, message, "1")
        assertEquals(message, LithusCrypto.open(key, box, "1"))
        assertThrows(AEADBadTagException::class.java) { LithusCrypto.open(key, box, "2") }
        val bytes = Base64.getDecoder().decode(box.ct)
        bytes[0] = (bytes[0].toInt() xor 1).toByte()
        val tampered = box.copy(ct = Base64.getEncoder().encodeToString(bytes))
        assertThrows(AEADBadTagException::class.java) { LithusCrypto.open(key, tampered, "1") }
    }
}
