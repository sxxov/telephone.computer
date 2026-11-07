package config

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"regexp"
	"strings"

	"telephone.computer/shared/sensitive"
)

// Billing is the stores a server takes Space subscriptions from (RFC §7.7). A store whose app is unset is off.
type Billing struct {
	AppStore AppStore
	Play     Play
}

// AppStore is the app on the App Store, and the App Store Connect API key its server API is asked with.
type AppStore struct {
	// BundleID is the app's bundle id, which every transaction it sells names; empty while the App Store is off.
	BundleID string
	// KeyID and IssuerID name the App Store Connect API key, an In-App Purchase key.
	KeyID, IssuerID string
	// Key is that key's .p8 file, a PKCS #8 PEM of a P-256 key, which signs the requests. Only server/billing
	// reveals it.
	Key sensitive.Secret
}

// Play is the app on Google Play, the service account the Play Developer API is asked as, and the Pub/Sub push
// subscription that brings its Real-time Developer Notifications.
type Play struct {
	// PackageName is the app's package name; empty while Google Play is off.
	PackageName string
	// Account is the service account's email, an identifier.
	Account string
	// Key is the service account's private key, a PKCS #8 PEM of an RSA key, which signs its token requests. Only
	// server/billing reveals it.
	Key sensitive.Secret
	// PushAudience is the audience the push subscription's OIDC tokens name, as the subscription sets it, and
	// PushAccount the service account it pushes as: a push whose token names other is not the subscription's.
	PushAudience, PushAccount string
}

// onAppStore and onPlay require a store's keys when it sells the app.
func onAppStore(c Config) bool { return c.Billing.AppStore.BundleID != "" }

func onPlay(c Config) bool { return c.Billing.Play.PackageName != "" }

// appID is an app's id at a store, a bundle id or a package name: dot-separated words of letters, digits, dashes and
// underscores.
var appID = regexp.MustCompile(`^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$`)

// privateKey parses a PKCS #8 PEM private key, as the stores' consoles give one out.
func privateKey(v string) (any, error) {
	block, _ := pem.Decode([]byte(v))
	if block == nil || block.Type != "PRIVATE KEY" {
		return nil, errors.New("not a PKCS #8 PEM private key")
	}
	return x509.ParsePKCS8PrivateKey(block.Bytes)
}

// serviceAccount is what Load reads of a Google service account's JSON key.
type serviceAccount struct {
	Type        string `json:"type"`
	ClientEmail string `json:"client_email"`
	PrivateKey  string `json:"private_key"`
}

var storeVars = []variable{
	{
		// The examples of the stores' apps are empty, so .env.example loads with billing off, needing no keys.
		name: "APP_STORE_BUNDLE_ID", example: "", needed: optional,
		doc: "The app's bundle id on the App Store, which every transaction it sells names. Unset, the App Store is " +
			"off: the server takes no App Store subscription, and its webhook answers 503.",
		set: func(c *Config, v string) error {
			c.Billing.AppStore.BundleID = v
			if !appID.MatchString(v) {
				return errors.New("not a bundle id")
			}
			return nil
		},
	},
	{
		name: "APP_STORE_KEY_ID", example: "", needed: onAppStore,
		doc: "The key id of the App Store Connect API key (an In-App Purchase key) that the App Store Server API is " +
			"asked with, when APP_STORE_BUNDLE_ID is set.",
		set: func(c *Config, v string) error {
			c.Billing.AppStore.KeyID = v
			return nil
		},
	},
	{
		name: "APP_STORE_ISSUER_ID", example: "", needed: onAppStore,
		doc: "The issuer id of that key, from App Store Connect, when APP_STORE_BUNDLE_ID is set.",
		set: func(c *Config, v string) error {
			c.Billing.AppStore.IssuerID = v
			return nil
		},
	},
	{
		name: "APP_STORE_KEY", example: "", needed: onAppStore,
		doc: "That key's .p8 file, whole, when APP_STORE_BUNDLE_ID is set: a PKCS #8 PEM of a P-256 key, a secret.",
		set: func(c *Config, v string) error {
			c.Billing.AppStore.Key = sensitive.NewSecret(v)
			key, err := privateKey(v)
			if k, ok := key.(*ecdsa.PrivateKey); err == nil && (!ok || k.Curve != elliptic.P256()) {
				err = errors.New("not a P-256 key")
			}
			return err
		},
	},
	{
		name: "PLAY_PACKAGE_NAME", example: "", needed: optional,
		doc: "The app's package name on Google Play. Unset, Google Play is off: the server takes no Play " +
			"subscription, and its webhook answers 503.",
		set: func(c *Config, v string) error {
			c.Billing.Play.PackageName = v
			if !appID.MatchString(v) {
				return errors.New("not a package name")
			}
			return nil
		},
	},
	{
		name: "PLAY_SERVICE_ACCOUNT_KEY", example: "", needed: onPlay,
		doc: "The JSON key, whole, of the service account the Play Developer API is asked as, when PLAY_PACKAGE_NAME " +
			"is set: the Play Console grants it the app's financial data. A secret.",
		set: func(c *Config, v string) error {
			var account serviceAccount
			if err := json.Unmarshal([]byte(v), &account); err != nil {
				return err
			}
			c.Billing.Play.Account, c.Billing.Play.Key = account.ClientEmail, sensitive.NewSecret(account.PrivateKey)
			key, err := privateKey(account.PrivateKey)
			if _, ok := key.(*rsa.PrivateKey); err == nil && (!ok || account.Type != "service_account" ||
				!strings.Contains(account.ClientEmail, "@")) {
				err = errors.New("not a service account's RSA key")
			}
			return err
		},
	},
	{
		name: "PLAY_PUSH_AUDIENCE", example: "", needed: onPlay,
		doc: "The audience the OIDC tokens of the Pub/Sub push subscription that brings Play's Real-time Developer " +
			"Notifications name, as the subscription sets it, when PLAY_PACKAGE_NAME is set.",
		set: func(c *Config, v string) error {
			c.Billing.Play.PushAudience = v
			return nil
		},
	},
	{
		name: "PLAY_PUSH_ACCOUNT", example: "", needed: onPlay,
		doc: "The service account that push subscription pushes as, an email, when PLAY_PACKAGE_NAME is set.",
		set: func(c *Config, v string) error {
			c.Billing.Play.PushAccount = v
			if !strings.Contains(v, "@") {
				return errors.New("not an email")
			}
			return nil
		},
	},
}
