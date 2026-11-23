package computer.telephone.harness.previews

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup

// PreviewTesterRootsTest's previews: a screen with a non-focusable popup over it, so two Compose roots.

@Preview
@Composable
private fun LabelledPopup() = Screen { Button(Modifier.semantics { contentDescription = "Send" }) }

@Preview
@Composable
private fun UnlabelledPopup() = Screen { Button(Modifier) }

// A labelled button on the screen, and the popup over it holding popup.
@Composable
private fun Screen(popup: @Composable () -> Unit) =
    Box(Modifier.fillMaxSize().padding(64.dp)) {
        Button(Modifier.semantics { contentDescription = "Open" })
        Popup(alignment = Alignment.Center) { popup() }
    }

@Composable
internal fun Button(modifier: Modifier) = Box(modifier.size(56.dp).clickable {})
