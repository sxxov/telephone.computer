package logging

import (
	"maps"
	"slices"
	"time"

	"telephone.computer/shared/logging/traceback"
)

// Report is an Error line as an error report keeps it, which is what NF-12 lets leave the machine: when it was logged,
// its constant message, the Connect procedure it was logged in (a route's pattern, never a request's path), the names
// and numbers among its attributes, and a panic's type and frames. It never holds an error's text (Attr.LogErr), which
// may name a tenant file or an identifier, an address, or an attribute Attr did not make. Only this package fills one,
// so a report holds nothing that each Attr method has not placed in it.
type Report struct {
	time        time.Time
	message     string
	transaction string
	tags        map[string]string
	extra       map[string]int64
	exception   string
	frames      []traceback.Frame
}

// Time is when the line was logged.
func (r Report) Time() time.Time { return r.time }

// Message is the line's message, a constant.
func (r Report) Message() string { return r.message }

// Transaction is the Connect procedure or the plain route the line was logged in, or empty.
func (r Report) Transaction() string { return r.transaction }

// CloneTags clones the names the line holds, by key: an error code, a deferred row's kind, a replicated set.
func (r Report) CloneTags() map[string]string { return maps.Clone(r.tags) }

// CloneExtra clones the numbers the line holds, by key: a duration, an age, a share of the disk.
func (r Report) CloneExtra() map[string]int64 { return maps.Clone(r.extra) }

// Exception is the type of the panic the line reports, or empty.
func (r Report) Exception() string { return r.exception }

// CloneFrames clones the stack the line holds, innermost first, or none.
func (r Report) CloneFrames() []traceback.Frame { return slices.Clone(r.frames) }

// reportPlace says where an error report keeps an attribute's value, if anywhere. Each Attr method chooses.
type reportPlace int

const (
	unreported    reportPlace = iota // the log line alone
	asTransaction                    // the report's transaction
	asTag                            // a tag: a name the code chose
	asExtra                          // a number
	asException                      // a panic's type
	asFrames                         // a stack's frames, a []traceback.Frame
)

// addAttr places the value of an attribute Attr made where its method chose, under its key.
func (r *Report) addAttr(m madeAttr) {
	switch m.reported {
	case asTransaction:
		r.transaction = m.value.String()
	case asTag:
		if r.tags == nil {
			r.tags = map[string]string{}
		}
		r.tags[m.key] = m.value.String()
	case asExtra:
		if r.extra == nil {
			r.extra = map[string]int64{}
		}
		r.extra[m.key] = m.value.Int64()
	case asException:
		r.exception = m.value.String()
	case asFrames:
		r.frames = m.value.Any().([]traceback.Frame)
	case unreported:
	}
}
