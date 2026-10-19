package mobile

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"image/color"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
)

// Unlinking an account and erasing the connector (M10, U09, P3-15).

func unlinkRequest(t *testing.T, runtime *Runtime, accountID string) string {
	t.Helper()
	return nativeRequest(t, runtime, map[string]any{"accountId": accountID})
}

// connectorFiles lists what the connector directory holds, by path below it.
func connectorFiles(t *testing.T, directory string) []string {
	t.Helper()
	var found []string
	err := filepath.WalkDir(directory, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path != directory {
			relative, _ := filepath.Rel(directory, path)
			found = append(found, relative)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return found
}

func rowCount(t *testing.T, db *sql.DB, query string, args ...any) int {
	t.Helper()
	var count int
	if err := db.QueryRow(query, args...).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

// fillConnector gives an Instagram connector what a used one holds: a login,
// messages, a kept avatar and the cached copy of it.
func fillConnector(t *testing.T, runtime *Runtime, hints *mediaHints, accountID string) {
	t.Helper()
	linkMetaLogin(t, runtime, metaSources[1], accountID)
	for index := range 3 {
		if _, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
			Network: runtime.network, AccountID: accountID, ReceiverID: accountID, PortalID: "thread", MessageID: fmt.Sprintf("m%d", index),
			RevisionID: "0", SenderID: "peer", SourceTime: time.Date(2026, 10, 14, 8, index, 0, 0, time.UTC), Text: "hello",
		}); err != nil {
			t.Fatal(err)
		}
	}
	picture := drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 48)
	handle := keptAvatar(t, runtime, picture)
	giveGhostAvatar(t, runtime, "100000000021", handle)
	expectMediaFile(t, runtime, hints, handle, "image/png", picture)
}

func TestUnlinkingAnAccountLeavesNothingOfItInTheConnectorDirectory(t *testing.T) {
	directory, path := protectedConnector(t, classUntilFirstUnlock)
	runtime, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	hints := &mediaHints{handles: make(chan string, 16), chats: make(chan struct{}, 1)}
	runtime.SetLocalChangeSink(hints)
	accountID := "100000000001"
	fillConnector(t, runtime, hints, accountID)
	before := runtime.connectionID
	if got := connectorFiles(t, directory); len(got) < 4 {
		t.Fatalf("a used connector holds %v", got)
	}

	// Another account's name is refused before anything is touched.
	if _, err := runtime.Call("unlinkAccount", unlinkRequest(t, runtime, "999")); err == nil {
		t.Fatal("an account that is not linked was unlinked")
	}
	if len(runtime.bridge.GetAllCachedUserLogins()) != 1 || rowCount(t, runtime.db, `SELECT count(*) FROM local_event`) != 3 {
		t.Fatal("a refused unlink touched the connector")
	}

	response := callNative[unlinkAccountResponse](t, runtime, "unlinkAccount", unlinkRequest(t, runtime, accountID))
	if response.UnlinkedAccounts != 1 {
		t.Fatalf("unlinked = %+v", response)
	}
	// The handle ended with the call, and no file of the account is left: only the empty database.
	if _, err := runtime.Call("listChats", nativeRequest(t, runtime, map[string]any{"limit": 10})); err == nil {
		t.Error("the unlinked connection still answered")
	}
	if _, err := runtime.Call("unlinkAccount", unlinkRequest(t, runtime, accountID)); err == nil {
		t.Error("a second unlink of the same connection was accepted")
	}
	if got := connectorFiles(t, directory); len(got) != 1 || got[0] != "instagram.sqlite3" {
		t.Fatalf("connector directory after unlink = %v", got)
	}
	info, err := os.Stat(path)
	if err != nil || info.Size() != 0 || info.Mode().Perm() != 0o600 {
		t.Fatalf("database after unlink: %v, %v", info, err)
	}
	checkProtected(t, path, 0o600, classUntilFirstUnlock)

	// The next open is a new, empty connector, and the account can be linked again.
	next, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	if next.connectionID == before {
		t.Error("the reopened connector kept the old connection id")
	}
	for _, query := range []string{`SELECT count(*) FROM user_login`, `SELECT count(*) FROM local_event`,
		`SELECT count(*) FROM ghost`, `SELECT count(*) FROM local_media`} {
		if count := rowCount(t, next.db, query); count != 0 {
			t.Errorf("%s = %d after unlink", query, count)
		}
	}
	accounts := callNative[json.RawMessage](t, next, "listChats", nativeRequest(t, next, map[string]any{"limit": 10}))
	if !strings.Contains(string(accounts), `"chats":[]`) {
		t.Errorf("chats after unlink = %s", accounts)
	}
}

