package config

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"regexp"
	"strings"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// StoreBilling is the stores a server takes Space subscriptions from (RFC §7.7), and what they sell. A store whose app
// is unset is off.
type StoreBilling struct {
	AppStore AppStore
	Play     PlayStore
	Products StoreProducts
}

// StoreProducts are the subscriptions the stores sell, each to the plan it pays for (BI-1, C134). The owner names them
// in each store's console.
type StoreProducts struct {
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

// PlayStore is the app on Google Play, the service account the Play Developer API is asked as, and the Pub/Sub push
// subscription that brings its Real-time Developer Notifications.
type PlayStore struct {
	// PackageName is the app's package name; empty while Google Play is off.
	PackageName string
	// Account is the service account the API is asked as.
	Account ServiceAccount
	// PushAudience is the audience the push subscription's OIDC tokens name, as the subscription sets it, and
	// PushAccount the service account it pushes as: a push whose token names other is not the subscription's.
	PushAudience, PushAccount string
}

// isOnAppStore and isOnPlay require a store's keys when it sells the app.
func isOnAppStore(c Config) bool { return c.Billing.AppStore.BundleID != "" }

func isOnPlay(c Config) bool { return c.Billing.Play.PackageName != "" }

// isOnStores requires what the stores sell when either store is on.
func isOnStores(c Config) bool { return isOnAppStore(c) || isOnPlay(c) }

// productID and basePlanID are the forms of a product's id and a Play base plan's id: letters, digits, dots, dashes
// and underscores, and a base plan's without dots or underscores. The stores' own, stricter rules are theirs.
var (
	productID  = regexp.MustCompile(`^[A-Za-z0-9._-]{1,128}$`)
	basePlanID = regexp.MustCompile(`^[A-Za-z0-9-]{1,63}$`)
)

// parseProducts parses STORE_PRODUCTS into c: each product's plan, by its stored name, with a product for each store
// that is on. Each plan must be sold in stores.
func parseProducts(c *Config, v string) error {
	var listed struct {
		AppStore   map[string]string            `json:"app_store"`
		GooglePlay map[string]map[string]string `json:"google_play"`
	}
	dec := json.NewDecoder(strings.NewReader(v))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&listed); err != nil {
		return errors.New("not a JSON object of the stores' products")
	}
	c.Billing.Products = StoreProducts{AppStore: map[string]apiv1.Plan{}, Play: map[string]map[string]apiv1.Plan{}}
	for id, name := range listed.AppStore {
		plan, ok := findSold(name)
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
			plan, ok := findSold(name)
			if !ok || !basePlanID.MatchString(base) {
				return errors.New("a Play base plan's id is not one, or its plan is not one the stores sell")
			}
			c.Billing.Products.Play[id][base] = plan
		}
	}
	switch {
	case isOnAppStore(*c) && len(c.Billing.Products.AppStore) == 0:
		return errors.New("the App Store is on but sells no product")
	case isOnPlay(*c) && len(c.Billing.Products.Play) == 0:
		return errors.New("the Play app is on but sells no product")
	}
	return nil
}

// findSold returns the plan a stored name names, and whether the stores may sell it.
func findSold(name string) (apiv1.Plan, bool) {
	var plan apiv1.Plan
	err := plan.Scan(name)
	return plan, err == nil && plan.SoldInStores()
}

// appID is an app's id at a store, a bundle id or a package name: dot-separated words of letters, digits, dashes and
// underscores.
var appID = regexp.MustCompile(`^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$`)

// ParseStoreKey parses a PKCS #8 PEM private key, as the stores' consoles give one out. Load checks each store key with
// it, and that the key is its store's kind, so a key a Config holds always parses: server/billing parses it again for
// each use, so no parsed key outlives the call.
func ParseStoreKey(v string) (any, error) {
	block, _ := pem.Decode([]byte(v))
	if block == nil || block.Type != "PRIVATE KEY" {
		return nil, errors.New("not a PKCS #8 PEM private key")
	}
	return x509.ParsePKCS8PrivateKey(block.Bytes)
}

// checkAppleKey refuses v unless it is a key Apple gives out for its servers' APIs to check what it signs: a .p8
// file, a PKCS #8 PEM of a P-256 key, which signs ES256.
func checkAppleKey(v string) error {
	key, err := ParseStoreKey(v)
	if k, ok := key.(*ecdsa.PrivateKey); err == nil && (!ok || k.Curve != elliptic.P256()) {
		err = errors.New("not a P-256 key")
	}
	return err
}

var storeVars = []variable{
	{
		// The examples of the stores' apps are empty, so .env.example loads with billing off, needing no keys.
		name: "APP_STORE_BUNDLE_ID", example: "", needed: isNeverRequired,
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
		name: "APP_STORE_KEY_ID", example: "", needed: isOnAppStore,
		doc: "The key id of the App Store Connect API key (an In-App Purchase key) that the App Store Server API is " +
			"asked with, when APP_STORE_BUNDLE_ID is set.",
		set: func(c *Config, v string) error {
			c.Billing.AppStore.KeyID = v
			return nil
		},
	},
	{
		name: "APP_STORE_ISSUER_ID", example: "", needed: isOnAppStore,
		doc: "The issuer id of that key, from App Store Connect, when APP_STORE_BUNDLE_ID is set.",
		set: func(c *Config, v string) error {
			c.Billing.AppStore.IssuerID = v
			return nil
		},
	},
	{
		name: "APP_STORE_KEY", example: "", needed: isOnAppStore,
		doc: "That key's .p8 file, whole, when APP_STORE_BUNDLE_ID is set: a PKCS #8 PEM of a P-256 key, a secret.",
		set: func(c *Config, v string) error {
			c.Billing.AppStore.Key = sensitive.NewSecret(v)
			return checkAppleKey(v)
		},
	},
	{
		name: "PLAY_PACKAGE_NAME", example: "", needed: isNeverRequired,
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
		name: "PLAY_SERVICE_ACCOUNT_KEY", example: "", needed: isOnPlay,
		doc: "The JSON key, whole, of the service account the Play Developer API is asked as, when PLAY_PACKAGE_NAME " +
			"is set: the Play Console grants it the app's financial data. A secret.",
		set: func(c *Config, v string) (err error) {
			c.Billing.Play.Account, _, err = parseServiceAccount(v)
			return err
		},
	},
	{
		name: "PLAY_PUSH_AUDIENCE", example: "", needed: isOnPlay,
		doc: "The audience the OIDC tokens of the Pub/Sub push subscription that brings Play's Real-time Developer " +
			"Notifications name, as the subscription sets it, when PLAY_PACKAGE_NAME is set.",
		set: func(c *Config, v string) error {
			c.Billing.Play.PushAudience = v
			return nil
		},
	},
	{
		name: "PLAY_PUSH_ACCOUNT", example: "", needed: isOnPlay,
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
		name: "STORE_PRODUCTS", example: "", needed: isOnStores,
		doc: "The subscriptions the stores sell and the plan each pays for (personal, team or company), when either " +
			"store is on, as JSON: App Store product ids, and Play product ids then base plan ids, such as " +
			`{"app_store": {"space1.team": "team"}, "google_play": {"space1": {"team": "team"}}}. ` +
			"A subscription to a product not listed is refused.",
		set: parseProducts,
	},
}
