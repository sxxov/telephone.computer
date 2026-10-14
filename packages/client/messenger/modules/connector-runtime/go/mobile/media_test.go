package mobile

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/mediaproxy"

	devicesync "telephone.computer/connector-runtime/sync"
)

// mediaSource is a source for mediaReads: each fetch writes a file of the
// handle's size, unless the test made it fail or hold.
type mediaSource struct {
	mu       sync.Mutex
	size     int64
	fetches  map[string]int
	failures map[string]error
	hold     chan struct{}
	started  chan string
	inFlight int
	maxSeen  int
}

func newMediaSource(size int64) *mediaSource {
	return &mediaSource{size: size, fetches: map[string]int{}, failures: map[string]error{}, started: make(chan string, 16)}
}

func (source *mediaSource) fetch(ctx context.Context, handle, dir string, _ int64) (mediaFile, error) {
	source.mu.Lock()
	source.fetches[handle]++
	failure := source.failures[handle]
	delete(source.failures, handle)
	source.inFlight++
	source.maxSeen = max(source.maxSeen, source.inFlight)
	hold := source.hold
	source.mu.Unlock()
	defer func() {
		source.mu.Lock()
		source.inFlight--
		source.mu.Unlock()
	}()
	source.started <- handle
	if hold != nil {
		select {
		case <-hold:
		case <-ctx.Done():
			return mediaFile{}, ctx.Err()
		}
	}
	if failure != nil {
		return mediaFile{}, failure
	}
	path := filepath.Join(dir, "media-"+handle)
	if err := os.WriteFile(path, bytes.Repeat([]byte{1}, int(source.size)), 0o600); err != nil {
		return mediaFile{}, err
	}
	return mediaFile{path: path, mime: "image/png", size: source.size}, nil
}

func (source *mediaSource) count(handle string) int {
	source.mu.Lock()
	defer source.mu.Unlock()
	return source.fetches[handle]
}

type mediaRig struct {
	reads  *mediaReads
	source *mediaSource
	ended  chan string
}

func newMediaRig(t *testing.T, limits mediaLimits) mediaRig {
	t.Helper()
	source := newMediaSource(100)
	ended := make(chan string, 16)
	reads := newMediaReads(t.TempDir(), limits, source.fetch, func(handle string) { ended <- handle },
		func(string, devicesync.Fields) {})
	t.Cleanup(reads.close)
	return mediaRig{reads: reads, source: source, ended: ended}
}

func (rig mediaRig) await(t *testing.T, handle string) {
	t.Helper()
	select {
	case got := <-rig.ended:
		if got != handle {
			t.Fatalf("media hint for %s, want %s", got, handle)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("no media hint for %s", handle)
	}
}

func (rig mediaRig) readReady(t *testing.T, handle string) string {
	t.Helper()
	if response := rig.reads.read(handle); response.State != mediaLoading {
		t.Fatalf("first read of %s: %+v", handle, response)
	}
	rig.await(t, handle)
	response := rig.reads.read(handle)
	if response.State != mediaReady || response.Uri == nil || response.Mime == nil || *response.Mime != "image/png" {
		t.Fatalf("read of %s after its hint: %+v", handle, response)
	}
	location, err := url.Parse(*response.Uri)
	if err != nil {
		t.Fatal(err)
	}
	return location.Path
}

var testMediaLimits = mediaLimits{fileBytes: 1000, cacheBytes: 250, concurrent: 2, timeout: 5 * time.Second}

func TestMediaReadsFetchOnceAndKeepTheFileUntilTheCacheNeedsTheRoom(t *testing.T) {
	rig := newMediaRig(t, testMediaLimits)
	first := rig.readReady(t, "a")
	if again := rig.reads.read("a"); again.State != mediaReady || rig.source.count("a") != 1 {
		t.Fatalf("a ready file was fetched again: %+v, %d fetches", again, rig.source.count("a"))
	}
	rig.readReady(t, "b")
	// Reading a again makes b the least recently read.
	rig.reads.read("a")
	rig.readReady(t, "c")
	// 300 bytes pass the 250-byte cache: b's file goes, a's and c's stay.
	if _, err := os.Stat(first); err != nil {
		t.Fatalf("the recently read file went: %v", err)
	}
	if response := rig.reads.read("b"); response.State != mediaLoading {
		t.Fatalf("an evicted file still read as %+v", response)
	}
	rig.await(t, "b")
	if rig.source.count("b") != 2 || rig.reads.read("b").State != mediaReady {
		t.Fatalf("an evicted file was not fetched again: %d fetches", rig.source.count("b"))
	}
}

func TestMediaReadsRunAtMostTheBoundAtOnce(t *testing.T) {
	rig := newMediaRig(t, testMediaLimits)
	rig.source.hold = make(chan struct{})
	handles := []string{"a", "b", "c", "d", "e"}
	for _, handle := range handles {
		if response := rig.reads.read(handle); response.State != mediaLoading {
			t.Fatalf("read %s: %+v", handle, response)
		}
	}
	<-rig.source.started
	<-rig.source.started
	select {
	case handle := <-rig.source.started:
		t.Fatalf("a third download (%s) started past the bound of two", handle)
	case <-time.After(100 * time.Millisecond):
	}
	close(rig.source.hold)
	for range handles {
		<-rig.ended
	}
	if rig.source.maxSeen != 2 {
		t.Fatalf("downloads at once = %d, want 2", rig.source.maxSeen)
	}
}

func TestMediaReadsAnswerWhyOnceThenTryTheSourceAgain(t *testing.T) {
	rig := newMediaRig(t, testMediaLimits)
	rig.source.failures["a"] = errMediaTooLarge
	rig.reads.read("a")
	rig.await(t, "a")
	if response := rig.reads.read("a"); response.State != mediaUnavailable || response.Code == nil || *response.Code != "too_large" {
		t.Fatalf("a refused download read as %+v", response)
	}
	path := rig.readReady(t, "a")
	// A file the cache lost is fetched again.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if response := rig.reads.read("a"); response.State != mediaLoading {
		t.Fatalf("a lost file read as %+v", response)
	}
	rig.await(t, "a")
	if rig.source.count("a") != 3 {
		t.Fatalf("fetches = %d, want 3", rig.source.count("a"))
	}
}

