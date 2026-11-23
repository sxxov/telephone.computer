package llm

// CalendarHead is a prior memory's current calendar entry: a date range, or a timed one with its zone.
type CalendarHead struct {
	ID                     string
	Kind                   CalendarKind
	FromDate, ToDate       string
	FromAt, ToAt, TimeZone string
}

// CalendarKind is what a calendar entry states.
type CalendarKind string

// The calendar kinds, as the schema names them.
const (
	// CalendarDate is a range of whole days, end exclusive.
	CalendarDate CalendarKind = "date"
	// CalendarInstant is one moment in a zone.
	CalendarInstant CalendarKind = "instant"
	// CalendarRange is a timed range in a zone, end exclusive.
	CalendarRange CalendarKind = "range"
	// CalendarCancel cancels the entry it replaces.
	CalendarCancel CalendarKind = "cancel"
)

// CalendarEntry is one calendar entry a memory states: kind date (FromDate, ToDate), instant or range (FromAt, ToAt,
// TimeZone, TimeZoneSourceRefID), or cancel. PreviousEntryID is the prior entry it replaces, or "".
type CalendarEntry struct {
	Kind                CalendarKind
	PreviousEntryID     string
	FromDate, ToDate    string
	FromAt, ToAt        string
	TimeZone            string
	TimeZoneSourceRefID string
}
