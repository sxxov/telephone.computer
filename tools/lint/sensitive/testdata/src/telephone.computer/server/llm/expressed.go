package llm

import (
	"log"

	"telephone.computer/shared/sensitive"
)

// A method expression's call hands the method its receiver first, then its parameters: what it hands each parameter is
// followed there, and what it hands the receiver into the receiver.
type probeS struct{ chat string }

func (probeS) two(chat string, ok bool) {
	log.Print(chat) // want `a revealed value goes where it may leave the content path`
}

func (p probeS) self() {
	log.Print(p.chat) // want `a revealed value goes where it may leave the content path`
}

func Expressed(t sensitive.Text) {
	probeS.two(probeS{}, sensitive.RevealText(t), true)
	probeS.self(probeS{chat: sensitive.RevealText(t)})
}
