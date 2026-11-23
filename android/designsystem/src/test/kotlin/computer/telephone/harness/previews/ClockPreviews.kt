package computer.telephone.harness.previews

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp

// PreviewTesterClockTest's preview: a button with no label for its first LABEL_AFTER_MS of frames, then labelled.

const val LABEL_AFTER_MS = 500L

@Preview
@Composable
private fun LabelledLater() {
    var label by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        val start = withFrameMillis { it }
        while (withFrameMillis { it } - start < LABEL_AFTER_MS) Unit
        label = "Send"
    }
    Box(Modifier.fillMaxSize().padding(64.dp)) {
        Button(Modifier.semantics { label?.let { contentDescription = it } })
    }
}
