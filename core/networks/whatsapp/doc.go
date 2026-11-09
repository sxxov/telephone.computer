// Package whatsapp is WhatsApp as a network (RFC §5.3). It holds the recorder's tap, which only the recorder build
// compiles (recorder_tap.go), the seed cases the replay's tests read (testdata, RFC §9.2), and the test of how
// whatsmeow's lines reach the core's log (log_test.go). Beside it, libsignallog routes libsignal's process-wide logger
// to the core's, and whatsapptest fakes WhatsApp's servers.
package whatsapp
