package computer.telephone.designsystem

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.expressiveLightColorScheme
import androidx.compose.runtime.Composable

// TelephoneTheme is the root of every screen and preview: Material 3 Expressive, light or dark as the system is. The
// generated tokens (schema/design/tokens.yaml) will set its colours, type, shapes and motion; until they exist,
// Material's own defaults draw.
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun TelephoneTheme(content: @Composable () -> Unit) {
    MaterialExpressiveTheme(
        colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else expressiveLightColorScheme(),
        content = content,
    )
}
