package com.lithus.app

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.pow

/** Text sits on glass over the coast, so every colour the coast can put behind a pane must stay readable. */
class GlassContrastTest {
    private val coast = listOf(
        "sky_top", "sky_mid", "sky_low", "sun", "water_top", "water_low", "far", "shore", "land", "reef", "foam",
    )

    @Test
    fun lightGlassKeepsTextReadable() = check("values")

    @Test
    fun darkGlassKeepsTextReadable() = check("values-night")

    private fun check(folder: String) {
        val colors = Regex("""<color name="lithus_(\w+)">#(\w+)</color>""")
            .findAll(File("src/main/res/$folder/colors.xml").readText())
            .associate { it.groupValues[1] to it.groupValues[2].toLong(16) }
        for (behind in coast) {
            var pane = rgb(colors.getValue(behind))
            pane = over(colors.getValue("glass"), pane)
            pane = over(colors.getValue("sheen"), pane)
            val pill = over(colors.getValue("pill"), pane)
            for ((text, background) in listOf(
                "text" to pane, "text_secondary" to pane, "danger" to pane, "focus" to pane, "text" to pill,
            )) {
                val ratio = contrast(rgb(colors.getValue(text)), background)
                assertTrue("$folder: $text over $behind is $ratio:1", ratio >= 4.5)
            }
        }
    }

    private fun rgb(color: Long) = listOf(16, 8, 0).map { (color shr it and 0xFF) / 255.0 }

    private fun over(color: Long, below: List<Double>): List<Double> {
        val alpha = (color shr 24 and 0xFF) / 255.0
        return rgb(color).zip(below) { top, bottom -> top * alpha + bottom * (1 - alpha) }
    }

    private fun luminance(color: List<Double>): Double {
        val (r, g, b) = color.map { if (it <= 0.04045) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    private fun contrast(a: List<Double>, b: List<Double>): Double {
        val (high, low) = listOf(luminance(a), luminance(b)).sortedDescending()
        return (high + 0.05) / (low + 0.05)
    }
}
