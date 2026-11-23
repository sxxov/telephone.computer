package parts

import (
	"encoding/json"
	"io"
	"strconv"
	"strings"
)

// Decoded: a call that writes into a destination (given.FindCallDestination) gives its target what its other arguments
// and its receiver hold: through &target, which it keeps no pointer to and so opens nothing, and through a pointer or a
// slice it is handed.
func Decoded(chat string) {
	var v string
	_ = json.Unmarshal([]byte(strconv.Quote(chat)), &v) // want `check is given strconv.Quote\(chat\)`
	check(v)
	p := new(any)
	_ = json.Unmarshal([]byte(strconv.Quote(chat)), p) // want `check is given strconv.Quote\(chat\)`
	check(p)
	buf := make([]byte, 4)
	_, _ = io.ReadFull(strings.NewReader(chat), buf) // want `check is given strings.NewReader\(chat\)`
	check(buf)
	dec := json.NewDecoder(strings.NewReader(chat)) // want `check is given json.NewDecoder\(strings.NewReader\(chat\)\)`
	var d []string
	_ = dec.Decode(&d)
	check(d)
}

// grab's UnmarshalJSON, which a decoder runs on what its target holds, writes into its receiver what no call shows.
type grab string

var outside string

func (g *grab) UnmarshalJSON([]byte) error { *g = grab(outside); return nil }

type holder struct{ G grab }

// Unmarshalled: a decoder's &target opens its variable when what it can hold may run a method of the package's: a
// type with one, a field of such a type, or an interface.
func Unmarshalled() {
	var g grab
	_ = json.Unmarshal([]byte("1"), &g)
	check(g) // want `check is given g`
	var h holder
	_ = json.Unmarshal([]byte("1"), &h)
	check(h) // want `check is given h`
	var v any = new(grab)
	_ = json.Unmarshal([]byte("1"), &v)
	check(v) // want `check is given v`
	var e grab
	_ = json.NewDecoder(strings.NewReader("1")).Decode(&e)
	check(e) // want `check is given e`
}
