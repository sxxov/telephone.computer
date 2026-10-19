package mobile

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

func openWhatsAppSourceRuntime(t *testing.T) *Runtime {
	t.Helper()
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close WhatsApp source runtime: %v", err)
		}
	})
	return runtime
}

// This uses the pinned public NewLogin path and its default WA loader. The
// source wrapper must capture the concrete inner client before Connect runs.
func loadOfflineWhatsAppLogin(t *testing.T, runtime *Runtime, accountID string) *bridgev2.UserLogin {
	t.Helper()
	ctx := context.Background()
	source, ok := runtime.bridge.Network.(*nativeWhatsAppConnector)
	if !ok {
		t.Fatalf("WhatsApp connector = %T", runtime.bridge.Network)
	}
	client := source.WhatsAppConnector
	jid := types.NewADJID(accountID, 0, 1)
	device := client.DeviceStore.NewDevice()
	device.ID = &jid
	device.Account = &waAdv.ADVSignedDeviceIdentity{
		Details: []byte{}, AccountSignature: make([]byte, 64),
		AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64),
	}
	if err := device.Save(ctx); err != nil {
		t.Fatal(err)
	}
	owner, err := runtime.bridge.GetUserByMXID(ctx, localmatrix.OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := owner.NewLogin(ctx, &database.UserLogin{
		ID:       networkid.UserLoginID(accountID),
		Metadata: &waid.UserLoginMetadata{WADeviceID: uint16(jid.Device)},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return login
}

func TestWhatsAppWrapperCapturesDefaultNewLoginBeforeConnectWithoutClaimingLiveAuth(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456789")
	source := runtime.whatsAppSource
	_, err := source.capture(string(login.ID))
	if err == nil {
		t.Fatal("offline source unexpectedly passed the live-flag read guard")
	}
	source.mu.RLock()
	owned, ok := source.captures[string(login.ID)]
	source.mu.RUnlock()
	inner, okClient := login.Client.(*wa.WhatsAppClient)
	if !ok || !okClient || owned.login != login || owned.inner == nil || owned.inner != inner.Client ||
		owned.accountID != string(login.ID) || owned.ownerID != string(localmatrix.OwnerID) || owned.bridgeID != "telephone-computer-whatsapp" || owned.version == 0 || owned.deviceID != 1 {
		t.Fatalf("default loader did not capture exact login/client before connect: capture=%+v loginClient=%T err=%v", owned, login.Client, err)
	}
	if owned.inner.IsLoggedIn() || owned.inner.IsConnected() || inner.Client.Store != inner.Device || inner.Device == nil || inner.Device.ID == nil || *inner.Device.ID != types.NewADJID("60123456789", 0, 1) {
		t.Fatal("offline fixture unexpectedly has live authentication or transport")
	}
}

func TestWhatsAppSuccessfulReloadInvalidatesFirstCaptureWithoutRecapturing(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456798")
	source := runtime.whatsAppSource
	source.mu.RLock()
	first, found := source.captures[string(login.ID)]
	source.mu.RUnlock()
	if !found || first.login != login || first.inner == nil {
		t.Fatal("first unpublished login did not produce its owned capture")
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := source.LoadUserLogin(context.Background(), login); err != nil {
			t.Fatalf("successful reload %d: %v", attempt+1, err)
		}
		source.mu.RLock()
		_, exists := source.captures[string(login.ID)]
		source.mu.RUnlock()
		if exists {
			t.Fatalf("reload %d recaptured a previously published account", attempt+1)
		}
		if _, err := source.capture(string(login.ID)); err == nil {
			t.Fatalf("reload %d made an offline capture readable", attempt+1)
		}
	}
	source.mu.RLock()
	version := source.version
	source.mu.RUnlock()
	if first.version == 0 || version <= first.version {
		t.Fatalf("reloads did not advance the owned load generation: first=%d current=%d", first.version, version)
	}
}

func TestWhatsAppUnseenLoginWithPublishedOuterClientCannotBeCaptured(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	source := runtime.whatsAppSource
	owner, err := runtime.bridge.GetUserByMXID(context.Background(), localmatrix.OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	accountID := "60123456799"
	jid := types.NewADJID(accountID, 0, 1)
	device := source.DeviceStore.NewDevice()
	device.ID = &jid
	device.Account = &waAdv.ADVSignedDeviceIdentity{
		Details: []byte{}, AccountSignature: make([]byte, 64),
		AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64),
	}
	if err := device.Save(context.Background()); err != nil {
		t.Fatal(err)
	}
	login, err := owner.NewLogin(context.Background(), &database.UserLogin{
		ID:       networkid.UserLoginID(accountID),
		Metadata: &waid.UserLoginMetadata{WADeviceID: uint16(jid.Device)},
	}, &bridgev2.NewLoginParams{LoadUserLogin: source.WhatsAppConnector.LoadUserLogin})
	if err != nil {
		t.Fatalf("pinned NewLogin with uncaptured outer client: %v", err)
	}
	if login.Client == nil {
		t.Fatal("underlying pinned load did not publish an outer client")
	}
	source.loadMu.Lock()
	_, seen := source.seen[accountID]
	source.loadMu.Unlock()
	if seen {
		t.Fatal("bypassed wrapper unexpectedly marked the account as seen")
	}
	if err := source.LoadUserLogin(context.Background(), login); err != nil {
		t.Fatalf("wrapped reload of the already-published outer client: %v", err)
	}
	source.mu.RLock()
	_, captured := source.captures[accountID]
	source.mu.RUnlock()
	source.loadMu.Lock()
	_, seen = source.seen[accountID]
	source.loadMu.Unlock()
	if captured || !seen {
		t.Fatalf("published outer client capture state: captured=%v seen=%v", captured, seen)
	}
}

func TestWhatsAppDeviceMetadataForDifferentSavedJIDDoesNotCapture(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	source := runtime.whatsAppSource
	ctx := context.Background()
	accountID := "60123456800"
	savedJID := types.NewADJID(accountID, 0, 1)
	device := source.DeviceStore.NewDevice()
	device.ID = &savedJID
	device.Account = &waAdv.ADVSignedDeviceIdentity{
		Details: []byte{}, AccountSignature: make([]byte, 64),
		AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64),
	}
	if err := device.Save(ctx); err != nil {
		t.Fatal(err)
	}
	owner, err := runtime.bridge.GetUserByMXID(ctx, localmatrix.OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := owner.NewLogin(ctx, &database.UserLogin{
		ID:       networkid.UserLoginID(accountID),
		Metadata: &waid.UserLoginMetadata{WADeviceID: 2},
	}, nil)
	if err != nil {
		t.Fatalf("pinned NewLogin with unmatched device metadata: %v", err)
	}
	waClient, ok := login.Client.(*wa.WhatsAppClient)
	if !ok || waClient.Device != nil || waClient.Client != nil {
		t.Fatalf("mismatched device metadata unexpectedly resolved a saved device: client=%T", login.Client)
	}
	source.mu.RLock()
	_, captured := source.captures[accountID]
	source.mu.RUnlock()
	if captured {
		t.Fatal("login metadata selecting another JID published a capture")
	}
}

func TestWhatsAppFailedDelegatedDeviceLoadInvalidatesCapture(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456790")
	source := runtime.whatsAppSource
	source.mu.RLock()
	_, hasCapture := source.captures[string(login.ID)]
	source.mu.RUnlock()
	if !hasCapture {
		t.Fatal("successful default load did not publish capture")
	}
	// The actual WA loader must query DeviceStore. Removing its table makes
	// that delegated SQL load fail after the wrapper has invalidated the old
	// account capture.
	if _, err := runtime.db.Exec(`DROP TABLE whatsmeow_device`); err != nil {
		t.Fatalf("remove fixture device table: %v", err)
	}
	err := source.LoadUserLogin(context.Background(), login)
	if err == nil {
		t.Fatal("delegated device lookup unexpectedly succeeded without its table")
	}
	source.mu.RLock()
	_, hasCapture = source.captures[string(login.ID)]
	source.mu.RUnlock()
	if hasCapture {
		t.Fatal("failed delegated load retained the previous capture")
	}
}

func TestWhatsAppCredentiallessDeviceLoginPublishesNoCapture(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	owner, err := runtime.bridge.GetUserByMXID(context.Background(), localmatrix.OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := owner.NewLogin(context.Background(), &database.UserLogin{
		ID:       networkid.UserLoginID("60123456794"),
		Metadata: &waid.UserLoginMetadata{WADeviceID: 0},
	}, nil)
	if err != nil {
		t.Fatalf("credentialless default Bridge load: %v", err)
	}
	runtime.whatsAppSource.mu.RLock()
	_, hasCapture := runtime.whatsAppSource.captures[string(login.ID)]
	runtime.whatsAppSource.mu.RUnlock()
	if hasCapture {
		t.Fatal("credentialless login received a preparation capture")
	}
}

func TestWhatsAppCaptureGenerationOverflowFailsClosed(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456791")
	source := runtime.whatsAppSource
	source.mu.Lock()
	source.version = math.MaxUint64
	source.mu.Unlock()
	err := source.LoadUserLogin(context.Background(), login)
	if err == nil || err.Error() != "source capture generation exhausted" {
		t.Fatalf("overflow load error = %v", err)
	}
	source.mu.RLock()
	_, hasCapture := source.captures[string(login.ID)]
	source.mu.RUnlock()
	if hasCapture {
		t.Fatal("overflow retained an account capture")
	}
}

func TestWhatsAppLoadMuSerializesOverlappingActualDelegatedLoads(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456792")
	source := runtime.whatsAppSource
	// Keep the sole SQLite connection occupied so the first real WA device
	// lookup stays inside delegated LoadUserLogin while the second call arrives.
	txn, err := runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer txn.Rollback()
	firstDone := make(chan error, 1)
	secondDone := make(chan error, 1)
	go func() { firstDone <- source.LoadUserLogin(context.Background(), login) }()
	waitForWhatsAppLoadLock(t, source)
	go func() { secondDone <- source.LoadUserLogin(context.Background(), login) }()
	select {
	case err := <-firstDone:
		t.Fatalf("first actual device load escaped the held database connection: %v", err)
	case <-time.After(30 * time.Millisecond):
	}
	if source.loadMu.TryLock() {
		source.loadMu.Unlock()
		t.Fatal("overlapping second load did not remain behind the global loader mutex")
	}
	if err := txn.Rollback(); err != nil {
		t.Fatal(err)
	}
	for name, done := range map[string]<-chan error{"first": firstDone, "second": secondDone} {
		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("%s delegated load failed after database release: %v", name, err)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("%s delegated load did not finish after database release", name)
		}
	}
}

func waitForWhatsAppLoadLock(t *testing.T, source *nativeWhatsAppConnector) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if !source.loadMu.TryLock() {
			return
		}
		source.loadMu.Unlock()
		time.Sleep(time.Millisecond)
	}
	t.Fatal("actual loader did not acquire its global mutex")
}

