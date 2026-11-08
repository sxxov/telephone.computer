// Package whatsapp is WhatsApp as a network (RFC §5.3). It holds the recorder's tap, which only the recorder build
// compiles (recorder_tap.go), the seed cases the replay's tests read (testdata, RFC §9.2), and the route of
// libsignal's process-wide logger to the core's (log.go).
package whatsapp
