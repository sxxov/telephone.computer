package readmodel

import (
	"strings"
	"unicode"
)

// Label is how the app names a person (C122). Text is the whole label; Note
// is its secondary part, "~push name" beside a number, which the app shows
// lighter, or "".
type Label struct {
	Text string
	Note string
}

// Main is the label less its note: "+60 12-345 6789" for
// "+60 12-345 6789 ~Wei", as the app's labelMain.
func (label Label) Main() string {
	if label.Note == "" {
		return label.Text
	}
	return strings.TrimRightFunc(strings.TrimSuffix(label.Text, label.Note), unicode.IsSpace)
}

// PersonLabel names a person as WhatsApp does (C122): the name the user
// saved for them; else a business's name; else their number with "~" and
// the name they set beside it; else "~" and that name alone when the number
// is hidden; else a short form of their id.
func PersonLabel(userID string, profile Profile) Label {
	name, business, push := trimmed(profile.Name), trimmed(profile.BusinessName), trimmed(profile.PushName)
	phone := trimmed(profile.Phone)
	switch {
	case name != "":
		return Label{Text: name}
	case business != "":
		return Label{Text: business}
	case phone != "" && push != "":
		return Label{Text: phone + " ~" + push, Note: "~" + push}
	case phone != "":
		return Label{Text: phone}
	case push != "":
		return Label{Text: "~" + push}
	}
	return Label{Text: shortID(userID)}
}

// PrimaryName is the name the worker hears for a person (C122): the name the
// user saved, else a business's name, else the name they set, else their
// number; never a placeholder, never "~". It is "" when none is known.
func (profile Profile) PrimaryName() string {
	for _, name := range []*string{profile.Name, profile.BusinessName, profile.PushName, profile.Phone} {
		if value := trimmed(name); value != "" {
			return value
		}
	}
	return ""
}

func trimmed(value *string) string {
	if value == nil {
		return ""
	}
	return strings.TrimSpace(*value)
}

// A source id longer than shortIDLength shows its first and last shortIDEnd
// characters only, as the app's sender labels do (senders.ts).
const (
	shortIDLength = 12
	shortIDEnd    = 4
)

func shortID(userID string) string {
	runes := []rune(userID)
	if len(runes) <= shortIDLength {
		return userID
	}
	return string(runes[:shortIDEnd]) + "…" + string(runes[len(runes)-shortIDEnd:])
}
