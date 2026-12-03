package server_test

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/server/harness/host"
	"telephone.computer/server/store/control"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/database"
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
