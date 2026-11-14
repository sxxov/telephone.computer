package config

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"maps"
	"net"
	"reflect"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
)

// required is every variable a staging server needs, its replica in a directory, which needs no bucket's credentials.
var required = map[string]string{
	"DATA_DIR": "/data", "ADDR": ":8080", "REPLICA": "file:///srv/replica/", "ENVIRONMENT": "staging",
	"PUBLIC_URL": "https://telephone-computer-staging-v3.fly.dev",
}

// bucket is a full environment whose replica is in a bucket.
var bucket = map[string]string{
	"DATA_DIR": "/data", "ADDR": ":8080", "ENVIRONMENT": "staging",
	"PUBLIC_URL":          "https://telephone-computer-staging-v3.fly.dev",
	"REPLICA":             "s3://backups/data/",
	"AWS_ENDPOINT_URL_S3": "https://fly.storage.tigris.dev", "AWS_REGION": "auto",
	"AWS_ACCESS_KEY_ID": "tid_example", "AWS_SECRET_ACCESS_KEY": "tsec_example",
}

// over returns env with more set over it.
func over(env, more map[string]string) map[string]string {
	env = maps.Clone(env)
	maps.Copy(env, more)
	return env
}

// with returns required with more set over it, as Load reads it.
func with(more map[string]string) func(string) string {
	env := over(required, more)
	return func(name string) string { return env[name] }
}

// withoutSecrets is c with its secrets taken out, which no comparison can test, and their lengths: all that code here,
// which may not reveal them, can know of them.
func withoutSecrets(c Config) (Config, []int) {
	lengths := []int{
		c.Identity.DevKey.Len(), c.Replica.SecretAccessKey.Len(), c.Billing.AppStore.Key.Len(), c.Billing.Play.Key.Len(),
		c.FCM.PrivateKey.Len(),
	}
	c.Identity.DevKey, c.Replica.SecretAccessKey = sensitive.Secret{}, sensitive.Secret{}
	c.Billing.AppStore.Key, c.Billing.Play.Key, c.FCM.PrivateKey = sensitive.Secret{}, sensitive.Secret{}, sensitive.Secret{}
	return c, lengths
}

// fcmKeyFile is the key file of a Firebase project's service account, as Google gives it, holding a new RSA key,
// with fields set over it; and the key, PEM-encoded.
func fcmKeyFile(t *testing.T, fields map[string]any) (keyFile, key string) {
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(rsaKey)
	if err != nil {
		t.Fatal(err)
	}
	key = string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	file := map[string]any{
		"type": "service_account", "project_id": "telephone-computer", "private_key_id": "0a1b",
		"private_key": key, "client_email": "doorbells@telephone-computer.iam.gserviceaccount.com",
		"client_id": "1", "token_uri": "https://oauth2.googleapis.com/token",
	}
	maps.Copy(file, fields)
	b, err := json.Marshal(file)
	if err != nil {
		t.Fatal(err)
	}
	return string(b), key
}

func TestLoadReadsEveryVariable(t *testing.T) {
	t.Parallel()
	staging := Config{
		DataDir: "/data", Addr: ":8080", Environment: Staging, PublicURL: "https://telephone-computer-staging-v3.fly.dev",
	}
	for _, tc := range []struct {
		name string
		env  map[string]string
		want func(Config) Config
	}{
		{"a bucket", bucket, func(c Config) Config {
			c.Replica = Replica{
				Bucket: "backups", Prefix: "data", Endpoint: "https://fly.storage.tigris.dev", Region: "auto",
				AccessKeyID: "tid_example", SecretAccessKey: sensitive.NewSecret("tsec_example"),
			}
			return c
		}},
		{"a directory, which needs no bucket's credentials", required, func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			return c
		}},
		{"a public URL ending in a slash, kept without it", over(required, map[string]string{
			"PUBLIC_URL": "https://telephone-computer-staging-v3.fly.dev/",
		}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			return c
		}},
		{"every identity provider", over(required, map[string]string{
			"APPLE_CLIENT_IDS": "computer.telephone.app,computer.telephone.web", "GOOGLE_CLIENT_IDS": "1-a.apps",
			"DEV_SIGN_IN_KEY": logtest.Sentinel,
		}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			c.Identity = Identity{
				Apple: []string{"computer.telephone.app", "computer.telephone.web"}, Google: []string{"1-a.apps"},
				DevKey: sensitive.NewSecret(logtest.Sentinel),
			}
			return c
		}},
		{"the payment bypass", over(required, map[string]string{"PAYMENT_BYPASS": "true"}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			c.PaymentBypass = true
			return c
		}},
		{"error reports, to a Sentry project", over(required, map[string]string{
			"SENTRY_DSN": "https://c3aaf876@o45.ingest.us.sentry.io/4512", "SENTRY_ENVIRONMENT": "staging-v3",
		}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			c.Reports = Reports{
				Endpoint: "https://o45.ingest.us.sentry.io/api/4512/envelope/", Key: "c3aaf876", Environment: "staging-v3",
			}
			return c
		}},
		{"error reports, to a Sentry behind a path", over(required, map[string]string{
			"SENTRY_DSN": "https://k@sentry.example/relay/7", "SENTRY_ENVIRONMENT": "production",
		}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			c.Reports = Reports{Endpoint: "https://sentry.example/relay/api/7/envelope/", Key: "k", Environment: "production"}
			return c
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			loaded, err := Load(func(name string) string { return tc.env[name] })
			if err != nil {
				t.Fatal(err)
			}
			c, lengths := withoutSecrets(loaded)
			want, wantLengths := withoutSecrets(tc.want(staging))
			if !reflect.DeepEqual(c, want) || !slices.Equal(lengths, wantLengths) {
				t.Fatalf("Load = %+v with secrets of %v bytes, want %+v with %v", c, lengths, want, wantLengths)
			}
		})
	}
}

