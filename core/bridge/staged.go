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
	"strings"
	"syscall"

	"maunium.net/go/mautrix/id"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// errNotStaged is a file the outbox refuses to send: not one regular file in its media directory.
var errNotStaged = errors.New("not a regular file in the outbox's media directory")

// StagedLimit is the largest file the outbox stages. A connector can read a staged file whole (DownloadMedia) and its
// upload copy it, so the limit bounds the memory a send takes; it is under every network's own limit, which bridgev2
// checks as the file goes.
const StagedLimit = 100 << 20

var (
	// errStagedTooLarge is a file larger than the outbox stages (Connector.stagedLimit).
	errStagedTooLarge = errors.New("the file is larger than the outbox stages")
	// errStagedTwice is a send of a staged file another send took (takeStaged).
	errStagedTwice = errors.New("the staged file goes with another send")
)

// takenPrefix begins the name a send takes its staged file under (takeStaged). WriteStaged's names are rand.Text's,
// upper case, so none begins with it, and a send naming a taken file is refused before it can move the file away.
const takenPrefix = "send-"

// copyPrefix begins the name of a staged file's copy that a network's connector may rewrite (copyStaged). As with
// takenPrefix, none of WriteStaged's names begins with it, and a send naming a copy is refused.
const copyPrefix = "copy-"

// WriteStaged writes the file src streams into the outbox's media directory under a name of its own, fresh each time,
// and returns the name, an OutboxFile's Staged. It is the one way a file to send enters the directory, so no two sends
// share a file; the one other file written there is a connector's copy of one (copyStaged). It reads a stream, an
// open file or a picker's, never a path. A file larger than the limit is not staged, and fits is false with no error:
// a refusal of the user's file. An error can quote the stream's source, so it is a sensitive.Err. A file it does not
// stage leaves nothing there.
func (c *Connector) WriteStaged(src io.Reader) (name string, fits bool, err error) {
	root, err := os.OpenRoot(c.media)
	if err != nil {
		return "", false, sensitive.WrapErr(err)
	}
	name = rand.Text()
	written := writeStagedFile(root, name, src, c.stagedLimit)
	fits = !errors.Is(written, errStagedTooLarge)
	if written != nil {
		if removed := root.Remove(name); !errors.Is(removed, fs.ErrNotExist) {
			err = removed
		}
		if fits {
			err = errors.Join(written, err)
		}
	}
	if err = errors.Join(err, root.Close()); err != nil || !fits {
		return "", fits, sensitive.WrapErr(err)
	}
	return name, true, nil
}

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

// takeStaged moves the staged file named name in the media directory to a name of the send command's own, and returns
// that name for the send's row to name: a rename is one step, so of any sends naming one staged file only the first
// finds it, and the others are refused (errStagedTwice), even while the first leaves the outbox and its file is
// deleted. A taken name is never taken again. The caller deletes the taken file if it writes no send for it. An error
// other than a refusal can quote both names, so it is a sensitive.Err.
func (c *Connector) takeStaged(ctx context.Context, name string, command id.EventID) (string, error) {
	if !isStagedName(name) {
		return "", errNotStaged
	} else if strings.HasPrefix(name, takenPrefix) || strings.HasPrefix(name, copyPrefix) {
		return "", errStagedTwice
	}
	root, err := os.OpenRoot(c.media)
	if err != nil {
		return "", sensitive.WrapErr(err)
	}
	taken := takenPrefix + digest.Sum(digest.TakenFile, string(command))
	renamed := root.Rename(name, taken)
	if err := root.Close(); err != nil {
		// The rename stands or not as it answered; the handle only leaks.
		c.log.ErrorContext(ctx, "the media directory did not close", logging.Attr.LogErrClass(err))
	}
	if errors.Is(renamed, fs.ErrNotExist) {
		return "", errStagedTwice
	} else if renamed != nil {
		return "", sensitive.WrapErr(renamed)
	}
	return taken, nil
}

// isStagedName reports whether name can be a file's name in the media directory: a bare name, with no path in it.
func isStagedName(name string) bool {
	return name != "" && filepath.Base(name) == name && filepath.IsLocal(name)
}

