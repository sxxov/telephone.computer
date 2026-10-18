package computer.telephone.connectors.pairing

import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Typeface
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.DrawableRes
import androidx.annotation.RequiresApi
import androidx.annotation.StringRes
import androidx.core.content.ContextCompat
import computer.telephone.connectors.R

/**
 * The guide window of WhatsApp's pairing (plan064 M11, DR-04, C137): a picture-in-picture slideshow of
 * the six steps to take in WhatsApp, each with a picture, the last one the code ([PairingGuide]). It
 * opens when the pairing page does: [PairingCodeDisplay] starts it, and it enters picture-in-picture
 * itself on its first resume, over the page and then over WhatsApp. It enters explicitly rather than
 * through `setAutoEnterEnabled`, which only fires when the person leaves by gesture, and a window the
 * app opens has to float at once. When the system refuses, the notification shows the code instead.
 *
 * A picture-in-picture window takes no touch on its content, but a tap on the window brings up the
 * system's overlay, which draws the actions set with `setActions`: Back and Next while the slideshow
 * runs, Return to app once WhatsApp has answered. They arrive as broadcasts and move the slideshow in
 * [PairingCodeDisplay], which holds its state, so it survives this activity and is mirrored to the app.
 * Expanding the window returns to the app and closing it ends it.
 *
 * Colours are theme resources (res/values pairing_colors.xml): the app's fixed monochrome scheme, light, and
 * dark by `values-night`. A change of appearance re-colours the views in place (`uiMode` is handled
 * here), because recreating the activity would drop the window.
 */
