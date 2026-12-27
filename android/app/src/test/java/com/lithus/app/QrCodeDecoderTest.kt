package com.lithus.app

import com.google.zxing.BarcodeFormat
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class QrCodeDecoderTest {
    private val key = "A".repeat(43)
    private val pin = "Q".repeat(43)
    private val uri = "lithus://192.0.2.5:8765?key=$key&pin=$pin"
    private val pairing = PairingInfo.fromFields("192.0.2.5", "8765", key, pin)

    @Test fun decodesPairingQrFromArgbPixels() {
        val qr = encode(uri)
        assertNotNull(pairing)
        assertEquals(pairing, QrCodeDecoder.decode(qr.argb(), qr.width, qr.height))
    }

    @Test fun decodesInvertedAndRotatedPairingQrFromLuminance() {
        val qr = encode(uri)
        val rotated = ByteArray(qr.width * qr.height) { i ->
            if (qr[qr.width - 1 - i / qr.height, i % qr.height]) 255.toByte() else 0
        }
        assertNotNull(pairing)
        assertEquals(pairing, QrCodeDecoder.decode(rotated, qr.height, qr.width, 90))
    }

    @Test fun rejectsForeignAndMalformedPairingQrCodes() {
        for (content in listOf("https://example.org/", "lithus://192.0.2.5:8765?key=short&pin=$pin")) {
            val qr = encode(content)
            assertNull(QrCodeDecoder.decode(qr.argb(), qr.width, qr.height))
        }
    }

    @Test fun decodesOnlyInsideTheLuminanceCrop() {
        val qr = encode(uri)
        val frameWidth = qr.width * 2 + 16
        val frameHeight = qr.height + 24
        val left = qr.width + 16
        val top = 12
        val frame = ByteArray(frameWidth * frameHeight) { 255.toByte() }
        for (y in 0 until qr.height) {
            for (x in 0 until qr.width) {
                if (qr[x, y]) frame[(y + top) * frameWidth + left + x] = 0
            }
        }
        assertNotNull(pairing)
        assertEquals(pairing, QrCodeDecoder.decode(frame, frameWidth, frameHeight, 90, left, top, qr.width, qr.height))
        assertNull(QrCodeDecoder.decode(frame, frameWidth, frameHeight, 90, 0, top, qr.width, qr.height))
        assertNull(QrCodeDecoder.decode(frame, frameWidth, frameHeight, 90, left + 1, top, qr.width, qr.height))
    }

    @Test fun rejectsBlankImagesAndInvalidDimensions() {
        assertNull(QrCodeDecoder.decode(IntArray(64 * 64) { -1 }, 64, 64))
        assertNull(QrCodeDecoder.decode(ByteArray(0), 1, 1, 0))
    }

    private fun encode(content: String) = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, 320, 256)

    private fun BitMatrix.argb() = IntArray(width * height) { i ->
        if (get(i % width, i / width)) 0xff000000.toInt() else -1
    }
}
