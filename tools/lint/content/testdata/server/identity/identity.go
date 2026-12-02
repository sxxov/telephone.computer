// Package identity checks and issues credentials (scope.SecretFields), so it may use a secret field. It may print one
// no more than any other package may, nor use content.
package identity

import (
	"errors"
	"fmt"
	"log/slog"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// Issue answers with a credential it made, and checks the one it was given.
func Issue(token string, given *fixturev1.Credential, r *fixturev1.EchoRequest) (*fixturev1.Credential, error) {
	issued := &fixturev1.Credential{Token: token, DeviceId: given.GetDeviceId()}
	if given.GetToken() == "" || given.Token == issued.Token {
		return nil, errors.New("no new token")
	}
	slog.Info("issued", "device", issued.GetDeviceId())
	slog.Info("issued", "token", issued.GetToken()) // want `passes secret field fixture.v1.Credential.token to log/slog.Info`
	slog.Info("issued", "credential", issued)       // want `passes a message holding secret field fixture.v1.Credential.token to log/slog.Info`
	_ = issued.String()                             // want `String\(\) prints every field, secret field fixture.v1.Credential.token among them`
	_ = r.GetText()                                 // want `uses content field fixture.v1.EchoRequest.text`
	held := given.GetToken()
	slog.Info("given", "token", "t:"+issued.GetToken()) // want `passes secret field fixture.v1.Credential.token to log/slog.Info`
	slog.Info("given", "token", held)                   // want `passes secret field fixture.v1.Credential.token to log/slog.Info, through held`
	slog.Info("given", "length", len(held))
	if r.GetLimit() > 0 {
		return nil, fmt.Errorf("refused %s", given.Token) // want `passes secret field fixture.v1.Credential.token to fmt.Errorf`
	}
	return issued, nil
}
