package config

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"maps"
	"reflect"
	"slices"
	"testing"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/google"
)

// encodePKCS8 returns key as a PKCS #8 PEM, as the stores' consoles give keys out.
func encodePKCS8(key any) string {
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		panic(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

// The keys the stores' consoles would give out: App Store Connect's P-256 key, and a service account's RSA key.
var appStoreKey, playKey = func() (string, string) {
	ec, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		panic(err)
	}
	r, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	return encodePKCS8(ec), encodePKCS8(r)
}()

// encodeServiceAccountKey returns a service account's JSON key, as the Google Cloud console gives one out: billing's
// account in project telephone-test holding playKey, with fields set over it.
func encodeServiceAccountKey(fields map[string]string) string {
	file := map[string]string{
		"type": "service_account", "project_id": "telephone-test", "private_key_id": "0123", "private_key": playKey,
		"client_email": "billing@telephone-test.iam.gserviceaccount.com", "client_id": "1",
		"token_uri": google.TokenURI,
	}
	maps.Copy(file, fields)
	b, err := json.Marshal(file)
	if err != nil {
		panic(err)
	}
	return string(b)
}

// stores is every variable that turns both stores on.
var stores = map[string]string{
	"APP_STORE_BUNDLE_ID": "computer.telephone.app", "APP_STORE_KEY_ID": "2X9R4HXF34",
	"APP_STORE_ISSUER_ID": "57246542-96fe-1a63-e053-0824d011072a", "APP_STORE_KEY": appStoreKey,
	"PLAY_PACKAGE_NAME":        "computer.telephone.app",
	"PLAY_SERVICE_ACCOUNT_KEY": encodeServiceAccountKey(nil),
	"PLAY_PUSH_AUDIENCE":       "https://telephone-computer-staging-v3.fly.dev/webhooks/google",
	"PLAY_PUSH_ACCOUNT":        "rtdn-push@telephone-test.iam.gserviceaccount.com",
	"STORE_PRODUCTS": `{"app_store": {"space1.personal": "personal", "space1.team": "team"},
		"google_play": {"space1": {"personal": "personal", "company": "company"}}}`,
}

// Both stores load whole, their keys as secrets; with neither app set, billing is off and needs no key.
func TestLoadReadsTheStores(t *testing.T) {
	t.Parallel()
	loaded, err := Load(makeGetenv(stores))
	if err != nil {
		t.Fatal(err)
	}
	got, lengths := stripSecrets(loaded)
	want := StoreBilling{
		AppStore: AppStore{
			BundleID: "computer.telephone.app", KeyID: "2X9R4HXF34", IssuerID: "57246542-96fe-1a63-e053-0824d011072a",
		},
		Play: PlayStore{
			PackageName:  "computer.telephone.app",
			Account:      ServiceAccount{Email: "billing@telephone-test.iam.gserviceaccount.com"},
			PushAudience: "https://telephone-computer-staging-v3.fly.dev/webhooks/google",
			PushAccount:  "rtdn-push@telephone-test.iam.gserviceaccount.com",
		},
		Products: StoreProducts{
			AppStore: map[string]apiv1.Plan{"space1.personal": apiv1.Plan_PLAN_PERSONAL, "space1.team": apiv1.Plan_PLAN_TEAM},
			Play: map[string]map[string]apiv1.Plan{
				"space1": {"personal": apiv1.Plan_PLAN_PERSONAL, "company": apiv1.Plan_PLAN_COMPANY},
			},
		},
	}
	if !reflect.DeepEqual(got.Billing, want) || !slices.Equal(lengths[2:4], []int{len(appStoreKey), len(playKey)}) {
		t.Errorf("Load reads %+v with keys of %v bytes, want %+v", got.Billing, lengths[2:4], want)
	}
	off, err := Load(makeGetenv(nil))
	if err != nil || !reflect.DeepEqual(off.Billing, StoreBilling{}) {
		t.Errorf("Load without the stores = %+v, %v; want billing off", off.Billing, err)
	}
}
