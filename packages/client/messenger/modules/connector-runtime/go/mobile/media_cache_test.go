package mobile

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image/color"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
)

// Clearing the media cache (M10, U15) and sweeping the avatar pictures no row
// uses any more (M3f keeps one file for each avatar change).

func TestClearingTheCacheRemovesOnlyFinishedDownloadsAndReportsThem(t *testing.T) {
	rig := newMediaRig(t, mediaLimits{fileBytes: 1000, cacheBytes: 1000, concurrent: 2, timeout: 5 * time.Second})
	paths := map[string]string{}
	for _, handle := range []string{"a", "b", "c"} {
		paths[handle] = rig.readReady(t, handle)
	}
	// A file that is not a cache entry (a send's or an upload's) stays.
	kept := filepath.Join(filepath.Dir(paths["a"]), "attachment-in-flight")
	if err := os.WriteFile(kept, []byte("a send's file"), 0o600); err != nil {
		t.Fatal(err)
	}
	// A download still running is not a cached file: it ends as usual after the clear.
	rig.source.hold = make(chan struct{})
	if response := rig.reads.read("d"); response.State != mediaLoading {
		t.Fatalf("read d: %+v", response)
	}
	<-rig.source.started
	// The size is what a clear would free: the finished downloads, not the one running.
	if files, bytes := rig.reads.size(); files != 3 || bytes != 300 {
		t.Fatalf("size before the clear = %d files, %d bytes; want 3, 300", files, bytes)
	}

	files, freed := rig.reads.clear()
	if after, bytes := rig.reads.size(); after != 0 || bytes != 0 {
		t.Fatalf("size after the clear = %d files, %d bytes; want 0", after, bytes)
	}
	if files != 3 || freed != 300 {
		t.Fatalf("clear freed %d files, %d bytes; want 3, 300", files, freed)
	}
	for handle, path := range paths {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Errorf("the cached file of %s survived: %v", handle, err)
		}
	}
	if _, err := os.Stat(kept); err != nil {
		t.Errorf("a file that is not in the cache went: %v", err)
	}
	close(rig.source.hold)
	rig.await(t, "d")
	if response := rig.reads.read("d"); response.State != mediaReady {
		t.Fatalf("the download in progress read as %+v", response)
	}
	// The cache is whole afterwards: a cleared handle downloads again, and the
	// bytes it holds are the ones the next clear frees.
	if response := rig.reads.read("a"); response.State != mediaLoading {
		t.Fatalf("a cleared file read as %+v", response)
	}
	rig.await(t, "a")
	if files, freed := rig.reads.clear(); files != 2 || freed != 200 {
		t.Fatalf("second clear freed %d files, %d bytes; want 2, 200", files, freed)
	}
	if files, freed := rig.reads.clear(); files != 0 || freed != 0 {
		t.Fatalf("a clear of an empty cache freed %d files, %d bytes", files, freed)
	}
}

// keptAvatar has the connector keep one picture, as bridgev2 does when a
// ghost's or a chat's avatar changes, and returns its handle.
func keptAvatar(t *testing.T, runtime *Runtime, picture []byte) string {
	t.Helper()
	uri, _, err := runtime.bridge.Matrix.GhostIntent(networkid.UserID("100000000021")).UploadMedia(
		context.Background(), "", picture, "avatar.png", "image/png")
	if err != nil {
		t.Fatal(err)
	}
	return string(uri)
}

func avatarFile(runtime *Runtime, picture []byte) string {
	sum := sha256.Sum256(picture)
	return filepath.Join(runtime.avatars, hex.EncodeToString(sum[:]))
}

