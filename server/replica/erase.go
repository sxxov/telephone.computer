package replica

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"

	"telephone.computer/server/store"
)

// Erase erases user's tenant file (RFC §7.7), the one way a user's data leaves the volume and the bucket. Holding the
// lock on its key, so a pass copying the file finishes first and the next finds no file, it removes the bucket's copy,
// then the file's side files and the file last. A file still present means its erasure is unfinished, and Erase again
// finishes it. Nothing may hold the file open: the boot erases before it serves, and account deletion's deferred steps
// close the file's handles first.
func (r *Replica) Erase(ctx context.Context, user string) error {
	key := FormatTenantKey(user)
	unlock, err := r.lock(ctx, key)
	if err != nil {
		return err
	}
	defer unlock()
	if err := r.bucket.remove(ctx, key); err != nil {
		return fmt.Errorf("remove the copy: %w", err)
	}
	file := store.FormatTenantFilePath(r.dir, user)
	wal, shm := store.ListSideFiles(file)
	for _, p := range []string{wal, shm, file} {
		if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}
