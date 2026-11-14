package config

import (
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/url"
	"path"
	"regexp"
	"strings"

	"telephone.computer/shared/sensitive"
)

// The outside services the server reports to and rings devices through, as their variables configure them.

// FCM is a Firebase project's service account, as the key file Google gives for it holds it: the server signs its
// token requests with the key, as the account, and sends doorbells to the project.
type FCM struct {
	// ProjectID is the Firebase project; ClientEmail is the service account's address, which its tokens are issued to;
	// TokenURI is where they are issued, Google's token endpoint.
	ProjectID, ClientEmail, TokenURI string
	// PrivateKey is the service account's RSA key, PEM-encoded PKCS #8. Only server/push/fcm reveals it.
	PrivateKey sensitive.Secret
}

// On reports whether the server rings devices through FCM: whether FCM_SERVICE_ACCOUNT is set.
func (f FCM) On() bool { return f.ProjectID != "" }

// fcmProject is a Google Cloud project id: 6 to 30 lower-case letters, digits and hyphens, starting with a letter and
// not ending with a hyphen.
var fcmProject = regexp.MustCompile(`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)

// parseFCM reads a service account's key file, refusing one that is not a service account's, names no project or
// address, issues its tokens anywhere but over https, or holds no RSA key in PEM-encoded PKCS #8.
func parseFCM(keyFile string) (FCM, error) {
	var file struct {
		Type        string `json:"type"`
		ProjectID   string `json:"project_id"`
		ClientEmail string `json:"client_email"`
		TokenURI    string `json:"token_uri"`
		PrivateKey  string `json:"private_key"`
	}
	if err := json.Unmarshal([]byte(keyFile), &file); err != nil {
		return FCM{}, err
	}
	block, _ := pem.Decode([]byte(file.PrivateKey))
	if block == nil || block.Type != "PRIVATE KEY" {
		return FCM{}, errors.New("no PEM-encoded private key")
	}
	key, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return FCM{}, err
	}
	_, isRSA := key.(*rsa.PrivateKey)
	token, err := url.Parse(file.TokenURI)
	if err != nil || !isRSA || file.Type != "service_account" ||
		!fcmProject.MatchString(file.ProjectID) || !strings.Contains(file.ClientEmail, "@") || token.Scheme != "https" ||
		token.Host == "" {
		return FCM{}, errors.New("not a service account's key file")
	}
	return FCM{
		ProjectID: file.ProjectID, ClientEmail: file.ClientEmail, TokenURI: file.TokenURI,
		PrivateKey: sensitive.NewSecret(file.PrivateKey),
	}, nil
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
