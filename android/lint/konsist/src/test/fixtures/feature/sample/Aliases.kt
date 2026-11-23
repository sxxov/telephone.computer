package computer.telephone.feature.sample

import android.graphics.Color as PlatformColor // want "^FeatureAlias: android.graphics.Color as PlatformColor hides it from detekt's rules"
import androidx.compose.ui.graphics.Color as Paint // want "^FeatureAlias: androidx.compose.ui.graphics.Color as Paint "
import androidx.compose.ui.text.font.FontFamily as Family // want "^FeatureAlias: androidx.compose.ui.text.font.FontFamily as Family "
import androidx.compose.ui.unit.dp as gap // want "^FeatureAlias: androidx.compose.ui.unit.dp as gap "
import androidx.compose.ui.unit.sp
import computer.telephone.core.client.CoreAPI as Api
