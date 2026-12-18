package linking_test

import (
	"maps"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"

	"go.mau.fi/util/dbutil"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/store"
)

// A write to the device store that a login leaves running never outlives the account it writes for, or the bridge
// whose file it writes. whatsmeow saves the LID that <success> brings to a device that stored none, as one
// linked before WhatsApp sent LIDs did, and its handler queue does not wait for a handler whose socket closes under
// it: Disconnect returns while the save runs. Each case drops the socket as soon as <success> goes out, then takes its
// path; once all the login started has ended, the network file is as the core's close left it, and an account the
// path removed has no device row. A close and the last account's unlink let go of the file only once no connection
// holds it, and the unlink drops it whole. An unlink beside another account, and the phone signing the device out,
// delete the device under the running save, which lands first or not at all.
func TestAStoreWriteALoginLeftRunningNeverOutlivesTheAccountOrTheBridge(t *testing.T) {
	t.Parallel()
	unlinkFirst := func(t *testing.T, c *core.Core, _ *phone.Server, accounts []linkedAccount) {
		if _, err := c.Services.Account.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: accounts[0].key}); err != nil {
			t.Fatal(err)
		}
	}
	for name, tc := range map[string]struct {
		numbers []string
		// The drop comes after what path sends on the socket, so it follows the sign-out.
		pathDropsSocket bool
		pathClosesCore  bool
		path            func(t *testing.T, c *core.Core, server *phone.Server, accounts []linkedAccount)
	}{
		"the core closes": {numbers: []string{user}, pathClosesCore: true, path: func(t *testing.T, c *core.Core,
			_ *phone.Server, _ []linkedAccount,
		) {
			if err := c.Close(); err != nil {
				t.Fatal(err)
			}
		}},
		"the last account unlinks, so its file goes": {numbers: []string{user}, path: unlinkFirst},
		"an account unlinks beside another":          {numbers: []string{user, "15550000002"}, path: unlinkFirst},
		// The socket drops right after the sign-out, so whatsmeow deletes the device beside the <success> handler still
		// running: as its handler queue stops, or, when the drop loses the error, as the network, given back, refuses
		// its reconnect as logged out.
		"the phone signs the device out": {numbers: []string{user}, pathDropsSocket: true, path: func(t *testing.T,
			_ *core.Core, server *phone.Server, accounts []linkedAccount,
		) {
			if err := server.SignOutCompanion(accounts[0].companion); err != nil {
				t.Fatal(err)
			}
			server.SetOffline(true)
			server.SetOffline(false)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				data := t.TempDir()
				c := launch.StartCore(t, whatsapp.New(), server, data)
				accounts := make([]linkedAccount, len(tc.numbers))
				for i, number := range tc.numbers {
					lid := types.JID{User: number + "0", Device: 1, Server: types.HiddenUserServer}
					handset := server.AddPhoneWithLID(number, lid)
					done := app.LinkByCode(t, c.Services.Account, "Pairing code", number, handset.EnterPairingCode)
					accounts[i] = linkedAccount{done.GetKind().GetComplete().GetAccountKey(), handset.FindCompanion()}
					synctest.Wait()
				}
				if err := c.Close(); err != nil {
					t.Fatal(err)
				}
				file := filepath.Join(data, "networks", "whatsapp.sqlite")
				forgetStoredLID(t, file, accounts[0].companion)

				c = launch.StartCore(t, whatsapp.New(), server, data)
				defer func() {
					if !tc.pathClosesCore {
						if err := c.Close(); err != nil {
							t.Error(err)
						}
					}
				}()
				if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
					t.Fatal(err)
				}
				if _, err := server.AwaitCompanion(t.Context(), accounts[0].companion); err != nil {
					t.Fatal(err)
				}
				if !tc.pathDropsSocket {
					server.SetOffline(true)
				}
				tc.path(t, c, server, accounts)
				if tc.pathClosesCore {
					left := readNetworkFiles(t, file)
					synctest.Wait()
					if !maps.Equal(left, readNetworkFiles(t, file)) {
						t.Error("the network file changed after the core closed")
					}
					return
				}
				synctest.Wait()
				devices, release := openDevices(t, file)
				defer release()
				for i, account := range accounts {
					device, err := devices.GetDevice(t.Context(), account.companion)
					if err != nil {
						t.Fatal(err)
					}
					if kept := i > 0; (device != nil) != kept {
						t.Errorf("account %d has a device row: %t, want %t", i, device != nil, kept)
					}
				}
			})
		})
	}
}

type linkedAccount struct {
	key       string
	companion types.JID
}

// forgetStoredLID clears the LID of companion's device in the network file at path, which no core holds open, as a
// device linked before WhatsApp sent LIDs stores none: its next <success> saves one.
func forgetStoredLID(t *testing.T, path string, companion types.JID) {
	devices, release := openDevices(t, path)
	defer release()
	device, err := devices.GetDevice(t.Context(), companion)
	if err != nil || device == nil {
		t.Fatalf("the account has no device after its link: %v", err)
	}
	device.LID = types.EmptyJID
	if err := device.Save(t.Context()); err != nil {
		t.Fatal(err)
	}
}

// openDevices opens whatsmeow's device store in the network file at path on a handle of its own. release closes the
// handle and waits until it holds no connection, so the core may drop the file after.
func openDevices(t *testing.T, path string) (*sqlstore.Container, func()) {
	sqlite, err := store.OpenNetwork(path)
	if err != nil {
		t.Fatal(err)
	}
	db, err := dbutil.NewWithDB(sqlite, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	return sqlstore.NewWithWrappedDB(db, nil), func() {
		if err := sqlite.Close(); err != nil {
			t.Error(err)
		}
		store.AwaitNetworkReleased(sqlite)
	}
}

// readNetworkFiles reads the whole folder of the network file at path: a late write may land only in the WAL, the
// shared memory or a journal.
func readNetworkFiles(t *testing.T, path string) map[string]string {
	entries, err := os.ReadDir(filepath.Dir(path))
	if err != nil {
		t.Fatal(err)
	}
	files := make(map[string]string, len(entries))
	for _, entry := range entries {
		read, err := os.ReadFile(filepath.Join(filepath.Dir(path), entry.Name()))
		if err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		files[entry.Name()] = string(read)
	}
	return files
}
