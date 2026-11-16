// Package llm is on the content path, which holds raw content in memory alone: outside its tests it imports only what
// depguard's content-path list allows, and nothing that writes a file, opens a socket or makes a system call. Each
// refused import is a way the security reviews found to reach the disk, a child process's or a unix socket's.
package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"io/ioutil" // want "depguard: import 'io/ioutil' is not allowed from list 'replaced'" // want "depguard: import 'io/ioutil' is not allowed from list 'content-path'" // want "staticcheck: SA1019"
	"net"       // want "depguard: import 'net' is not allowed from list 'content-path'"
	"net/http"
	"os"            // want "depguard: import 'os' is not allowed from list 'content-path'"
	"os/exec"       // want "depguard: import 'os/exec' is not allowed from list 'processes'" // want "depguard: import 'os/exec' is not allowed from list 'content-path'"
	"runtime/debug" // want "depguard: import 'runtime/debug' is not allowed from list 'content-path'"
	"strings"
	"syscall" // want "depguard: import 'syscall' is not allowed from list 'content-path'"
	"time"

	"golang.org/x/sys/unix" // want "depguard: import 'golang.org/x/sys/unix' is not allowed from list 'content-path'"

	"probe/server/ingest" // want "depguard: import 'probe/server/ingest' is not allowed from list 'content-path'"
)

var (
	_ = bytes.NewReader
	_ = context.Background
	_ = json.Marshal
	_ = io.EOF
	_ = ioutil.NopCloser
	_ = exec.ErrNotFound
	_ = net.Dial
	_ = http.NewRequest
	_ = os.Getpid
	_ = debug.Stack
	_ = strings.Cut
	_ = syscall.Getpid
	_ = time.Second
	_ = unix.OpenHow{}
	_ = ingest.ErrWindow
)
