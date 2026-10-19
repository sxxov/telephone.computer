package computer.telephone.material

import expo.modules.kotlin.types.ColorCompat
import androidx.compose.ui.graphics.Color as ComposeColor

/** A colour prop as Compose's colour; null when the prop is left out. */
internal fun android.graphics.Color?.toCompose(): ComposeColor? =
  this?.let {
    ComposeColor(ColorCompat.red(it), ColorCompat.green(it), ColorCompat.blue(it), ColorCompat.alpha(it))
  }
