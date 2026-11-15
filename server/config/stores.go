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

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// Billing is the stores a server takes Space subscriptions from (RFC §7.7), and what they sell. A store whose app is
// unset is off.
type Billing struct {
	AppStore AppStore
	Play     Play
	Products Products
}

// Products are the subscriptions the stores sell, each to the plan it pays for (BI-1, C134). The owner names them in
// each store's console.
type Products struct {
	// AppStore maps an App Store product id to its plan.
	AppStore map[string]apiv1.Plan
	// Play maps a Play subscription's product id, then a base plan's id, to its plan.
	Play map[string]map[string]apiv1.Plan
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

// onStores requires what the stores sell when either store is on.
func onStores(c Config) bool { return onAppStore(c) || onPlay(c) }

// productID and basePlanID are the forms of a product's id and a Play base plan's id: letters, digits, dots, dashes
// and underscores, and a base plan's without dots or underscores. The stores' own, stricter rules are theirs.
var (
	productID  = regexp.MustCompile(`^[A-Za-z0-9._-]{1,128}$`)
	basePlanID = regexp.MustCompile(`^[A-Za-z0-9-]{1,63}$`)
)

// products parses STORE_PRODUCTS into c: each product's plan, by its stored name, one a store sells (an Enterprise
// Space is provisioned by an operator, never bought), with a product for each store that is on.
func products(c *Config, v string) error {
	var listed struct {
		AppStore   map[string]string            `json:"app_store"`
		GooglePlay map[string]map[string]string `json:"google_play"`
	}
	dec := json.NewDecoder(strings.NewReader(v))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&listed); err != nil {
		return errors.New("not a JSON object of the stores' products")
	}
	c.Billing.Products = Products{AppStore: map[string]apiv1.Plan{}, Play: map[string]map[string]apiv1.Plan{}}
	for id, name := range listed.AppStore {
		plan, ok := sold(name)
		if !ok || !productID.MatchString(id) {
			return errors.New("an App Store product's id is not one, or its plan is not one the stores sell")
		}
		c.Billing.Products.AppStore[id] = plan
	}
	for id, bases := range listed.GooglePlay {
		if !productID.MatchString(id) || len(bases) == 0 {
			return errors.New("a Play product's id is not one, or it lists no base plan")
		}
		c.Billing.Products.Play[id] = map[string]apiv1.Plan{}
		for base, name := range bases {
			plan, ok := sold(name)
			if !ok || !basePlanID.MatchString(base) {
				return errors.New("a Play base plan's id is not one, or its plan is not one the stores sell")
			}
			c.Billing.Products.Play[id][base] = plan
		}
	}
	switch {
	case onAppStore(*c) && len(c.Billing.Products.AppStore) == 0:
		return errors.New("the App Store is on but sells no product")
	case onPlay(*c) && len(c.Billing.Products.Play) == 0:
		return errors.New("the Play app is on but sells no product")
	}
	return nil
}

// sold is the plan a stored name names, and whether the stores may sell it.
func sold(name string) (apiv1.Plan, bool) {
	var plan apiv1.Plan
	err := plan.Scan(name)
	return plan, err == nil && plan != apiv1.Plan_PLAN_ENTERPRISE
}

// appID is an app's id at a store, a bundle id or a package name: dot-separated words of letters, digits, dashes and
// underscores.
var appID = regexp.MustCompile(`^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$`)

// PrivateKey parses a PKCS #8 PEM private key, as the stores' consoles give one out. Load checks each store key with
// it, and that the key is its store's kind, so a key a Config holds always parses: server/billing parses it again for
// each use, so no parsed key outlives the call.
func PrivateKey(v string) (any, error) {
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
			key, err := PrivateKey(v)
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
			key, err := PrivateKey(account.PrivateKey)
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
	{
		name: "STORE_PRODUCTS", example: "", needed: onStores,
		doc: "The subscriptions the stores sell and the plan each pays for (personal, team or company), when either " +
			"store is on, as JSON: App Store product ids, and Play product ids then base plan ids, such as " +
			`{"app_store": {"space1.team": "team"}, "google_play": {"space1": {"team": "team"}}}. ` +
			"A subscription to a product not listed is refused.",
		set: products,
	},
}
