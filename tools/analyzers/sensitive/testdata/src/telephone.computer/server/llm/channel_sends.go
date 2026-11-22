package llm

import "telephone.computer/shared/sensitive"

func SendTextThroughAlias(dst chan<- string, text sensitive.Text) {
	alias := dst
	value := revealed(text)
	alias <- value // want `a revealed value goes where it may leave`
}
