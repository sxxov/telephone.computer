package ingest

import (
	"net/http"
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

// Environment reads the environment every way there is, outside server/config and a main package.
func Environment() {
	_ = os.Getenv("X")                                     // want `os.Getenv reads the environment`
	_, _ = os.LookupEnv("X")                               // want `os.LookupEnv reads the environment`
	_ = os.Environ()                                       // want `os.Environ reads the environment`
	_ = os.ExpandEnv("$X")                                 // want `os.ExpandEnv reads the environment`
	_ = os.Expand("$X", os.Getenv)                         // want `os.Getenv reads the environment`
	_, _ = os.UserHomeDir()                                // want `os.UserHomeDir reads the environment`
	_, _ = os.UserCacheDir()                               // want `os.UserCacheDir reads the environment`
	_, _ = os.UserConfigDir()                              // want `os.UserConfigDir reads the environment`
	_ = os.TempDir()                                       // want `os.TempDir reads the environment`
	_, _ = syscall.Getenv("X")                             // want `syscall.Getenv reads the environment`
	_ = syscall.Environ()                                  // want `syscall.Environ reads the environment`
	_, _ = unix.Getenv("X")                                // want `golang.org/x/sys/unix.Getenv reads the environment`
	_ = unix.Environ()                                     // want `golang.org/x/sys/unix.Environ reads the environment`
	_ = os.Expand("$X", func(string) string { return "" }) // a mapping of its own reads nothing
}

// Proxies reaches the network through a proxy the environment names, every way net/http offers.
func Proxies(url string) {
	_ = http.ProxyFromEnvironment                         // want `net/http.ProxyFromEnvironment reads the environment`
	_ = &http.Transport{Proxy: http.ProxyFromEnvironment} // want `net/http.ProxyFromEnvironment reads the environment`
	_ = http.DefaultTransport                             // want `net/http.DefaultTransport reads the environment`
	_ = http.DefaultClient                                // want `net/http.DefaultClient reads the environment`
	_, _ = http.Get(url)                                  // want `net/http.Get reads the environment`
	_, _ = http.Head(url)                                 // want `net/http.Head reads the environment`
	_, _ = http.Post(url, "text/plain", nil)              // want `net/http.Post reads the environment`
	_, _ = http.PostForm(url, nil)                        // want `net/http.PostForm reads the environment`
	_ = &http.Client{Transport: &http.Transport{}}        // an explicit transport reads nothing
	_ = http.MethodGet                                    // nor does the rest of net/http
}
