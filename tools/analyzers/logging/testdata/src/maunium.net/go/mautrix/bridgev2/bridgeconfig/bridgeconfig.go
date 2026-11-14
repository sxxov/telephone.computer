// Package bridgeconfig declares what of bridgev2's config the cases use: Logging, a zeroconfig.Config, which code
// reaches through the field without naming zeroconfig.
package bridgeconfig

import "go.mau.fi/zeroconfig"

type Config struct {
	Logging zeroconfig.Config
}
