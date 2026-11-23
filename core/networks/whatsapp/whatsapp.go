// Package whatsapp is WhatsApp as a network (RFC §5.3). New gives the core mautrix-whatsapp's connector under the
// overrides of the config package beside it, and how its clients dial. This package holds the recorder's tap too,
// which only the recorder build compiles (recorder_tap.go), the seed cases the replay's tests read (testdata, RFC
// §9.2), and the test of how whatsmeow's lines reach the core's log (log_test.go). Beside it, libsignallog routes
// libsignal's process-wide logger to the core's, and core/harness/phone fakes WhatsApp's servers.
package whatsapp
