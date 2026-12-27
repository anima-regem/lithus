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

    fun decode(
        luminance: ByteArray,
        width: Int,
        height: Int,
        rotationDegrees: Int,
        cropLeft: Int = 0,
        cropTop: Int = 0,
        cropWidth: Int = width,
        cropHeight: Int = height,
    ): PairingInfo? {
        if (!validDimensions(luminance.size, width, height) ||
            cropWidth <= 0 || cropHeight <= 0 || cropLeft < 0 || cropTop < 0 ||
            cropLeft > width - cropWidth || cropTop > height - cropHeight
        ) return null
        val visible = PlanarYUVLuminanceSource(luminance, width, height, cropLeft, cropTop, cropWidth, cropHeight, false)
        read(visible)?.let { return parsePairingUri(it) }
        if (rotationDegrees !in listOf(90, 180, 270)) return null
        val pixels = visible.matrix
        val rowWidth = if (rotationDegrees == 180) cropWidth else cropHeight
        val rowCount = if (rotationDegrees == 180) cropHeight else cropWidth
        val rotated = ByteArray(pixels.size)
        for (y in 0 until cropHeight) {
            for (x in 0 until cropWidth) {
                val index = when (rotationDegrees) {
                    90 -> x * rowWidth + cropHeight - 1 - y
                    180 -> (cropHeight - 1 - y) * cropWidth + cropWidth - 1 - x
                    else -> (cropWidth - 1 - x) * rowWidth + y
                }
                rotated[index] = pixels[y * cropWidth + x]
            }
        }
        return read(PlanarYUVLuminanceSource(rotated, rowWidth, rowCount, 0, 0, rowWidth, rowCount, false))
            ?.let(::parsePairingUri)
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
