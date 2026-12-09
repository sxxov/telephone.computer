// Package config reads the server's configuration from the environment, once, at boot (RFC §7.10). On Fly the variables
// are fly.toml's [env] and the app's secrets. Every variable is a row of vars, which both Load and FormatExample read,
// so .env.example (gen/.env.example, which mise run gen writes) lists exactly what Load reads. Every variable is
// required, or required when another's value needs it, or optional: Load names each one that is missing and each value
// that is refused, so a bad deploy fails at its first boot instead of at its first request. Nothing else in the
// server's code reads the environment; the Go runtime and the server's libraries read a few variables of their own,
// which Runtime lists and Load refuses outside dev.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"regexp"

	"telephone.computer/shared/sensitive"
)

// Environment is which deployment a server is: what it may be configured with depends on it.
type Environment string

// The environments. Only dev and staging may offer the dev provider or turn the payment bypass on (RFC §7.7), and only
// dev may be reached over http.
const (
	Dev        Environment = "dev"
	Staging    Environment = "staging"
	Production Environment = "production"
)

// Config is the server's configuration.
type Config struct {
	// DataDir holds control.db, tenants/ and the volume marker: the data volume's mount point.
	DataDir string
	// Addr is the address the server listens on.
	Addr string
	// Replica is where the data directory's copy lives (RFC §7.2).
	Replica Replica
	// Environment is which deployment this is.
	Environment Environment
	// PublicURL is the server's URL as devices and chat apps reach it: its scheme and host, with no path.
	PublicURL string
	// Identity is which identity providers the server offers.
	Identity Identity
	// Reports is where error reports go (server/sentry).
	Reports Reports
	// PaymentBypass pays for every Space from its creation, with no end: RFC §7.7's payment bypass, which only dev and
	// staging may turn on. It checks no account's own id, so it may be on only while the server offers neither Apple
	// nor Google.
	PaymentBypass bool
	// Billing is which stores sell Spaces to this server's users.
	Billing StoreBilling
	// FCM is the Firebase project the server rings Android devices through (server/push/fcm); zero when unset, and then
	// the server rings no device through FCM.
	FCM FCM
	// APNs is the key and app the server rings iOS devices through APNs with (server/push/apns); zero when APNS_KEY is
	// unset, and then the server rings no device through APNs.
	APNs APNs
	// OpenAIKey is the OpenAI project's API key, which every model call sends; empty only in dev. Only server/llm
	// reveals it.
	OpenAIKey sensitive.Secret
}

// Replica is where server/replica keeps the data directory's copy: a bucket, or a directory on this machine.
type Replica struct {
	// Bucket and Prefix name the copy in object storage (s3://<bucket>/<prefix>); Bucket is empty for a directory. The
	// prefix is never empty, so the copy's keys are all under it.
	Bucket, Prefix string
	// Dir is the copy's directory (file://<dir>), outside the data directory; empty for a bucket.
	Dir string
	// Endpoint, Region, AccessKeyID and SecretAccessKey reach the bucket: the secrets `fly storage create` sets. The
	// access key id names the key, an identifier.
	Endpoint, Region, AccessKeyID string
	// SecretAccessKey signs the bucket's requests. Only server/replica reveals it.
	SecretAccessKey sensitive.Secret
}

// Identity is which identity providers a server offers (RFC §7.7). A provider with no client ids, or the dev provider
// without a key, is not offered.
type Identity struct {
	// The audiences Apple's and Google's ID tokens may name: the app's client ids at each.
	Apple, Google []string
	// The key the dev provider's tokens are signed with, HS256; empty in production. Only server/identity reveals it.
	DevKey sensitive.Secret
}

// DevKeyBytesMin is the shortest key the dev provider signs with: HS256's, as long as its hash.
const DevKeyBytesMin = 32

// variable is one environment variable: its name, what it is for, the value .env.example shows, and how Load stores
// it. set fails a value that does not parse; Load reports the variable's name alone, never set's error, since a parse
// error (net's, strconv's) quotes the value. needed, unless nil, says when the variable is required, from the
// variables before it; a nil needed is always required.
type variable struct {
	name, doc, example string
	set                func(*Config, string) error
	needed             func(Config) bool
}

// isInBucket requires the bucket's credentials when the replica is in a bucket.
func isInBucket(c Config) bool { return c.Replica.Bucket != "" }

