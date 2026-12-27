package com.lithus.app

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.drawable.Drawable
import androidx.core.content.ContextCompat

/** The static coastline behind the glass, with the shapes of the showcase artwork recomposed for a phone. */
class Backdrop(private val context: Context) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)

    override fun draw(canvas: Canvas) = paintCoast(canvas, bounds.width().toFloat(), bounds.height().toFloat())

    private fun paintCoast(canvas: Canvas, width: Float, height: Float) {
        fun color(id: Int) = ContextCompat.getColor(context, id)
        // Paths are authored on a 100 x 200 board and stretched to the window.
        val board = Matrix().apply { setScale(width / 100f, height / 200f) }
        fun fill(id: Int, build: Path.() -> Unit) {
            paint.shader = null
            paint.color = color(id)
            canvas.drawPath(Path().apply(build).apply { transform(board) }, paint)
        }
        fun gradient(top: Float, bottom: Float, vararg ids: Int) {
            paint.color = Color.BLACK
            paint.shader = LinearGradient(
                0f, top * height, 0f, bottom * height,
                ids.map(::color).toIntArray(), null, Shader.TileMode.CLAMP,
            )
            canvas.drawRect(0f, top * height, width, height, paint)
        }

        gradient(0f, 0.5f, R.color.lithus_sky_top, R.color.lithus_sky_mid, R.color.lithus_sky_low)
        val sun = color(R.color.lithus_sun)
        paint.shader = RadialGradient(width * 0.82f, height * 0.13f, width * 0.6f, sun, sun and 0x00FFFFFF, Shader.TileMode.CLAMP)
        canvas.drawCircle(width * 0.82f, height * 0.13f, width * 0.6f, paint)
        gradient(0.37f, 1f, R.color.lithus_water_top, R.color.lithus_water_low)
        fill(R.color.lithus_far) {
            moveTo(0f, 74f); cubicTo(12f, 66f, 22f, 52f, 34f, 50f); cubicTo(46f, 50f, 50f, 70f, 66f, 72f)
            cubicTo(78f, 74f, 90f, 75f, 100f, 75f); lineTo(0f, 76f); close()
        }
        fill(R.color.lithus_shore) {
            moveTo(0f, 82f); cubicTo(14f, 76f, 24f, 63f, 36f, 68f); cubicTo(48f, 84f, 66f, 92f, 100f, 98f)
            cubicTo(60f, 102f, 30f, 100f, 0f, 96f); close()
        }
        fill(R.color.lithus_land) {
            moveTo(0f, 112f); cubicTo(22f, 106f, 42f, 114f, 58f, 128f); cubicTo(70f, 134f, 74f, 148f, 100f, 156f)
            lineTo(100f, 200f); lineTo(0f, 200f); close()
        }
        fill(R.color.lithus_reef) {
            moveTo(0f, 146f); cubicTo(24f, 138f, 40f, 146f, 52f, 162f); cubicTo(64f, 164f, 78f, 180f, 100f, 182f)
            lineTo(100f, 200f); lineTo(0f, 200f); close()
        }
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = width / 160f
        fill(R.color.lithus_foam) {
            moveTo(0f, 113f); cubicTo(22f, 107f, 42f, 115f, 58f, 129f); cubicTo(70f, 135f, 74f, 149f, 100f, 157f)
        }
        paint.style = Paint.Style.FILL
    }

    /** A small blurred copy of the coast for panes to show through; drawn once per window size and theme. */
    fun frosted(width: Int, height: Int): Bitmap {
        val night = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        val key = Triple(width, height, night)
        cache?.takeIf { it.first == key }?.let { return it.second }
        val bitmap = Bitmap.createBitmap(
            (width / FROST_SCALE).coerceAtLeast(1), (height / FROST_SCALE).coerceAtLeast(1), Bitmap.Config.ARGB_8888,
        )
        paintCoast(Canvas(bitmap), bitmap.width.toFloat(), bitmap.height.toFloat())
        boxBlur(bitmap)
        cache = key to bitmap
        return bitmap
    }

    private fun boxBlur(bitmap: Bitmap) {
        val width = bitmap.width
        val height = bitmap.height
        var from = IntArray(width * height).also { bitmap.getPixels(it, 0, width, 0, 0, width, height) }
        var to = IntArray(from.size)
        repeat(4) { pass ->
            val horizontal = pass % 2 == 0
            for (y in 0 until height) for (x in 0 until width) {
                var red = 0
                var green = 0
                var blue = 0
                for (step in -BLUR..BLUR) {
                    val pixel = if (horizontal) {
                        from[y * width + (x + step).coerceIn(0, width - 1)]
                    } else {
                        from[(y + step).coerceIn(0, height - 1) * width + x]
                    }
                    red += Color.red(pixel)
                    green += Color.green(pixel)
                    blue += Color.blue(pixel)
                }
                val count = BLUR * 2 + 1
                to[y * width + x] = Color.rgb(red / count, green / count, blue / count)
            }
            from = to.also { to = from }
        }
        bitmap.setPixels(from, 0, width, 0, 0, width, height)
    }

    override fun setAlpha(alpha: Int) = Unit

    override fun setColorFilter(colorFilter: ColorFilter?) = Unit

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.OPAQUE

    companion object {
        const val FROST_SCALE = 8
        private const val BLUR = 2
        private var cache: Pair<Triple<Int, Int, Int>, Bitmap>? = null
    }
}
