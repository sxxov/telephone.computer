package logging

import (
	"maps"
	"slices"
	"strconv"
	"time"
)

// A Reporter sends error reports, such as server/sentry's client: the logger hands it each line logged at Error or
// above, as a Report.
type Reporter interface {
	Report(Report)
}

// Report is an Error line as an error report keeps it, which is what NF-12 lets leave the machine: when it was logged,
// its constant message, the Connect procedure it was logged in (a route's pattern, never a request's path), the names
// and numbers among its attributes, and a panic's type and frames. It never holds an error's text (Attr.Err), which
// may name a tenant file or an identifier, an address, or an attribute Attr did not make. Only this package fills one,
// so a report holds nothing that each Attr method has not placed in it.
type Report struct {
	time        time.Time
	message     string
	transaction string
	tags        map[string]string
	extra       map[string]int64
	exception   string
	frames      []Frame
}

// Time is when the line was logged.
func (r Report) Time() time.Time { return r.time }

// Message is the line's message, a constant.
func (r Report) Message() string { return r.message }

// Transaction is the Connect procedure the line was logged in, or empty.
func (r Report) Transaction() string { return r.transaction }

// Tags are the names the line holds, by key: an error code, a deferred row's kind, a replicated set.
func (r Report) Tags() map[string]string { return maps.Clone(r.tags) }

// Extra are the numbers the line holds, by key: a duration, an age, a share of the disk.
func (r Report) Extra() map[string]int64 { return maps.Clone(r.extra) }

// Exception is the type of the panic the line reports, or empty.
func (r Report) Exception() string { return r.exception }

// Frames are the stack the line holds, innermost first, or none.
func (r Report) Frames() []Frame { return slices.Clone(r.frames) }

// reported says where an error report keeps an attribute's value, if anywhere. Each Attr method chooses.
type reported int

const (
	unreported    reported = iota // the log line alone
	asTransaction                 // the report's transaction
	asTag                         // a tag: a name the code chose
	asExtra                       // a number
	asException                   // a panic's type
	asFrames                      // a stack's frames, a []Frame
)

// add places the value of the attribute key, which Attr made, where its method chose.
func (r *Report) add(key string, m made) {
	switch m.reported {
	case asTransaction:
		r.transaction = m.value.String()
	case asTag:
		if r.tags == nil {
			r.tags = map[string]string{}
		}
		r.tags[key] = m.value.String()
	case asExtra:
		if r.extra == nil {
			r.extra = map[string]int64{}
		}
		r.extra[key] = m.value.Int64()
	case asException:
		r.exception = m.value.String()
	case asFrames:
		r.frames, _ = m.value.Any().([]Frame)
	case unreported:
	}
}

// Frame is one frame of a goroutine's stack: its function, and the file and line it was at. The log writes it as
// "function file:line".
type Frame struct {
	Function, File string
	Line           int
}

func (f Frame) String() string {
	if f.Line == 0 {
		return f.Function + " " + f.File
	}
	return f.Function + " " + f.File + ":" + strconv.Itoa(f.Line)
}

// MarshalText writes the frame as String does, so a log line's frames are strings.
func (f Frame) MarshalText() ([]byte, error) { return []byte(f.String()), nil }
