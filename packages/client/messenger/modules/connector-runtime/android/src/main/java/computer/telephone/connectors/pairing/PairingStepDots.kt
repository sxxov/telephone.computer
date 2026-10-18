package computer.telephone.connectors.pairing

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View

/** The slideshow's position: one dot per step, the current one solid and the rest faint. Decoration; the window's description says the step. */
internal class PairingStepDots(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val density = resources.displayMetrics.density
    private var step = 1
    private var activeColor = 0
    private var faintColor = 0

    fun show(step: Int) {
        this.step = step
        invalidate()
    }

    fun colors(active: Int, faint: Int) {
        activeColor = active
        faintColor = faint
        invalidate()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(
            resolveSize(((PairingGuide.STEPS * (DOT + GAP)) * density).toInt(), widthMeasureSpec),
            (DOT * density).toInt(),
        )
    }

    override fun onDraw(canvas: Canvas) {
        val radius = DOT * density / 2
        val total = PairingGuide.STEPS * DOT * density + (PairingGuide.STEPS - 1) * GAP * density
        var x = (width - total) / 2 + radius
        for (position in 1..PairingGuide.STEPS) {
            paint.color = if (position == step) activeColor else faintColor
            canvas.drawCircle(x, height / 2f, radius, paint)
            x += (DOT + GAP) * density
        }
    }

    private companion object {
        const val DOT = 6
        const val GAP = 6
    }
}
