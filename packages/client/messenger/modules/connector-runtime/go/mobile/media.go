package mobile

import (
	"container/list"
	"context"
	"errors"
	"net/url"
	"os"
	"sync"
	"time"

	devicesync "telephone.computer/connector-runtime/sync"
)

// Media reads (M3d). The sources mint a local content handle for each avatar
// and attachment (direct media) and fetch nothing while they sync; the one
// exception is a Messenger or Instagram avatar, which the source gives only as
// a download, so the adapter fetches and keeps the picture once when it
// changes (M3f, localmatrix/avatar_files.go). The app
// reads one by handle when it is on screen (readMedia): the first read starts
// one download from the source into the protected attachment cache and
// answers loading; when the download ends, an onMediaChange hint names the
// handle, and the next read answers the file or why there is none. The cache
// is emptied whenever the connector opens (attachmentCache).

const (
	mediaReady       = "ready"
	mediaLoading     = "loading"
	mediaUnavailable = "unavailable"
)

// mediaFile is one finished download in the attachment cache.
type mediaFile struct {
	path string
	mime string
	size int64
}

// mediaFetch downloads one handle's media from the source into a file in
// dir of at most maxBytes.
type mediaFetch func(ctx context.Context, handle, dir string, maxBytes int64) (mediaFile, error)

// mediaLimits bound the reads (packages/common/contracts/limits.ts).
type mediaLimits struct {
	fileBytes, cacheBytes int64
	concurrent            int
	timeout               time.Duration
}

type mediaEntry struct {
	state string
	file  mediaFile
	code  string
	// recent is the entry's place in the recency list while it is ready.
	recent *list.Element
}

type mediaReads struct {
	mu      sync.Mutex
	dir     string
	limits  mediaLimits
	fetch   mediaFetch
	ended   func(handle string)
	log     devicesync.Logger
	entries map[string]*mediaEntry
	// recent holds the handles of ready entries, the most recently read first.
	recent *list.List
	bytes  int64
	slots  chan struct{}
	ctx    context.Context
	cancel context.CancelFunc
	active sync.WaitGroup
}

// mediaLog writes media read outcomes as the sync service writes its own,
// with the network named: allowlisted fields only, never content.
func mediaLog(network string) devicesync.Logger {
	log := devicesync.JSONLog(os.Stderr)
	return func(event string, fields devicesync.Fields) {
		fields["network"] = network
		log(event, fields)
	}
}

func newMediaReads(dir string, limits mediaLimits, fetch mediaFetch, ended func(string), log devicesync.Logger) *mediaReads {
	ctx, cancel := context.WithCancel(context.Background())
	return &mediaReads{
		dir: dir, limits: limits, fetch: fetch, ended: ended, log: log,
		entries: make(map[string]*mediaEntry), recent: list.New(),
		slots: make(chan struct{}, limits.concurrent), ctx: ctx, cancel: cancel,
	}
}

// read answers how one handle's media stands, and starts its download when
// no read has, or the last one ended without the file.
func (reads *mediaReads) read(handle string) readMediaResponse {
	reads.mu.Lock()
	defer reads.mu.Unlock()
	if reads.ctx.Err() != nil {
		return unavailableMedia("failed")
	}
	entry := reads.entries[handle]
	if entry != nil && entry.state == mediaReady {
		if _, err := os.Stat(entry.file.path); err == nil {
			reads.recent.MoveToFront(entry.recent)
			return readyMedia(entry.file)
		}
		reads.forget(handle, entry)
		entry = nil
	}
	switch {
	case entry == nil:
		reads.start(handle)
		return readMediaResponse{State: mediaLoading}
	case entry.state == mediaUnavailable:
		// Answered once; the next read asks the source again.
		delete(reads.entries, handle)
		return unavailableMedia(entry.code)
	}
	return readMediaResponse{State: mediaLoading}
}

func readyMedia(file mediaFile) readMediaResponse {
	uri := (&url.URL{Scheme: "file", Path: file.path}).String()
	response := readMediaResponse{State: mediaReady, Uri: &uri}
	if file.mime != "" {
		response.Mime = &file.mime
	}
	return response
}

