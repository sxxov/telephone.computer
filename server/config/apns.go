package config

import (
	"errors"
	"regexp"

	"telephone.computer/shared/sensitive"
)

// APNs is the key the server signs its APNs provider tokens with, the app whose devices it rings, and which of APNs'
// environments those devices' tokens belong to.
type APNs struct {
	// Key is the APNs key's .p8 file, a PKCS #8 PEM of a P-256 key, which signs the provider tokens. Only
	// server/push/apns reveals it.
	Key sensitive.Secret
	// KeyID and TeamID name the key and the developer team that holds it: a provider token's kid and iss.
	KeyID, TeamID string
	// Topic is the app's bundle id, every doorbell's apns-topic.
	Topic string
	// Development says the app's tokens are APNs' development environment's, as an app Xcode signs for development
	// gets, so the server rings them through APNs' sandbox; otherwise they are production's, as TestFlight's and the
	// App Store's builds get. A token sent to the other environment is refused as BadDeviceToken, which drops it.
	Development bool
}

// IsOn reports whether the server rings devices through APNs: whether APNS_KEY is set.
func (a APNs) IsOn() bool { return a.Key.CountBytes() > 0 }

// isOnAPNs requires the rest of the APNs configuration when its key is set.
func isOnAPNs(c Config) bool { return c.APNs.IsOn() }

// appleKeyID is the form of the ids Apple gives a key and a developer team: 10 upper-case letters and digits.
var appleKeyID = regexp.MustCompile(`^[A-Z0-9]{10}$`)

// parseAppleKeyID refuses v unless it has the form of an id Apple gives a key or a team.
func parseAppleKeyID(v string) (string, error) {
	if !appleKeyID.MatchString(v) {
		return "", errors.New("not 10 upper-case letters and digits")
	}
	return v, nil
}

// The values of APNS_ENVIRONMENT: the aps-environment entitlement's, which picks the environment an app's tokens
// belong to.
const (
	apnsDevelopment = "development"
	apnsProduction  = "production"
)

var apnsVars = []variable{
	{
		// The example is empty, so it loads as unset: a key shown here would be a known one.
		name: "APNS_KEY", example: "", needed: isNeverRequired,
		doc: "Optional: the APNs key's .p8 file, whole, that the server signs its provider tokens with to ring iOS " +
			"devices: a PKCS #8 PEM of a P-256 key, a secret. Unset, the server rings no device through APNs, and " +
			"refuses to prove an APNs token.",
		set: func(c *Config, v string) error {
			c.APNs.Key = sensitive.NewSecret(v)
			return checkAppleKey(v)
		},
	},
	{
		name: "APNS_KEY_ID", example: "", needed: isOnAPNs,
		doc: "The APNs key's id, from the Apple Developer account's Keys, when APNS_KEY is set.",
		set: func(c *Config, v string) (err error) {
			c.APNs.KeyID, err = parseAppleKeyID(v)
			return err
		},
	},
	{
		name: "APNS_TEAM_ID", example: "", needed: isOnAPNs,
		doc: "The id of the developer team that holds the APNs key, when APNS_KEY is set.",
		set: func(c *Config, v string) (err error) {
			c.APNs.TeamID, err = parseAppleKeyID(v)
			return err
		},
	},
	{
		name: "APNS_TOPIC", example: "", needed: isOnAPNs,
		doc: "The iOS app's bundle id, which every doorbell names as its topic, when APNS_KEY is set.",
		set: func(c *Config, v string) error {
			c.APNs.Topic = v
			if !appID.MatchString(v) {
				return errors.New("not a bundle id")
			}
			return nil
		},
	},
	{
		name: "APNS_ENVIRONMENT", example: "", needed: isOnAPNs,
		doc: "Which APNs environment the app's device tokens belong to, as its aps-environment entitlement says, when " +
			"APNS_KEY is set: development for a build Xcode signs for development, which the server rings through " +
			"APNs' sandbox; production for TestFlight's and the App Store's builds. A token rung in the other " +
			"environment is refused as one no install takes, and dropped.",
		set: func(c *Config, v string) error {
			switch v {
			case apnsDevelopment:
				c.APNs.Development = true
			case apnsProduction:
				c.APNs.Development = false
			default:
				return errors.New("neither development nor production")
			}
			return nil
		},
	},
}
