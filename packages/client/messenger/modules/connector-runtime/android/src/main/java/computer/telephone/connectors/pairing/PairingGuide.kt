package computer.telephone.connectors.pairing

/**
 * The guide window's slideshow (DR-04, C137): where it is and how it ends. Plain Kotlin with no
 * Android types, so the rules fit on a screen. Step 1 opens WhatsApp, steps 2 to 5 are the taps, step 6
 * is the code ([STEPS], the same six as `PAIRING_GUIDE_STEPS` in contracts/native/pairing.ts). The
 * activity draws it; [PairingCodeDisplay] holds it for the whole attempt and mirrors it to the app.
 *
 * Once WhatsApp's answer is in ([result]) the slideshow is over: Back and Next do nothing and the
 * window offers Return to app.
 */
internal data class PairingGuide(val step: Int = 1, val result: String? = null) {
    fun back(): PairingGuide = if (result == null && step > 1) copy(step = step - 1) else this

    fun next(): PairingGuide = if (result == null && step < STEPS) copy(step = step + 1) else this

    /** WhatsApp was opened from step 1: the person is on to the profile. Later steps stay where they are. */
    fun opened(): PairingGuide = if (result == null && step == 1) copy(step = 2) else this

    /** How the link ended: `linked`, `expired` or `failed`. The first answer stays. */
    fun ended(reason: String): PairingGuide {
        require(reason in RESULTS) { "Unsupported pairing result" }
        return if (result == null) copy(result = reason) else this
    }

    val canGoBack: Boolean get() = result == null && step > 1
    val canGoNext: Boolean get() = result == null && step < STEPS

    companion object {
        const val STEPS = 6
        val RESULTS = setOf("linked", "expired", "failed")
    }
}
