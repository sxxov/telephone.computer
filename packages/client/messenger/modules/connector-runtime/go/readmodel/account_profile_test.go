package readmodel

import (
	"errors"
	"testing"

	"telephone.computer/connector-runtime/localmatrix"
)

func (fixture readModelFixture) login(t *testing.T, network, id, remoteName, profile string) {
	t.Helper()
	var stored any
	if profile != "" {
		stored = profile
	}
	fixture.exec(t, `INSERT INTO user_login(bridge_id,user_mxid,id,remote_name,remote_profile) VALUES (?,?,?,?,?)`,
		localmatrix.BridgeID(network), string(localmatrix.OwnerID), id, remoteName, stored)
}

func TestReadAccountProfileNamesEachNetworksAccountTheWayItShowsIt(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.login(t, "whatsapp", "15550100001", "+15550100001", `{"phone":"+15550100001","name":"Lychee Studio"}`)
	fixture.login(t, "whatsapp", "60123456789", "+60123456789", "")
	fixture.login(t, "instagram", "1784", "Aisha Rahman", `{"name":"Aisha Rahman"}`)
	fixture.exec(t, `INSERT INTO ghost(bridge_id,id,name,avatar_mxc,identifiers) VALUES (?,?,?,'',?)`,
		localmatrix.BridgeID("instagram"), "1784", "Aisha Rahman", `["mailto:a@example.test","instagram:aisha.rahman"]`)
	fixture.login(t, "instagram", "1785", "Ben Tan", `{"name":"Ben Tan","username":"@ben.tan"}`)
	fixture.login(t, "instagram", "1786", "Nobody Known", "")
	fixture.login(t, "facebook_messenger", "1790", "Aisha Rahman", `{"name":"Aisha R."}`)
	fixture.login(t, "facebook_messenger", "1791", "Mei Lin", "")
	type want struct{ phone, handle, name string }
	for name, test := range map[string]struct {
		network, account string
		want             want
	}{
		"whatsapp, profile":     {"whatsapp", "15550100001", want{"+1 555-010-0001", "", "Lychee Studio"}},
		"whatsapp, id only":     {"whatsapp", "60123456789", want{"+60 12-345 6789", "", ""}},
		"instagram, ghost":      {"instagram", "1784", want{"", "aisha.rahman", "Aisha Rahman"}},
		"instagram, username":   {"instagram", "1785", want{"", "ben.tan", "Ben Tan"}},
		"instagram, name only":  {"instagram", "1786", want{"", "", "Nobody Known"}},
		"messenger, profile":    {"facebook_messenger", "1790", want{"", "", "Aisha R."}},
		"messenger, login name": {"facebook_messenger", "1791", want{"", "", "Mei Lin"}},
		"unknown account":       {"whatsapp", "19998887777", want{}},
		"another network's id":  {"instagram", "15550100001", want{}},
		"messenger unknown":     {"facebook_messenger", "1784", want{}},
	} {
		got, err := ReadAccountProfile(fixture.ctx, fixture.readers, test.network, test.account)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		shown := want{}
		for field, value := range map[*string]*string{&shown.phone: got.Phone, &shown.handle: got.Handle, &shown.name: got.Name} {
			if value != nil {
				*field = *value
			}
		}
		if shown != test.want {
			t.Errorf("%s: profile = %+v, want %+v", name, shown, test.want)
		}
	}
	if _, err := ReadAccountProfile(fixture.ctx, fixture.readers, "whatsapp", ""); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("an empty account id returned %v", err)
	}
}
