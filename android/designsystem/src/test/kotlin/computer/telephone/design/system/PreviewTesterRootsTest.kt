package computer.telephone.design.system

import com.google.android.apps.common.testing.accessibility.framework.integrations.espresso.AccessibilityViewCheckException
import computer.telephone.harness.previews.AuditedPreview
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

// A preview with a popup has two Compose roots, the screen's and the popup's, and the audit judges each.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PreviewTesterRootsTest {
    private val preview = AuditedPreview()

    @get:Rule
    val rule = preview.rule

    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun aScreenWithALabelledPopupPasses() = preview.draw("LabelledPopup", folder.root)

    @Test
    fun anUnlabelledButtonInThePopupFails() {
        val failure =
            assertThrows(AccessibilityViewCheckException::class.java) {
                preview.draw("UnlabelledPopup", folder.root)
            }
        assertTrue(failure.message, failure.message.orEmpty().contains("SpeakableTextPresentCheck"))
    }
}
