package config

import (
	"encoding/pem"
	"fmt"
	"maps"
	"net"
	"reflect"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// openAIKey is the tests' OpenAI API key.
const openAIKey = "sk-proj-example"

// required is every variable a staging server needs, its replica in a directory, which needs no bucket's credentials.
var required = map[string]string{
	"DATA_DIR": "/data", "ADDR": ":8080", "REPLICA": "file:///srv/replica/", "ENVIRONMENT": "staging",
	"PUBLIC_URL": "https://telephone-computer-staging-v3.fly.dev", "OPENAI_API_KEY": openAIKey,
}

// bucket is a full environment whose replica is in a bucket.
var bucket = map[string]string{
	"DATA_DIR": "/data", "ADDR": ":8080", "ENVIRONMENT": "staging",
	"PUBLIC_URL":          "https://telephone-computer-staging-v3.fly.dev",
	"REPLICA":             "s3://backups/data/",
	"AWS_ENDPOINT_URL_S3": "https://fly.storage.tigris.dev", "AWS_REGION": "auto",
	"AWS_ACCESS_KEY_ID": "tid_example", "AWS_SECRET_ACCESS_KEY": "tsec_example", "OPENAI_API_KEY": openAIKey,
}

// mergeOver returns env with more set over it.
func mergeOver(env, more map[string]string) map[string]string {
	env = maps.Clone(env)
	maps.Copy(env, more)
	return env
}

// makeGetenv returns required with more set over it, as Load reads it.
func makeGetenv(more map[string]string) func(string) string {
	env := mergeOver(required, more)
	return func(name string) string { return env[name] }
}

// stripSecrets returns c with its secrets taken out, which no comparison can test, and their lengths: all that code
// here, which may not reveal them, can know of them.
func stripSecrets(c Config) (Config, []int) {
	lengths := []int{
		c.Identity.DevKey.CountBytes(), c.Replica.SecretAccessKey.CountBytes(), c.Billing.AppStore.Key.CountBytes(), c.Billing.Play.Account.Key.CountBytes(),
		c.FCM.Account.Key.CountBytes(), c.APNs.Key.CountBytes(), c.OpenAIKey.CountBytes(),
	}
	c.Identity.DevKey, c.Replica.SecretAccessKey = sensitive.Secret{}, sensitive.Secret{}
	c.Billing.AppStore.Key, c.Billing.Play.Account.Key, c.FCM.Account.Key = sensitive.Secret{}, sensitive.Secret{},
		sensitive.Secret{}
	c.APNs.Key, c.OpenAIKey = sensitive.Secret{}, sensitive.Secret{}
	return c, lengths
}

func TestLoadReadsEveryVariable(t *testing.T) {
	t.Parallel()
	staging := Config{
		DataDir: "/data", Addr: ":8080", Environment: Staging, PublicURL: "https://telephone-computer-staging-v3.fly.dev",
		OpenAIKey: sensitive.NewSecret(openAIKey),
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
		{"a public URL ending in a slash, kept without it", mergeOver(required, map[string]string{
			"PUBLIC_URL": "https://telephone-computer-staging-v3.fly.dev/",
		}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			return c
		}},
		{"every identity provider", mergeOver(required, map[string]string{
			"APPLE_CLIENT_IDS": "computer.telephone.app,computer.telephone.web", "GOOGLE_CLIENT_IDS": "1-a.apps",
			"DEV_SIGN_IN_KEY": sink.Sentinel,
		}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			c.Identity = Identity{
				Apple: []string{"computer.telephone.app", "computer.telephone.web"}, Google: []string{"1-a.apps"},
				DevKey: sensitive.NewSecret(sink.Sentinel),
			}
			return c
		}},
		{"the payment bypass", mergeOver(required, map[string]string{"PAYMENT_BYPASS": "true"}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			c.PaymentBypass = true
			return c
		}},
		{"error reports, to a Sentry project", mergeOver(required, map[string]string{
			"SENTRY_DSN": "https://c3aaf876@o45.ingest.us.sentry.io/4512", "SENTRY_ENVIRONMENT": "staging-v3",
		}), func(c Config) Config {
			c.Replica = Replica{Dir: "/srv/replica"}
			c.Reports = Reports{
				Endpoint: "https://o45.ingest.us.sentry.io/api/4512/envelope/", Key: "c3aaf876", Environment: "staging-v3",
			}
			return c
		}},
		{"error reports, to a Sentry behind a path", mergeOver(required, map[string]string{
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
			c, lengths := stripSecrets(loaded)
			want, wantLengths := stripSecrets(tc.want(staging))
			if !reflect.DeepEqual(c, want) || !slices.Equal(lengths, wantLengths) {
				t.Fatalf("Load = %+v with secrets of %v bytes, want %+v with %v", c, lengths, want, wantLengths)
			}
		})
	}
}

// A configuration holds secrets, which no print or log of it shows, whatever the verb: the server logs no secret.
func TestPrintingOrLoggingAConfigurationShowsNoSecret(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	// A PEM header is text the key's parse ignores, so the keys can carry the sentinel.
	block, _ := pem.Decode([]byte(appStoreKey))
	block.Headers = map[string]string{"Comment": sink.Sentinel}
	marked := string(pem.EncodeToMemory(block))
	c, err := Load(func(name string) string {
		return mergeOver(mergeOver(mergeOver(bucket, stores), apns), map[string]string{
			"DEV_SIGN_IN_KEY": sink.Sentinel, "AWS_SECRET_ACCESS_KEY": "tsec_" + sink.Sentinel,
			"OPENAI_API_KEY": "sk-" + sink.Sentinel,
			"APP_STORE_KEY":  marked, "APNS_KEY": marked,
			"PLAY_SERVICE_ACCOUNT_KEY": encodeServiceAccountKey(map[string]string{"client_email": "b@x.iam.gserviceaccount.com"}),
			"FCM_SERVICE_ACCOUNT":      encodeServiceAccountKey(nil),
		})[name]
	})
	if err != nil {
		t.Fatal(err)
	}
	printed := fmt.Sprintf("%v %+v %#v %s %s %s %v %v %s %s", c, c, c, c.Identity.DevKey, c.Replica.SecretAccessKey,
		c.Billing.AppStore.Key, c.FCM, c.APNs, c.APNs.Key, c.OpenAIKey)
	if form, holds := sink.FindSentinel(printed); holds {
		t.Errorf("printing the configuration shows a secret, %s: %s", form, printed)
	}
	if body := strings.Split(playKey, "\n")[1]; strings.Contains(printed, "PRIVATE KEY") || strings.Contains(printed, body) {
		t.Errorf("printing the configuration shows a key: %s", printed)
	}
	logging.New(log).Info("configured", "config", c, "identity", c.Identity, "replica", c.Replica,
		"key", c.Identity.DevKey, "secret", c.Replica.SecretAccessKey, "billing", c.Billing, "fcm", c.FCM,
		"apns", c.APNs, "openai", c.OpenAIKey)
	sink.Clean(t, log, `"msg":"configured"`)
}

// A server outside dev refuses to boot without the OpenAI API key, which every model call needs; dev boots without
// it.
func TestOnlyDevBootsWithoutAnOpenAIKey(t *testing.T) {
	t.Parallel()
	for _, env := range []Environment{Staging, Production} {
		_, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": string(env), "OPENAI_API_KEY": ""}))
		if err == nil || !strings.Contains(err.Error(), "OPENAI_API_KEY is not set") {
			t.Errorf("a %s Load without OPENAI_API_KEY = %v, want it refused by name", env, err)
		}
	}
	c, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": string(Dev), "OPENAI_API_KEY": ""}))
	if err != nil || c.OpenAIKey.CountBytes() > 0 {
		t.Errorf("a dev Load without OPENAI_API_KEY = %d key bytes, %v; want it loaded without a key",
			c.OpenAIKey.CountBytes(), err)
	}
}

// A provider whose variable is unset is not offered, and the server boots without it.
func TestAnUnsetProviderIsNotOffered(t *testing.T) {
	t.Parallel()
	c, err := Load(makeGetenv(nil))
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
			[]string{
				"AWS_", "APPLE_CLIENT_IDS", "GOOGLE_CLIENT_IDS", "DEV_SIGN_IN_KEY", "APP_STORE_", "PLAY_", "STORE_",
				"APNS_",
			},
		},
		{
			"an APNs key alone", map[string]string{"APNS_KEY": appStoreKey},
			[]string{
				"APNS_KEY_ID is not set", "APNS_TEAM_ID is not set", "APNS_TOPIC is not set",
			},
			[]string{"APNS_KEY is not set", "APNS_KEY does not parse"},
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
		{"not host:port", "ADDR", sink.Sentinel},
		{"another store", "REPLICA", "gs://" + sink.Sentinel},
		{"a bucket without a prefix", "REPLICA", "s3://" + sink.Sentinel + "/"},
		{"a relative directory", "REPLICA", "file://relative/" + sink.Sentinel},
		{"plain HTTP", "AWS_ENDPOINT_URL_S3", "http://" + sink.Sentinel},
		{"no such environment", "ENVIRONMENT", sink.Sentinel},
		{"a URL with a path", "PUBLIC_URL", "https://" + sink.Sentinel + ".fly.dev/path"},
		{"an empty client id", "GOOGLE_CLIENT_IDS", sink.Sentinel + ","},
		{"a short dev key", "DEV_SIGN_IN_KEY", sink.Sentinel[:DevKeyBytesMin-1]},
		{"a bypass neither true nor false", "PAYMENT_BYPASS", sink.Sentinel},
		{"a DSN over plain HTTP", "SENTRY_DSN", "http://" + sink.Sentinel + "@o0.ingest.sentry.io/1"},
		{"a DSN with a secret key", "SENTRY_DSN", "https://k:" + sink.Sentinel + "@o0.ingest.sentry.io/1"},
		{"a DSN without a project", "SENTRY_DSN", "https://" + sink.Sentinel + "@o0.ingest.sentry.io/"},
		{"a DSN without a key", "SENTRY_DSN", "https://o0.ingest.sentry.io/1?" + sink.Sentinel},
		{"a bundle id with a space", "APP_STORE_BUNDLE_ID", "computer.telephone " + sink.Sentinel},
		{"an App Store key that is not PEM", "APP_STORE_KEY", sink.Sentinel},
		{"an RSA key for the App Store", "APP_STORE_KEY", playKey + sink.Sentinel},
		{"an APNs key that is not PEM", "APNS_KEY", sink.Sentinel},
		{"an RSA key for APNs", "APNS_KEY", playKey + sink.Sentinel},
		{"an APNs key id in lower case", "APNS_KEY_ID", strings.ToLower(sink.Sentinel)},
		{"a team id of 11 characters", "APNS_TEAM_ID", "ABCDE12345X" + sink.Sentinel},
		{"a topic of one word", "APNS_TOPIC", sink.Sentinel},
		{"a package name of one word", "PLAY_PACKAGE_NAME", sink.Sentinel},
		{"a service account key that is not JSON", "PLAY_SERVICE_ACCOUNT_KEY", sink.Sentinel},
		{"a service account holding an EC key", "PLAY_SERVICE_ACCOUNT_KEY",
			encodeServiceAccountKey(map[string]string{
				"client_email": sink.Sentinel + "@x.iam.gserviceaccount.com", "private_key": appStoreKey,
			})},
		{"a user's key, not a service account's", "PLAY_SERVICE_ACCOUNT_KEY",
			encodeServiceAccountKey(map[string]string{
				"type": "authorized_user", "client_email": sink.Sentinel + "@x.iam.gserviceaccount.com",
			})},
		{"a push account that is no email", "PLAY_PUSH_ACCOUNT", sink.Sentinel},
		{"products that are not JSON", "STORE_PRODUCTS", sink.Sentinel},
		{"a store the server has not", "STORE_PRODUCTS", `{"stripe": {"` + sink.Sentinel + `": "team"}}`},
		{"a plan no store sells", "STORE_PRODUCTS", `{"app_store": {"` + sink.Sentinel + `": "enterprise"}}`},
		{"no such plan", "STORE_PRODUCTS", `{"app_store": {"space1.team": "` + sink.Sentinel + `"}}`},
		{"a product id with a space", "STORE_PRODUCTS", `{"app_store": {"a ` + sink.Sentinel + `": "team"}}`},
		{"a base plan id with a dot", "STORE_PRODUCTS",
			`{"app_store": {"a": "team"}, "google_play": {"p": {"b.` + sink.Sentinel + `": "team"}}}`},
		{"a Play product with no base plan", "STORE_PRODUCTS",
			`{"app_store": {"a": "team"}, "google_play": {"` + sink.Sentinel + `": {}}}`},
		{"the App Store on, selling nothing", "STORE_PRODUCTS", `{"google_play": {"p": {"team": "team"}}}`},
		{"Google Play on, selling nothing", "STORE_PRODUCTS", `{"app_store": {"a": "team"}}`},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()
			_, err := Load(func(name string) string {
				return mergeOver(mergeOver(bucket, stores), map[string]string{tc.name: tc.value})[name]
			})
			if err == nil || !strings.Contains(err.Error(), tc.name+" does not parse") {
				t.Fatalf("Load = %v, want %s named as not parsing", err, tc.name)
			}
			if form, holds := sink.FindSentinel(err.Error()); holds {
				t.Errorf("the error quotes the value, %s: %v", form, err)
			}
		})
	}
}

