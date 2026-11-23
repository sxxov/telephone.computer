package bridge

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"syscall"

	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"telephone.computer/shared/sensitive"
)

// DownloadMedia reads a file the user sends from this device, which the outbox's message event names (fileURI), from
// the outbox's media directory (openStaged), for the network's connector to upload. Any other media is the network's,
// and refused (errNoMedia). An error can quote the file's name, so it is a sensitive.Err.
func (i *intent) DownloadMedia(_ context.Context, uri id.ContentURIString, _ *event.EncryptedFileInfo) ([]byte,
	error,
) {
	name, ok := fileOf(uri)
	if !ok {
		return nil, errNoMedia
	}
	file, err := openStaged(i.c.media, name)
	if err != nil {
		return nil, sensitive.NewErr(err)
	}
	data, err := io.ReadAll(file)
	if err := errors.Join(err, file.Close()); err != nil {
		return nil, sensitive.NewErr(err)
	}
	return data, nil
}

// errNotStaged is a file the outbox refuses to send: not one regular file in its media directory.
var errNotStaged = errors.New("not a regular file in the outbox's media directory")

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
