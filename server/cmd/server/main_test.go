package main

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

	"telephone.computer/server/logging"
	"telephone.computer/server/store/control"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/migrate"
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
	controlFiles, err := migrate.Files(control.Migrations)
	if err != nil {
		t.Fatal(err)
	}
	tenantFiles, err := migrate.Files(tenant.Migrations)
	if err != nil {
		t.Fatal(err)
	}

	env := map[string]string{"DATA_DIR": dir, "ADDR": "127.0.0.1:0", "REPLICA": "file://" + t.TempDir()}
	var log strings.Builder
	ctx, cancel := context.WithCancel(t.Context())
	addrs := make(chan net.Addr, 1)
	done := make(chan error, 1)
	go func() {
		done <- run(ctx, func(k string) string { return env[k] }, logging.New(&log), func(a net.Addr) { addrs <- a })
	}()
	var addr net.Addr
	select {
	case addr = <-addrs:
	case err := <-done:
		t.Fatalf("boot failed: %v", err)
	}
	res, err := http.Get("http://" + addr.String() + "/healthz")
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
	env := map[string]string{"DATA_DIR": dir, "ADDR": "127.0.0.1:0", "REPLICA": "file://" + t.TempDir()}
	served := false
	err := run(t.Context(), func(k string) string { return env[k] }, logging.New(io.Discard), func(net.Addr) { served = true })
	if err == nil || !strings.Contains(err.Error(), bad) || served {
		t.Fatalf("boot over a corrupt file: %v (served %v), want a failure naming it, before serving", err, served)
	}
}

func TestBootFailsWithoutItsConfiguration(t *testing.T) {
	t.Parallel()
	err := run(t.Context(), func(string) string { return "" }, logging.New(io.Discard), nil)
	if err == nil || !strings.Contains(err.Error(), "DATA_DIR is not set") || !strings.Contains(err.Error(), "ADDR is not set") {
		t.Fatalf("boot without configuration: %v, want every missing variable named", err)
	}
}