// A service account's key file loads as the FCM sender's project, address and key. One it could not
// sign with or send as fails the boot by its variable's name, never quoting the file, which holds the key.
func TestLoadReadsOnlyAKeyFileTheFCMSenderCanUse(t *testing.T) {
	t.Parallel()
	loaded, err := Load(makeGetenv(map[string]string{"FCM_SERVICE_ACCOUNT": encodeServiceAccountKey(nil)}))
	c, lengths := stripSecrets(loaded)
	want := FCM{
		ProjectID: "telephone-test", Account: ServiceAccount{Email: "billing@telephone-test.iam.gserviceaccount.com"},
	}
	if err != nil || !reflect.DeepEqual(c.FCM, want) || lengths[4] != len(playKey) {
		t.Fatalf("Load = %+v with a key of %d bytes, %v; want %+v with %d", c.FCM, lengths[4], err, want, len(playKey))
	}
	for _, tc := range []struct {
		why    string
		fields map[string]string
	}{
		{"another account's type", map[string]string{"type": "authorized_user", "client_id": sink.Sentinel}},
		{"no project", map[string]string{"project_id": "", "client_id": sink.Sentinel}},
		{"a project id Google never issues", map[string]string{"project_id": "Telephone_" + sink.Sentinel}},
		{"no address", map[string]string{"client_email": "", "client_id": sink.Sentinel}},
		{"no key", map[string]string{"private_key": sink.Sentinel}},
		{"a key that is not RSA", map[string]string{"private_key": appStoreKey, "client_id": sink.Sentinel}},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()
			_, err := Load(makeGetenv(map[string]string{"FCM_SERVICE_ACCOUNT": encodeServiceAccountKey(tc.fields)}))
			if err == nil || !strings.Contains(err.Error(), "FCM_SERVICE_ACCOUNT does not parse") {
				t.Fatalf("Load = %v, want FCM_SERVICE_ACCOUNT named as not parsing", err)
			}
			if form, holds := sink.FindSentinel(err.Error()); holds {
				t.Errorf("the error quotes the key file, %s: %v", form, err)
			}
		})
	}
	if _, err := Load(makeGetenv(map[string]string{"FCM_SERVICE_ACCOUNT": "{" + sink.Sentinel})); err == nil ||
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
			_, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": string(env), name: sink.Sentinel}))
			if err == nil || !strings.Contains(err.Error(), name+" is set, which only dev allows") {
				t.Errorf("a %s Load with %s set = %v, want it refused", env, name, err)
				continue
			}
			if form, holds := sink.FindSentinel(err.Error()); holds {
				t.Errorf("the error quotes the value, %s: %v", form, err)
			}
		}
	}
	every := map[string]string{"ENVIRONMENT": string(Dev), "PUBLIC_URL": "http://localhost:" + examplePort}
	for _, name := range slices.Concat(Runtime, RuntimeTuning) {
		every[name] = sink.Sentinel
	}
	if _, err := Load(makeGetenv(every)); err != nil {
		t.Errorf("a dev Load with every runtime variable set = %v, want it allowed", err)
	}
	if _, err := Load(makeGetenv(map[string]string{"GOMEMLIMIT": "200MiB", "GOGC": "50"})); err != nil {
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
	_, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": "production", "DEV_SIGN_IN_KEY": sink.Sentinel}))
	if err == nil || !strings.Contains(err.Error(), "DEV_SIGN_IN_KEY is set, which production refuses") {
		t.Fatalf("a production Load with a dev key = %v, want it refused", err)
	}
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the error quotes the key, %s: %v", form, err)
	}
	for _, env := range []string{"dev", "staging"} {
		c, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": env, "DEV_SIGN_IN_KEY": sink.Sentinel}))
		if err != nil || c.Identity.DevKey.CountBytes() == 0 {
			t.Errorf("a %s Load with a dev key = %+v, %v, want the dev provider offered", env, c.Identity, err)
		}
	}
	c, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": "production", "GOOGLE_CLIENT_IDS": "1-a.apps"}))
	if err != nil || c.Identity.DevKey.CountBytes() > 0 {
		t.Errorf("a production Load = %+v, %v, want Google alone", c.Identity, err)
	}
}

