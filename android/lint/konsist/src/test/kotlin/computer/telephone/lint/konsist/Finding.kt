package computer.telephone.lint.konsist

// A Finding is what a rule reports: where, as file:line, and what, starting with the rule's name.
data class Finding(
    val at: String,
    val message: String,
)
