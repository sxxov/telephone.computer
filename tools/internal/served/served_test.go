package served_test

import (
	"testing"

	"telephone.computer/tools/internal/served"
)

// Each name is the service's, framed as the generators frame it; a field drops only a trailing "Service".
func TestEachNameFramesItsService(t *testing.T) {
	t.Parallel()
	for got, want := range map[string]string{
		served.FormatServicesField("ChatService"):           "Chat",
		served.FormatServicesField("ServiceDesk"):           "ServiceDesk",
		served.FormatHandlerConstructor("StateService"):     "NewStateServiceHandler",
		served.FormatHostConstructor("PlatformHostService"): "NewPlatformHostServiceClient",
	} {
		if got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}
