package llm

import (
	"context"
	"net/http"
	"net/textproto"

	"telephone.computer/shared/direct"
)

// Dialed opens a socket of any network, past net/http's requests, by textproto's dialer or a transport's: called,
// taken as a value, or set, and through a struct that embeds a transport too.
func Dialed(ctx context.Context) {
	_, _ = textproto.Dial("unixgram", "/dev/log") // want `net/textproto.Dial writes a file or opens a socket`
	dial := textproto.Dial                        // want `net/textproto.Dial writes a file or opens a socket`
	dial = textproto.Dial                         // want `net/textproto.Dial writes a file or opens a socket`
	_ = dial

	t := direct.Transport()
	_, _ = t.DialContext(ctx, "unix", "/run/log.sock") // want `net/http.Transport.DialContext writes a file or opens a socket`
	dialContext := t.DialContext                       // want `net/http.Transport.DialContext writes a file or opens a socket`
	t.DialContext = dialContext                        // want `net/http.Transport.DialContext writes a file or opens a socket`
	_, _ = t.Dial("unix", "/run/log.sock")             // want `net/http.Transport.Dial writes a file or opens a socket`
	plain := t.Dial                                    // want `net/http.Transport.Dial writes a file or opens a socket`
	t.Dial = plain                                     // want `net/http.Transport.Dial writes a file or opens a socket`
	_, _ = t.DialTLSContext(ctx, "tcp", "log:443")     // want `net/http.Transport.DialTLSContext writes a file or opens a socket`
	tlsContext := t.DialTLSContext                     // want `net/http.Transport.DialTLSContext writes a file or opens a socket`
	t.DialTLSContext = tlsContext                      // want `net/http.Transport.DialTLSContext writes a file or opens a socket`
	_, _ = t.DialTLS("tcp", "log:443")                 // want `net/http.Transport.DialTLS writes a file or opens a socket`
	tls := t.DialTLS                                   // want `net/http.Transport.DialTLS writes a file or opens a socket`
	t.DialTLS = tls                                    // want `net/http.Transport.DialTLS writes a file or opens a socket`
	_ = &http.Transport{DialContext: dialContext}      // want `net/http.Transport.DialContext writes a file or opens a socket`
	wrapped := struct{ *http.Transport }{t}
	_, _ = wrapped.DialContext(ctx, "unix", "/run/log.sock") // want `net/http.Transport.DialContext writes a file or opens a socket`
}

// Listened opens a socket that is no request, by net/http's listeners: the package's and a server's.
func Listened() {
	_ = http.ListenAndServe(":9999", nil)              // want `net/http.ListenAndServe writes a file or opens a socket`
	_ = http.ListenAndServeTLS(":9997", "c", "k", nil) // want `net/http.ListenAndServeTLS writes a file or opens a socket`
	_ = http.Serve(nil, nil)                           // want `net/http.Serve writes a file or opens a socket`
	_ = http.ServeTLS(nil, nil, "c", "k")              // want `net/http.ServeTLS writes a file or opens a socket`
	_ = (&http.Server{Addr: ":9998"}).ListenAndServe() // want `\(\*net/http.Server\).ListenAndServe writes a file or opens a socket`
	_ = (&http.Server{}).ListenAndServeTLS("c", "k")   // want `\(\*net/http.Server\).ListenAndServeTLS writes a file or opens a socket`
	_ = (&http.Server{}).Serve(nil)                    // want `\(\*net/http.Server\).Serve writes a file or opens a socket`
	_ = (&http.Server{}).ServeTLS(nil, "c", "k")       // want `\(\*net/http.Server\).ServeTLS writes a file or opens a socket`
	_ = (&http.Server{}).Close()
}

// Tuned sends through shared/direct's transport, whose other settings are its own to tune.
func Tuned() *http.Client {
	t := direct.Hasty(0)
	t.MaxIdleConns, t.MaxIdleConnsPerHost = 64, 64
	return &http.Client{Transport: t}
}
