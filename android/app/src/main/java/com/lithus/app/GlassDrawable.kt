package com.lithus.app

import android.app.UiModeManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.os.Build
import android.view.View
import android.view.ViewOutlineProvider
import androidx.core.content.ContextCompat

/**
 * Static liquid glass: the frosted coast behind the pane, magnified along its edge like a lens,
 * under a tint, a sheen and a lit rim. Solid when the user asks for more contrast.
 */
class GlassDrawable(private val view: View) : Drawable() {
    private val context: Context = view.context
    private val solid = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        context.getSystemService(UiModeManager::class.java).contrast > 0f
    private val density = context.resources.displayMetrics.density
    private val radius = 16 * density
    private val backdrop = Backdrop(context)
    private val frost = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val lens = Paint(frost).apply {
        style = Paint.Style.STROKE
        alpha = 90
    }
    private val tint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = color(if (solid) R.color.lithus_surface else R.color.lithus_glass) }
    private val sheen = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f * density
    }
    private val pane = RectF()
    private val band = RectF()
    private val matrix = Matrix()
    private val location = IntArray(2)
    private var frostShader: BitmapShader? = null
    private var frosted: Bitmap? = null

    private fun color(id: Int) = ContextCompat.getColor(context, id)

    override fun onBoundsChange(bounds: Rect) {
        pane.set(bounds)
        val top = color(if (solid) R.color.lithus_outline else R.color.lithus_rim_top)
        val bottom = color(if (solid) R.color.lithus_outline else R.color.lithus_rim_bottom)
        rim.shader = LinearGradient(
            pane.left, pane.top, pane.right * 0.35f, pane.bottom,
            intArrayOf(top, bottom, top), floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP,
        )
        val light = color(R.color.lithus_sheen)
        sheen.shader = LinearGradient(
            pane.left, pane.top, pane.left + pane.width() * 0.3f, pane.top + pane.height(),
            light, light and 0x00FFFFFF, Shader.TileMode.CLAMP,
        )
    }

    override fun draw(canvas: Canvas) {
        if (!solid) drawBackdrop(canvas)
        canvas.drawRoundRect(pane, radius, radius, tint)
        if (!solid) canvas.drawRoundRect(pane, radius, radius, sheen)
        val half = rim.strokeWidth / 2
        canvas.drawRoundRect(half, half, pane.right - half, pane.bottom - half, radius - half, radius - half, rim)
    }

    private fun drawBackdrop(canvas: Canvas) {
        val window = view.rootView
        if (window.width == 0 || window.height == 0) return
        val bitmap = backdrop.frosted(window.width, window.height)
        val shader = frostShader?.takeIf { frosted === bitmap }
            ?: BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).also {
                frostShader = it
                frosted = bitmap
            }
        view.getLocationInWindow(location)
        matrix.setScale(window.width.toFloat() / bitmap.width, window.height.toFloat() / bitmap.height)
        matrix.postTranslate(-location[0].toFloat(), -location[1].toFloat())
        shader.setLocalMatrix(matrix)
        frost.shader = shader
        canvas.drawRoundRect(pane, radius, radius, frost)
        matrix.postScale(LENS, LENS, pane.centerX(), pane.centerY())
        shader.setLocalMatrix(matrix)
        lens.shader = shader
        // Overlapping bands fade the refraction inward instead of ending it on a hard line.
        for (width in LENS_BANDS) {
            val inset = width * density / 2
            lens.strokeWidth = width * density
            band.set(pane)
            band.inset(inset, inset)
            canvas.drawRoundRect(band, radius - inset, radius - inset, lens)
        }
    }

    override fun getOutline(outline: Outline) {
        outline.setRoundRect(bounds, radius)
        outline.alpha = 1f
    }

    // The colours carry their own alpha, and nothing fades or tints the pane.
    override fun setAlpha(alpha: Int) = Unit

    override fun setColorFilter(colorFilter: ColorFilter?) = Unit

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT

    private companion object {
        const val LENS = 1.12f
        val LENS_BANDS = floatArrayOf(14f, 10f, 7f, 4f)
    }
}

/** Turns views into glass panes that stay aligned with the backdrop as they scroll and reflow. */
fun glaze(vararg panes: View) {
    panes.forEach {
        it.background = GlassDrawable(it)
        it.outlineProvider = ViewOutlineProvider.BACKGROUND
        it.elevation = 4 * it.resources.displayMetrics.density
    }
    val realign = { panes.forEach(View::invalidate) }
    panes.first().viewTreeObserver.apply {
        addOnScrollChangedListener(realign)
        addOnGlobalLayoutListener(realign)
    }
}
