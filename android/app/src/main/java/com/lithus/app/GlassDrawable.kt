package com.lithus.app

import android.app.UiModeManager
import android.content.Context
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.os.Build
import androidx.core.content.ContextCompat

/** Static glass pane: a translucent tint with a lit rim. Solid when the user asks for more contrast. */
class GlassDrawable(context: Context) : Drawable() {
    private val solid = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        context.getSystemService(UiModeManager::class.java).contrast > 0f
    private val radius = 16 * context.resources.displayMetrics.density
    private val rimTop = ContextCompat.getColor(context, if (solid) R.color.lithus_outline else R.color.lithus_rim_top)
    private val rimBottom = ContextCompat.getColor(context, if (solid) R.color.lithus_outline else R.color.lithus_rim_bottom)
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = ContextCompat.getColor(context, if (solid) R.color.lithus_surface else R.color.lithus_glass)
    }
    private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f
    }
    private val pane = RectF()

    override fun onBoundsChange(bounds: Rect) {
        pane.set(bounds)
        pane.inset(rim.strokeWidth / 2, rim.strokeWidth / 2)
        rim.shader = LinearGradient(0f, pane.top, 0f, pane.bottom, rimTop, rimBottom, Shader.TileMode.CLAMP)
    }

    override fun draw(canvas: Canvas) {
        canvas.drawRoundRect(pane, radius, radius, fill)
        canvas.drawRoundRect(pane, radius, radius, rim)
    }

    // The colours carry their own alpha, and nothing fades or tints the pane.
    override fun setAlpha(alpha: Int) = Unit

    override fun setColorFilter(colorFilter: ColorFilter?) = Unit

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
