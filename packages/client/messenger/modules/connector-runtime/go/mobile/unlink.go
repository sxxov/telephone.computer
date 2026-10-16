package mobile

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"

	devicesync "telephone.computer/connector-runtime/sync"
)

// Unlinking an account and erasing the connector (M10, U09). A connector
// database holds at most one source account (the login calls refuse a second
// one), so unlinking the account is ending its connector: the sync service
// stops and gives back its upload locks, bridgev2 logs the account out at
// the source, and the runtime closes and removes what the account left: the
// database content (the source session and keys are rows of it), the kept
// avatars and the attachment cache. A later open finds an empty database and
// links afresh. The connection handle ends with the call, and the app closes
// the connector so the native layer drops it.

var errUnlinkRefused = errors.New("account is not the one linked here")

// nativeUnlinkAccount unlinks the one linked account named by the request.
func (runtime *Runtime) nativeUnlinkAccount(request unlinkAccountRequest) (unlinkAccountResponse, error) {
	if _, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation); err != nil {
		return unlinkAccountResponse{}, err
	}
	logins := runtime.bridge.GetAllCachedUserLogins()
	if len(logins) != 1 || logins[0].ID != networkid.UserLoginID(request.AccountID) {
		return unlinkAccountResponse{}, errUnlinkRefused
	}
	count, err := runtime.erase(logins)
	return unlinkAccountResponse{UnlinkedAccounts: count}, err
}

// nativeEraseLocalData logs every account out and erases the connector: the
// account's deletion runs it for each network (P3-15).
func (runtime *Runtime) nativeEraseLocalData(request eraseLocalDataRequest) (eraseLocalDataResponse, error) {
	if _, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation); err != nil {
		return eraseLocalDataResponse{}, err
	}
	count, err := runtime.erase(runtime.bridge.GetAllCachedUserLogins())
	return eraseLocalDataResponse{UnlinkedAccounts: count}, err
}

// erase ends the connector: it stops the sync service (which gives back the
// upload locks through the API's lock release), logs each login out, and
// closes the runtime with its files to be removed. It answers once the
// removal finished or nativeUnlinkTimeoutMs passed; the removal then
// finishes in the background.
func (runtime *Runtime) erase(logins []*bridgev2.UserLogin) (int64, error) {
	started := time.Now()
	runtime.mu.Lock()
	if runtime.closed || runtime.eraseOnClose {
		runtime.mu.Unlock()
		return 0, errors.New("stale or foreign local connector handle")
	}
	runtime.eraseOnClose = true
	runtime.mu.Unlock()
	runtime.StopSync()
	for _, login := range logins {
		runtime.logout(login, nativeUnlinkLogoutTimeoutMs*time.Millisecond)
	}
	left := max(nativeUnlinkTimeoutMs*time.Millisecond-time.Since(started), time.Second)
	if err := runtime.closeWithin(left); err != nil {
		mediaLog(runtime.network)("unlink.erase", devicesync.Fields{"state": "failed", "durationMs": time.Since(started).Milliseconds()})
		return 0, fmt.Errorf("erase the connector: %w", err)
	}
	mediaLog(runtime.network)("unlink.erase", devicesync.Fields{
		"state": "erased", "count": len(logins), "durationMs": time.Since(started).Milliseconds(),
	})
	return int64(len(logins)), nil
}

// logout logs one account out at the source through bridgev2, which also
// disconnects it and deletes its login. A source that does not answer in
// nativeUnlinkLogoutTimeoutMs is left: the phone forgets the account anyway,
// and the person can remove the device in the source's own app.
func (runtime *Runtime) logout(login *bridgev2.UserLogin, within time.Duration) {
	ctx, cancel := context.WithTimeout(context.Background(), within)
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		login.Logout(ctx)
	}()
	state := "logged_out"
	select {
	case <-done:
	case <-ctx.Done():
		state = "timed_out"
	}
	mediaLog(runtime.network)("unlink.logout", devicesync.Fields{"state": state})
}

// pinDatabase takes the database pool's one connection for the erase, before
// the bridge stops: a statement a bridgev2 goroutine still runs (the state
// queue writes the logged-out state after the logout returns) finishes first,
// and once the pool closes none can start. The bridge's own stop closes the
// pool.
func (runtime *Runtime) pinDatabase() (*sql.Conn, error) {
	ctx, cancel := context.WithTimeout(context.Background(), nativeUnlinkTimeoutMs*time.Millisecond)
	defer cancel()
	conn, err := runtime.db.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("take the connector database for the erase: %w", err)
	}
	return conn, nil
}

// eraseData removes the account's files once the pool is closed. Closing the
// pinned connection is what closes SQLite's last writer, which checkpoints
// and drops the write-ahead log; so nothing can write the file again when it
// is emptied. The database file itself stays: the native layer made it and
// protects it (class, mode, backup exclusion), and a later open starts empty.
func (runtime *Runtime) eraseData(last *sql.Conn, pinErr error) error {
	if pinErr != nil {
		return pinErr
	}
	closeErr := last.Close()
	return errors.Join(closeErr, runtime.eraseFiles())
}

// eraseFiles empties the database file, removes its sidecars, and removes
// the avatars and the attachment cache.
func (runtime *Runtime) eraseFiles() error {
	var failures []error
	for _, suffix := range []string{"-wal", "-shm", "-journal"} {
		if err := os.Remove(runtime.databasePath + suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			failures = append(failures, err)
		}
	}
	if err := os.Truncate(runtime.databasePath, 0); err != nil {
		failures = append(failures, err)
	}
	for _, directory := range []string{runtime.attachments, runtime.avatars} {
		if err := os.RemoveAll(directory); err != nil {
			failures = append(failures, err)
		}
		// The folder above holds one directory per network; drop it with the last.
		if err := os.Remove(filepath.Dir(directory)); err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, syscall.ENOTEMPTY) {
			failures = append(failures, err)
		}
	}
	return errors.Join(failures...)
}
