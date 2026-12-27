package com.lithus.app

import com.google.zxing.BinaryBitmap
import com.google.zxing.LuminanceSource
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

internal object QrCodeDecoder {
    fun decode(pixels: IntArray, width: Int, height: Int): PairingInfo? {
        if (!validDimensions(pixels.size, width, height)) return null
        return read(RGBLuminanceSource(width, height, pixels))?.let(::parsePairingUri)
    }

    fun decode(luminance: ByteArray, width: Int, height: Int, rotationDegrees: Int): PairingInfo? {
        if (!validDimensions(luminance.size, width, height)) return null
        fun source(bytes: ByteArray, w: Int, h: Int) =
            PlanarYUVLuminanceSource(bytes, w, h, 0, 0, w, h, false)
        read(source(luminance, width, height))?.let { return parsePairingUri(it) }
        if (rotationDegrees !in listOf(90, 180, 270)) return null
        val rowWidth = if (rotationDegrees == 180) width else height
        val rowCount = if (rotationDegrees == 180) height else width
        val rotated = ByteArray(luminance.size)
        for (y in 0 until height) {
            for (x in 0 until width) {
                val index = when (rotationDegrees) {
                    90 -> x * rowWidth + height - 1 - y
                    180 -> (height - 1 - y) * width + width - 1 - x
                    else -> (width - 1 - x) * rowWidth + y
                }
                rotated[index] = luminance[y * width + x]
            }
        }
        return read(source(rotated, rowWidth, rowCount))?.let(::parsePairingUri)
    }

    private fun validDimensions(size: Int, width: Int, height: Int): Boolean =
        width > 0 && height > 0 && width.toLong() * height == size.toLong()

    private fun read(source: LuminanceSource): String? = readOnce(source) ?: readOnce(source.invert())

    private fun readOnce(source: LuminanceSource): String? = try {
        QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source))).text
    } catch (_: ReaderException) {
        null
    }
}
