package llm

import (
	"context"
	"net/http"
	"net/textproto"

	"telephone.computer/shared/direct"
)

// Dialed opens a socket of any network, past net/http's requests, by textproto's dialer or a transport's: called,
// taken as a value, or set, and through a struct that embeds a transport too. A transport's dialers are refused by
// their type, functions that return a connection, wherever the value is used.
func Dialed(ctx context.Context) {
	_, _ = textproto.Dial("unixgram", "/dev/log") // want `net/textproto.Dial writes a file or opens a socket`
	dial := textproto.Dial                        // want `net/textproto.Dial writes a file or opens a socket`
	dial = textproto.Dial                         // want `net/textproto.Dial writes a file or opens a socket`
	_ = dial

	t := direct.NewTransport()
	_, _ = t.DialContext(ctx, "unix", "/run/log.sock") // want `t.DialContext \(.*\) is a connection`
	dialContext := t.DialContext                       // want `t.DialContext \(.*\) is a connection`
	t.DialContext = dialContext                        // want `t.DialContext \(.*\) is a connection` `dialContext \(.*\) is a connection`
	_, _ = t.Dial("unix", "/run/log.sock")             // want `t.Dial \(.*\) is a connection`
	plain := t.Dial                                    // want `t.Dial \(.*\) is a connection`
	t.Dial = plain                                     // want `t.Dial \(.*\) is a connection` `plain \(.*\) is a connection`
	_, _ = t.DialTLSContext(ctx, "tcp", "log:443")     // want `t.DialTLSContext \(.*\) is a connection`
	tlsContext := t.DialTLSContext                     // want `t.DialTLSContext \(.*\) is a connection`
	t.DialTLSContext = tlsContext                      // want `t.DialTLSContext \(.*\) is a connection` `tlsContext \(.*\) is a connection`
	_, _ = t.DialTLS("tcp", "log:443")                 // want `t.DialTLS \(.*\) is a connection`
	tls := t.DialTLS                                   // want `t.DialTLS \(.*\) is a connection`
	t.DialTLS = tls                                    // want `t.DialTLS \(.*\) is a connection` `tls \(.*\) is a connection`
	_ = &http.Transport{DialContext: dialContext}      // want `dialContext \(.*\) is a connection`
	wrapped := struct{ *http.Transport }{t}
	_, _ = wrapped.DialContext(ctx, "unix", "/run/log.sock") // want `wrapped.DialContext \(.*\) is a connection`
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
	t := direct.MakeHasty(0)
	t.MaxIdleConns, t.MaxIdleConnsPerHost = 64, 64
	return &http.Client{Transport: t}
}
