package computer.telephone.material

import android.graphics.BitmapFactory
import android.net.Uri
import android.util.LruCache
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Icons arrive as the file a Material Symbol was drawn to (`expo-symbols`'
 * `unstable_getMaterialSymbolSourceAsync`, a PNG in the app's cache), so a
 * menu item or a button can carry its icon as data. Each file is decoded once;
 * the icon is tinted with the colour its control gives it, so the colour the
 * symbol was drawn in does not matter. A control that is given another file
 * (the search field's glyph becoming a back arrow) draws that one.
 */
private val decoded = LruCache<String, ImageBitmap>(64)

private fun decode(uri: String): ImageBitmap? {
  val path = if (uri.startsWith("file:")) Uri.parse(uri).path else uri
  val bitmap = path?.let { BitmapFactory.decodeFile(it) } ?: return null
  return bitmap.asImageBitmap().also { decoded.put(uri, it) }
}

/**
 * The glyphs the module draws itself, named `builtin:<name>` in place of a file: the filled
 * ones the Material Symbols font (outlined only) does not have. The filled paper plane is
 * Material's own "Send" (AD0-31); Google Messages sends with it.
 */
private val SEND: ImageVector =
  ImageVector.Builder(
    name = "send",
    defaultWidth = 24.dp,
    defaultHeight = 24.dp,
    viewportWidth = 24f,
    viewportHeight = 24f
  ).path(fill = SolidColor(Color.Black)) {
    moveTo(2.01f, 21f)
    lineTo(23f, 12f)
    lineTo(2.01f, 3f)
    lineTo(2f, 10f)
    lineToRelative(15f, 2f)
    lineToRelative(-15f, 2f)
    close()
  }.build()

private fun builtin(uri: String): ImageVector? = if (uri == "builtin:send") SEND else null

/** The icon drawn from [uri] at [size] in [tint]; empty room of that size until it is decoded or when there is none. */
@Composable
internal fun UriIcon(uri: String, size: Dp, tint: Color) {
  val vector = builtin(uri)
  if (vector != null) {
    Icon(imageVector = vector, contentDescription = null, tint = tint, modifier = Modifier.size(size))
    return
  }
  // Keyed by the uri: a state keeps its value when the key changes, so each uri starts from its own cached bitmap.
  val bitmap by produceState(initialValue = decoded.get(uri), uri) {
    value = decoded.get(uri)
    if (value == null && uri.isNotEmpty()) value = withContext(Dispatchers.IO) { decode(uri) }
  }
  val image = bitmap
  if (image == null) {
    Spacer(Modifier.size(size))
    return
  }
  Icon(bitmap = image, contentDescription = null, tint = tint, modifier = Modifier.size(size))
}
