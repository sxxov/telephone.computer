package computer.telephone.harness.golden

import java.io.File

// The golden files in tools/cmd/codegen/testdata, which the Swift tests read too: lines of a name and its values.
// wire.txt holds the bytes the Go core encodes, as tools/cmd/codegen/dispatch_test.go checks; deeplinks.txt holds path
// segments, in UTF-8 hex, with their escaped form; diff.txt holds the core's diffs, as core/store/diff_test.go writes
// them. Gradle runs the tests in this module's folder.
internal fun readLines(file: String) =
    File("../../tools/cmd/codegen/testdata/$file")
        .readLines()
        .map { it.split(' ') }

internal fun readGolden(file: String) = readLines(file).map { it[0] to it[1] }

private val wireHex = readGolden("wire.txt").toMap()

// The bytes wire.txt names.
internal fun readWire(name: String) = decodeHex(wireHex.getValue(name))

internal fun decodeHex(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
