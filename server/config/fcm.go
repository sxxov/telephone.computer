package config

import (
	"errors"
	"regexp"
)

// FCM is the Firebase project the server sends doorbells to, and the service account it sends them as.
type FCM struct {
	// ProjectID is the Firebase project.
	ProjectID string
	// Account is the service account, which FCM's HTTP v1 API takes tokens of.
	Account ServiceAccount
}

// IsOn reports whether the server rings devices through FCM: whether FCM_SERVICE_ACCOUNT is set.
func (f FCM) IsOn() bool { return f.ProjectID != "" }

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