func TestWhatsAppWrapperPreservesOptionalConnectorInterfaces(t *testing.T) {
	var _ bridgev2.NetworkConnector = (*nativeWhatsAppConnector)(nil)
	var _ bridgev2.NetworkResettingNetwork = (*nativeWhatsAppConnector)(nil)
	var source any = newNativeWhatsAppConnector()
	if _, ok := source.(bridgev2.NetworkConnector); !ok {
		t.Fatal("WhatsApp wrapper lost NetworkConnector")
	}
	if _, ok := source.(bridgev2.NetworkResettingNetwork); !ok {
		t.Fatal("WhatsApp wrapper lost optional NetworkResettingNetwork")
	}
	// Keep the public load hook in the wrapper method set; embedding preserves
	// the rest of the pinned WA connector surface and optional interfaces.
	var _ interface {
		LoadUserLogin(context.Context, *bridgev2.UserLogin) error
	} = (*nativeWhatsAppConnector)(nil)
}

func TestWhatsAppPublicLogoutRacesOnlyWithOwnedFalseFlagObservations(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456793")
	waClient := login.Client.(*wa.WhatsAppClient)
	inner := waClient.Client
	source := runtime.whatsAppSource
	source.mu.RLock()
	capture := source.captures[string(login.ID)]
	source.mu.RUnlock()
	if capture.inner != inner {
		t.Fatal("fixture did not retain the concrete inner client")
	}
	const readerCount = 4
	var denied, admitted atomic.Int64
	stop := make(chan struct{})
	var started, readers sync.WaitGroup
	started.Add(readerCount)
	for range readerCount {
		readers.Add(1)
		go func() {
			defer readers.Done()
			// Signal before the first observation and check stop only after it:
			// logout waits for every reader, and each reader then makes at least
			// one observation that is unordered with logout for the race detector.
			started.Done()
			for {
				source.mu.RLock()
				current := source.current(capture)
				source.mu.RUnlock()
				if current {
					admitted.Add(1)
				} else {
					denied.Add(1)
				}
				select {
				case <-stop:
					return
				default:
				}
			}
		}()
	}
	started.Wait()
	logoutCtx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	waClient.LogoutRemote(logoutCtx)
	close(stop)
	readers.Wait()
	if admitted.Load() != 0 || denied.Load() < readerCount {
		t.Fatalf("observations alongside public logout: denied=%d admitted=%d, want at least %d denied and none admitted",
			denied.Load(), admitted.Load(), readerCount)
	}
}
