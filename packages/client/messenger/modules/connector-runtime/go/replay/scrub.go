package replay

import (
	"errors"
	"reflect"
	"sort"
	"time"

	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/runtime/protoimpl"
)

// Epoch is where a scrubbed recording's clock starts: an absolute time t
// becomes Epoch + (t - base), base being the recording's start, so only
// intervals survive. It is far enough ahead that a scrubbed time (history
// reaches back to WhatsApp's start, about twenty years) never looks like a
// real one, so the review can call out any real date that escaped. Every
// timestamp field whatsmeow declares is 64-bit, so nothing overflows. A
// player moves Epoch to its own clock.
var Epoch = time.Date(2100, time.January, 1, 0, 0, 0, 0, time.UTC)

// A real WhatsApp time falls between these years; a scrubbed one never does.
const firstRealYear, lastRealYear = 2009, 2060

// maxDepth bounds the walk. Real events nest a quoted message a few levels
// deep; a value deeper than this is dropped, not copied.
const maxDepth = 64

// Scrubber turns an observed value into a copy of the same type that is safe
// to commit. Every string and bytes field is transformed unless a rule names
// it a structural token and its value validates as one; identifiers and key
// material map through a keyed hash, so they stay consistent across the
// recording and cannot be recovered without the key. The same key, base and
// input always give the same output. A Scrubber is not safe for concurrent use.
type Scrubber struct {
	key             []byte
	base            time.Time
	representatives map[rune]rune
	report          map[string]int
}

// NewScrubber scrubs with key (a per-recording secret that is never written)
// and makes times relative to base. The base is cut to the second, so a time
// in seconds and the same time in nanoseconds land on the same instant.
func NewScrubber(key []byte, base time.Time) *Scrubber {
	return &Scrubber{key: append([]byte(nil), key...), base: base.Truncate(time.Second),
		representatives: map[rune]rune{}, report: map[string]int{}}
}

// Scrub returns a scrubbed copy of value. The value itself is not changed.
func (s *Scrubber) Scrub(value any) any {
	if value == nil {
		return nil
	}
	return s.walk(reflect.ValueOf(value), field{index: -1}, 0).Interface()
}

// Report says what the scrubber did so far: a count per treatment and field
// path ("keep types.MessageInfo.Type"). It holds no value.
func (s *Scrubber) Report() map[string]int {
	out := make(map[string]int, len(s.report))
	for key, count := range s.report {
		out[key] = count
	}
	return out
}

func (s *Scrubber) note(t treatment, path string) {
	s.report[string(t)+" "+path]++
}

var (
	timeType     = reflect.TypeFor[time.Time]()
	jidType      = reflect.TypeFor[types.JID]()
	errorType    = reflect.TypeFor[error]()
	messageType  = reflect.TypeFor[proto.Message]()
	messageState = reflect.TypeFor[protoimpl.MessageState]()
)

// isGeneratedMessage reports a generated protobuf message. Implementing
// proto.Message is not enough: events.AppState does so through an embedded
// message, and must be walked as the struct it is.
func isGeneratedMessage(t reflect.Type) bool {
	if t.Kind() != reflect.Pointer || t.Elem().Kind() != reflect.Struct || !t.Implements(messageType) {
		return false
	}
	state, ok := t.Elem().FieldByName("state")
	return ok && len(state.Index) == 1 && state.Type == messageState
}

func (s *Scrubber) walk(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if depth > maxDepth {
		s.note(dropValue, f.path)
		return reflect.Zero(t)
	}
	switch {
	case t == timeType:
		return reflect.ValueOf(s.rebase(v.Interface().(time.Time), f.path))
	case t == jidType:
		return reflect.ValueOf(s.jidValue(v.Interface().(types.JID), f.path))
	case isGeneratedMessage(t):
		return s.protoValue(v, depth)
	}
	switch t.Kind() {
	case reflect.Pointer:
		return s.pointer(v, f, depth)
	case reflect.Struct:
		return s.structure(v, depth)
	case reflect.Slice, reflect.Array:
		return s.sequence(v, f, depth)
	case reflect.Map:
		return s.mapping(v, f, depth)
	case reflect.Interface:
		return s.iface(v, f, depth)
	}
	return s.scalar(v, f)
}

func (s *Scrubber) pointer(v reflect.Value, f field, depth int) reflect.Value {
	if v.IsNil() {
		return reflect.Zero(v.Type())
	}
	out := reflect.New(v.Type().Elem())
	out.Elem().Set(s.walk(v.Elem(), f, depth+1))
	return out
}

func (s *Scrubber) structure(v reflect.Value, depth int) reflect.Value {
	t := v.Type()
	out := reflect.New(t).Elem()
	for i := range t.NumField() {
		declared := t.Field(i)
		path := t.String() + "." + declared.Name
		if !declared.IsExported() {
			if !v.Field(i).IsZero() {
				s.note(dropValue, path)
			}
			continue
		}
		out.Field(i).Set(s.walk(v.Field(i), field{path: path, name: declared.Name, index: -1}, depth+1))
	}
	return out
}

func (s *Scrubber) sequence(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if t.Kind() == reflect.Slice && v.IsNil() {
		return reflect.Zero(t)
	}
	if t.Kind() == reflect.Slice && t.Elem().Kind() == reflect.Uint8 {
		return reflect.ValueOf(s.bytesField(v.Bytes(), f, depth)).Convert(t)
	}
	out := reflect.New(t).Elem()
	if t.Kind() == reflect.Slice {
		out = reflect.MakeSlice(t, v.Len(), v.Len())
	}
	for i := range v.Len() {
		element := f
		element.index = i
		out.Index(i).Set(s.walk(v.Index(i), element, depth+1))
	}
	return out
}

