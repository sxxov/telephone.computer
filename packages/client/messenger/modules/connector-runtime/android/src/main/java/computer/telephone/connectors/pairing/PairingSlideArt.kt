package computer.telephone.connectors.pairing

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import computer.telephone.connectors.R

/**
 * The picture of each slide of the guide window (DR-04). Every step draws a file of the owner's if one
 * exists, and a placeholder of ours otherwise, so the artwork is swapped by dropping files in and
 * changes no code.
 *
 * To swap one: put the file at `android/src/main/assets/pairing/slide-<step>.<ext>` in this module,
 * with the step from 1 to 5 (step 6 is the code) and `ext` one of `gif`, `webp`, `png` or `jpg`. A
 * `gif` or an animated `webp` plays in a loop from Android 9; before it, its first frame shows. Any
 * size and ratio fits: it is scaled to the window with its ratio kept, and a transparent background
 * shows the window's own. About 480 by 270 pixels is plenty, since the window is small. The first
 * file found for a step in that order wins.
 */
internal object PairingSlideArt {
    private const val DIRECTORY = "pairing"
    private val EXTENSIONS = listOf("gif", "webp", "png", "jpg")
    // A decoded picture is at most this wide: the window is a few hundred pixels across.
    private const val MAX_WIDTH = 640

    private val PLACEHOLDERS =
        intArrayOf(
            R.drawable.pairing_placeholder_1,
            R.drawable.pairing_placeholder_2,
            R.drawable.pairing_placeholder_3,
            R.drawable.pairing_placeholder_4,
            R.drawable.pairing_placeholder_5,
        )

    /** The picture of a step from 1 to 5. An animated one is already started and loops. */
    fun load(context: Context, step: Int): Drawable {
        val supplied = supplied(context, step)
        if (supplied != null) return supplied
        return requireNotNull(context.getDrawable(PLACEHOLDERS[step - 1])) { "Missing pairing placeholder" }
    }

    // The owner's file for the step, or null when there is none or it cannot be read.
    private fun supplied(context: Context, step: Int): Drawable? {
        val names = context.assets.list(DIRECTORY).orEmpty().toSet()
        val file = EXTENSIONS.map { "slide-$step.$it" }.firstOrNull { it in names } ?: return null
        val path = "$DIRECTORY/$file"
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) decode(context, path) else firstFrame(context, path)
    }

    private fun decode(context: Context, path: String): Drawable {
        val source = ImageDecoder.createSource(context.assets, path)
        val drawable =
            ImageDecoder.decodeDrawable(source) { decoder, info, _ ->
                decoder.setTargetSampleSize(maxOf(1, info.size.width / MAX_WIDTH))
            }
        if (drawable is AnimatedImageDrawable) {
            drawable.repeatCount = AnimatedImageDrawable.REPEAT_INFINITE
            drawable.start()
        }
        return drawable
    }

    private fun firstFrame(context: Context, path: String): Drawable =
        context.assets.open(path).use { BitmapDrawable(context.resources, BitmapFactory.decodeStream(it)) }
}
