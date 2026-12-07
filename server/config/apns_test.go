package config

import (
	"reflect"
	"testing"
)

// apns is every variable that turns APNs on, in its production environment. An APNs key is a P-256 .p8, as App Store
// Connect's is.
var apns = map[string]string{
	"APNS_KEY": appStoreKey, "APNS_KEY_ID": "ABC123DEFG", "APNS_TEAM_ID": "DEF123GHIJ",
	"APNS_TOPIC": "computer.telephone.app", "APNS_ENVIRONMENT": "production",
}

// APNs loads whole, its key a secret, in the environment its variable names; unset, APNs is off and needs nothing else.
func TestLoadReadsAPNsInItsEnvironment(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		environment string
		development bool
	}{{"production", false}, {"development", true}} {
		t.Run(tc.environment, func(t *testing.T) {
			t.Parallel()
			loaded, err := Load(makeGetenv(mergeOver(apns, map[string]string{"APNS_ENVIRONMENT": tc.environment})))
			if err != nil {
				t.Fatal(err)
			}
			got, lengths := stripSecrets(loaded)
			want := APNs{KeyID: "ABC123DEFG", TeamID: "DEF123GHIJ", Topic: "computer.telephone.app", Development: tc.development}
			if !reflect.DeepEqual(got.APNs, want) || lengths[5] != len(appStoreKey) || !loaded.APNs.IsOn() {
				t.Errorf("Load reads %+v with a key of %d bytes, want %+v with %d", got.APNs, lengths[5], want,
					len(appStoreKey))
			}
		})
	}
	off, err := Load(makeGetenv(nil))
	if err != nil || off.APNs.IsOn() || !reflect.DeepEqual(off.APNs, APNs{}) {
		t.Errorf("Load without APNS_KEY = %+v, %v; want APNs off", off.APNs, err)
	}
}
