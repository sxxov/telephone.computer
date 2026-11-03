package computer.telephone.lint.findings

// A Finding is what a rule reports: the file, relative to the folder it read, the line, the rule's name and its
// message. Its one format, file:line: Rule: message, is a line of a rule set's src/test/findings.txt.
data class Finding(
    val file: String,
    val line: Int,
    val rule: String,
    val message: String,
) {
    override fun toString() = "$file:$line: $rule: $message"
}
