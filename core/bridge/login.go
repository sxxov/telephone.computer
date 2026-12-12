package bridge

import (
	"maps"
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

// FindLogin returns the login of br's network that accountKey names (canon.FindAccountID), or nil if none does.
func FindLogin(br *bridgev2.Bridge, accountKey string) *bridgev2.UserLogin {
	logins := map[string]*bridgev2.UserLogin{}
	for _, ul := range br.GetAllCachedUserLogins() {
		logins[string(ul.ID)] = ul
	}
	login, _ := canon.FindAccountID(br.Network.GetName().NetworkID, accountKey, maps.Keys(logins))
	return logins[login]
}

// IsLoginConnected reports whether the login last reported a live connection and the lifecycle has not parked it.
func IsLoginConnected(ul *bridgev2.UserLogin) bool {
	matrix, ok := ul.Bridge.Matrix.(*Connector)
	if !ok {
		return false
	}
	matrix.workers.Lock()
	defer matrix.workers.Unlock()
	return matrix.holds.isConnected(ul.ID)
}

// IsLoginAwaitingRelink reports whether the login's last state asks the user to log in again: the network signed it
// out, as WhatsApp does a device it removed. A temporary ban asks for a restart instead, and keeps its device.
func IsLoginAwaitingRelink(ul *bridgev2.UserLogin) bool {
	matrix, ok := ul.Bridge.Matrix.(*Connector)
	if !ok {
		return false
	}
	matrix.workers.Lock()
	defer matrix.workers.Unlock()
	return matrix.relogins[ul.ID]
}