// A configuration holds secrets, which no print or log of it shows, whatever the verb: the server logs no secret.
func TestPrintingOrLoggingAConfigurationShowsNoSecret(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	// A PEM header is text the key's parse ignores, so the keys can carry the sentinel.
	block, _ := pem.Decode([]byte(appStoreKey))
	block.Headers = map[string]string{"Comment": logtest.Sentinel}
	marked := string(pem.EncodeToMemory(block))
	keyFile, key := fcmKeyFile(t, nil)
	c, err := Load(func(name string) string {
		return over(over(bucket, stores), map[string]string{
			"DEV_SIGN_IN_KEY": logtest.Sentinel, "AWS_SECRET_ACCESS_KEY": "tsec_" + logtest.Sentinel,
			"APP_STORE_KEY":            marked,
			"PLAY_SERVICE_ACCOUNT_KEY": serviceAccountKey("service_account", "b@x.iam.gserviceaccount.com", playKey),
			"FCM_SERVICE_ACCOUNT":      keyFile,
		})[name]
	})
	if err != nil {
		t.Fatal(err)
	}
	printed := fmt.Sprintf("%v %+v %#v %s %s %s %v", c, c, c, c.Identity.DevKey, c.Replica.SecretAccessKey,
		c.Billing.AppStore.Key, c.FCM)
	if form, holds := logtest.Holds(printed); holds {
		t.Errorf("printing the configuration shows a secret, %s: %s", form, printed)
	}
	if strings.Contains(printed, "PRIVATE KEY") {
		t.Errorf("printing the configuration shows a store's key: %s", printed)
	}
	if body := strings.Split(key, "\n")[1]; strings.Contains(printed, body) {
		t.Errorf("printing the configuration shows the FCM key: %s", printed)
	}
	logging.New(log).Info("configured", "config", c, "identity", c.Identity, "replica", c.Replica,
		"key", c.Identity.DevKey, "secret", c.Replica.SecretAccessKey, "billing", c.Billing, "fcm", c.FCM)
	logtest.Clean(t, log, `"msg":"configured"`)
}

// A provider whose variable is unset is not offered, and the server boots without it.
func TestAnUnsetProviderIsNotOffered(t *testing.T) {
	t.Parallel()
	c, err := Load(with(nil))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(c.Identity, Identity{}) {
		t.Fatalf("Load offers %+v, want no provider", c.Identity)
	}
}

