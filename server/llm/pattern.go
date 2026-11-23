package llm

// The patterns the schema gives the model for calendar values; the memory contract checks the dates and zones
// properly.
const (
	datePattern    = "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$"
	instantPattern = `^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$`
	// TimeZonePattern is UTC, a signed offset or an IANA name.
	TimeZonePattern = `^(?:UTC|\+(?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)|-(?:(?:0[1-9]|1[0-3]):[0-5][0-9]|00:(?:0[1-9]|[1-5][0-9])|14:00)|[A-Za-z0-9._+-]+(?:/[A-Za-z0-9._+-]+)+)$`
)
