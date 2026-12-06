package computer.telephone.app

import computer.telephone.core.client.DeleteSecretRequest
import computer.telephone.core.client.ReadSecretRequest
import computer.telephone.core.client.ReadSecretResponse
import computer.telephone.core.client.Secret
import computer.telephone.core.client.WriteSecretRequest
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.security.KeyStoreException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull

private const val SENTINEL = "sentinel-7c1e"

private val read = ReadSecretRequest(Secret.SESSION_TOKEN)
private val write = WriteSecretRequest(Secret.SESSION_TOKEN, SENTINEL)

private fun makeSoftwareKey(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

// MemoryKeys stands in for the Keystore: a software key, made on first write as the Keystore's is.
private class MemoryKeys(
    var key: SecretKey? = null,
) : SecretKeys {
    override fun readKey() = key

    override fun readOrMakeKey() = key ?: makeSoftwareKey().also { key = it }
}

// FailingKeys is a Keystore that cannot be read, as one whose daemon is gone.
private class FailingKeys : SecretKeys {
    override fun readKey() = throw KeyStoreException("the Keystore cannot be read")

    override fun readOrMakeKey() = throw KeyStoreException("the Keystore cannot be read")
}

class DeviceHostTest {
    @TempDir
    lateinit var directory: File

    @Test
    fun aWrittenSecretIsReadBackAndItsFileDoesNotHoldIt() {
        val host = DeviceHost(directory, MemoryKeys())
        host.writeSecret(write)
        assertEquals(ReadSecretResponse.Found(SENTINEL), host.readSecret(read))
        directory.walk().filter(File::isFile).forEach { file ->
            assertFalse(SENTINEL.toByteArray().contentEquals(file.readBytes()), file.name)
            assertFalse(SENTINEL in file.readBytes().toString(Charsets.ISO_8859_1), file.name)
        }
    }

    @Test
    fun aSecretWrittenAgainIsReadAsItsNewValue() {
        val host = DeviceHost(directory, MemoryKeys())
        host.writeSecret(WriteSecretRequest(Secret.SESSION_TOKEN, "first"))
        host.writeSecret(write)
        assertEquals(ReadSecretResponse.Found(SENTINEL), host.readSecret(read))
    }

    @Test
    fun aSecretNeverWrittenOrDeletedIsMissing() {
        val keys = MemoryKeys()
        val host = DeviceHost(directory, keys)
        assertEquals(ReadSecretResponse.Missing, host.readSecret(read))
        host.writeSecret(write)
        host.deleteSecret(DeleteSecretRequest(Secret.SESSION_TOKEN))
        assertEquals(ReadSecretResponse.Missing, host.readSecret(read))
        host.deleteSecret(DeleteSecretRequest(Secret.SESSION_TOKEN))
    }

    @Test
    fun aDeleteRemovesTheCopyAWriteCutShortLeft() {
        val host = DeviceHost(directory, MemoryKeys())
        host.writeSecret(write)
        val file = File(directory, Secret.SESSION_TOKEN.name)
        file.copyTo(File(directory, "${file.name}.new"))
        host.deleteSecret(DeleteSecretRequest(Secret.SESSION_TOKEN))
        assertEquals(emptyList(), directory.list()?.toList())
    }

    @Test
    fun aMissingReadMakesNoKey() {
        val keys = MemoryKeys()
        DeviceHost(directory, keys).readSecret(read)
        assertNull(keys.key)
    }

    @Test
    fun aKeystoreThatFailsFailsTheReadAndNeverAnswersMissing() {
        DeviceHost(directory, MemoryKeys()).writeSecret(write)
        assertFailsWith<KeyStoreException> { DeviceHost(directory, FailingKeys()).readSecret(read) }
    }

    @Test
    fun aKeyThatIsGoneFailsTheRead() {
        DeviceHost(directory, MemoryKeys()).writeSecret(write)
        assertFailsWith<Exception> { DeviceHost(directory, MemoryKeys(key = null)).readSecret(read) }
    }

    @Test
    fun aSecretSealedUnderAnotherKeyFailsTheRead() {
        DeviceHost(directory, MemoryKeys()).writeSecret(write)
        assertFailsWith<Exception> { DeviceHost(directory, MemoryKeys(makeSoftwareKey())).readSecret(read) }
    }

    @Test
    fun aDamagedFileFailsTheRead() {
        val host = DeviceHost(directory, MemoryKeys())
        host.writeSecret(write)
        val file = File(directory, Secret.SESSION_TOKEN.name)
        file.writeBytes(file.readBytes().also { it[it.size - 1] = (it[it.size - 1] + 1).toByte() })
        assertFailsWith<Exception> { host.readSecret(read) }
        file.writeBytes(ByteArray(0))
        assertFailsWith<Exception> { host.readSecret(read) }
    }

    @Test
    fun aKeystoreThatFailsFailsTheWriteAndKeepsTheOldValue() {
        val keys = MemoryKeys()
        DeviceHost(directory, keys).writeSecret(write)
        assertFailsWith<KeyStoreException> {
            DeviceHost(directory, FailingKeys()).writeSecret(WriteSecretRequest(Secret.SESSION_TOKEN, "second"))
        }
        assertEquals(ReadSecretResponse.Found(SENTINEL), DeviceHost(directory, keys).readSecret(read))
    }
}
