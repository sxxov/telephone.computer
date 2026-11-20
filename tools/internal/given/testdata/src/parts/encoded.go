package parts

import (
	"bytes"
	"encoding/json"
	"strconv"
)

// Encoded: a JSON encoder made over a buffer writes into it what each Encode call is handed, through a local whose
// sole value is the encoder, or the encoder made in place. One made over a buffer's address opens the buffer.
func Encoded(chat string) {
	b := new(bytes.Buffer)
	enc := json.NewEncoder(b)
	_ = enc.Encode(strconv.Quote(chat)) // want `check is given strconv.Quote\(chat\)`
	check(b)
	d := new(bytes.Buffer)
	_ = json.NewEncoder(d).Encode(strconv.Quote(chat)) // want `check is given strconv.Quote\(chat\)`
	check(d)
	var v bytes.Buffer
	_ = json.NewEncoder(&v).Encode(strconv.Quote(chat)) // want `lenient is given strconv.Quote\(chat\)`
	check(v)                                            // want `check is given v`
	lenient(v)
}
