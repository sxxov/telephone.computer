package config

// Runtime are the variables the Go runtime and the server's libraries read themselves, which Load refuses outside dev,
// so a deploy that sets one fails at its first boot. Fly's platform sets none of them (the restore drill prints what
// else a machine's environment holds):
//   - the runtime: GOTRACEBACK and GODEBUG, before main, whose values include a core dump (GOTRACEBACK=crash) and
//     net/http's log of headers and bodies (GODEBUG=http2debug); GODEBUG is read again by net/http's HTTP/2 and
//     golang.org/x/sys/cpu;
//   - crypto/x509: SSL_CERT_FILE and SSL_CERT_DIR, which would replace the image's CA certificates, the roots every TLS
//     connection trusts, to the bucket and to Sentry alike;
//   - net/http: the proxies (HTTPS_PROXY, HTTP_PROXY and NO_PROXY, each also in lower case), which its default
//     transport reads, and REQUEST_METHOD, which says it runs as CGI; every HTTP client the server makes, the bucket's
//     included, takes server/direct's, which reads none; and DEBUG_HTTP2_GOROUTINES, its HTTP/2 debugging;
//   - the AWS SDK: a retry mode and a socket timeout (AWS_NEW_RETRIES_2026, AWS_ENABLE_DEFAULT_SOCKET_TIMEOUT_2026), and
//     what its user agent and tracing report (AWS_EXECUTION_ENV, AWS_LAMBDA_FUNCTION_NAME, _X_AMZN_TRACE_ID);
//   - protobuf: GOPROTODEBUG, and GOLANG_PROTOBUF_REGISTRATION_CONFLICT, what a conflicting registration does;
//   - os: PWD, which os.Getwd takes for the working directory; net's resolver: LOCALDOMAIN, RES_OPTIONS and
//     HOSTALIASES; time: TZ and ZONEINFO;
//   - SQLite: SQLITE_TMPDIR and TMPDIR, where it would put a temporary file.
var Runtime = []string{
	"GOTRACEBACK", "GODEBUG",
	"SSL_CERT_FILE", "SSL_CERT_DIR",
	"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "REQUEST_METHOD",
	"DEBUG_HTTP2_GOROUTINES",
	"AWS_NEW_RETRIES_2026", "AWS_ENABLE_DEFAULT_SOCKET_TIMEOUT_2026", "AWS_EXECUTION_ENV", "AWS_LAMBDA_FUNCTION_NAME",
	"_X_AMZN_TRACE_ID",
	"GOPROTODEBUG", "GOLANG_PROTOBUF_REGISTRATION_CONFLICT",
	"PWD", "LOCALDOMAIN", "RES_OPTIONS", "HOSTALIASES", "TZ", "ZONEINFO",
	"SQLITE_TMPDIR", "TMPDIR",
}

// Tuning are the variables the runtime reads that only tune its collector and scheduler: a deploy may set them.
var Tuning = []string{"GOGC", "GOMEMLIMIT", "GOMAXPROCS"}

// Names are the variables Load reads, in .env.example's order.
func Names() []string {
	names := make([]string, 0, len(vars))
	for _, v := range vars {
		names = append(names, v.name)
	}
	return names
}
