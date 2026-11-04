package llm

import (
	"log"
	"net/http"

	"telephone.computer/shared/sensitive"
)

// Body may read raw content: llm is one of the two readers.
func Body(text sensitive.Text, media sensitive.Media) ([]byte, error) {
	return encode([]any{sensitive.RevealText(text), sensitive.RevealMedia(media)})
}

// authorize is a request encoder (scope.Encoders): llm uses a credential, so it may reveal its key, and the key may go
// into the request's header as it is.
func authorize(req *http.Request, key sensitive.Secret) {
	req.Header.Set("Authorization", "Bearer "+sensitive.RevealSecret(key))
}

// Authorized sends the key only through authorize.
func Authorized(req *http.Request, key sensitive.Secret) { authorize(req, key) }

// KeyLogged reveals the key outside the encoder, where the content path's rule follows it as it follows content.
func KeyLogged(key sensitive.Secret) {
	log.Print(sensitive.RevealSecret(key)) // want `a revealed value goes where it may leave the content path`
}
