package readmodel

import (
	"regexp"
	"strings"
)

var internationalNumber = regexp.MustCompile(`^\+[1-9][0-9]{6,14}$`)

// Two-digit country calling codes (ITU-T E.164); 1 and 7 are the one-digit
// codes, and every other code has three digits.
var twoDigitCallingCodes = map[string]bool{
	"20": true, "27": true, "30": true, "31": true, "32": true, "33": true, "34": true, "36": true, "39": true,
	"40": true, "41": true, "43": true, "44": true, "45": true, "46": true, "47": true, "48": true, "49": true,
	"51": true, "52": true, "53": true, "54": true, "55": true, "56": true, "57": true, "58": true,
	"60": true, "61": true, "62": true, "63": true, "64": true, "65": true, "66": true,
	"81": true, "82": true, "84": true, "86": true, "90": true, "91": true, "92": true, "93": true, "94": true,
	"95": true, "98": true,
}

// FormatPhone writes an international number readably (C122): the calling
// code, then the national number grouped as the country writes it for the
// app's markets (NANP, Malaysia, Singapore, China), else in groups of three
// or four digits. Anything that is not an international number is returned
// unchanged.
func FormatPhone(number string) string {
	if !internationalNumber.MatchString(number) {
		return number
	}
	digits := number[1:]
	code := digits[:3]
	switch {
	case digits[0] == '1' || digits[0] == '7':
		code = digits[:1]
	case twoDigitCallingCodes[digits[:2]]:
		code = digits[:2]
	}
	national := digits[len(code):]
	return "+" + code + " " + formatNational(code, national)
}

func formatNational(code, national string) string {
	switch n := len(national); {
	case code == "1" && n == 10:
		return national[:3] + "-" + national[3:6] + "-" + national[6:]
	case code == "60" && national[0] == '1' && n == 9:
		return national[:2] + "-" + national[2:5] + " " + national[5:]
	case code == "60" && national[0] == '1' && n == 10:
		return national[:2] + "-" + national[2:6] + " " + national[6:]
	case code == "60" && national[0] == '3' && n == 9:
		return national[:1] + "-" + national[1:5] + " " + national[5:]
	case code == "60" && n == 8:
		return national[:1] + "-" + national[1:4] + " " + national[4:]
	case code == "65" && n == 8:
		return national[:4] + " " + national[4:]
	case code == "86" && national[0] == '1' && n == 11:
		return national[:3] + " " + national[3:7] + " " + national[7:]
	}
	return groupDigits(national)
}

// groupDigits splits a national number into groups of three, ending in a
// group of four: 7 digits as 3-4, 10 as 3-3-4, 11 as 3-4-4.
func groupDigits(national string) string {
	sizes := map[int][]int{6: {3, 3}, 7: {3, 4}, 8: {4, 4}, 9: {3, 3, 3}, 10: {3, 3, 4}, 11: {3, 4, 4}, 12: {4, 4, 4}}[len(national)]
	if sizes == nil {
		return national
	}
	groups := make([]string, 0, len(sizes))
	for _, size := range sizes {
		groups, national = append(groups, national[:size]), national[size:]
	}
	return strings.Join(groups, " ")
}
