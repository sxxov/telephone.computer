package bridge

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"syscall"

	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// DownloadMedia reads a file the user sends from this device, which the outbox's message event names (formatFileURI),
// from the outbox's media directory (openStaged), for the network's connector to upload. Any other media is the
// network's, and refused (errNoMedia). An error can quote the file's name, so it is a sensitive.Err.
func (i *intent) DownloadMedia(_ context.Context, uri id.ContentURIString, _ *event.EncryptedFileInfo) ([]byte,
	error,
) {
	name, ok := parseFileURI(uri)
	if !ok {
		return nil, errNoMedia
	}
	file, err := openStaged(i.c.media, name)
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	data, err := io.ReadAll(file)
	if err := errors.Join(err, file.Close()); err != nil {
		return nil, sensitive.WrapErr(err)
	}
	return data, nil
}

// errNotStaged is a file the outbox refuses to send: not one regular file in its media directory.
var errNotStaged = errors.New("not a regular file in the outbox's media directory")

// defaultStagedLimit is the largest file the outbox stages. DownloadMedia reads a staged file whole and the network's
// upload copies it, so the limit bounds the memory a send takes; it is under every network's own limit, which bridgev2
// checks as the file goes.
const defaultStagedLimit = 100 << 20

var (
	// errStagedTooLarge is a file larger than the outbox stages (Connector.stagedLimit).
	errStagedTooLarge = errors.New("the file is larger than the outbox stages")
	// errStagedTwice is a send of a file that a send in the outbox holds.
	errStagedTwice = errors.New("the staged file goes with another send")
)

// WriteStaged writes the file src streams into the outbox's media directory under a name of its own, fresh each time,
// and returns the name, an OutboxFile's Staged. It is the one way into the directory, so no two sends share a file, and
// it reads a stream, an open file or a picker's, never a path. A file larger than the limit is refused
// (errStagedTooLarge), and a file it does not stage leaves nothing there. An error can quote the stream's source, so it
// is a sensitive.Err.
func (c *Connector) WriteStaged(src io.Reader) (string, error) {
	root, err := os.OpenRoot(c.media)
	if err != nil {
		return "", sensitive.WrapErr(err)
	}
	name := rand.Text()
	if err = writeStagedFile(root, name, src, c.stagedLimit); err != nil {
		if removed := root.Remove(name); !errors.Is(removed, fs.ErrNotExist) {
			err = errors.Join(err, removed)
		}
	}
	if err = errors.Join(err, root.Close()); err != nil {
		return "", sensitive.WrapErr(err)
	}
	return name, nil
}

// writeStagedFile writes src, of at most limit bytes, to a new file named name in root.
func writeStagedFile(root *os.Root, name string, src io.Reader, limit int64) error {
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	n, err := io.Copy(file, io.LimitReader(src, limit+1))
	if err = errors.Join(err, file.Close()); err == nil && n > limit {
		return errStagedTooLarge
	}
	return err
}

// openStaged opens the file named name in the directory media, for the outbox to send: a regular file there, and
// nothing else. A name with a path in it, a symlink, and a device or a pipe, which a read never ends, are refused
// (errNotStaged); os.Root refuses any way out of the directory. The file opens without blocking, so a pipe put in its
// place after the check cannot hold the open, and is refused once open.
func openStaged(media, name string) (file *os.File, err error) {
	if name == "" || filepath.Base(name) != name || !filepath.IsLocal(name) {
		return nil, errNotStaged
	}
	root, err := os.OpenRoot(media)
	if err != nil {
		return nil, err
	}
	defer func() {
		// The file stays open once the directory's handle closes.
		if closed := root.Close(); closed != nil && err == nil {
			file, err = nil, errors.Join(closed, file.Close())
		}
	}()
	if info, err := root.Lstat(name); err != nil || !info.Mode().IsRegular() {
		return nil, errors.Join(errNotStaged, err)
	}
	file, err = root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	if info, err := file.Stat(); err != nil || !info.Mode().IsRegular() {
		return nil, errors.Join(errNotStaged, err, file.Close())
	}
	return file, nil
}

// parseStagedName returns the name in the media directory of the file a send's row's media (media_json) names, or ""
// for none.
func parseStagedName(media string) (string, error) {
	if media == "" {
		return "", nil
	}
	var content event.MessageEventContent
	if err := json.Unmarshal([]byte(media), &content); err != nil {
		// A decoder's error can quote the media it read.
		return "", sensitive.WrapErr(err)
	}
	name, _ := parseFileURI(content.URL)
	return name, nil
}

// deleteStaged deletes the staged files named, in the media directory, of sends that left the outbox; "" names none. A
// file left behind is logged, and goes at the bridge's next start (sweepStaged).
func (c *Connector) deleteStaged(ctx context.Context, names ...string) {
	names = slices.DeleteFunc(names, func(name string) bool { return name == "" })
	if len(names) == 0 {
		return
	}
	root, err := os.OpenRoot(c.media)
	if err == nil {
		for _, name := range names {
			err = errors.Join(err, root.Remove(name))
		}
		err = errors.Join(err, root.Close())
	}
	if err != nil {
		c.log.ErrorContext(ctx, "a sent file was not deleted", logging.Attr.LogErrClass(err))
	}
}

// sweepStaged deletes, as the bridge starts and before any send, each file in the media directory that no send in the
// outbox names: one whose send the restart let go (store's reconcileOutbox), and one staged for a send the process died
// before writing. A file the app stages before the core opens would go too; the app stages a file only to send it.
func (c *Connector) sweepStaged(ctx context.Context) {
	kept := map[string]bool{}
	err := c.store.Read(ctx, func(q *coredb.Queries) error {
		sends, err := q.ListStagedSends(ctx)
		for _, media := range sends {
			name, decoded := parseStagedName(media)
			kept[name], err = true, errors.Join(err, decoded)
		}
		return err
	})
	if err != nil {
		// Without the names the outbox keeps, no file is known to be let go.
		c.log.ErrorContext(ctx, "the staged files were not swept", logging.Attr.LogErrClass(err))
		return
	}
	entries, err := os.ReadDir(c.media)
	if err != nil {
		// A media directory not made holds no file to sweep.
		if !errors.Is(err, fs.ErrNotExist) {
			c.log.ErrorContext(ctx, "the staged files were not swept", logging.Attr.LogErrClass(err))
		}
		return
	}
	var gone []string
	for _, entry := range entries {
		if !kept[entry.Name()] {
			gone = append(gone, entry.Name())
		}
	}
	c.deleteStaged(ctx, gone...)
}
