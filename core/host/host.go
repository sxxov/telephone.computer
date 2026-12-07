// Package host is the core's reads from the app's PlatformHost (RFC §5.5) that more than one part of the core makes,
// each within Deadline. It imports no other part of the core, so core/chat and core/sync both call it.
package host

import (
	"context"
	"fmt"
	"time"
	_ "time/tzdata" // the zones the device names: iOS has no zoneinfo Go can read

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Deadline bounds a call to the host that answers from memory, such as its time zone.
const Deadline = 5 * time.Second

// ReadZone returns the device's time zone, where the core ends a day: a memory window's, and a timeline run's. host
// names it within Deadline; call it outside any transaction. A zone the core's database does not know is UTC: it moves
// where a day ends, and loses nothing.
func ReadZone(ctx context.Context, host corev1.PlatformHostService) (*time.Location, error) {
	ctx, cancel := context.WithTimeout(ctx, Deadline)
	defer cancel()
	res, err := host.ReadTimeZone(ctx, &corev1.ReadTimeZoneRequest{})
	if err != nil {
		return nil, fmt.Errorf("read the time zone: %w", err)
	}
	if zone, err := time.LoadLocation(res.GetName()); err == nil {
		return zone, nil
	}
	return time.UTC, nil
}