// isDeployed requires the variable outside dev.
func isDeployed(c Config) bool { return c.Environment != Dev }

// isNeverRequired requires nothing: unset, the server goes without what the variable gives, as its comment says.
func isNeverRequired(Config) bool { return false }

// examplePort is the port .env.example's ADDR listens on and its PUBLIC_URL reaches, so the two agree.
const examplePort = "8080"

// isReporting requires a deployment's name when error reports are on.
func isReporting(c Config) bool { return c.Reports.IsOn() }

// vars are every variable Load reads, in the order .env.example lists them.
var vars = slices.Concat(serverVars, apnsVars, storeVars)

// serverVars are the server's own variables; apnsVars APNs'; storeVars the stores'.
var serverVars = []variable{
	{
		name: "DATA_DIR", example: "/data",
		doc: "The data volume's mount point, which must already exist: it holds control.db, tenants/ and the volume " +
			"marker, and the server never creates it, so a machine booted without its volume fails.",
		set: func(c *Config, v string) error {
			c.DataDir = v
			return nil
		},
	},
	{
		name: "ADDR", example: ":" + examplePort,
		doc: "The address to listen on, host:port. On Fly the port is fly.toml's internal_port.",
		set: func(c *Config, v string) error {
			c.Addr = v
			_, _, err := net.SplitHostPort(v)
			return err
		},
	},
	{
		name: "REPLICA", example: "s3://telephone-computer-staging-v3-backups/data",
		doc: "Where the data directory's copy lives, which a boot on an empty volume restores: s3://<bucket>/<prefix> " +
			"on Fly, with the AWS_ variables below, or file://<absolute directory> on this Mac (mise run dev:server).",
		set: func(c *Config, v string) error {
			r, err := ParseReplica(v)
			c.Replica.Bucket, c.Replica.Prefix, c.Replica.Dir = r.Bucket, r.Prefix, r.Dir
			return err
		},
	},
	{
		name: "AWS_ENDPOINT_URL_S3", example: "https://fly.storage.tigris.dev", needed: isInBucket,
		doc: "The bucket's S3 endpoint, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.Endpoint = v
			u, err := url.Parse(v)
			if err == nil && (u.Scheme != "https" || u.Host == "") {
				err = errors.New("not an https URL")
			}
			return err
		},
	},
	{
		name: "AWS_REGION", example: "auto", needed: isInBucket,
		doc: "The bucket's region, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.Region = v
			return nil
		},
	},
	{
		name: "AWS_ACCESS_KEY_ID", example: "tid_example", needed: isInBucket,
		doc: "The bucket's access key id, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.AccessKeyID = v
			return nil
		},
	},
	{
		name: "AWS_SECRET_ACCESS_KEY", example: "tsec_example", needed: isInBucket,
		doc: "The bucket's secret key, when REPLICA is s3://. On Fly, a secret `fly storage create` sets.",
		set: func(c *Config, v string) error {
			c.Replica.SecretAccessKey = sensitive.NewSecret(v)
			return nil
		},
	},
	{
		name: "ENVIRONMENT", example: string(Dev),
		doc: "Which deployment this is: dev, staging or production. Only dev and staging may offer the dev provider, " +
			"and only dev may be reached over http.",
		set: func(c *Config, v string) error {
			c.Environment = Environment(v)
			if !slices.Contains([]Environment{Dev, Staging, Production}, c.Environment) {
				return errors.New("no such environment")
			}
			return nil
		},
	},
	{
		name: "PUBLIC_URL", example: "http://localhost:" + examplePort,
		doc: "The server's URL as devices and chat apps reach it, with no path: web push endpoints start with it and " +
			"carry their secret in their path, so it is https, and only a dev server's may be http.",
		set: func(c *Config, v string) error {
			u, err := url.Parse(v)
			if err != nil || u.Scheme != "http" && u.Scheme != "https" || u.Host == "" || u.User != nil ||
				strings.Trim(u.Path, "/") != "" || u.RawQuery != "" || u.Fragment != "" {
				return errors.New("not a server's URL")
			}
			// Kept as its scheme and host alone, so whoever builds on it appends a route and nothing else.
			c.PublicURL = (&url.URL{Scheme: u.Scheme, Host: u.Host}).String()
			return nil
		},
	},
	{
		name: "APPLE_CLIENT_IDS", example: "computer.telephone.example", needed: isNeverRequired,
		doc: "The audiences Sign in with Apple's ID tokens may name, comma-separated: the app's bundle id and its " +
			"services id. Unset, the server does not offer Apple.",
		set: func(c *Config, v string) error {
			c.Identity.Apple = strings.Split(v, ",")
			return checkNoEmptyItem(c.Identity.Apple)
		},
	},
	{
		name: "GOOGLE_CLIENT_IDS", example: "000000000000-example.apps.googleusercontent.com", needed: isNeverRequired,
		doc: "The audiences Google's ID tokens may name, comma-separated: the app's OAuth client ids. Unset, the " +
			"server does not offer Google.",
		set: func(c *Config, v string) error {
			c.Identity.Google = strings.Split(v, ",")
			return checkNoEmptyItem(c.Identity.Google)
		},
	},
	{
		// The example is empty, so it loads as unset: a key shown here would be a known one, and a server copying it
		// would let anyone sign in as anyone.
		name: "DEV_SIGN_IN_KEY", example: "", needed: isNeverRequired,
		doc: fmt.Sprintf("The key the dev provider's ID tokens are signed with, HS256, at least %d bytes: for the dev "+
			"client, e2e tests and gate G1. A production server refuses to boot with it. Unset, the server does not "+
			"offer the dev provider.", DevKeyBytesMin),
		set: func(c *Config, v string) error {
			c.Identity.DevKey = sensitive.NewSecret(v)
			if len(v) < DevKeyBytesMin {
				return errors.New("too short")
			}
			return nil
		},
	},
	{
		// The example is off, since the example offers Apple and Google, beside which the bypass refuses to be on.
		name: "PAYMENT_BYPASS", example: "false", needed: isNeverRequired,
		doc: "The payment bypass (RFC §7.7), true or false: true pays for every Space from its creation, with no end, " +
			"until billing lands. A production server, or one offering Apple or Google, refuses to boot with it on. " +
			"Unset, no Space is paid for.",
		set: func(c *Config, v string) (err error) {
			c.PaymentBypass, err = strconv.ParseBool(v)
			return err
		},
	},
	{
		// The example is empty, so it loads as unset: a key shown here would be a known one, and dev may go without.
		name: "OPENAI_API_KEY", example: "", needed: isDeployed,
		doc: "The OpenAI project's API key, which every model call (server/llm) sends. Required outside dev; unset " +
			"in dev, OpenAI refuses every model call, so no window becomes memories.",
		set: func(c *Config, v string) error {
			c.OpenAIKey = sensitive.NewSecret(v)
			return nil
		},
	},
	{
		// The example is empty, so it loads as unset: a key shown here would be a known one.
		name: "FCM_SERVICE_ACCOUNT", example: "", needed: isNeverRequired,
		doc: "Optional: the key file, as JSON, of the Firebase project's service account that the server rings " +
			"Android devices through (FCM's HTTP v1 API, with the firebase.messaging scope). Unset, the server rings " +
			"no device through FCM, and refuses to prove an FCM token.",
		set: func(c *Config, v string) (err error) {
			c.FCM, err = parseFCM(v)
			return err
		},
	},
	{
		name: "SENTRY_DSN", example: "https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/0", needed: isNeverRequired,
		doc: "Optional: the Sentry project's DSN that error reports go to (server/sentry); unset, reports are off. It " +
			"only submits events, so it is no secret.",
		set: func(c *Config, v string) error {
			r, err := ParseReportsDSN(v)
			c.Reports.Endpoint, c.Reports.Key = r.Endpoint, r.Key
			return err
		},
	},
	{
		name: "SENTRY_ENVIRONMENT", example: "staging-v3", needed: isReporting,
		doc: "This deployment's name in Sentry, when SENTRY_DSN is set: letters, digits, dots, dashes and underscores.",
		set: func(c *Config, v string) error {
			c.Reports.Environment = v
			if !environmentName.MatchString(v) {
				return errors.New("not a name")
			}
			return nil
		},
	},
}

