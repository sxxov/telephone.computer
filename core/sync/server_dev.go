//go:build devserver

package sync

// devServer is set in a dev build, which the devserver tag makes: its client may call a server on the host's loopback
// over plain http (servable).
const devServer = true