func unavailableMedia(code string) readMediaResponse {
	return readMediaResponse{State: mediaUnavailable, Code: &code}
}

// start runs one download; at most limits.concurrent run at once and the
// rest wait their turn. Caller holds mu.
func (reads *mediaReads) start(handle string) {
	entry := &mediaEntry{state: mediaLoading}
	reads.entries[handle] = entry
	reads.active.Add(1)
	go reads.download(handle, entry)
}

func (reads *mediaReads) download(handle string, entry *mediaEntry) {
	defer reads.active.Done()
	select {
	case reads.slots <- struct{}{}:
	case <-reads.ctx.Done():
		return
	}
	if reads.ctx.Err() != nil {
		<-reads.slots
		return
	}
	started := time.Now()
	ctx, cancel := context.WithTimeout(reads.ctx, reads.limits.timeout)
	file, err := reads.fetch(ctx, handle, reads.dir, reads.limits.fileBytes)
	cancel()
	<-reads.slots
	code := mediaCode(err)
	if !reads.finish(handle, entry, file, code) {
		return
	}
	state := mediaReady
	if code != "" {
		state = mediaUnavailable
	}
	reads.log("media.read", devicesync.Fields{"state": state, "code": code, "durationMs": time.Since(started).Milliseconds()})
	reads.ended(handle)
}

// finish records a download's end, unless the reads closed meanwhile.
func (reads *mediaReads) finish(handle string, entry *mediaEntry, file mediaFile, code string) bool {
	reads.mu.Lock()
	defer reads.mu.Unlock()
	if reads.ctx.Err() != nil || reads.entries[handle] != entry {
		if code == "" {
			reads.remove(file.path)
		}
		return false
	}
	if code != "" {
		entry.state, entry.code = mediaUnavailable, code
		return true
	}
	entry.state, entry.file = mediaReady, file
	entry.recent = reads.recent.PushFront(handle)
	reads.bytes += file.size
	for reads.bytes > reads.limits.cacheBytes && reads.recent.Len() > 1 {
		oldest := reads.recent.Back().Value.(string)
		reads.forget(oldest, reads.entries[oldest])
	}
	return true
}

// forget drops a ready entry and its file. Caller holds mu.
func (reads *mediaReads) forget(handle string, entry *mediaEntry) {
	reads.recent.Remove(entry.recent)
	delete(reads.entries, handle)
	reads.bytes -= entry.file.size
	reads.remove(entry.file.path)
}

// remove deletes one cache file. One that stays is deleted when the
// connector next opens, which empties the cache.
func (reads *mediaReads) remove(path string) {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		reads.log("media.remove_failed", devicesync.Fields{"code": "remove_failed"})
	}
}

// clear removes every finished download from the cache and says how many
// files and bytes that freed (M10). A download in progress is not a cached
// file yet: it ends as usual. Files that are not entries (a send's, an
// upload's) are never touched, because the cache removes only what it holds.
func (reads *mediaReads) clear() (files int, freed int64) {
	reads.mu.Lock()
	defer reads.mu.Unlock()
	for handle, entry := range reads.entries {
		if entry.state != mediaReady {
			continue
		}
		reads.recent.Remove(entry.recent)
		delete(reads.entries, handle)
		reads.bytes -= entry.file.size
		switch err := os.Remove(entry.file.path); {
		case err == nil:
			files++
			freed += entry.file.size
		case !errors.Is(err, os.ErrNotExist):
			reads.log("media.remove_failed", devicesync.Fields{"code": "remove_failed"})
		}
	}
	return files, freed
}

// size is what clear would remove: the ready files and their bytes.
func (reads *mediaReads) size() (files int, bytes int64) {
	reads.mu.Lock()
	defer reads.mu.Unlock()
	for _, entry := range reads.entries {
		if entry.state == mediaReady {
			files++
			bytes += entry.file.size
		}
	}
	return files, bytes
}

// close stops the downloads and waits for them; their files stay in the
// cache until the connector next opens.
func (reads *mediaReads) close() {
	reads.cancel()
	reads.active.Wait()
}