// ParseReplica parses a REPLICA value, the replica's location: s3://<bucket>/<prefix>, whose prefix may not be empty,
// or file://<absolute directory>. The bucket's credentials are other variables.
func ParseReplica(v string) (Replica, error) {
	u, err := url.Parse(v)
	if err != nil {
		return Replica{}, err
	}
	switch prefix := strings.Trim(u.Path, "/"); {
	case u.Scheme == "s3" && u.Host != "" && prefix != "" && u.RawQuery == "":
		return Replica{Bucket: u.Host, Prefix: prefix}, nil
	case u.Scheme == "file" && u.Host == "" && filepath.IsAbs(u.Path) && u.RawQuery == "":
		return Replica{Dir: filepath.Clean(u.Path)}, nil
	}
	return Replica{}, errors.New("neither s3://<bucket>/<prefix> nor file://<absolute directory>")
}

// String is r's location as REPLICA gives it, which ParseReplica reads back. It holds no credential, so printing a
// Replica prints neither its access key id nor its secret key, which no print shows anyway (sensitive.Secret).
func (r Replica) String() string {
	if r.Bucket == "" {
		return (&url.URL{Scheme: "file", Path: r.Dir}).String()
	}
	return (&url.URL{Scheme: "s3", Host: r.Bucket, Path: "/" + r.Prefix}).String()
}

