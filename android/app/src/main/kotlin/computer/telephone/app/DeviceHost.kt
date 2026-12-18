package computer.telephone.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import computer.telephone.core.client.DeleteSecretRequest
import computer.telephone.core.client.PlatformHost
import computer.telephone.core.client.PostNotificationsRequest
import computer.telephone.core.client.ReadBackgroundDeadlineResponse
import computer.telephone.core.client.ReadSecretRequest
import computer.telephone.core.client.ReadSecretResponse
import computer.telephone.core.client.ReadTimeZoneResponse
import computer.telephone.core.client.RemoveNotificationsRequest
import computer.telephone.core.client.Secret
import computer.telephone.core.client.WriteSecretRequest
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.KeyStore
import java.util.TimeZone
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val TRANSFORMATION = "AES/GCM/NoPadding"
private const val TAG_BITS = 128

// DeviceHost answers the core's platform host calls on this phone. Each secret is a file in directory, sealed by
// AES-GCM under the one key keys holds: on the phone a Keystore key (KeystoreKeys), which never leaves the Keystore.
// directory is under noBackupFilesDir, which no backup or device transfer reads (C102). The core calls it from its own
// threads, so one call runs at a time.
//
// A read answers Missing only when no file holds the secret. Once one does, every failure (the Keystore's, a key that
// is gone, a file that does not decrypt) fails the call, since the core takes Missing to mean signed out (host.proto).
// Each secret is sealed with its name as associated data, so a file under another secret's name does not decrypt.
class DeviceHost(
    private val directory: File,
    private val keys: SecretKeys,
) : PlatformHost {
    @Synchronized
    override fun readSecret(request: ReadSecretRequest): ReadSecretResponse {
        val file = findSecretFile(request.secret)
        if (!file.exists()) return ReadSecretResponse.Missing
        val sealed = file.readBytes()
        val key = keys.readKey() ?: throw IOException("the key that sealed the secrets is gone")
        val ivSize = sealed[0].toInt()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, sealed, 1, ivSize))
        cipher.updateAAD(request.secret.name.toByteArray())
        val value = cipher.doFinal(sealed, 1 + ivSize, sealed.size - 1 - ivSize)
        return ReadSecretResponse.Found(value.toString(Charsets.UTF_8))
    }

    // The cipher picks the IV, as the Keystore requires, and the file keeps it before the sealed value. The value is
    // written beside the secret's file, synced, then renamed over it, so a write cut short leaves the old one whole.
    @Synchronized
    override fun writeSecret(request: WriteSecretRequest) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, keys.readOrMakeKey())
        cipher.updateAAD(request.secret.name.toByteArray())
        val sealed = byteArrayOf(cipher.iv.size.toByte()) + cipher.iv + cipher.doFinal(request.value.toByteArray())
        directory.mkdirs()
        val written = findStagedSecretFile(request.secret)
        FileOutputStream(written).use { stream ->
            stream.write(sealed)
            stream.fd.sync()
        }
        if (!written.renameTo(findSecretFile(request.secret))) throw IOException("a secret could not be stored")
    }

    // A write cut short leaves its staged file, which holds the secret sealed under the same key, so a delete removes
    // it too: Delete promises the store holds no copy of the secret after it.
    @Synchronized
    override fun deleteSecret(request: DeleteSecretRequest) {
        for (file in listOf(findSecretFile(request.secret), findStagedSecretFile(request.secret))) {
            if (file.exists() && !file.delete()) throw IOException("a secret could not be deleted")
        }
    }

    override fun readTimeZone() = ReadTimeZoneResponse(name = TimeZone.getDefault().id)

    // Android states no time an app may run after ON_STOP, so the core's own bound, stopBound, stands.
    override fun readBackgroundDeadline() = ReadBackgroundDeadlineResponse()

    // This host draws no notification, and answers rather than refuses, so the core's notify pass never fails on it.
    override fun postNotifications(request: PostNotificationsRequest) = Unit

    override fun removeNotifications(request: RemoveNotificationsRequest) = Unit

    private fun findSecretFile(secret: Secret) = File(directory, secret.name)

    private fun findStagedSecretFile(secret: Secret) = File(directory, "${secret.name}.new")
}

// SecretKeys holds the one key that seals every secret.
interface SecretKeys {
    // readKey returns the key, or null when none was ever made.
    fun readKey(): SecretKey?

    // readOrMakeKey returns the key, making it first when there is none.
    fun readOrMakeKey(): SecretKey
}

// KeystoreKeys keeps the key in the Android Keystore, which never exports it. It asks for no user authentication and
// no unlocked device, so a background wake reads a secret while the phone is locked, as iOS's AfterFirstUnlock keychain
// item does.
class KeystoreKeys : SecretKeys {
    override fun readKey() = openKeyStore().getKey(ALIAS, null) as SecretKey?

    override fun readOrMakeKey(): SecretKey =
        readKey() ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEY_STORE).run {
            init(
                KeyGenParameterSpec
                    .Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(KEY_BITS)
                    .build(),
            )
            generateKey()
        }

    private fun openKeyStore() = KeyStore.getInstance(KEY_STORE).apply { load(null) }

    private companion object {
        const val KEY_STORE = "AndroidKeyStore"
        const val ALIAS = "secrets"
        const val KEY_BITS = 256
    }
}