@RequiresApi(Build.VERSION_CODES.O)
internal class PairingCodeActivity : Activity(), PairingCodeDisplay.Window {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var root: LinearLayout
    private lateinit var picture: ImageView
    private lateinit var code: TextView
    private lateinit var caption: TextView
    private lateinit var hint: TextView
    private lateinit var dots: PairingStepDots
    private var started = false
    private var entering = false
    private var enteredPictureInPicture = false
    // What is drawn: a step from 1 to 6, or one of the two result icons (0 before the first draw).
    private var drawn = 0
    private val redraw = Runnable { render() }
    private val commands =
        object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                when (intent.action) {
                    ACTION_BACK -> PairingCodeDisplay.move(forward = false)
                    ACTION_NEXT -> PairingCodeDisplay.move(forward = true)
                    ACTION_RETURN -> returnToApp()
                }
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildLayout())
        ContextCompat.registerReceiver(
            this,
            commands,
            IntentFilter().apply {
                addAction(ACTION_BACK)
                addAction(ACTION_NEXT)
                addAction(ACTION_RETURN)
            },
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        render()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // The dark or light scheme changed: the resources now resolve to the new ones, pictures included.
        applyColors()
        drawn = 0
        render()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        render()
    }

    override fun onStart() {
        super.onStart()
        started = true
        PairingCodeDisplay.attach(this)
    }

    override fun onResume() {
        super.onResume()
        // The window opens over the page: it floats as soon as it is on screen, once.
        if (render() && !entering && !enteredPictureInPicture) enterPictureInPicture()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            enteredPictureInPicture = true
            PairingCodeDisplay.windowEntered(this, this)
            return
        }
        // Leaving picture-in-picture: the person expanded the window while it was still started, or
        // closed it, which stops it first.
        if (started) returnToApp() else finishAndRemoveTask()
    }

    override fun onStop() {
        super.onStop()
        started = false
        if (isFinishing) return
        // Stopped without entering picture-in-picture (it was not available, or the system refused
        // it): the notification keeps the code in view, and this window has nothing more to do.
        if (!enteredPictureInPicture) {
            PairingCodeDisplay.windowStopped(applicationContext, this)
            finishAndRemoveTask()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        unregisterReceiver(commands)
        (picture.drawable as? AnimatedImageDrawable)?.stop()
        PairingCodeDisplay.windowDestroyed(this)
        super.onDestroy()
    }

    override fun changed() {
        runOnUiThread { render() }
    }

    override fun close() {
        runOnUiThread { finishAndRemoveTask() }
    }

    private fun enterPictureInPicture() {
        entering = true
        if (!enterPictureInPictureMode(pictureInPictureParams())) {
            PairingCodeDisplay.enterRefused(this)
            finishAndRemoveTask()
        }
    }

    private fun returnToApp() {
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        finishAndRemoveTask()
    }

    // A 4:3 window, inside the 1:2.39 to 2.39:1 the system allows: room for a picture over a line of
    // instruction. It is not video, so resizing is not seamless.
    private fun pictureInPictureParams(): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder().setAspectRatio(Rational(4, 3)).setActions(actions())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setSeamlessResizeEnabled(false)
            builder.setTitle(getString(R.string.pairing_title))
            builder.setSubtitle(caption.text)
        }
        return builder.build()
    }

    // Back and Next while the slideshow runs (each disabled at its end), Return to app once WhatsApp has answered.
    private fun actions(): List<RemoteAction> {
        val held = PairingCodeDisplay.guide()
        if (held?.result != null) return listOf(action(ACTION_RETURN, R.drawable.ic_pairing_return, R.string.pairing_return, true))
        return listOf(
            action(ACTION_BACK, R.drawable.ic_pairing_back, R.string.pairing_back, held?.canGoBack == true),
            action(ACTION_NEXT, R.drawable.ic_pairing_next, R.string.pairing_next, held?.canGoNext == true),
        )
    }

    private fun action(name: String, @DrawableRes icon: Int, @StringRes label: Int, enabled: Boolean): RemoteAction {
        val title = getString(label)
        val intent =
            PendingIntent.getBroadcast(this, name.hashCode(), Intent(name).setPackage(packageName), PendingIntent.FLAG_IMMUTABLE)
        return RemoteAction(Icon.createWithResource(this, icon), title, title, intent).apply { isEnabled = enabled }
    }

    // Draws the slideshow's step, or how the link ended; false when there is nothing to show and the window is going.
    private fun render(): Boolean {
        if (isFinishing || isDestroyed) return false
        handler.removeCallbacks(redraw)
        var held = PairingCodeDisplay.guide()
        var shown = PairingCodeDisplay.code()
        if (held != null && held.result == null && shown != null && System.currentTimeMillis() >= shown.expiresAt) {
            // The countdown ran out while the window showed the code: it says so without waiting for the app.
            PairingCodeDisplay.codeExpired()
            held = PairingCodeDisplay.guide()
            shown = null
        }
        if (held == null) {
            finishAndRemoveTask()
            return false
        }
        val result = held.result
        if (result != null) drawResult(result) else drawStep(held.step, shown)
        if (result == null && shown != null) {
            handler.postDelayed(redraw, maxOf(1L, shown.expiresAt - System.currentTimeMillis()))
        }
        setPictureInPictureParams(pictureInPictureParams())
        return true
    }

    private fun drawStep(step: Int, shown: PairingCodeDisplay.Code?) {
        val last = step == PairingGuide.STEPS
        // Before WhatsApp has answered with the code, the last step says it is coming.
        caption.text = getString(if (last && shown == null) R.string.pairing_code_waiting else INSTRUCTIONS[step - 1])
        root.contentDescription = getString(R.string.pairing_step_counter, step, PairingGuide.STEPS, caption.text)
        dots.visibility = View.VISIBLE
        dots.show(step)
        hint.text = getString(R.string.pairing_controls_hint)
        hint.visibility = if (step == 1) View.VISIBLE else View.GONE
        if (last) {
            picture.visibility = View.GONE
            code.visibility = View.VISIBLE
            code.text = shown?.value ?: "…"
            code.contentDescription = shown?.value?.filter { it != '-' }?.toList()?.joinToString(" ") ?: caption.text
            drawn = step
            return
        }
        code.visibility = View.GONE
        picture.visibility = View.VISIBLE
        if (drawn != step) setPicture(PairingSlideArt.load(this, step), step)
    }

    // How the link ended: the window stays until the person returns to the app with its Return to app action.
    private fun drawResult(result: String) {
        val linked = result == "linked"
        caption.text = getString(
            when (result) {
                "linked" -> R.string.pairing_linked
                "expired" -> R.string.pairing_expired
                else -> R.string.pairing_failed
            },
        )
        root.contentDescription = caption.text
        code.visibility = View.GONE
        dots.visibility = View.GONE
        hint.text = getString(R.string.pairing_result_hint)
        hint.visibility = View.VISIBLE
        picture.visibility = View.VISIBLE
        val key = if (linked) RESULT_LINKED else RESULT_PROBLEM
        if (drawn != key) {
            val icon = if (linked) R.drawable.ic_pairing_linked else R.drawable.ic_pairing_problem
            setPicture(requireNotNull(getDrawable(icon)) { "Missing pairing icon" }, key)
        }
    }

    private fun setPicture(drawable: Drawable, key: Int) {
        (picture.drawable as? AnimatedImageDrawable)?.stop()
        picture.setImageDrawable(drawable)
        drawn = key
    }

    // The Material 3 roles of the colour resources: surface container, primary container, on-surface.
    private fun applyColors() {
        root.setBackgroundColor(getColor(R.color.pairing_surface))
        caption.setTextColor(getColor(R.color.pairing_on_surface))
        code.setTextColor(getColor(R.color.pairing_on_code_container))
        (code.background as GradientDrawable).setColor(getColor(R.color.pairing_code_container))
        hint.setTextColor(getColor(R.color.pairing_on_surface_variant))
        val active = getColor(R.color.pairing_on_surface)
        dots.colors(active, (active and 0x00FFFFFF) or FAINT_ALPHA)
    }

    private fun buildLayout(): View {
        val density = resources.displayMetrics.density
        fun dp(value: Int) = (value * density).toInt()
        val match = ViewGroup.LayoutParams.MATCH_PARENT
        val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
        picture = ImageView(this).apply { scaleType = ImageView.ScaleType.FIT_CENTER }
        code = TextView(this).apply {
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding(dp(8), dp(4), dp(8), dp(4))
            background = GradientDrawable().apply { cornerRadius = dp(12).toFloat() }
            // The window can be as small as the system allows: the code shrinks to fit.
            setAutoSizeTextTypeUniformWithConfiguration(12, 34, 1, TypedValue.COMPLEX_UNIT_SP)
        }
        val art = FrameLayout(this).apply {
            addView(picture, FrameLayout.LayoutParams(match, match))
            addView(code, FrameLayout.LayoutParams(match, match).apply {
                topMargin = dp(4)
                bottomMargin = dp(4)
            })
        }
        // One line of instruction, large; a long one takes a second line or shrinks to fit.
        caption = TextView(this).apply {
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            gravity = Gravity.CENTER
            maxLines = 2
            setAutoSizeTextTypeUniformWithConfiguration(12, 18, 1, TypedValue.COMPLEX_UNIT_SP)
        }
        hint = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            gravity = Gravity.CENTER
            maxLines = 1
        }
        dots = PairingStepDots(this)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(8), dp(10), dp(8))
            addView(art, LinearLayout.LayoutParams(match, 0, 1f))
            addView(caption, LinearLayout.LayoutParams(match, dp(44)).apply { topMargin = dp(4) })
            addView(hint, LinearLayout.LayoutParams(match, wrap))
            addView(dots, LinearLayout.LayoutParams(match, wrap).apply { topMargin = dp(4) })
        }
        applyColors()
        return root
    }

    private companion object {
        const val ACTION_BACK = "computer.telephone.connectors.pairing.BACK"
        const val ACTION_NEXT = "computer.telephone.connectors.pairing.NEXT"
        const val ACTION_RETURN = "computer.telephone.connectors.pairing.RETURN"
        // What `drawn` holds for each result's icon, above every step.
        const val RESULT_LINKED = 101
        const val RESULT_PROBLEM = 102
        // The share of the text colour the dots of the steps still to come keep.
        const val FAINT_ALPHA = 0x66 shl 24
        val INSTRUCTIONS =
            intArrayOf(
                R.string.pairing_step_1,
                R.string.pairing_step_2,
                R.string.pairing_step_3,
                R.string.pairing_step_4,
                R.string.pairing_step_5,
                R.string.pairing_step_6,
            )
    }
}