func checkNoEmptyItem(items []string) error {
	if slices.Contains(items, "") {
		return errors.New("an empty item")
	}
	return nil
}

// Load reads every variable through getenv, which is os.Getenv outside tests. It returns an error naming each
// variable that is unset though required or does not parse, each the environment refuses, and, outside dev, each of
// Runtime that is set; never a value, since some are secrets.
func Load(getenv func(string) string) (Config, error) {
	var c Config
	var problems []error
	for _, v := range vars {
		value := getenv(v.name)
		if value == "" {
			if v.needed == nil || v.needed(c) {
				problems = append(problems, fmt.Errorf("%s is not set", v.name))
			}
			continue
		}
		if err := v.set(&c, value); err != nil {
			problems = append(problems, fmt.Errorf("%s does not parse", v.name))
		}
	}
	for _, name := range Runtime {
		if c.Environment != Dev && getenv(name) != "" {
			problems = append(problems, fmt.Errorf("%s is set, which only dev allows: the Go runtime or a library "+
				"the server uses reads it itself", name))
		}
	}
	if c.Environment == Production && c.Identity.DevKey.CountBytes() > 0 {
		problems = append(problems, errors.New("DEV_SIGN_IN_KEY is set, which production refuses: it lets anyone "+
			"holding the key sign in as anyone"))
	}
	if c.Environment == Production && c.PaymentBypass {
		problems = append(problems, errors.New("PAYMENT_BYPASS is on, which production refuses: it pays for every "+
			"Space without a payment"))
	}
	for _, provider := range []struct {
		name      string
		audiences []string
	}{{"APPLE_CLIENT_IDS", c.Identity.Apple}, {"GOOGLE_CLIENT_IDS", c.Identity.Google}} {
		if c.PaymentBypass && len(provider.audiences) > 0 {
			problems = append(problems, fmt.Errorf("PAYMENT_BYPASS is on beside %s, which the server refuses: the "+
				"bypass checks no account's own id, so it would pay for the Spaces of anyone who signs in",
				provider.name))
		}
	}
	if c.Environment != Dev && strings.HasPrefix(c.PublicURL, "http://") {
		problems = append(problems, errors.New("PUBLIC_URL is http, which only dev allows: a web push endpoint "+
			"carries its secret in its path"))
	}
	if len(problems) > 0 {
		return Config{}, fmt.Errorf("configuration: %w", errors.Join(problems...))
	}
	return c, nil
}

// FormatExample returns .env.example: each variable with what it is for and an example value.
func FormatExample() string {
	var b strings.Builder
	b.WriteString("# The server's environment, generated from server/config by mise run gen.\n")
	b.WriteString("# Every variable is required, unless its comment says when or that it is optional.\n")
	for _, v := range vars {
		fmt.Fprintf(&b, "\n# %s\n%s=%s\n", v.doc, v.name, v.example)
	}
	return b.String()
}

// ListNames returns the variables Load reads, in .env.example's order.
func ListNames() []string {
	names := make([]string, 0, len(vars))
	for _, v := range vars {
		names = append(names, v.name)
	}
	return names
}

// environmentName is a Sentry environment's name as the server takes it: letters, digits, dots, dashes and
// underscores.
var environmentName = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