func TestLoadNamesEveryMissingVariableAtOnce(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		env       map[string]string
		want, not []string
	}{
		{
			"an empty environment", nil,
			[]string{
				"DATA_DIR is not set", "ADDR is not set", "REPLICA is not set", "ENVIRONMENT is not set",
				"PUBLIC_URL is not set",
			},
			[]string{"AWS_", "APPLE_CLIENT_IDS", "GOOGLE_CLIENT_IDS", "DEV_SIGN_IN_KEY", "APP_STORE_", "PLAY_", "STORE_"},
		},
		{
			"the stores' apps without their keys",
			map[string]string{"APP_STORE_BUNDLE_ID": "computer.telephone.app", "PLAY_PACKAGE_NAME": "computer.telephone.app"},
			[]string{
				"APP_STORE_KEY_ID is not set", "APP_STORE_ISSUER_ID is not set", "APP_STORE_KEY is not set",
				"PLAY_SERVICE_ACCOUNT_KEY is not set", "PLAY_PUSH_AUDIENCE is not set", "PLAY_PUSH_ACCOUNT is not set",
				"STORE_PRODUCTS is not set",
			},
			nil,
		},
		{
			"a bucket without its credentials", map[string]string{"REPLICA": "s3://backups/data"},
			[]string{
				"AWS_ENDPOINT_URL_S3 is not set", "AWS_REGION is not set", "AWS_ACCESS_KEY_ID is not set",
				"AWS_SECRET_ACCESS_KEY is not set",
			},
			[]string{"SENTRY_"},
		},
		{
			"error reports without the deployment's name",
			map[string]string{"SENTRY_DSN": "https://k@o0.ingest.sentry.io/1"}, []string{"SENTRY_ENVIRONMENT is not set"}, nil,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := Load(func(name string) string { return tc.env[name] })
			if err == nil {
				t.Fatal("Load succeeded")
			}
			for _, name := range tc.want {
				if !strings.Contains(err.Error(), name) {
					t.Errorf("error %q does not say %q", err, name)
				}
			}
			for _, name := range tc.not {
				if strings.Contains(err.Error(), name) {
					t.Errorf("error %q names %q, which is not needed", err, name)
				}
			}
		})
	}
}

// A value that does not parse is reported by its variable's name. The parse error, which quotes the value, is not: a
// variable may be a secret.
func TestLoadNamesAValueThatDoesNotParseWithoutTheValue(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ why, name, value string }{
		{"not host:port", "ADDR", logtest.Sentinel},
		{"another store", "REPLICA", "gs://" + logtest.Sentinel},
		{"a bucket without a prefix", "REPLICA", "s3://" + logtest.Sentinel + "/"},
		{"a relative directory", "REPLICA", "file://relative/" + logtest.Sentinel},
		{"plain HTTP", "AWS_ENDPOINT_URL_S3", "http://" + logtest.Sentinel},
		{"no such environment", "ENVIRONMENT", logtest.Sentinel},
		{"a URL with a path", "PUBLIC_URL", "https://" + logtest.Sentinel + ".fly.dev/path"},
		{"an empty client id", "GOOGLE_CLIENT_IDS", logtest.Sentinel + ","},
		{"a short dev key", "DEV_SIGN_IN_KEY", logtest.Sentinel[:DevKeyBytesMin-1]},
		{"a bypass neither true nor false", "PAYMENT_BYPASS", logtest.Sentinel},
		{"a DSN over plain HTTP", "SENTRY_DSN", "http://" + logtest.Sentinel + "@o0.ingest.sentry.io/1"},
		{"a DSN with a secret key", "SENTRY_DSN", "https://k:" + logtest.Sentinel + "@o0.ingest.sentry.io/1"},
		{"a DSN without a project", "SENTRY_DSN", "https://" + logtest.Sentinel + "@o0.ingest.sentry.io/"},
		{"a DSN without a key", "SENTRY_DSN", "https://o0.ingest.sentry.io/1?" + logtest.Sentinel},
		{"a bundle id with a space", "APP_STORE_BUNDLE_ID", "computer.telephone " + logtest.Sentinel},
		{"an App Store key that is not PEM", "APP_STORE_KEY", logtest.Sentinel},
		{"an RSA key for the App Store", "APP_STORE_KEY", playKey + logtest.Sentinel},
		{"a package name of one word", "PLAY_PACKAGE_NAME", logtest.Sentinel},
		{"a service account key that is not JSON", "PLAY_SERVICE_ACCOUNT_KEY", logtest.Sentinel},
		{"a service account holding an EC key", "PLAY_SERVICE_ACCOUNT_KEY",
			serviceAccountKey("service_account", logtest.Sentinel+"@x.iam.gserviceaccount.com", appStoreKey)},
		{"a user's key, not a service account's", "PLAY_SERVICE_ACCOUNT_KEY",
			serviceAccountKey("authorized_user", logtest.Sentinel+"@x.iam.gserviceaccount.com", playKey)},
		{"a push account that is no email", "PLAY_PUSH_ACCOUNT", logtest.Sentinel},
		{"products that are not JSON", "STORE_PRODUCTS", logtest.Sentinel},
		{"a store the server has not", "STORE_PRODUCTS", `{"stripe": {"` + logtest.Sentinel + `": "team"}}`},
		{"a plan no store sells", "STORE_PRODUCTS", `{"app_store": {"` + logtest.Sentinel + `": "enterprise"}}`},
		{"no such plan", "STORE_PRODUCTS", `{"app_store": {"space1.team": "` + logtest.Sentinel + `"}}`},
		{"a product id with a space", "STORE_PRODUCTS", `{"app_store": {"a ` + logtest.Sentinel + `": "team"}}`},
		{"a base plan id with a dot", "STORE_PRODUCTS",
			`{"app_store": {"a": "team"}, "google_play": {"p": {"b.` + logtest.Sentinel + `": "team"}}}`},
		{"a Play product with no base plan", "STORE_PRODUCTS",
			`{"app_store": {"a": "team"}, "google_play": {"` + logtest.Sentinel + `": {}}}`},
		{"the App Store on, selling nothing", "STORE_PRODUCTS", `{"google_play": {"p": {"team": "team"}}}`},
		{"Google Play on, selling nothing", "STORE_PRODUCTS", `{"app_store": {"a": "team"}}`},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()
			_, err := Load(func(name string) string {
				return over(over(bucket, stores), map[string]string{tc.name: tc.value})[name]
			})
			if err == nil || !strings.Contains(err.Error(), tc.name+" does not parse") {
				t.Fatalf("Load = %v, want %s named as not parsing", err, tc.name)
			}
			if form, holds := logtest.Holds(err.Error()); holds {
				t.Errorf("the error quotes the value, %s: %v", form, err)
			}
		})
	}
}

