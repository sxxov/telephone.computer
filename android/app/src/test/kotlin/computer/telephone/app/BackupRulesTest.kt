package computer.telephone.app

import org.junit.jupiter.api.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.test.assertEquals

private const val ANDROID = "http://schemas.android.com/apk/res/android"

// Every domain a backup or a device transfer can carry: excluding each one leaves nothing of the app to copy.
private val domains =
    listOf(
        "root",
        "file",
        "database",
        "sharedpref",
        "external",
        "device_root",
        "device_file",
        "device_database",
        "device_sharedpref",
    )

private val excludeEveryDomain = domains.map { "exclude domain=$it path=." }

// The attributes of <application> that decide what a backup or a transfer copies.
private val backupAttributes = listOf("allowBackup", "fullBackupContent", "dataExtractionRules", "backupAgent")

private fun parseXml(path: String): Element =
    DocumentBuilderFactory
        .newInstance()
        .apply { isNamespaceAware = true }
        .newDocumentBuilder()
        .parse(File(path))
        .documentElement

private fun Element.listChildElements() = (0 until childNodes.length).map(childNodes::item).filterIsInstance<Element>()

// listOutline writes each element under this one, in order, as its tag and its attributes, sorted: an include, an
// attribute or a section added anywhere changes it.
private fun Element.listOutline(): List<String> =
    listChildElements().flatMap { child ->
        val attributes = child.readAttributes().map { (name, value) -> "$name=$value" }.sorted()
        listOf((listOf(child.tagName) + attributes).joinToString(" ")) + child.listOutline().map { "  $it" }
    }

private fun Element.readAttributes() =
    (0 until attributes.length).map(attributes::item).associate { it.nodeName to it.nodeValue }

private fun Element.readBackupAttributes(): Map<String, String> =
    backupAttributes.filter { hasAttributeNS(ANDROID, it) }.associateWith { getAttributeNS(ANDROID, it) }

private fun Element.findApplication() = getElementsByTagName("application").item(0) as Element

// Nothing of the app leaves the phone (C21, C102): a backup or a transfer to a new phone copies none of its files. Each
// test fails if its file lets one copy more. A rule made stricter fails it too, and is written here with it.
class BackupRulesTest {
    @Test
    fun theManifestTurnsBackupOffAndNamesBothRuleFiles() {
        assertEquals(
            mapOf(
                "allowBackup" to "false",
                "fullBackupContent" to "@xml/backup_rules",
                "dataExtractionRules" to "@xml/data_extraction_rules",
            ),
            parseXml("src/main/AndroidManifest.xml").findApplication().readBackupAttributes(),
        )
    }

    @Test
    fun theBenchmarkBuildKeepsTheMainManifestsBackupSettings() {
        assertEquals(emptyMap(), parseXml("src/benchmark/AndroidManifest.xml").findApplication().readBackupAttributes())
    }

    @Test
    fun androidElevenAndLowerBackUpNoDomain() {
        val rules = parseXml("src/main/res/xml/backup_rules.xml")
        assertEquals("full-backup-content", rules.tagName)
        assertEquals(emptyMap(), rules.readAttributes())
        assertEquals(excludeEveryDomain, rules.listOutline())
    }

    @Test
    fun androidTwelveAndHigherBackUpAndTransferNoDomain() {
        val rules = parseXml("src/main/res/xml/data_extraction_rules.xml")
        assertEquals("data-extraction-rules", rules.tagName)
        assertEquals(emptyMap(), rules.readAttributes())
        assertEquals(
            listOf("cloud-backup") + excludeEveryDomain.map { "  $it" } +
                listOf("device-transfer") + excludeEveryDomain.map { "  $it" },
            rules.listOutline(),
        )
    }
}
