package computer.telephone.harness.previews

import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.ComposeTestRule
import com.github.takahirom.roborazzi.AndroidComposePreviewTester
import com.github.takahirom.roborazzi.ComposePreviewTester
import com.github.takahirom.roborazzi.ComposePreviewTester.TestParameter.JUnit4TestParameter.AndroidPreviewJUnit4TestParameter
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityCheckOptions
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityChecker
import com.github.takahirom.roborazzi.RoborazziComposeCaptureOption
import com.github.takahirom.roborazzi.checkRoboAccessibility

// PreviewTester is the test Roborazzi generates for each variant of every preview (PreviewSnapshotsConvention): the
// stock tester's snapshot against its image, then the Accessibility Test Framework's audit of the same drawing, while
// the preview's activity still holds it, in light, dark and the largest text alike (RFC 9.3). It fails at ATF's Error
// level, with no suppression: a node with no label, or a touch target cut below 48 dp. ATF judges a Compose text's
// contrast from the image, and so only warns. It is designsystem's test fixture, so the feature modules, whose previews
// draw through designsystem, test theirs with it too.
@OptIn(ExperimentalRoborazziApi::class)
class PreviewTester : ComposePreviewTester<AndroidPreviewJUnit4TestParameter> {
    private val stock = AndroidComposePreviewTester()

    override fun options() = stock.options()

    override fun testParameters() = stock.testParameters()

    override fun test(testParameter: AndroidPreviewJUnit4TestParameter) =
        AndroidComposePreviewTester(AuditedCapture(testParameter.composeTestRule)).test(testParameter)

    // The stock capture, with the audit after it, before the activity closes. Public for PreviewTester's tests.
    class AuditedCapture(
        private val rule: ComposeTestRule,
    ) : AndroidComposePreviewTester.Capturer {
        override fun capture(parameter: AndroidComposePreviewTester.CaptureParameter) =
            AndroidComposePreviewTester.DefaultCapturer().capture(
                parameter.copy(
                    roborazziComposeOptions =
                        parameter.roborazziComposeOptions
                            .builder()
                            .addOption(Audit(rule))
                            .build(),
                ),
            )
    }

    private class Audit(
        private val rule: ComposeTestRule,
    ) : RoborazziComposeCaptureOption {
        override fun beforeCapture() = Unit

        // Each Compose root on its own, as a popup or dialog draws in a root of its own beside the screen's. On the
        // captured frame: a manual-clock variation's own option, before this one, has already let the clock run, and
        // each node lookup waits for idle, which would draw on to a later frame, so the clock stays still meanwhile.
        override fun afterCapture() {
            val ran = rule.mainClock.autoAdvance
            rule.mainClock.autoAdvance = false
            try {
                val roots = rule.onAllNodes(isRoot())
                repeat(roots.fetchSemanticsNodes().size) { roots[it].checkRoboAccessibility(AUDIT) }
            } finally {
                rule.mainClock.autoAdvance = ran
            }
        }
    }

    private companion object {
        val AUDIT =
            RoborazziATFAccessibilityCheckOptions(failureLevel = RoborazziATFAccessibilityChecker.CheckLevel.Error)
    }
}
