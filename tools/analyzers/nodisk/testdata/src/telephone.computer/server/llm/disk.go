package llm

// Every way the security reviews found to reach the disk from the content path: each package is refused where it is
// imported, whatever is called from it.

import (
	"bytes"
	"io/ioutil"     // want `io/ioutil is not on the content path's imports \(nodisk\)`
	"os"            // want `os is not on the content path's imports \(nodisk\): server/ingest and server/llm hold raw content in memory alone`
	"os/exec"       // want `os/exec is not on the content path's imports`
	"runtime/debug" // want `runtime/debug is not on the content path's imports`
	"syscall"       // want `syscall is not on the content path's imports`

	"golang.org/x/sys/unix" // want `golang.org/x/sys/unix is not on the content path's imports`
)

// A child process writes the request body to disk.
func childProcess(body []byte) {
	cmd := exec.Command("sh", "-c", "cat > /tmp/probe")
	cmd.Stdin = bytes.NewReader(body)
	_ = cmd.Run()
}

// x/sys/unix opens a file for writing.
func unixWrite(body []byte) {
	fd, _ := unix.Open("/tmp/probe", unix.O_WRONLY|unix.O_CREAT, 0o600)
	_, _ = unix.Write(fd, body)
}

// An inherited descriptor.
func inherited(body []byte) {
	_, _ = os.NewFile(3, "inherited").Write(body)
}

// The whole heap, every tenant's content in it, to stderr; and core dumps on a crash.
func dumps() {
	debug.WriteHeapDump(2)
	debug.SetTraceback("crash")
}

// syscall's writes, and a raw one.
func syscalls(body []byte) {
	_, _ = syscall.Write(1, body)
	_ = syscall.Mknod("/tmp/p", 0o600, 0)
	fd, _ := syscall.Open("/tmp/p", syscall.O_RDONLY, 0)
	_, _ = syscall.Pwrite(fd, body, 0)
	_ = syscall.Ftruncate(fd, 0)
}

// os's and io/ioutil's own.
func files(body []byte) {
	_ = os.WriteFile("/tmp/probe", body, 0o600)
	_ = os.Chmod("/tmp/p", 0o600)
	_ = ioutil.WriteFile("/tmp/probe", body, 0o600)
}

var _ = []any{childProcess, unixWrite, inherited, dumps, syscalls, files}
