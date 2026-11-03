package ingest

import (
	"io/fs"
	"io/ioutil"
	"os"
	"syscall"
)

// Writes writes to disk every way there is, from the content path.
func Writes(data []byte, root *os.Root, files fs.FS) {
	var dir string
	_, _ = os.MkdirTemp(dir, "window")          // want `os.MkdirTemp writes to disk`
	_, _ = os.CreateTemp("", "window")          // want `os.CreateTemp writes to disk`
	_, _ = os.Create("window")                  // want `os.Create writes to disk`
	_ = os.Mkdir("w", 0o700)                    // want `os.Mkdir writes to disk`
	_ = os.MkdirAll("w/x", 0o700)               // want `os.MkdirAll writes to disk`
	_ = os.WriteFile("window", data, 0o600)     // want `os.WriteFile writes to disk`
	_ = os.Link("a", "b")                       // want `os.Link writes to disk`
	_ = os.Symlink("a", "b")                    // want `os.Symlink writes to disk`
	_ = os.Rename("a", "b")                     // want `os.Rename writes to disk`
	_ = os.Truncate("a", 0)                     // want `os.Truncate writes to disk`
	_ = os.CopyFS("w", files)                   // want `os.CopyFS writes to disk`
	_, _ = root.Create("window")                // want `\(\*os.Root\).Create writes to disk`
	_ = root.WriteFile("window", data, 0o600)   // want `\(\*os.Root\).WriteFile writes to disk`
	_ = ioutil.WriteFile("window", data, 0o600) // want `io/ioutil.WriteFile writes to disk`
	_, _ = ioutil.TempDir("", "window")         // want `io/ioutil.TempDir writes to disk`
	_ = syscall.Mkdir("w", 0o700)               // want `syscall.Mkdir writes to disk`
	write := os.WriteFile                       // want `os.WriteFile writes to disk`
	_ = write
}

// Opens opens files: for reading alone, by constant flags, is all the content path may.
func Opens(root *os.Root, flags int) {
	_, _ = os.OpenFile("prompt.md", os.O_RDONLY, 0)         // reads alone
	_, _ = root.OpenFile("prompt.md", os.O_RDONLY, 0)       // reads alone
	_, _ = syscall.Open("prompt.md", syscall.O_RDONLY, 0)   // reads alone
	_, _ = os.Open("prompt.md")                             // reads alone
	_, _ = os.OpenFile("w", os.O_WRONLY|os.O_CREATE, 0o600) // want `os.OpenFile may create or write a file`
	_, _ = os.OpenFile("w", os.O_RDWR, 0)                   // want `os.OpenFile may create or write a file`
	_, _ = os.OpenFile("w", os.O_APPEND, 0)                 // want `os.OpenFile may create or write a file`
	_, _ = os.OpenFile("w", flags, 0)                       // want `os.OpenFile may create or write a file`
	_, _ = root.OpenFile("w", os.O_TRUNC, 0)                // want `\(\*os.Root\).OpenFile may create or write a file`
	_, _ = syscall.Open("w", syscall.O_CREAT, 0o600)        // want `syscall.Open may create or write a file`
	open := os.OpenFile                                     // want `os.OpenFile may create or write a file`
	_ = open
}
