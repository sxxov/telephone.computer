package server_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"telephone.computer/server/config"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/harness/host"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/tenant"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
)

// The boot migrates every tenant file before it listens: the server is ready only after the last one.
func TestBootMigratesAThousandTenantFilesBeforeServing(t *testing.T) {
	t.Parallel()
	const tenants = 1000
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "tenants"), 0o700); err != nil {
		t.Fatal(err)
	}
	for i := range tenants {
		name := fmt.Sprintf("00000000-0000-4000-8000-%012d.db", i)
		if err := os.WriteFile(filepath.Join(dir, "tenants", name), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	controlFiles, err := database.ListFilesToMigrate(control.Migrations)
	if err != nil {
		t.Fatal(err)
	}
	tenantFiles, err := database.ListFilesToMigrate(tenant.Migrations)
	if err != nil {
		t.Fatal(err)
	}

	env := host.BuildEnvironment(dir, t.TempDir(), nil)
	var log strings.Builder
	ctx, cancel := context.WithCancel(t.Context())
	addrs := make(chan net.Addr, 1)
	done := make(chan error, 1)
	go func() {
		done <- host.Serve(ctx, env, logging.New(&log), func(a net.Addr) { addrs <- a })
	}()
	var addr net.Addr
	select {
	case addr = <-addrs:
	case err := <-done:
		t.Fatalf("boot failed: %v", err)
	}
	res, err := host.NewClient("").Get("http://" + addr.String() + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(res.Body)
	if err != nil || res.Body.Close() != nil || res.StatusCode != http.StatusOK || !strings.HasPrefix(string(body), "volume ") {
		t.Fatalf("healthz answered %d %q, %v", res.StatusCode, body, err)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatalf("the server stopped with %v, want a clean drain", err)
	}

	migrated := fmt.Sprintf(`"msg":"migrated","files":%d,"applied":%d,"erased":0}`, tenants,
		len(controlFiles)+tenants*len(tenantFiles))
	at, serving := strings.Index(log.String(), migrated), strings.Index(log.String(), `"msg":"serving","addr":"127.0.0.1:`)
	if at < 0 || serving < at {
		t.Fatalf("the log should say %s, then that it is serving:\n%s", migrated, log.String())
	}
}

// The boot fails, naming the file, before it listens when a tenant file cannot migrate.
func TestBootFailsBeforeServingWhenAFileCannotMigrate(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	bad := filepath.Join(dir, "tenants", "00000000-0000-4000-8000-000000000001.db")
	if err := os.Mkdir(filepath.Dir(bad), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bad, []byte(strings.Repeat("not a database ", 512)), 0o600); err != nil {
		t.Fatal(err)
	}
	env := host.BuildEnvironment(dir, t.TempDir(), nil)
	served := false
	err := host.Serve(t.Context(), env, logging.New(io.Discard), func(net.Addr) { served = true })
	if err == nil || !strings.Contains(err.Error(), bad) || served {
		t.Fatalf("boot over a corrupt file: %v (served %v), want a failure naming it, before serving", err, served)
	}
}

// leftChat is a chat whose invalidation, of its memories and of its message m1 as a target, a lost process began and
// never finished; leftSpace is the Space whose cached row depends on both.
var (
	leftChat  = suggest.Chat{Owner: "00000000-0000-4000-8000-0000000000e1", Key: "chat-left"}
	leftSpace = "00000000-0000-4000-8000-0000000000e2"
)

// buildLeftEntry is a row of leftSpace's for leftChat's message m1, from a memory of leftChat, at the epochs read.
func buildLeftEntry(epochs suggest.Epochs) suggest.Entry {
	memory := suggest.Dependency{Chat: leftChat, Memory: "memory-left"}
	return suggest.Entry{Key: suggest.Key{Space: leftSpace, Target: suggest.Target{Canonical: leftChat.Key,
		Message: "m1"}, Model: "m", Prompt: "p"}, Generation: time.UnixMilli(1), Epochs: epochs,
		Dependencies: []suggest.Dependency{memory},
		Options:      []suggest.Option{{Text: "left", Memories: []suggest.Dependency{memory}}}}
}

// readLeftEpochs reads, through tx, the epochs a search of leftSpace granted leftChat reads.
func readLeftEpochs(ctx context.Context, tx *sql.Tx) (suggest.Epochs, error) {
	return suggest.ReadEpochs(ctx, tx, buildLeftEntry(suggest.Epochs{}).Target,
		map[string][]string{leftChat.Owner: {leftChat.Key}})
}

// leaveInvalidation makes dir a data directory whose control.db holds leftSpace's row and leftChat's invalidation
// counted in flight, as a process lost between the invalidation's control and tenant steps leaves it.
func leaveInvalidation(ctx context.Context, dir string) error {
	if err := (disk.Volume{}).Build(ctx, dir); err != nil {
		return err
	}
	f, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
	if err != nil {
		return err
	}
	err = f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		if err := q.AddUser(ctx, controldb.AddUserParams{ID: leftChat.Owner, Provider: apiv1.Provider_PROVIDER_DEV,
			Subject: "left", CreatedAt: 1}); err != nil {
			return err
		}
		if err := q.RegisterChat(ctx, controldb.RegisterChatParams{OwnerID: leftChat.Owner, ChatKey: leftChat.Key,
			CanonicalID: leftChat.Key, RegisteredAt: 1}); err != nil {
			return err
		}
		if err := q.AddSpace(ctx, controldb.AddSpaceParams{ID: leftSpace, Name: "Left", Plan: apiv1.Plan_PLAN_TEAM,
			Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		if err := handler.AddMember(ctx, tx, leftSpace, leftChat.Owner, apiv1.Role_ROLE_OWNER, 1); err != nil {
			return err
		}
		// no product code but authz's writes adds an assignment
		if _, err := tx.ExecContext(ctx, "INSERT INTO space_assignments (space_id, owner_id, chat_key, assigned_at) "+
			"VALUES (?, ?, ?, 1)", leftSpace, leftChat.Owner, leftChat.Key); err != nil {
			return err
		}
		// a dated paid period, which the boot keeps with the payment bypass off, as a store's purchase pays
		if _, err := tx.ExecContext(ctx, "INSERT INTO entitlements (space_id, until) VALUES (?, ?)", leftSpace,
			time.Now().Add(24*time.Hour).UnixMilli()); err != nil {
			return err
		}
		if err := suggest.MarkReplyable(ctx, tx, leftChat, []string{"m1"}); err != nil {
			return err
		}
		epochs, err := readLeftEpochs(ctx, tx)
		if err != nil {
			return err
		}
		if wrote, err := suggest.Put(ctx, tx, leftChat.Owner, buildLeftEntry(epochs), time.UnixMilli(1)); err != nil || !wrote {
			return errors.Join(err, errors.New("the row before the invalidation was not written"))
		}
		_, err = suggest.BeginInvalidation(ctx, tx, suggest.Invalidation{Chat: leftChat, Memories: true,
			Messages: []string{"m1"}})
		return err
	})
	return errors.Join(err, f.Close())
}

// The boot finishes every invalidation a lost process left in flight before it serves, whether control.db was left
// on the volume or restored from the bucket: the row depending on it is gone, the count no longer refuses a write,
// and the log says how many counts it cleared, before it says it is serving.
func TestBootFinishesTheInvalidationsALostProcessLeft(t *testing.T) {
	t.Parallel()
	for name, restored := range map[string]bool{"left on the volume": false, "restored from the bucket": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			dir, bucket := t.TempDir(), t.TempDir()
			if err := leaveInvalidation(ctx, dir); err != nil {
				t.Fatal(err)
			}
			if restored {
				if err := replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard)).Sync(ctx); err != nil {
					t.Fatal(err)
				}
				dir = t.TempDir()
			}
			var log strings.Builder
			url, stop, err := host.Boot(host.BuildEnvironment(dir, bucket, nil), &log)
			if err != nil {
				t.Fatal(err)
			}
			if url == "" || stop() != nil {
				t.Fatal("the server did not stop cleanly")
			}
			finished := strings.Index(log.String(), `"msg":"invalidations finished","cleared":2}`)
			if serving := strings.Index(log.String(), `"msg":"serving"`); finished < 0 || serving < finished {
				t.Fatalf("the log should say two counts were cleared, then that it is serving:\n%s", log.String())
			}
			f, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
			if err != nil {
				t.Fatal(err)
			}
			defer func() {
				if err := f.Close(); err != nil {
					t.Error(err)
				}
			}()
			if err := f.Write(ctx, func(tx *sql.Tx) error {
				if _, found, err := suggest.Find(ctx, tx, leftChat.Owner, buildLeftEntry(suggest.Epochs{}).Key); err != nil || found {
					return errors.Join(err, errors.New("the row depending on the left invalidation is still found"))
				}
				epochs, err := readLeftEpochs(ctx, tx)
				if err != nil {
					return err
				}
				if wrote, err := suggest.Put(ctx, tx, leftChat.Owner, buildLeftEntry(epochs), time.UnixMilli(2)); err != nil || !wrote {
					return errors.Join(err, errors.New("a write after the boot was refused"))
				}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		})
	}
}
