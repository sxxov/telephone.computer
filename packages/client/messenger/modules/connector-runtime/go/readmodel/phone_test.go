package readmodel

import "testing"

func TestFormatPhoneWritesNumbersReadably(t *testing.T) {
	for number, want := range map[string]string{
		"+15550100006":   "+1 555-010-0006",
		"+60123456789":   "+60 12-345 6789",
		"+601123456789":  "+60 11-2345 6789",
		"+60323456789":   "+60 3-2345 6789",
		"+6042626444":    "+60 4-262 6444",
		"+6581234567":    "+65 8123 4567",
		"+8613800138000": "+86 138 0013 8000",
		"+442071234567":  "+44 207 123 4567",
		"+79161234567":   "+7 916 123 4567",
		"+3725123456":    "+372 512 3456",
		"+12345":         "+12345",
		"60123456789":    "60123456789",
		"":               "",
	} {
		if got := FormatPhone(number); got != want {
			t.Errorf("FormatPhone(%q) = %q, want %q", number, got, want)
		}
	}
}
