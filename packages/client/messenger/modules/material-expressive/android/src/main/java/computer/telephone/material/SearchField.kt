package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

@OptimizedComposeProps
data class SearchFieldProps(
  /** The text; a change from the app (clearing it) replaces what was typed. */
  val value: String = "",
  val placeholder: String = "",
  /** The leading search icon and the trailing clear icon, the files Material Symbols were drawn to. */
  val searchIcon: String = "",
  val clearIcon: String = "",
  /** What TalkBack says for the clear button. */
  val clearDescription: String = "",
  /** The app's request for the cursor: a counter, each value above zero puts the cursor in the field (and brings the keyboard). */
  val focusRequest: Int = 0,
  /** What TalkBack says for the leading icon when it is a button (the back arrow of active search); "" leaves it a plain icon. */
  val leadingDescription: String = "",
  val containerColor: Color? = null,
  val contentColor: Color? = null,
  val placeholderColor: Color? = null,
  val iconColor: Color? = null
) : ComposeProps

/**
 * The app's search field height: 48 dp, the touch target, where Material's search bar is 56
 * (R3-16). `@expo/ui`'s search bars draw `SearchBarDefaults.InputField`, whose decoration
 * keeps 56 dp of padding around the text, so they cannot be made shorter.
 */
private val FIELD_HEIGHT = 48.dp
private val ICON_SIZE = 24.dp
/** Material's input field puts the text 4 dp after the leading icon's 48 dp box, and 16 dp from the end. */
private val TEXT_START = 4.dp
private val TEXT_END = 16.dp

/**
 * Material 3's search field at 48 dp: the full (pill) shape on surfaceContainerHigh, the
 * search icon in onSurface, the text in bodyLarge, the placeholder in onSurfaceVariant and
 * a clear button once there is text, laid out as `SearchBarDefaults.InputField` lays them.
 */
@Composable
fun FunctionalComposableScope.SearchFieldContent(
  props: SearchFieldProps,
  onChange: (String) -> Unit,
  onSubmit: (String) -> Unit,
  onLeadingPress: () -> Unit
) {
  var text by remember { mutableStateOf(props.value) }
  LaunchedEffect(props.value) { if (props.value != text) text = props.value }
  // The app asks for the cursor (a link that opens search) with a counter, so a request made before the field
  // is drawn is not lost: each value above zero that the field is drawn with or changes to puts the cursor in
  // the field, which brings the keyboard.
  val focusRequester = remember { FocusRequester() }
  LaunchedEffect(props.focusRequest) { if (props.focusRequest > 0) focusRequester.requestFocus() }
  val scheme = MaterialTheme.colorScheme
  val content = props.contentColor.toCompose() ?: scheme.onSurface
  val style = MaterialTheme.typography.bodyLarge.copy(color = content)
  val change = { next: String -> text = next; onChange(next) }
  Row(
    modifier = Modifier
      .fillMaxWidth()
      .height(FIELD_HEIGHT)
      .clip(CircleShape)
      .background(props.containerColor.toCompose() ?: scheme.surfaceContainerHigh),
    verticalAlignment = Alignment.CenterVertically
  ) {
    val leadingTint = props.iconColor.toCompose() ?: scheme.onSurface
    if (props.leadingDescription.isEmpty()) {
      Box(Modifier.size(FIELD_HEIGHT), contentAlignment = Alignment.Center) {
        UriIcon(props.searchIcon, ICON_SIZE, leadingTint)
      }
    } else {
      IconButton(
        onClick = onLeadingPress,
        modifier = Modifier.size(FIELD_HEIGHT).semantics { contentDescription = props.leadingDescription }
      ) {
        UriIcon(props.searchIcon, ICON_SIZE, leadingTint)
      }
    }
    Spacer(Modifier.width(TEXT_START))
    BasicTextField(
      value = text,
      onValueChange = change,
      modifier = Modifier
        .weight(1f)
        .focusRequester(focusRequester)
        .semantics { contentDescription = props.placeholder },
      singleLine = true,
      textStyle = style,
      cursorBrush = SolidColor(content),
      keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
      keyboardActions = KeyboardActions(onSearch = { onSubmit(text) }),
      decorationBox = { field ->
        Box(contentAlignment = Alignment.CenterStart) {
          if (text.isEmpty()) {
            Text(
              text = props.placeholder,
              style = style,
              color = props.placeholderColor.toCompose() ?: scheme.onSurfaceVariant,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
          }
          field()
        }
      }
    )
    if (text.isNotEmpty() && props.clearIcon.isNotEmpty()) {
      IconButton(
        onClick = { change("") },
        modifier = Modifier.semantics { contentDescription = props.clearDescription }
      ) {
        UriIcon(props.clearIcon, ICON_SIZE, props.iconColor.toCompose() ?: scheme.onSurfaceVariant)
      }
    } else {
      Spacer(Modifier.width(TEXT_END))
    }
  }
}