// The payment bypass pays for every Space without a payment, so production refuses to boot with it on (RFC §7.7),
// and dev and staging turn it on; off, or unset, production boots.
func TestProductionRefusesThePaymentBypass(t *testing.T) {
	t.Parallel()
	_, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": "production", "PAYMENT_BYPASS": "true"}))
	if err == nil || !strings.Contains(err.Error(), "PAYMENT_BYPASS is on, which production refuses") {
		t.Errorf("a production Load with the bypass on = %v, want it refused", err)
	}
	for _, env := range []string{"dev", "staging"} {
		c, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": env, "PAYMENT_BYPASS": "true"}))
		if err != nil || !c.PaymentBypass {
			t.Errorf("a %s Load with the bypass on = %v, %v; want it on", env, c.PaymentBypass, err)
		}
	}
	for _, set := range []string{"false", ""} {
		c, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": "production", "PAYMENT_BYPASS": set}))
		if err != nil || c.PaymentBypass {
			t.Errorf("a production Load with PAYMENT_BYPASS=%q = %v, %v; want it off", set, c.PaymentBypass, err)
		}
	}
}

// The payment bypass checks no account's own id, so a server that offers Apple or Google, which anyone can sign in
// through, refuses to boot with it on, naming both variables; off, or beside the dev provider alone, the server boots.
func TestThePaymentBypassRefusesAProviderAnyoneCanUse(t *testing.T) {
	t.Parallel()
	for _, provider := range []string{"APPLE_CLIENT_IDS", "GOOGLE_CLIENT_IDS"} {
		_, err := Load(makeGetenv(map[string]string{"PAYMENT_BYPASS": "true", provider: "client-1"}))
		if err == nil || !strings.Contains(err.Error(), "PAYMENT_BYPASS is on beside "+provider) {
			t.Errorf("a Load with the bypass on and %s = %v; want it refused", provider, err)
		}
		if c, err := Load(makeGetenv(map[string]string{"PAYMENT_BYPASS": "false", provider: "client-1"})); err != nil {
			t.Errorf("a Load with the bypass off and %s = %+v, %v; want it loaded", provider, c.Identity, err)
		}
	}
	c, err := Load(makeGetenv(map[string]string{"PAYMENT_BYPASS": "true", "DEV_SIGN_IN_KEY": sink.Sentinel}))
	if err != nil || !c.PaymentBypass {
		t.Errorf("a Load with the bypass on beside the dev provider = %v, %v; want it on", c.PaymentBypass, err)
	}
}

