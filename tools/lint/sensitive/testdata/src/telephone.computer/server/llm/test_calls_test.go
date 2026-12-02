package llm

import "telephone.computer/shared/sensitive"

func callOnlyInTest(text sensitive.Text) string { return calledOnlyInTest(text) }
