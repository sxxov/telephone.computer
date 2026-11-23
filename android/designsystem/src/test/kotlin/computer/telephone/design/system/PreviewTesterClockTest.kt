package computer.telephone.design.system

import com.github.takahirom.roborazzi.annotations.ManualClockOptions
import com.google.android.apps.common.testing.accessibility.framework.integrations.espresso.AccessibilityViewCheckException
import computer.telephone.harness.previews.AuditedPreview
import computer.telephone.harness.previews.LABEL_AFTER_MS
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

// The audit judges the frame the snapshot captured: at a manual clock's time, not a later frame.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PreviewTesterClockTest {
    private val preview = AuditedPreview()

    @get:Rule
    val rule = preview.rule

    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun aButtonLabelledByTheIdleFramePasses() = preview.draw("LabelledLater", folder.root)

    @Test
    fun aButtonStillUnlabelledAtTheCapturedTimeFails() {
        val failure =
            assertThrows(AccessibilityViewCheckException::class.java) {
                preview.draw("LabelledLater", folder.root, ManualClockOptions(advanceTimeMillis = LABEL_AFTER_MS / 5))
            }
        assertTrue(failure.message, failure.message.orEmpty().contains("SpeakableTextPresentCheck"))
    }
}
