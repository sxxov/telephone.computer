package bridge

import (
	"cmp"
	"context"
	"reflect"
	"testing"

	"go.mau.fi/util/ptr"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/sqlitetest"
)

// person reads a person's row on the test network.
func (b *bridged) person(ctx context.Context, user networkid.UserID) (coredb.Person, error) {
	var p coredb.Person
	err := b.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		p, err = q.Person(ctx, coredb.PersonParams{Network: testNetwork, ID: string(user)})
		return err
	})
	return p, err
}

// alicesRow is Alice's person row with a name, a number and an avatar.
func alicesRow(name, pn, avatar string) coredb.Person {
	var uri string
	if avatar != "" {
		uri = string(contentURI(networkid.MediaID(avatar)))
	}
	return coredb.Person{Network: testNetwork, ID: string(alice.Sender), Name: name, Pn: pn, Avatar: uri,
		DisplayName: cmp.Or(name, pn)}
}

// A ghost's profile, as bridgev2 takes it from the network's connector when the ghost first sends and as the connector
// changes it later, is the person's row: their one name, their number from a tel: identifier, and their avatar.
func TestAPersonsRowIsTheirGhostsProfile(t *testing.T) {
	t.Parallel()
	profile := bridgev2.UserInfo{Name: ptr.Ptr("Alice"), Identifiers: []string{"tel:+60111111111", "alice@example"},
		Avatar: &bridgev2.Avatar{ID: "a1", MXC: contentURI(networkid.MediaID("a1"))}}
	for name, tc := range map[string]struct {
		profile bridgev2.UserInfo
		then    func(context.Context, *bridgev2.Ghost)
		want    coredb.Person
	}{
		"the profile the network gives": {profile: profile, want: alicesRow("Alice", "+60111111111", "a1")},
		"a person with no name is called by their number": {
			profile: bridgev2.UserInfo{Identifiers: []string{"tel:+60111111111"}},
			want:    alicesRow("", "+60111111111", ""),
		},
		"the network renames them": {
			profile: profile,
			then:    func(ctx context.Context, g *bridgev2.Ghost) { g.UpdateName(ctx, "Alice B") },
			want:    alicesRow("Alice B", "+60111111111", "a1"),
		},
		"their avatar goes": {
			profile: profile,
			then: func(ctx context.Context, g *bridgev2.Ghost) {
				g.UpdateAvatar(ctx, &bridgev2.Avatar{ID: "", Remove: true})
			},
			want: alicesRow("Alice", "+60111111111", ""),
		},
		"their number changes": {
			profile: profile,
			then: func(ctx context.Context, g *bridgev2.Ghost) {
				g.UpdateContactInfo(ctx, []string{"tel:+60222222222"}, nil, nil)
			},
			want: alicesRow("Alice", "+60222222222", "a1"),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t),
				&network{people: map[networkid.UserID]bridgev2.UserInfo{alice.Sender: tc.profile}})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(sent(dm, "m1", alice, 1, text("hi"))); err != nil {
				t.Fatal(err)
			}
			if tc.then != nil {
				ghost, err := b.bridge.GetGhostByID(t.Context(), alice.Sender)
				if err != nil {
					t.Fatal(err)
				}
				tc.then(t.Context(), ghost)
			}
			got, err := b.person(t.Context(), alice.Sender)
			if err != nil || !reflect.DeepEqual(got, tc.want) {
				t.Errorf("Alice's row is %+v (%v); want %+v", got, err, tc.want)
			}
		})
	}
}