// mapping scrubs keys and values. A string key that is not a token is
// scrubbed as text; a value is classified by its key, so an attribute named
// "id" is an id. Keys are visited in a fixed order, so two keys that scrub
// alike always resolve the same way.
func (s *Scrubber) mapping(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	if v.IsNil() {
		return reflect.Zero(t)
	}
	keys := v.MapKeys()
	sort.Slice(keys, func(i, j int) bool { return mapKeyText(keys[i]) < mapKeyText(keys[j]) })
	out := reflect.MakeMapWithSize(t, len(keys))
	for _, key := range keys {
		name := mapKeyText(key)
		entry := field{path: f.path + "{}", name: name, index: -1}
		out.SetMapIndex(s.mapKey(key, f.path+"{key}"), s.walk(v.MapIndex(key), entry, depth+1))
	}
	return out
}

// mapKey keeps a string key that is a token (an attribute's name) and turns
// any other into text; either way the report names it.
func (s *Scrubber) mapKey(key reflect.Value, path string) reflect.Value {
	if key.Kind() != reflect.String {
		return key
	}
	rule := validated(keepToken, key.String())
	s.note(rule, path)
	if rule == keepToken {
		return key
	}
	return reflect.ValueOf(s.text(key.String())).Convert(key.Type())
}

func mapKeyText(key reflect.Value) string {
	if key.Kind() == reflect.String {
		return key.String()
	}
	return key.Type().String()
}

// iface scrubs what an interface holds. An error becomes its kind: its text
// can carry identifiers.
func (s *Scrubber) iface(v reflect.Value, f field, depth int) reflect.Value {
	t := v.Type()
	out := reflect.New(t).Elem()
	if v.IsNil() {
		return out
	}
	if err, ok := v.Interface().(error); ok && t == errorType {
		s.note(errorKind, f.path)
		out.Set(reflect.ValueOf(errors.New(ErrorKind(err))))
		return out
	}
	out.Set(s.walk(v.Elem(), f, depth+1))
	return out
}

func (s *Scrubber) scalar(v reflect.Value, f field) reflect.Value {
	t := v.Type()
	switch t.Kind() {
	case reflect.String:
		f.named = isNamedToken(t)
		return reflect.ValueOf(s.str(v.String(), f)).Convert(t)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return reflect.ValueOf(s.integer(v.Int(), f)).Convert(t)
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return reflect.ValueOf(s.unsigned(v.Uint(), f)).Convert(t)
	case reflect.Float32, reflect.Float64:
		if v.Float() != 0 {
			s.note(zeroValue, f.path)
		}
		return reflect.Zero(t)
	case reflect.Bool:
		return v
	}
	if !v.IsZero() {
		s.note(dropValue, f.path)
	}
	return reflect.Zero(t)
}

// str scrubs one string by its field's treatment.
func (s *Scrubber) str(value string, f field) string {
	if value == "" {
		return value
	}
	rule := classify(f, value)
	if rule == fillText && isTimestampName(f.name) && isDigits(value) {
		if n, ok := parseDecimal(value); ok {
			if rebased, ok := s.rebaseUnix(n); ok {
				s.note(rebaseTime, f.path)
				return formatDecimal(rebased)
			}
		}
	}
	s.note(rule, f.path)
	switch rule {
	case keepToken, keepMIME, keepEmoji:
		return value
	case mapJID:
		return s.jidString(value)
	case mapID, mapName:
		return s.mask(value)
	case mapSecret:
		return s.secretString(value)
	}
	return s.text(value)
}

func (s *Scrubber) jidValue(jid types.JID, path string) types.JID {
	if jid.User == "" {
		return jid
	}
	s.note(mapJID, path)
	return s.jid(jid)
}

// integer rebases timestamps and zeroes amounts; other integers (lengths,
// counts, durations, enumerations) are structure and stay.
func (s *Scrubber) integer(n int64, f field) int64 {
	switch {
	case isZeroedName(f.name):
		if n != 0 {
			s.note(zeroValue, f.path)
		}
		return 0
	case isTimestampName(f.name):
		if rebased, ok := s.rebaseUnix(n); ok {
			s.note(rebaseTime, f.path)
			return rebased
		}
	}
	return n
}

func (s *Scrubber) unsigned(n uint64, f field) uint64 {
	if n > 1<<62 {
		return n
	}
	return uint64(max(s.integer(int64(n), f), 0))
}

// rebaseUnix moves a Unix time in seconds, milliseconds or microseconds (the
// magnitude says which) onto Epoch. Smaller values are not times.
func (s *Scrubber) rebaseUnix(n int64) (int64, bool) {
	switch {
	case n >= 1e8 && n < 1e11:
		return Epoch.Unix() + n - s.base.Unix(), true
	case n >= 1e11 && n < 1e14:
		return Epoch.UnixMilli() + n - s.base.UnixMilli(), true
	case n >= 1e14 && n < 1e17:
		return Epoch.UnixMicro() + n - s.base.UnixMicro(), true
	}
	return n, false
}

// rebase moves a time onto Epoch, in UTC so no time zone survives. The zero
// time and times before 1973 (whatsmeow's "unset") stay as they are.
func (s *Scrubber) rebase(at time.Time, path string) time.Time {
	if at.IsZero() || at.Unix() < 1e8 {
		return at
	}
	s.note(rebaseTime, path)
	return Epoch.Add(at.Round(0).Sub(s.base.Round(0))).UTC()
}
