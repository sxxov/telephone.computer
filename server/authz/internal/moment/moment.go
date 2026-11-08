// Package moment makes authz.Moment. Go's internal rule lets only server/authz, which makes the present one
// (authz.Now), and its test harness, which makes one at a given instant (authztest), call At: every other package
// takes the moment from authz.Now, never from a client's or a window's time.
package moment

import "time"

// Moment is the instant a request is decided at.
type Moment struct{ at time.Time }

// At is the moment at.
func At(at time.Time) Moment { return Moment{at: at} }

// Time is m's instant. The zero Moment, which At made from no instant, is none, and Time panics on it rather than
// decide as of year 1, when every paid period yet sold was still to end.
func (m Moment) Time() time.Time {
	if m.at.IsZero() {
		panic("authz: the zero Moment is no moment; take one from authz.Now")
	}
	return m.at
}
