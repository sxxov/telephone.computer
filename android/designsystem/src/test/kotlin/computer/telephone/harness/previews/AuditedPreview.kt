package computer.telephone.harness.previews

import androidx.compose.ui.test.junit4.ComposeContentTestRule
import com.github.takahirom.roborazzi.AndroidComposePreviewTester
import com.github.takahirom.roborazzi.ComposePreviewTester
import com.github.takahirom.roborazzi.ComposePreviewTester.TestParameter.JUnit4TestParameter.AndroidPreviewJUnit4TestParameter
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoboComposePreviewOptionVariation
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.annotations.ManualClockOptions
import computer.telephone.design.system.PreviewTester
import org.junit.rules.TestRule
import sergio.sastre.composable.preview.scanner.android.AndroidComposablePreviewScanner
import java.io.File

// A preview of PreviewTester's own tests, drawn as the generated test draws a scanned one: the stock tester, its rule
// and PreviewTester's capture, but recorded into the test's folder. The previews sit in
// computer.telephone.harness.previews, outside the package the generated suite scans, so one built to fail the audit
// never joins it or src/test/snapshots.
@OptIn(ExperimentalRoborazziApi::class)
class AuditedPreview {
    private val lifecycle = ComposePreviewTester.Options.JUnit4TestLifecycleOptions()
    private val compose: ComposeContentTestRule = lifecycle.composeRuleFactory()

    // The test's rule, as the generated test chains it.
    val rule: TestRule = lifecycle.testRuleFactory(compose)

    // Draws the preview named name at clock's time, or once idle, and audits it as PreviewTester does.
    fun draw(
        name: String,
        into: File,
        clock: ManualClockOptions? = null,
    ) {
        val preview =
            AndroidComposablePreviewScanner()
                .scanPackageTrees("computer.telephone.harness.previews")
                .includePrivatePreviews()
                .getPreviews()
                .single { it.methodName == name }
        val parameter =
            AndroidPreviewJUnit4TestParameter(
                composeTestRuleFactory = { compose },
                preview = preview,
                composeRoboComposePreviewOptionVariation = RoboComposePreviewOptionVariation(clock),
            )
        AndroidComposePreviewTester { capture ->
            PreviewTester.AuditedCapture(compose).capture(
                capture.copy(
                    filePath = File(into, "$name.png").path,
                    roborazziOptions = RoborazziOptions(taskType = RoborazziTaskType.Record),
                ),
            )
        }.test(parameter)
    }
}
