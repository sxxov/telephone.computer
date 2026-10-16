package computer.telephone.connectors.pairing

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.RequiresApi

/**
 * The window that keeps WhatsApp's pairing code in view (plan064 M11, mock-up FTUE05e): text only,
 * because a picture-in-picture window takes no touch input. "Open WhatsApp" starts it; it opens
 * WhatsApp and enters picture-in-picture as it leaves (Android 12+ enters by itself, setAutoEnterEnabled;
 * older versions enter from onUserLeaveHint). Expanding the window returns to the app; closing it
 * ends it. The code is read from [PairingCodeDisplay] and drawn here, never kept in an intent.
 */
@RequiresApi(Build.VERSION_CODES.O)
internal class PairingCodeActivity : Activity(), PairingCodeDisplay.Window {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var title: TextView
    private lateinit var code: TextView
    private lateinit var step: TextView
    private var started = false
    private var enteredPictureInPicture = false
    // Set by each start: the next resume opens WhatsApp.
    private var openWhatsApp = true
    private var ended: String? = null
    private val redraw = Runnable { render() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildLayout())
        setPictureInPictureParams(pictureInPictureParams(true))
        render()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // "Open WhatsApp" again while this window is already up.
        openWhatsApp = true
    }

    override fun onStart() {
        super.onStart()
        started = true
        PairingCodeDisplay.attach(this)
    }

    override fun onResume() {
        super.onResume()
        render()
        if (openWhatsApp) {
            openWhatsApp = false
            val launch = packageManager.getLaunchIntentForPackage(PairingCodeDisplay.WHATSAPP)
            if (launch == null || PairingCodeDisplay.code() == null) {
                finishAndRemoveTask()
                return
            }
            // Starting WhatsApp pauses this window as the person leaving: onUserLeaveHint.
            startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Android 12 and later enter picture-in-picture by themselves; before it, leaving enters here.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && showing()) {
            enterPictureInPictureMode(pictureInPictureParams(true))
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            enteredPictureInPicture = true
            return
        }
        // Leaving picture-in-picture: the person expanded the window while it was still started, or
        // closed it, which stops it first.
        if (started) returnToApp() else finishAndRemoveTask()
    }

    override fun onStop() {
        super.onStop()
        started = false
        PairingCodeDisplay.attach(null)
        if (isFinishing) return
        // Stopped without entering picture-in-picture (it was not available, or the system refused
        // it): the notification keeps the code in view, and this window has nothing more to do.
        if (!enteredPictureInPicture) {
            PairingCodeDisplay.windowStopped(applicationContext)
            finishAndRemoveTask()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        PairingCodeDisplay.windowClosed()
        super.onDestroy()
    }

    override fun codeChanged(shown: PairingCodeDisplay.Code?, endedBecause: String?) {
        runOnUiThread {
            ended = endedBecause
            when (endedBecause) {
                // The app is back on screen, or the attempt was dropped: nothing left to show.
                "returned", "cancelled", "failed" -> finishAndRemoveTask()
                else -> render()
            }
        }
    }

    private fun showing(): Boolean {
        val shown = PairingCodeDisplay.code()
        return ended == null && shown != null && System.currentTimeMillis() < shown.expiresAt
    }

    private fun returnToApp() {
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        finishAndRemoveTask()
    }

    // The 16:10 window of the mock-up; the system allows 1:2.39 to 2.39:1.
    private fun pictureInPictureParams(autoEnter: Boolean): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder().setAspectRatio(Rational(16, 10))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) builder.setAutoEnterEnabled(autoEnter)
        return builder.build()
    }

    // The code while it is valid; "WhatsApp linked" or "Code expired" for a few seconds, then the window goes.
    private fun render() {
        handler.removeCallbacks(redraw)
        val shown = PairingCodeDisplay.code()
        val expiresAt = shown?.expiresAt ?: 0L
        val reason = ended
        when {
            reason == "linked" ->
                finished("WhatsApp linked", "You can go back to telephone.computer.", LINKED_VISIBLE_MS)
            reason == "expired" || (shown != null && System.currentTimeMillis() >= expiresAt) ->
                finished("Code expired", "Get a new code in telephone.computer.", EXPIRED_VISIBLE_MS)
            shown == null -> finishAndRemoveTask()
            else -> {
                code.text = shown.value
                code.contentDescription = shown.value.filter { it != '-' }.toList().joinToString(" ")
                step.text = "Tap Link with phone number instead"
                handler.postDelayed(redraw, maxOf(1L, expiresAt - System.currentTimeMillis()))
            }
        }
        // No automatic entry once there is no code to show.
        setPictureInPictureParams(pictureInPictureParams(showing()))
    }

    private fun finished(say: String, then: String, visibleMs: Long) {
        code.text = say
        code.contentDescription = say
        step.text = then
        handler.postDelayed({ finishAndRemoveTask() }, visibleMs)
    }

    // Material 3 tonal colours of the mock-up: surface container, primary container, on-surface.
    private fun buildLayout(): View {
        val density = resources.displayMetrics.density
        fun dp(value: Int) = (value * density).toInt()
        title = TextView(this).apply {
            text = "telephone.computer"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTextColor(Color.parseColor("#171D1E"))
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            gravity = Gravity.CENTER
            maxLines = 1
        }
        code = TextView(this).apply {
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.parseColor("#002023"))
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding(dp(8), dp(4), dp(8), dp(4))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#9EF0F8"))
                cornerRadius = dp(12).toFloat()
            }
            // The window can be as small as the system allows: the code shrinks to fit.
            setAutoSizeTextTypeUniformWithConfiguration(12, 34, 1, TypedValue.COMPLEX_UNIT_SP)
        }
        step = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTextColor(Color.parseColor("#3F484A"))
            gravity = Gravity.CENTER
            maxLines = 2
        }
        val wrap = LinearLayout.LayoutParams.WRAP_CONTENT
        val match = ViewGroup.LayoutParams.MATCH_PARENT
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(8), dp(12), dp(8))
            setBackgroundColor(Color.parseColor("#E3E9EA"))
            addView(title, LinearLayout.LayoutParams(match, wrap))
            addView(code, LinearLayout.LayoutParams(match, 0, 1f).apply { topMargin = dp(6); bottomMargin = dp(6) })
            addView(step, LinearLayout.LayoutParams(match, wrap))
        }
    }

    private companion object {
        // A finished code says so for as long as the iOS Live Activity does before it goes.
        const val LINKED_VISIBLE_MS = 6_000L
        const val EXPIRED_VISIBLE_MS = 30_000L
    }
}
