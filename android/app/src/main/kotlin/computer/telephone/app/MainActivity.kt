package computer.telephone.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.feature.chats.ChatsScreen

// MainActivity is the app's one activity: edge to edge, in the theme, opening on Chats.
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            TelephoneTheme {
                ChatsScreen()
            }
        }
    }
}
