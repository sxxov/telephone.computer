// Package ingest is on the content path too. Each entry of its list names one package, not those below it: io allows
// no io/fs, nor mime/multipart mime.
package ingest

import (
	"encoding/gob" // want "depguard: import 'encoding/gob' is not allowed from list 'content-path'"
	"errors"
	"io/fs" // want "depguard: import 'io/fs' is not allowed from list 'content-path'"
	"math/rand/v2"
	"mime" // want "depguard: import 'mime' is not allowed from list 'content-path'"
	"mime/multipart"
	"unicode/utf8"
)

// ErrWindow is what the fixture's llm imports from here.
var ErrWindow = errors.New("window")

var (
	_ = gob.NewEncoder
	_ = fs.ValidPath
	_ = rand.N[int]
	_ = mime.TypeByExtension
	_ = multipart.NewReader
	_ = utf8.RuneLen
)