// loggingClient records that bridgev2 logged the account out at the source.
type loggingClient struct {
	bridgev2.NetworkAPI
	loggedOut chan struct{}
	hold      chan struct{}
}

func (client *loggingClient) LogoutRemote(ctx context.Context) {
	close(client.loggedOut)
	if client.hold != nil {
		select {
		case <-client.hold:
		case <-ctx.Done():
		}
	}
	client.NetworkAPI.LogoutRemote(ctx)
}

func TestUnlinkingLogsTheAccountOutAtTheSourceThroughBridgev2(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "facebook_messenger")
	login := linkMetaLogin(t, runtime, metaSources[0], "100000000002")
	client := &loggingClient{NetworkAPI: login.Client, loggedOut: make(chan struct{})}
	login.Client = client
	callNative[unlinkAccountResponse](t, runtime, "unlinkAccount", unlinkRequest(t, runtime, "100000000002"))
	select {
	case <-client.loggedOut:
	default:
		t.Fatal("the source was not asked to log the account out")
	}
}

func TestASourceThatDoesNotAnswerTheLogoutDoesNotHoldTheAccountOnThePhone(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "instagram")
	login := linkMetaLogin(t, runtime, metaSources[1], "100000000003")
	client := &loggingClient{NetworkAPI: login.Client, loggedOut: make(chan struct{}), hold: make(chan struct{})}
	login.Client = client
	defer close(client.hold)
	started := time.Now()
	runtime.logout(login, 50*time.Millisecond)
	if time.Since(started) > 5*time.Second {
		t.Fatalf("the logout waited %v for an unresponsive source", time.Since(started))
	}
	select {
	case <-client.loggedOut:
	default:
		t.Fatal("the source was not asked to log out")
	}
}

func TestUnlinkingWhatsAppDeletesTheSessionKeysWithTheAccount(t *testing.T) {
	directory, path := protectedConnector(t, classUntilFirstUnlock)
	path = filepath.Join(directory, "whatsapp.sqlite3")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	accountID := "60123456899"
	loadOfflineWhatsAppLogin(t, runtime, accountID)
	if devices := rowCount(t, runtime.db, `SELECT count(*) FROM whatsmeow_device`); devices != 1 {
		t.Fatalf("saved devices = %d", devices)
	}
	if _, err := runtime.db.Exec(`INSERT INTO whatsmeow_identity_keys (our_jid, their_id, identity)
		SELECT jid, 'peer', zeroblob(32) FROM whatsmeow_device`); err != nil {
		t.Fatal(err)
	}
	callNative[unlinkAccountResponse](t, runtime, "unlinkAccount", unlinkRequest(t, runtime, accountID))
	next, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	for _, table := range []string{"whatsmeow_device", "whatsmeow_identity_keys", "user_login"} {
		if count := rowCount(t, next.db, `SELECT count(*) FROM `+table); count != 0 {
			t.Errorf("%s holds %d rows after unlink", table, count)
		}
	}
	// A fresh pairing is allowed again: the connector holds no trace of the old account.
	if encoded, err := next.StartWhatsAppPhoneLogin(next.connectionID, next.generation); err != nil {
		t.Fatalf("pairing again after unlink: %v", err)
	} else if !strings.Contains(encoded, "attemptId") {
		t.Fatalf("pairing = %s", encoded)
	}
}

func TestErasingEveryAccountAlsoEmptiesAConnectorWithoutOne(t *testing.T) {
	directory, path := protectedConnector(t, classUntilFirstUnlock)
	runtime, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	hints := &mediaHints{handles: make(chan string, 16), chats: make(chan struct{}, 1)}
	runtime.SetLocalChangeSink(hints)
	// Messages from an account that is no longer linked stay in a connector until it is erased.
	saveIncoming(t, runtime, "left-behind", "an old message")
	picture := drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 48)
	keptAvatar(t, runtime, picture)
	response := callNative[eraseLocalDataResponse](t, runtime, "eraseLocalData", nativeRequest(t, runtime, nil))
	if response.UnlinkedAccounts != 0 {
		t.Fatalf("erase = %+v", response)
	}
	if got := connectorFiles(t, directory); len(got) != 1 || got[0] != "instagram.sqlite3" {
		t.Fatalf("connector directory after erase = %v", got)
	}
	next, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	if count := rowCount(t, next.db, `SELECT count(*) FROM local_event`); count != 0 {
		t.Fatalf("messages after erase = %d", count)
	}
}

