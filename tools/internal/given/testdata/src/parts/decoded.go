package parts

import (
	"encoding/json"
	"io"
	"strconv"
	"strings"
)

// Decoded: a call that writes into a destination (given.Destination) gives its target what its other arguments and
// its receiver hold: through &target, which it keeps no pointer to and so opens nothing, and through a pointer or a
// slice it is handed.
func Decoded(chat string) {
	var v any
	_ = json.Unmarshal([]byte(strconv.Quote(chat)), &v) // want `check is given strconv.Quote\(chat\)`
	check(v)
	p := new(any)
	_ = json.Unmarshal([]byte(strconv.Quote(chat)), p) // want `check is given strconv.Quote\(chat\)`
	check(p)
	buf := make([]byte, 4)
	_, _ = io.ReadFull(strings.NewReader(chat), buf) // want `check is given strings.NewReader\(chat\)`
	check(buf)
	dec := json.NewDecoder(strings.NewReader(chat)) // want `check is given json.NewDecoder\(strings.NewReader\(chat\)\)`
	var d any
	_ = dec.Decode(&d)
	check(d)
}
