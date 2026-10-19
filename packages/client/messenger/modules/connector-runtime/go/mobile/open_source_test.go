package mobile

import "maunium.net/go/mautrix/bridgev2"

// openSource opens a runtime on the real source of its network. Open in an
// end-to-end build (fakeconnector) pairs WhatsApp with the scripted source,
// which only the fake source's own tests (source_fake_test.go) want; every
// other test is about the real sources and runs the same under either build.
func openSource(network, protectedPath string) (*Runtime, error) {
	return openRuntime(network, protectedPath, func() bridgev2.NetworkConnector { return nil })
}
