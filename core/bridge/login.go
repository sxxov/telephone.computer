package bridge

import (
	"regexp"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/shared/canon"
)

// ReadLoginCookies is the values a cookies step's connector takes from what the web view read, by field id, or the
// first field's problem: each required field needs a value, and each value matches its field's pattern, as
// LoginCookiesParams asks of a client. bridgev2 checks neither where the core can call it. A problem names the field
// and its pattern, never the value, which is a session's credential.
func ReadLoginCookies(fields []bridgev2.LoginCookieField, read map[string]string) (map[string]string, string) {
	values := map[string]string{}
	for _, field := range fields {
		value := read[field.ID]
		if value == "" {
			if field.Required {
				return nil, field.ID + ": required"
			}
			continue
		}
		if field.Pattern != "" {
			if matched, err := regexp.MatchString(field.Pattern, value); err != nil || !matched {
				return nil, field.ID + ": doesn't match regex `" + field.Pattern + "`"
			}
		}
		values[field.ID] = value
	}
	return values, ""
}

// FindLogin returns the login of br's network that accountKey names, or nil if none does. A key is a digest
// (canon.FormatAccountKey), which no parser reverses, so each login's key is computed and compared.
func FindLogin(br *bridgev2.Bridge, accountKey string) *bridgev2.UserLogin {
	network := br.Network.GetName().NetworkID
	for _, ul := range br.GetAllCachedUserLogins() {
		if canon.FormatAccountKey(network, string(ul.ID)) == accountKey {
			return ul
		}
	}
	return nil
}