// A service account's key file loads as the FCM sender's project, address, token endpoint and key. One it could not
// sign with or send as fails the boot by its variable's name, never quoting the file, which holds the key.
func TestLoadReadsOnlyAKeyFileTheFCMSenderCanUse(t *testing.T) {
	t.Parallel()
	keyFile, key := fcmKeyFile(t, nil)
	loaded, err := Load(with(map[string]string{"FCM_SERVICE_ACCOUNT": keyFile}))
	c, lengths := withoutSecrets(loaded)
	want := FCM{
		ProjectID: "telephone-computer", ClientEmail: "doorbells@telephone-computer.iam.gserviceaccount.com",
		TokenURI: "https://oauth2.googleapis.com/token",
	}
	if err != nil || !reflect.DeepEqual(c.FCM, want) || lengths[4] != len(key) {
		t.Fatalf("Load = %+v with a key of %d bytes, %v; want %+v with %d", c.FCM, lengths[4], err, want, len(key))
	}
	ec, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(ec)
	if err != nil {
		t.Fatal(err)
	}
	notRSA := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	for _, tc := range []struct {
		why    string
		fields map[string]any
	}{
		{"another account's type", map[string]any{"type": "authorized_user", "client_id": logtest.Sentinel}},
		{"no project", map[string]any{"project_id": "", "client_id": logtest.Sentinel}},
		{"a project id Google never issues", map[string]any{"project_id": "Telephone_" + logtest.Sentinel}},
		{"no address", map[string]any{"client_email": "", "client_id": logtest.Sentinel}},
		{"tokens over plain HTTP", map[string]any{"token_uri": "http://" + logtest.Sentinel + ".test/token"}},
		{"no key", map[string]any{"private_key": logtest.Sentinel}},
		{"a key that is not RSA", map[string]any{"private_key": notRSA, "client_id": logtest.Sentinel}},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()
			keyFile, _ := fcmKeyFile(t, tc.fields)
			_, err := Load(with(map[string]string{"FCM_SERVICE_ACCOUNT": keyFile}))
			if err == nil || !strings.Contains(err.Error(), "FCM_SERVICE_ACCOUNT does not parse") {
				t.Fatalf("Load = %v, want FCM_SERVICE_ACCOUNT named as not parsing", err)
			}
			if form, holds := logtest.Holds(err.Error()); holds {
				t.Errorf("the error quotes the key file, %s: %v", form, err)
			}
		})
	}
	if _, err := Load(with(map[string]string{"FCM_SERVICE_ACCOUNT": "{" + logtest.Sentinel})); err == nil ||
		!strings.Contains(err.Error(), "FCM_SERVICE_ACCOUNT does not parse") {
		t.Errorf("Load of a key file that is not JSON = %v, want it refused", err)
	}
}

