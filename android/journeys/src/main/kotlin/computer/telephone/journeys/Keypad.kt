package computer.telephone.journeys

import androidx.test.platform.app.InstrumentationRegistry
import java.net.InetAddress
import java.net.Socket

// Keypad is the replay account's phone keypad (core/replay/account), on the device's own loopback, where the app's
// replay build listens: a journey asks it one line and reads its one answer line, as a person asks the phone its number
// or types on it the code the app shows. The journey task passes the port (mise.toml's JOURNEY_KEYPAD_PORT) as
// -e keypadPort, so no journey spells it. The keypad's words are core/replay/account/keypad.go's: these copy them,
// since a journey cannot import Go.
class Keypad {
    private val port =
        checkNotNull(InstrumentationRegistry.getArguments().getString("keypadPort")?.toIntOrNull()) {
            "pass -e keypadPort <port>"
        }

    // The account's number, as a person types it into the link screen.
    fun askNumber(): String = ask("number")

    // Types code on the phone: true when the phone took it.
    fun enterCode(code: String): Boolean = ask("code $code") == "ok"

    private fun ask(line: String): String =
        Socket(InetAddress.getByName(LOOPBACK), port).use { socket ->
            socket.getOutputStream().write("$line\n".toByteArray())
            socket.getOutputStream().flush()
            checkNotNull(socket.getInputStream().bufferedReader().readLine()) { "the keypad gave no answer" }
        }

    private companion object {
        // The keypad listens on IPv4's loopback alone, and Java's own loopback address may be IPv6's.
        const val LOOPBACK = "127.0.0.1"
    }
}
