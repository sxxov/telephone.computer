package config

import (
	"crypto/rsa"
	"encoding/json"
	"errors"
	"net/url"
	"path"
	"regexp"
	"strings"

	"telephone.computer/shared/sensitive"
)

// The outside services the server reports to and rings devices through, as their variables configure them.

// ServiceAccount is a Google service account the server calls Google's APIs as: Play's Developer API (Billing's
// Play) and FCM's. Its tokens come from Google's token endpoint, for assertions its key signs (server/google).
type ServiceAccount struct {
	// Email is the account's address, which its tokens are issued to: an identifier.
	Email string
	// Key is its private key, a PKCS #8 PEM of an RSA key. Only server/google reveals it.
	Key sensitive.Secret
}

// keyFile is what Load reads of a service account's JSON key file, as the Google Cloud console gives one out.
type keyFile struct {
	Type        string `json:"type"`
	ProjectID   string `json:"project_id"`
	ClientEmail string `json:"client_email"`
	PrivateKey  string `json:"private_key"`
}

// parseServiceAccount reads a service account's key file, and the project it names. It refuses a file that is not a
// service account's, names no address, or holds no RSA key that PrivateKey parses: the one check of a Google key, so
// that every key a ServiceAccount holds signs.
func parseServiceAccount(v string) (ServiceAccount, string, error) {
	var file keyFile
	if err := json.Unmarshal([]byte(v), &file); err != nil {
		return ServiceAccount{}, "", err
	}
	key, err := PrivateKey(file.PrivateKey)
	if _, ok := key.(*rsa.PrivateKey); err == nil && (!ok || file.Type != "service_account" ||
		!strings.Contains(file.ClientEmail, "@")) {
		err = errors.New("not a service account's RSA key")
	}
	if err != nil {
		return ServiceAccount{}, "", err
	}
	return ServiceAccount{Email: file.ClientEmail, Key: sensitive.NewSecret(file.PrivateKey)}, file.ProjectID, nil
}

// FCM is the Firebase project the server sends doorbells to, and the service account it sends them as.
type FCM struct {
	// ProjectID is the Firebase project.
	ProjectID string
	// Account is the service account, which FCM's HTTP v1 API takes tokens of.
	Account ServiceAccount
}

// On reports whether the server rings devices through FCM: whether FCM_SERVICE_ACCOUNT is set.
func (f FCM) On() bool { return f.ProjectID != "" }

// fcmProject is a Google Cloud project id: 6 to 30 lower-case letters, digits and hyphens, starting with a letter and
// not ending with a hyphen.
var fcmProject = regexp.MustCompile(`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)

// parseFCM reads FCM's service account from its key file, which must also name a project.
func parseFCM(v string) (FCM, error) {
	account, project, err := parseServiceAccount(v)
	if err == nil && !fcmProject.MatchString(project) {
		err = errors.New("not a Google Cloud project's id")
	}
	if err != nil {
		return FCM{}, err
	}
	return FCM{ProjectID: project, Account: account}, nil
}

// Reports is the Sentry project that error reports go to, from SENTRY_DSN: its envelope endpoint and the public key
// that lets a client submit events and nothing else; and the name of this deployment there. All are empty when
// reports are off.
type Reports struct {
	Endpoint, Key, Environment string
}

// On reports whether error reports are on: whether SENTRY_DSN is set.
func (r Reports) On() bool { return r.Endpoint != "" }

// environmentName is a Sentry environment's name as the server takes it: letters, digits, dots, dashes and
// underscores.
var environmentName = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

// ParseDSN parses a Sentry DSN, https://<public key>@<host>[/<path>]/<project id>, into the project's envelope
// endpoint, https://<host>[/<path>]/api/<project id>/envelope/, and its public key. A DSN with a secret key, which
// Sentry has not issued for years, is refused, as is one that is not https.
func ParseDSN(dsn string) (Reports, error) {
	u, err := url.Parse(dsn)
	if err != nil {
		return Reports{}, err
	}
	key, project := u.User.Username(), path.Base(u.Path)
	_, hasSecret := u.User.Password()
	if u.Scheme != "https" || u.Host == "" || key == "" || hasSecret || u.RawQuery != "" || u.Fragment != "" ||
		!projectID.MatchString(project) {
		return Reports{}, errors.New("not https://<public key>@<host>/<project id>")
	}
	endpoint := url.URL{Scheme: "https", Host: u.Host, Path: path.Join(path.Dir(u.Path), "api", project, "envelope") + "/"}
	return Reports{Endpoint: endpoint.String(), Key: key}, nil
}

// projectID is a Sentry project's id.
var projectID = regexp.MustCompile(`^[0-9]+$`)