// lockAPI is an API that grants upload locks, takes chat registrations and
// never accepts a window, so a chat's lock stays held while its window waits.
type lockAPI struct {
	mu      sync.Mutex
	server  *httptest.Server
	granted int
	release []string
}

func startLockAPI(t *testing.T) *lockAPI {
	t.Helper()
	api := &lockAPI{}
	api.server = httptest.NewServer(http.HandlerFunc(api.serve))
	t.Cleanup(api.server.Close)
	return api
}

func (api *lockAPI) serve(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	reply := func(fields map[string]any) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(fields)
	}
	expires := time.Now().Add(time.Minute).UnixMilli()
	api.mu.Lock()
	defer api.mu.Unlock()
	switch {
	case r.Method == http.MethodPut && r.URL.Path == "/v2/chats":
		var items []map[string]string
		for _, chat := range body["chats"].([]any) {
			ref := chat.(map[string]any)
			items = append(items, map[string]string{"chatKey": localmatrix.ChatKey(
				ref["network"].(string), ref["accountId"].(string), ref["conversationId"].(string))})
		}
		reply(map[string]any{"kind": "registered", "items": items})
	case strings.HasSuffix(r.URL.Path, "/upload-lock") && r.Method == http.MethodPost:
		api.granted++
		reply(map[string]any{"kind": "granted", "generation": 7, "expiresAt": expires})
	case strings.HasSuffix(r.URL.Path, "/upload-lock") && r.Method == http.MethodPut:
		reply(map[string]any{"kind": "ok", "expiresAt": expires})
	case strings.HasSuffix(r.URL.Path, "/upload-lock") && r.Method == http.MethodDelete:
		api.release = append(api.release, fmt.Sprintf("%s generation %v", r.URL.Path, body["generation"]))
		reply(map[string]any{"kind": "ok"})
	case strings.HasSuffix(r.URL.Path, "/source-status"):
		committed := make([]bool, len(body["messages"].([]any)))
		reply(map[string]any{"kind": "status", "committed": committed})
	case strings.HasSuffix(r.URL.Path, "/windows"):
		w.WriteHeader(http.StatusServiceUnavailable)
		reply(map[string]any{"kind": "capacity_exhausted"})
	default:
		w.WriteHeader(http.StatusNotFound)
		reply(map[string]any{"kind": "not_found"})
	}
}

func (api *lockAPI) snapshot() (int, []string) {
	api.mu.Lock()
	defer api.mu.Unlock()
	return api.granted, append([]string(nil), api.release...)
}

func TestUnlinkingStopsTheSyncAndGivesBackTheUploadLocksBeforeTheErase(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "instagram")
	accountID := "100000000004"
	linkMetaLogin(t, runtime, metaSources[1], accountID)
	// A full live window is due at once; the API will not take it, so the chat's lock stays held.
	for index := range 100 {
		if _, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
			Network: "instagram", AccountID: accountID, ReceiverID: accountID, PortalID: "thread", MessageID: fmt.Sprintf("m%d", index),
			RevisionID: "0", SenderID: "peer", SourceTime: time.Now().Add(-time.Hour).Add(time.Duration(index) * time.Second), Text: "waiting",
		}); err != nil {
			t.Fatal(err)
		}
	}
	api := startLockAPI(t)
	config, _ := json.Marshal(map[string]string{"origin": api.server.URL, "appVersion": "1.2.3",
		"timezone": "UTC", "session": `{"session":{"value":"token","expiresAt":null}}`})
	if err := runtime.StartSync(string(config)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the chat's upload lock", func() (bool, bool) {
		status := callNative[syncStatus](t, runtime, "readSyncStatus", nativeRequest(t, runtime, nil))
		return true, status.LocksHeld == 1
	})
	chatKey := localmatrix.ChatKey("instagram", accountID, "thread")

	callNative[unlinkAccountResponse](t, runtime, "unlinkAccount", unlinkRequest(t, runtime, accountID))
	granted, released := api.snapshot()
	want := fmt.Sprintf("/v2/chats/%s/upload-lock generation 7", chatKey)
	if granted != 1 || len(released) != 1 || released[0] != want {
		t.Fatalf("locks granted %d, released %v; want 1, [%s]", granted, released, want)
	}
	if runtime.SyncRunning() {
		t.Error("the sync service still runs after the unlink")
	}
}

func TestAnAccountDeletionEraseOfAClosedConnectionIsRefused(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "instagram")
	request := nativeRequest(t, runtime, nil)
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.Call("eraseLocalData", request); err == nil {
		t.Fatal("a closed connection was erased")
	}
}