// A web push endpoint carries its secret in its path, so only a dev server may be reached over http: staging and
// production refuse to boot with an http PUBLIC_URL, and say so without quoting it.
func TestOnlyDevIsReachedOverHTTP(t *testing.T) {
	t.Parallel()
	plain := "http://" + sink.Sentinel + ".test:" + examplePort
	for _, env := range []Environment{Staging, Production} {
		_, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": string(env), "PUBLIC_URL": plain}))
		if err == nil || !strings.Contains(err.Error(), "PUBLIC_URL is http, which only dev allows") {
			t.Errorf("a %s Load with an http PUBLIC_URL = %v, want it refused", env, err)
			continue
		}
		if form, holds := sink.FindSentinel(err.Error()); holds {
			t.Errorf("the error quotes the URL, %s: %v", form, err)
		}
	}
	c, err := Load(makeGetenv(map[string]string{"ENVIRONMENT": string(Dev), "PUBLIC_URL": plain}))
	if err != nil || c.PublicURL != plain {
		t.Errorf("a dev Load with an http PUBLIC_URL = %q, %v; want it kept", c.PublicURL, err)
	}
}

// .env.example loads, and offers no dev provider: a server copying it gets no key anyone could know. Its PUBLIC_URL
// reaches the port its ADDR listens on.
func TestTheExampleLoadsWithoutADevKey(t *testing.T) {
	t.Parallel()
	env := map[string]string{}
	for line := range strings.Lines(FormatExample()) {
		if name, value, ok := strings.Cut(strings.TrimSpace(line), "="); ok && !strings.HasPrefix(name, "#") {
			env[name] = value
		}
	}
	if _, listed := env["DEV_SIGN_IN_KEY"]; !listed {
		t.Fatalf(".env.example does not list DEV_SIGN_IN_KEY:\n%s", FormatExample())
	}
	c, err := Load(func(name string) string { return env[name] })
	if err != nil || c.Identity.DevKey.CountBytes() > 0 {
		t.Fatalf("Load(.env.example) = %+v, %v; want no dev key", c.Identity, err)
	}
	if _, port, err := net.SplitHostPort(c.Addr); err != nil || !strings.HasSuffix(c.PublicURL, ":"+port) {
		t.Errorf(".env.example's PUBLIC_URL is %s and its ADDR %s; want the URL to reach the port", c.PublicURL, c.Addr)
	}
}
