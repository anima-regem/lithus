package com.lithus.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.util.Base64
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

internal object AppIconEncoder {
    private const val MAX_PNG_BYTES = 16 * 1024

    fun encode(icon: Drawable): String? {
        val png = render(icon, 96)?.takeIf { it.size <= MAX_PNG_BYTES }
            ?: render(icon, 64)?.takeIf { it.size <= MAX_PNG_BYTES }
            ?: render(icon, 48)?.takeIf { it.size <= MAX_PNG_BYTES }
        return png?.let { Base64.encodeToString(it, Base64.NO_WRAP) }
    }

    private fun render(icon: Drawable, size: Int): ByteArray? {
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val bounds = Rect(icon.bounds)
        return try {
            val w = icon.intrinsicWidth.takeIf { it > 0 } ?: size
            val h = icon.intrinsicHeight.takeIf { it > 0 } ?: size
            val scale = size.toDouble() / maxOf(w, h)
            val width = (w * scale).roundToInt().coerceAtLeast(1)
            val height = (h * scale).roundToInt().coerceAtLeast(1)
            val left = (size - width) / 2
            val top = (size - height) / 2
            icon.setBounds(left, top, left + width, top + height)
            icon.draw(Canvas(bitmap))
            val output = ByteArrayOutputStream()
            if (bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) output.toByteArray() else null
        } finally {
            try {
                icon.setBounds(bounds)
            } finally {
                bitmap.recycle()
            }
        }
    }
}
