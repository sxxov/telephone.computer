package computer.telephone.connectors

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec

/**
 * The API session cookies the app keeps with expo-secure-store for one API
 * origin (src/auth/session.ts), read here so the session never passes
 * through JavaScript. It follows expo-secure-store 57's AES scheme: the
 * "SecureStore" preferences hold "<keychain service>-<key>" as AES/GCM
 * ciphertext under an Android Keystore key.
 */
internal object StoredSession {
    private const val PREFERENCES = "SecureStore"
    private const val SERVICE = "key_v1"
    private const val CIPHER = "AES/GCM/NoPadding"

    fun read(context: Context, origin: String): String? {
        val url = URL(origin)
        val host = if (url.port == -1) url.host else "${url.host}:${url.port}"
        return readItem(context, "telephone-computer_session_" + host.replace(Regex("[^A-Za-z0-9._-]"), "_"))
    }

    /**
     * One item the app keeps with expo-secure-store under `key`, or null:
     * also how push work reads a relay registration's manage token (M4b),
     * which stays on the device (C21).
     */
    fun readItem(context: Context, key: String): String? {
        val stored = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .getString("$SERVICE-$key", null) ?: return null
        val item = JSONObject(stored)
        if (item.optString("scheme") != "aes" || item.optBoolean("requireAuthentication", false)) return null
        val alias = if (item.optBoolean("usesKeystoreSuffix", false)) {
            "$CIPHER:$SERVICE:keystoreUnauthenticated"
        } else {
            "$CIPHER:$SERVICE"
        }
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val entry = keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry ?: return null
        val cipher = Cipher.getInstance(CIPHER)
        val iv = Base64.decode(item.getString("iv"), Base64.DEFAULT)
        cipher.init(Cipher.DECRYPT_MODE, entry.secretKey, GCMParameterSpec(item.getInt("tlen"), iv))
        val plain = cipher.doFinal(Base64.decode(item.getString("ct"), Base64.DEFAULT))
        return String(plain, StandardCharsets.UTF_8)
    }
}
