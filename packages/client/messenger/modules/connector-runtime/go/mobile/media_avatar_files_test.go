package mobile

import (
	"context"
	"image/color"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"

	"telephone.computer/connector-runtime/localmatrix"
)

// The pictures of avatars that Messenger and Instagram give only as a
// download (M3f) are kept in files of their own, which stay private, keep
// the connector directory's protection class, and survive the connector
// reopening: the attachment cache is emptied at each open, but a kept
// picture is the only copy.
func TestAKeptAvatarStaysProtectedAndReadsAfterTheConnectorReopens(t *testing.T) {
	previous := syscall.Umask(0)
	defer syscall.Umask(previous)
	directory, path := protectedConnector(t, classUntilFirstUnlock)
	ctx := context.Background()
	picture := drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 48)

	// A picture a crash left half written does not stay.
	unfinished := filepath.Join(directory, "avatars", "instagram", "avatar-123456")
	if err := os.MkdirAll(filepath.Dir(unfinished), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(unfinished, []byte("half a pic"), 0o644); err != nil {
		t.Fatal(err)
	}
	first, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(unfinished); !os.IsNotExist(err) {
		t.Errorf("an unfinished avatar file survived Open: %v", err)
	}
	hints := &mediaHints{handles: make(chan string, 16), chats: make(chan struct{}, 1)}
	first.SetLocalChangeSink(hints)
	intent := first.bridge.Matrix.GhostIntent(networkid.UserID("100000000021"))
	// bridgev2 reuploads an avatar with no room; a message attachment names
	// its room, and an oversized or empty picture is refused.
	if _, _, err := intent.UploadMedia(ctx, id.RoomID("!room:"+localmatrix.ServerName), picture, "photo.png", "image/png"); err == nil {
		t.Error("an upload for a room was accepted")
	}
	for _, refused := range [][]byte{nil, make([]byte, nativeMediaMaxBytes+1)} {
		if _, _, err := intent.UploadMedia(ctx, "", refused, "avatar", "image/png"); err == nil {
			t.Errorf("an avatar of %d bytes was accepted", len(refused))
		}
	}
	uri, _, err := intent.UploadMedia(ctx, "", picture, "avatar.png", "image/png")
	if err != nil {
		t.Fatal(err)
	}
	handle := string(uri)
	expectMediaFile(t, first, hints, handle, "image/png", picture)
	// The same picture is the same handle.
	again, _, err := first.bridge.Matrix.GhostIntent(networkid.UserID("100000000022")).UploadMedia(ctx, "", picture, "avatar.png", "image/png")
	if err != nil || again != uri {
		t.Errorf("the same picture became %q, %v; want %q", again, err, uri)
	}

	kept, err := filepath.Glob(filepath.Join(directory, "avatars", "instagram", "*"))
	if err != nil || len(kept) != 1 {
		t.Fatalf("kept avatar files = %v, %v", kept, err)
	}
	checkProtected(t, kept[0], 0o600, classUntilFirstUnlock)
	for _, folder := range []string{filepath.Join(directory, "avatars"), filepath.Dir(kept[0])} {
		checkProtected(t, folder, fs.ModeDir|0o700, classUntilFirstUnlock)
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}

	second, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	hints = &mediaHints{handles: make(chan string, 16), chats: make(chan struct{}, 1)}
	second.SetLocalChangeSink(hints)
	expectMediaFile(t, second, hints, handle, "image/png", picture)
	if err := second.Close(); err != nil {
		t.Fatal(err)
	}

	// A handle whose file is gone reads as gone.
	if err := os.Remove(kept[0]); err != nil {
		t.Fatal(err)
	}
	third, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer third.Close()
	hints = &mediaHints{handles: make(chan string, 16), chats: make(chan struct{}, 1)}
	third.SetLocalChangeSink(hints)
	if response := readMediaBack(t, third, hints, handle); response.State != mediaUnavailable || response.Code == nil || *response.Code != "gone" {
		t.Errorf("a kept avatar whose file is gone read as %+v", response)
	}
}
