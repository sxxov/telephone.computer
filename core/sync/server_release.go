//go:build !devserver

package sync

// devServer is unset in every build but a dev build: its client calls our server over https alone (servable).
const devServer = false
