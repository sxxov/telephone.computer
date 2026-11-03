package computer.telephone.feature.chats

import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.PreviewLightDark
import computer.telephone.designsystem.TelephoneTheme

// ChatsScreen is the list of chats. For now it is the screen's frame alone: its view model and rows come with the
// first slice. The list scrolls under the bars, edge to edge, and its content starts and ends clear of them.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatsScreen() {
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.chats_title)) }) }) { bars ->
        LazyColumn(contentPadding = bars) {}
    }
}

@PreviewLightDark
@Composable
private fun ChatsScreenPreview() {
    TelephoneTheme { ChatsScreen() }
}
