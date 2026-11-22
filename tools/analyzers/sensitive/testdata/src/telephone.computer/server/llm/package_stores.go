package llm

import "telephone.computer/shared/sensitive"

var _, initializedContent = openTextPair(sensitive.Text{}) // want `a revealed value goes where it may leave`

var initializedPublic, _ = openTextPair(sensitive.Text{})
