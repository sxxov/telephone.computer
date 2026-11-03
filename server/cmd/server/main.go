// Command server is the one server binary (RFC §7.1). For now it only proves the host: on the first boot with a data
// volume it writes a marker naming that volume, and /healthz serves the marker, so a deploy that lost or swapped the
// volume shows a new one. The server skeleton replaces this body and keeps the binary.
package main

import (
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// markerName is the marker's file name inside the data directory.
const markerName = "volume-marker"

func main() {
	dataDir := flag.String("data", "/data", "the data volume's mount point, which must already exist")
	addr := flag.String("addr", ":8080", "the address to listen on")
	flag.Parse()

	marker := filepath.Join(*dataDir, markerName)
	if err := ensureMarker(marker, time.Now()); err != nil {
		slog.Error("boot failed", "err", err)
		os.Exit(1)
	}
	srv := &http.Server{Addr: *addr, Handler: routes(marker, time.Now()), ReadHeaderTimeout: 5 * time.Second}
	slog.Info("serving", "addr", *addr)
	slog.Error("server stopped", "err", srv.ListenAndServe())
	os.Exit(1)
}

// ensureMarker writes the marker if it does not exist and otherwise leaves it alone. The data directory is never
// created here: the image has no /data, so a machine booted without its volume fails instead of writing to its
// ephemeral disk.
func ensureMarker(path string, now time.Time) error {
	_, err := os.Stat(path)
	if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	content := fmt.Sprintf("volume %s created %s\n", rand.Text(), now.UTC().Format(time.RFC3339))
	tmp := path + ".tmp"
	if err := writeSynced(tmp, content); err != nil {
		return fmt.Errorf("write the volume marker (is the volume mounted at %s?): %w", filepath.Dir(path), err)
	}
	return os.Rename(tmp, path)
}

func writeSynced(path, content string) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(content)
	if err == nil {
		err = f.Sync()
	}
	return errors.Join(err, f.Close())
}

// routes serves GET /healthz: the marker as read from the volume on every request, then the process's boot time.
func routes(marker string, boot time.Time) http.Handler {
	booted := fmt.Sprintf("booted %s\n", boot.UTC().Format(time.RFC3339))
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		b, err := os.ReadFile(marker)
		if err != nil {
			slog.Error("healthz cannot read the volume marker", "err", err)
			http.Error(w, "volume unreadable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		// A failed write means the client went away; there is nothing to tell it.
		_, _ = w.Write(append(b, booted...))
	})
	return mux
}