// The Go runtime and the server's libraries read Runtime's variables themselves, past Load, so a staging or
// production boot refuses each that is set, naming it without its value. Dev allows them: a shell sets TMPDIR and PWD.
func TestOnlyDevSetsARuntimeVariable(t *testing.T) {
	t.Parallel()
	for _, env := range []Environment{Staging, Production} {
		for _, name := range Runtime {
			_, err := Load(with(map[string]string{"ENVIRONMENT": string(env), name: logtest.Sentinel}))
			if err == nil || !strings.Contains(err.Error(), name+" is set, which only dev allows") {
				t.Errorf("a %s Load with %s set = %v, want it refused", env, name, err)
				continue
			}
			if form, holds := logtest.Holds(err.Error()); holds {
				t.Errorf("the error quotes the value, %s: %v", form, err)
			}
		}
	}
	every := map[string]string{"ENVIRONMENT": string(Dev), "PUBLIC_URL": "http://localhost:" + examplePort}
	for _, name := range slices.Concat(Runtime, Tuning) {
		every[name] = logtest.Sentinel
	}
	if _, err := Load(with(every)); err != nil {
		t.Errorf("a dev Load with every runtime variable set = %v, want it allowed", err)
	}
	if _, err := Load(with(map[string]string{"GOMEMLIMIT": "200MiB", "GOGC": "50"})); err != nil {
		t.Errorf("a staging Load with tuning set = %v, want it allowed", err)
	}
}

// A replica's location reads back as itself, and printing a configuration never shows the bucket's secret key.
func TestAReplicaPrintsItsLocationAlone(t *testing.T) {
	t.Parallel()
	c, err := Load(func(name string) string { return bucket[name] })
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range []Replica{c.Replica, {Dir: "/srv/replica"}} {
		back, err := ParseReplica(r.String())
		if err != nil || back.Bucket != r.Bucket || back.Prefix != r.Prefix || back.Dir != r.Dir {
			t.Errorf("ParseReplica(%q) = %v, %v; want the same location", r.String(), back, err)
		}
	}
	if printed := fmt.Sprintf("%v %+v", c, c); strings.Contains(printed, bucket["AWS_SECRET_ACCESS_KEY"]) {
		t.Errorf("printing the configuration shows the secret key: %s", printed)
	}
}

// The dev provider signs anyone in as anyone who holds its key, so production refuses to boot with one (RFC §7.7),
// and dev and staging offer it.
func TestProductionRefusesTheDevProvider(t *testing.T) {
	t.Parallel()
	_, err := Load(with(map[string]string{"ENVIRONMENT": "production", "DEV_SIGN_IN_KEY": logtest.Sentinel}))
	if err == nil || !strings.Contains(err.Error(), "DEV_SIGN_IN_KEY is set, which production refuses") {
		t.Fatalf("a production Load with a dev key = %v, want it refused", err)
	}
	if form, holds := logtest.Holds(err.Error()); holds {
		t.Errorf("the error quotes the key, %s: %v", form, err)
	}
	for _, env := range []string{"dev", "staging"} {
		c, err := Load(with(map[string]string{"ENVIRONMENT": env, "DEV_SIGN_IN_KEY": logtest.Sentinel}))
		if err != nil || c.Identity.DevKey.Len() == 0 {
			t.Errorf("a %s Load with a dev key = %+v, %v, want the dev provider offered", env, c.Identity, err)
		}
	}
	c, err := Load(with(map[string]string{"ENVIRONMENT": "production", "GOOGLE_CLIENT_IDS": "1-a.apps"}))
	if err != nil || c.Identity.DevKey.Len() > 0 {
		t.Errorf("a production Load = %+v, %v, want Google alone", c.Identity, err)
	}
}