func TestMediaReadsCloseStopsTheDownloads(t *testing.T) {
	rig := newMediaRig(t, mediaLimits{fileBytes: 1000, cacheBytes: 1000, concurrent: 1, timeout: time.Minute})
	rig.source.hold = make(chan struct{})
	rig.reads.read("a")
	rig.reads.read("b")
	<-rig.source.started
	rig.reads.close()
	if response := rig.reads.read("a"); response.State != mediaUnavailable {
		t.Fatalf("a read after close: %+v", response)
	}
	select {
	case handle := <-rig.ended:
		t.Fatalf("a hint for %s after close", handle)
	default:
	}
	// One download ran; the one waiting for its turn never started.
	if fetches := rig.source.count("a") + rig.source.count("b"); fetches != 1 {
		t.Fatalf("%d downloads started, want the one running at close", fetches)
	}
}

func TestWriteMediaFileBoundsTheSizeAndReadsTheType(t *testing.T) {
	dir := t.TempDir()
	handle := "mxc://telephone.computer.local/" + strings.Repeat("ab", 24)
	data := func(size int, declared int64) mediaproxy.GetMediaResponse {
		return &mediaproxy.GetMediaResponseData{Reader: io.NopCloser(bytes.NewReader(bytes.Repeat([]byte{1}, size))), ContentLength: declared}
	}
	for name, response := range map[string]mediaproxy.GetMediaResponse{
		"declared too large":   data(10, 10),
		"undeclared too large": data(10, -1),
		"source file too large": &mediaproxy.GetMediaResponseFile{Callback: func(file *os.File) (*mediaproxy.FileMeta, error) {
			_, err := file.Write(make([]byte, 10))
			return &mediaproxy.FileMeta{}, err
		}},
	} {
		if _, err := writeMediaFile(response, dir, handle, 5); !errors.Is(err, errMediaTooLarge) {
			t.Errorf("%s: %v, want too large", name, err)
		}
	}
	png := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 32)...)
	file, err := writeMediaFile(&mediaproxy.GetMediaResponseFile{Callback: func(file *os.File) (*mediaproxy.FileMeta, error) {
		_, err := file.Write(png)
		return &mediaproxy.FileMeta{}, err
	}}, dir, handle, 1000)
	if err != nil || file.mime != "image/png" || file.size != int64(len(png)) || filepath.Base(file.path) != "media-"+strings.Repeat("ab", 24) {
		t.Fatalf("written file: %+v, %v", file, err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("cache holds %d files, want only the kept one (%v)", len(entries), err)
	}
}

func TestMediaCodeNamesWhyAReadFailed(t *testing.T) {
	for want, err := range map[string]error{
		"too_large":      fmt.Errorf("wrapped: %w", errMediaTooLarge),
		"unsupported":    errors.Join(errMediaUnsupported, errors.New("unknown handle")),
		"source_offline": fmt.Errorf("%w: login gone", bridgev2.ErrNotLoggedIn),
		"timed_out":      context.DeadlineExceeded,
		"gone":           wa.ErrReloadNeeded,
		"failed":         errors.New("socket closed"),
	} {
		if got := mediaCode(err); got != want {
			t.Errorf("mediaCode(%v) = %q, want %q", err, got, want)
		}
	}
	for _, err := range []error{mautrix.MNotFound.WithMessage("Avatar is no longer available"), whatsmeow.ErrMediaDownloadFailedWith404,
		fmt.Errorf("download: %w", whatsmeow.ErrMediaDownloadFailedWith410)} {
		if got := mediaCode(err); got != "gone" {
			t.Errorf("mediaCode(%v) = %q, want gone", err, got)
		}
	}
	if mediaCode(nil) != "" {
		t.Error("a download that gave a file has a code")
	}
}

func TestReadMediaRefusesMalformedHandlesAndAnswersUnknownOnesUnsupported(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	for _, handle := range []string{"", "mxc://telephone.computer.local/" + strings.Repeat("A", 48), "mxc://elsewhere.example/" + strings.Repeat("a", 48), "file:///etc/hosts"} {
		if _, err := runtime.Call("readMedia", nativeRequest(t, runtime, map[string]any{"handle": handle})); !errors.Is(err, errNativeRequest) {
			t.Errorf("handle %q: %v, want an invalid request", handle, err)
		}
	}
	if _, err := runtime.Call("readMedia", nativeRequest(t, runtime, map[string]any{"handle": "mxc://telephone.computer.local/" + strings.Repeat("a", 48), "generation": "stale"})); err == nil {
		t.Error("a stale connection read media")
	}
	hints := &mediaHints{handles: make(chan string, 4), chats: make(chan struct{}, 1)}
	runtime.SetLocalChangeSink(hints)
	unknown := "mxc://telephone.computer.local/" + strings.Repeat("a", 48)
	if response := readMediaBack(t, runtime, hints, unknown); response.State != mediaUnavailable || *response.Code != "unsupported" {
		t.Fatalf("an unknown handle read as %+v", response)
	}
}
