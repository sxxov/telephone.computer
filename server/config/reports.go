package config

import (
	"errors"
	"net/url"
	"path"
	"regexp"
)

// Reports is the Sentry project that error reports go to, from SENTRY_DSN: its envelope endpoint and the public key
// that lets a client submit events and nothing else; and the name of this deployment there. All are empty when
// reports are off.
type Reports struct {
	Endpoint, Key, Environment string
}

// IsOn reports whether error reports are on: whether SENTRY_DSN is set.
func (r Reports) IsOn() bool { return r.Endpoint != "" }

// ParseReportsDSN parses a Sentry DSN, https://<public key>@<host>[/<path>]/<project id>, into the project's envelope
// endpoint, https://<host>[/<path>]/api/<project id>/envelope/, and its public key. A DSN with a secret key, which
// Sentry has not issued for years, is refused, as is one that is not https.
func ParseReportsDSN(dsn string) (Reports, error) {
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