// The payment bypass pays for every Space without a payment, so production refuses to boot with it on (RFC §7.7),
// and dev and staging turn it on; off, or unset, production boots.
func TestProductionRefusesThePaymentBypass(t *testing.T) {
	t.Parallel()
	_, err := Load(with(map[string]string{"ENVIRONMENT": "production", "PAYMENT_BYPASS": "true"}))
	if err == nil || !strings.Contains(err.Error(), "PAYMENT_BYPASS is on, which production refuses") {
		t.Errorf("a production Load with the bypass on = %v, want it refused", err)
	}
	for _, env := range []string{"dev", "staging"} {
		c, err := Load(with(map[string]string{"ENVIRONMENT": env, "PAYMENT_BYPASS": "true"}))
		if err != nil || !c.PaymentBypass {
			t.Errorf("a %s Load with the bypass on = %v, %v; want it on", env, c.PaymentBypass, err)
		}
	}
	for _, set := range []string{"false", ""} {
		c, err := Load(with(map[string]string{"ENVIRONMENT": "production", "PAYMENT_BYPASS": set}))
		if err != nil || c.PaymentBypass {
			t.Errorf("a production Load with PAYMENT_BYPASS=%q = %v, %v; want it off", set, c.PaymentBypass, err)
		}
	}
}

// The payment bypass checks no account's own id yet, so a server that offers Apple or Google, which anyone can sign in
// through, refuses to boot with it on, naming both variables; off, or beside the dev provider alone, the server boots.
func TestThePaymentBypassRefusesAProviderAnyoneCanUse(t *testing.T) {
	t.Parallel()
	for _, provider := range []string{"APPLE_CLIENT_IDS", "GOOGLE_CLIENT_IDS"} {
		_, err := Load(with(map[string]string{"PAYMENT_BYPASS": "true", provider: "client-1"}))
		if err == nil || !strings.Contains(err.Error(), "PAYMENT_BYPASS is on beside "+provider) {
			t.Errorf("a Load with the bypass on and %s = %v; want it refused", provider, err)
		}
		if c, err := Load(with(map[string]string{"PAYMENT_BYPASS": "false", provider: "client-1"})); err != nil {
			t.Errorf("a Load with the bypass off and %s = %+v, %v; want it loaded", provider, c.Identity, err)
		}
	}
	c, err := Load(with(map[string]string{"PAYMENT_BYPASS": "true", "DEV_SIGN_IN_KEY": logtest.Sentinel}))
	if err != nil || !c.PaymentBypass {
		t.Errorf("a Load with the bypass on beside the dev provider = %v, %v; want it on", c.PaymentBypass, err)
	}
}

// A web push endpoint carries its secret in its path, so only a dev server may be reached over http: staging and
// production refuse to boot with an http PUBLIC_URL, and say so without quoting it.
func TestOnlyDevIsReachedOverHTTP(t *testing.T) {
	t.Parallel()
	plain := "http://" + logtest.Sentinel + ".test:" + examplePort
	for _, env := range []Environment{Staging, Production} {
		_, err := Load(with(map[string]string{"ENVIRONMENT": string(env), "PUBLIC_URL": plain}))
		if err == nil || !strings.Contains(err.Error(), "PUBLIC_URL is http, which only dev allows") {
			t.Errorf("a %s Load with an http PUBLIC_URL = %v, want it refused", env, err)
			continue
		}
		if form, holds := logtest.Holds(err.Error()); holds {
			t.Errorf("the error quotes the URL, %s: %v", form, err)
		}
	}
	c, err := Load(with(map[string]string{"ENVIRONMENT": string(Dev), "PUBLIC_URL": plain}))
	if err != nil || c.PublicURL != plain {
		t.Errorf("a dev Load with an http PUBLIC_URL = %q, %v; want it kept", c.PublicURL, err)
	}
}

// .env.example loads, and offers no dev provider: a server copying it gets no key anyone could know. Its PUBLIC_URL
// reaches the port its ADDR listens on.
func TestTheExampleLoadsWithoutADevKey(t *testing.T) {
	t.Parallel()
	env := map[string]string{}
	for line := range strings.Lines(Example()) {
		if name, value, ok := strings.Cut(strings.TrimSpace(line), "="); ok && !strings.HasPrefix(name, "#") {
			env[name] = value
		}
	}
	if _, listed := env["DEV_SIGN_IN_KEY"]; !listed {
		t.Fatalf(".env.example does not list DEV_SIGN_IN_KEY:\n%s", Example())
	}
	c, err := Load(func(name string) string { return env[name] })
	if err != nil || c.Identity.DevKey.Len() > 0 {
		t.Fatalf("Load(.env.example) = %+v, %v; want no dev key", c.Identity, err)
	}
	if _, port, err := net.SplitHostPort(c.Addr); err != nil || !strings.HasSuffix(c.PublicURL, ":"+port) {
		t.Errorf(".env.example's PUBLIC_URL is %s and its ADDR %s; want the URL to reach the port", c.PublicURL, c.Addr)
	}
}