func ageFile(t *testing.T, path string) {
	t.Helper()
	old := time.Now().Add(-2 * nativeAvatarSweepGraceMs * time.Millisecond)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func giveGhostAvatar(t *testing.T, runtime *Runtime, ghostID, uri string) {
	t.Helper()
	if err := runtime.bridge.DB.Ghost.Insert(context.Background(), &database.Ghost{BridgeID: runtime.bridge.ID, ID: networkid.UserID(ghostID),
		Name: ghostID, AvatarMXC: id.ContentURIString(uri), Identifiers: []string{},
		Metadata: runtime.bridge.Network.GetDBMetaTypes().Ghost()}); err != nil {
		t.Fatal(err)
	}
}

func givePortalAvatar(t *testing.T, runtime *Runtime, portalID, uri string) {
	t.Helper()
	if err := runtime.bridge.DB.Portal.Insert(context.Background(), &database.Portal{BridgeID: runtime.bridge.ID,
		PortalKey: networkid.PortalKey{ID: networkid.PortalID(portalID), Receiver: "account"}, Name: portalID,
		AvatarMXC: id.ContentURIString(uri), Metadata: runtime.bridge.Network.GetDBMetaTypes().Portal()}); err != nil {
		t.Fatal(err)
	}
}

func TestTheBridgeClearsTheCacheKeepsUploadObligationsAndSweepsUnusedAvatars(t *testing.T) {
	runtime, hints := openMetaRuntime(t, "instagram")
	ghostPicture := drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 48)
	stalePicture := drawPNG(t, color.RGBA{0xd9, 0x4f, 0x70, 0xff}, 64)
	freshPicture := drawPNG(t, color.RGBA{0x10, 0x90, 0x30, 0xff}, 40)
	ghostHandle := keptAvatar(t, runtime, ghostPicture)
	staleHandle := keptAvatar(t, runtime, stalePicture)
	keptAvatar(t, runtime, freshPicture)
	giveGhostAvatar(t, runtime, "100000000021", ghostHandle)
	// The stale picture changed its ghost's avatar long ago and nothing uses it now.
	ageFile(t, avatarFile(runtime, stalePicture))

	// Two pictures were read on screen, so the cache holds copies.
	expectMediaFile(t, runtime, hints, ghostHandle, "image/png", ghostPicture)
	expectMediaFile(t, runtime, hints, staleHandle, "image/png", stalePicture)
	// An upload obligation and a file a send is reading are not cache.
	inFlight := filepath.Join(runtime.attachments, "attachment-in-flight")
	if err := os.WriteFile(inFlight, []byte("outgoing"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES ('window', ?, 'window:owed', 'queued', 0, 0, '{}')`, strings.Repeat("e", 64)); err != nil {
		t.Fatal(err)
	}

	// Settings shows the cache's size before the person clears it: the two copies, not the kept pictures.
	size := callNative[readMediaCacheSizeResponse](t, runtime, "readMediaCacheSize", nativeRequest(t, runtime, nil))
	if wantSize := int64(len(ghostPicture) + len(stalePicture)); size.Files != 2 || size.Bytes != wantSize {
		t.Fatalf("cache size = %+v; want 2 files, %d bytes", size, wantSize)
	}
	response := callNative[clearMediaCacheResponse](t, runtime, "clearMediaCache", nativeRequest(t, runtime, nil))
	if empty := callNative[readMediaCacheSizeResponse](t, runtime, "readMediaCacheSize", nativeRequest(t, runtime, nil)); empty.Files != 0 || empty.Bytes != 0 {
		t.Fatalf("cache size after the clear = %+v", empty)
	}
	// Two cached copies and the stale picture; the used and the fresh pictures stay.
	wantBytes := int64(len(ghostPicture) + len(stalePicture) + len(stalePicture))
	if response.Files != 3 || response.FreedBytes != wantBytes {
		t.Fatalf("clear = %+v; want 3 files, %d bytes", response, wantBytes)
	}
	cached, err := filepath.Glob(filepath.Join(runtime.attachments, "media-*"))
	if err != nil || len(cached) != 0 {
		t.Fatalf("cache files left: %v, %v", cached, err)
	}
	for name, kept := range map[string]bool{
		"used avatar": exists(avatarFile(runtime, ghostPicture)), "fresh avatar": exists(avatarFile(runtime, freshPicture)),
		"file in flight": exists(inFlight),
	} {
		if !kept {
			t.Errorf("the %s was removed", name)
		}
	}
	if exists(avatarFile(runtime, stalePicture)) {
		t.Error("the unused avatar picture was kept")
	}
	var owed int
	if err := runtime.db.QueryRow(`SELECT count(*) FROM sync_queue WHERE state = 'queued'`).Scan(&owed); err != nil || owed != 1 {
		t.Errorf("queued uploads = %d, %v", owed, err)
	}
	// Nothing is left to free, and a cleared picture is read again from the kept file.
	if again := callNative[clearMediaCacheResponse](t, runtime, "clearMediaCache", nativeRequest(t, runtime, nil)); again.Files != 0 || again.FreedBytes != 0 {
		t.Errorf("second clear = %+v", again)
	}
	expectMediaFile(t, runtime, hints, ghostHandle, "image/png", ghostPicture)
}

func TestClearingTheCacheOfAClosedConnectionIsRefused(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "instagram")
	request := nativeRequest(t, runtime, nil)
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.Call("clearMediaCache", request); err == nil {
		t.Fatal("a closed connection cleared its cache")
	}
	if _, err := runtime.Call("readMediaCacheSize", request); err == nil {
		t.Fatal("a closed connection read its cache size")
	}
	if _, err := runtime.Call("clearMediaCache", strings.Replace(request, runtime.generation, strings.Repeat("0", 48), 1)); err == nil {
		t.Fatal("a stale generation cleared a cache")
	}
}

func TestOpeningSweepsTheAvatarPicturesNothingUsesAnyMore(t *testing.T) {
	directory, path := protectedConnector(t, classUntilFirstUnlock)
	first, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	pictures := map[string][]byte{}
	for name, fill := range map[string]color.RGBA{
		"ghost": {0x20, 0x4d, 0x75, 0xff}, "portal": {0x30, 0x60, 0x90, 0xff}, "profile": {0x40, 0x70, 0xa0, 0xff},
		"stale": {0xd9, 0x4f, 0x70, 0xff}, "fresh": {0x10, 0x90, 0x30, 0xff},
	} {
		pictures[name] = drawPNG(t, fill, 32+len(name))
	}
	handles := map[string]string{}
	for name, picture := range pictures {
		handles[name] = keptAvatar(t, first, picture)
	}
	giveGhostAvatar(t, first, "100000000021", handles["ghost"])
	givePortalAvatar(t, first, "200000000021", handles["portal"])
	// A person's avatar the local adapter keeps in its own profile row (SetAvatarURL).
	if err := first.bridge.Matrix.GhostIntent(networkid.UserID("100000000022")).SetAvatarURL(ctx, id.ContentURIString(handles["profile"])); err != nil {
		t.Fatal(err)
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"ghost", "portal", "profile", "stale"} {
		ageFile(t, filepath.Join(directory, "avatars", "instagram", hex.EncodeToString(sumOf(pictures[name]))))
	}
	// A picture a crash left half written is not a finished one: only Open's own cleanup removes it.
	second, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	for name, want := range map[string]bool{"ghost": true, "portal": true, "profile": true, "stale": false, "fresh": true} {
		if got := exists(avatarFile(second, pictures[name])); got != want {
			t.Errorf("kept picture of %s present = %v, want %v", name, got, want)
		}
	}
}

func sumOf(data []byte) []byte {
	sum := sha256.Sum256(data)
	return sum[:]
}

func TestAPictureKeptAgainIsNotSweptBeforeABridgeRowNamesIt(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "instagram")
	picture := drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 48)
	keptAvatar(t, runtime, picture)
	// Kept long ago and used by nothing now; then a ghost's avatar changes back to it.
	ageFile(t, avatarFile(runtime, picture))
	keptAvatar(t, runtime, picture)
	response := callNative[clearMediaCacheResponse](t, runtime, "clearMediaCache", nativeRequest(t, runtime, nil))
	if response.Files != 0 || !exists(avatarFile(runtime, picture)) {
		t.Fatalf("a picture kept again was swept before its row was saved: %+v", response)
	}
}
