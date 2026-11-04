package direct_test

import (
	"testing"

	"telephone.computer/server/direct"
)

// A transport takes no proxy, whatever the environment says, and each is its own: tuning one leaves the next alone.
func TestATransportTakesNoProxyAndIsItsOwn(t *testing.T) {
	t.Parallel()
	first := direct.Transport()
	first.MaxIdleConnsPerHost = 64
	second := direct.Transport()
	if first.Proxy != nil || second.Proxy != nil {
		t.Error("a transport takes a proxy")
	}
	if second.MaxIdleConnsPerHost == 64 || first == second {
		t.Error("tuning one transport tuned the next")
	}
}
