package config

// Runtime are the variables the Go runtime and the server's libraries read themselves, which the deploy sets none of
// (the restore drill checks the machine's environment):
//   - the runtime: GOTRACEBACK and GODEBUG, before main, which Load reads too, only to refuse the values that would
//     write what the server holds in memory to disk or to the log; GODEBUG is read again by net/http's HTTP/2 and
//     golang.org/x/sys/cpu;
//   - crypto/x509: SSL_CERT_FILE and SSL_CERT_DIR, which would replace the image's CA certificates, the roots every TLS
//     connection trusts, to the bucket and to Sentry alike;
//   - the AWS SDK: the proxies (HTTPS_PROXY, HTTP_PROXY and NO_PROXY, each also in lower case), which only it reads,
//     since the server's own HTTP clients take no proxy from the environment; a retry mode and a socket timeout
//     (AWS_NEW_RETRIES_2026, AWS_ENABLE_DEFAULT_SOCKET_TIMEOUT_2026); and what its user agent and tracing report
//     (AWS_EXECUTION_ENV, AWS_LAMBDA_FUNCTION_NAME, _X_AMZN_TRACE_ID);
//   - protobuf: GOPROTODEBUG; net's resolver: LOCALDOMAIN, RES_OPTIONS and HOSTALIASES; time: TZ and ZONEINFO;
//   - SQLite: SQLITE_TMPDIR and TMPDIR, where it would put a temporary file.
//
// The runtime also reads GOGC, GOMEMLIMIT and GOMAXPROCS, which only tune its collector and scheduler: a deploy may set
// them.
var Runtime = []string{
	"GOTRACEBACK", "GODEBUG",
	"SSL_CERT_FILE", "SSL_CERT_DIR",
	"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy",
	"AWS_NEW_RETRIES_2026", "AWS_ENABLE_DEFAULT_SOCKET_TIMEOUT_2026", "AWS_EXECUTION_ENV", "AWS_LAMBDA_FUNCTION_NAME",
	"_X_AMZN_TRACE_ID",
	"GOPROTODEBUG", "LOCALDOMAIN", "RES_OPTIONS", "HOSTALIASES", "TZ", "ZONEINFO",
	"SQLITE_TMPDIR", "TMPDIR",
}