// openStaged opens the file named name in the directory media, for the outbox to send: a regular file there, and
// nothing else. A name with a path in it, a symlink, and a device or a pipe, which a read never ends, are refused
// (errNotStaged); os.Root refuses any way out of the directory. The file opens without blocking, so a pipe put in its
// place after the check cannot hold the open, and is refused once open.
func openStaged(media, name string) (file *os.File, err error) {
	if !isStagedName(name) {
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

// copyStaged copies the open staged file staged, which it closes, to a new file of its own in the media directory, and
// returns the copy open for reading and writing at its start, with the function that closes and deletes it. A death
// before the delete leaves the copy to SweepStaged.
func copyStaged(media string, staged *os.File) (*os.File, func() error, error) {
	root, err := os.OpenRoot(media)
	if err != nil {
		return nil, nil, errors.Join(err, staged.Close())
	}
	name := copyPrefix + rand.Text()
	file, err := root.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return nil, nil, errors.Join(err, staged.Close(), root.Close())
	}
	release := func() error { return errors.Join(file.Close(), root.Remove(name), root.Close()) }
	_, err = io.Copy(file, staged)
	if err = errors.Join(err, staged.Close()); err == nil {
		_, err = file.Seek(0, io.SeekStart)
	}
	if err != nil {
		return nil, nil, errors.Join(err, release())
	}
	return file, release, nil
}

// readStagedName returns the name in the media directory of the file the send of row rowid names, or "" for none. A
// rowid that names no row fails with sql.ErrNoRows.
func readStagedName(ctx context.Context, q *coredb.Queries, rowid int64) (string, error) {
	media, err := q.SendMedia(ctx, rowid)
	if err != nil {
		return "", err
	}
	return parseStagedName(media)
}

// parseStagedName returns the name in the media directory of the file a send's row's media (media_json) names, or ""
// for none.
func parseStagedName(media string) (string, error) {
	if media == "" {
		return "", nil
	}
	var content struct {
		URL id.ContentURIString `json:"url"`
	}
	if err := json.Unmarshal([]byte(media), &content); err != nil {
		// A decoder's error can quote the media it read.
		return "", sensitive.WrapErr(err)
	}
	name, _ := parseFileURI(content.URL)
	return name, nil
}

// commitThenDeleteStaged runs fn in commit's transaction (Connector.write or Connector.erase) and, once it has
// committed, deletes the staged files fn named: a file goes only after the write that let its send go from the outbox,
// so a write that fails leaves every file its rows still name.
func (c *Connector) commitThenDeleteStaged(ctx context.Context,
	commit func(context.Context, string, func(*coredb.Queries) error) error, what string,
	fn func(*coredb.Queries) ([]string, error),
) error {
	var staged []string
	err := commit(ctx, what, func(q *coredb.Queries) (err error) {
		staged, err = fn(q)
		return err
	})
	if err == nil {
		c.deleteStaged(ctx, staged...)
	}
	return err
}

// deleteStaged deletes the staged files named, in the media directory, of sends sent, failed for good or erased; ""
// names none. A file left behind is logged, and goes as the core next starts (SweepStaged).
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

// SweepStaged deletes each file in the media directory that no send names, of those in the outbox and those the user
// can Retry (store.ReadRetryableStatuses): one whose send left the outbox and whose delete failed, one staged for a
// send the process died before writing, and a connector's copy of one (copyStaged) the process died holding. The
// lifecycle calls it once per core, as it starts and before any send can
// stage a file: a file the app stages before the core opens would go too, and the app stages a file only to send it.
func (c *Connector) SweepStaged(ctx context.Context) {
	kept := map[string]bool{}
	failed, unknown := store.ReadRetryableStatuses()
	err := c.store.Read(ctx, func(q *coredb.Queries) error {
		sends, err := q.ListStagedSends(ctx, coredb.ListStagedSendsParams{Failed: failed, Unknown: unknown})
		for _, media := range sends {
			name, decoded := parseStagedName(media)
			kept[name], err = true, errors.Join(err, decoded)
		}
		return err
	})
	if err != nil {
		// Without the names the sends keep, no file is known to be let go.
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
