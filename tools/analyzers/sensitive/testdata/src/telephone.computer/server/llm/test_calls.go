package llm

import "telephone.computer/shared/sensitive"

// The direct call in test_calls_test.go does not make this function escape as a value.
func calledOnlyInTest(text sensitive.Text) string { return revealed(text) }
