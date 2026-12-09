package digest

import "testing"

func TestThePKCEChallengeMatchesTheRFCVector(t *testing.T) {
	t.Parallel()
	const (
		verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
		want     = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	)
	if got := DerivePKCEChallenge(verifier); got != want {
		t.Errorf("S256 challenge = %q; want %q", got, want)
	}
}
