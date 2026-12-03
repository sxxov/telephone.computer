package procedure

import (
	"slices"
	"testing"

	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

// ListAll names each method of the API as Connect serves it, the generated client's constant, with the method's own
// descriptor. Each case is a procedure, as Connect names it.
func TestListAllNamesEachMethodAsConnectServesIt(t *testing.T) {
	t.Parallel()
	named := map[string]string{}
	for _, p := range ListAll() {
		named[p.Name] = string(p.Method.FullName())
	}
	for name, method := range map[string]string{
		apiv1connect.AuthServiceSignInProcedure:       "api.v1.AuthService.SignIn",
		apiv1connect.ChatServiceUploadWindowProcedure: "api.v1.ChatService.UploadWindow",
		apiv1connect.StateServiceGetStateProcedure:    "api.v1.StateService.GetState",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got, ok := named[name]; !ok || got != method {
				t.Errorf("All holds %s as %q, %t; want the method %s", name, got, ok, method)
			}
		})
	}
}

// Each case is a procedure, as Connect names it, or a name that is none.
func TestIsSessionFreeHoldsForSignInAlone(t *testing.T) {
	t.Parallel()
	for name, free := range map[string]bool{
		apiv1connect.AuthServiceSignInProcedure:       true,
		apiv1connect.AuthServiceSignOutProcedure:      false,
		apiv1connect.ChatServiceUploadWindowProcedure: false,
		apiv1connect.StateServiceGetStateProcedure:    false,
		"/api.v1.AuthService/Unknown":                 false,
		"":                                            false,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := IsSessionFree(name); got != free {
				t.Errorf("IsSessionFree(%q) = %t, want %t", name, got, free)
			}
		})
	}
	if got, want := ListSessionless(), []string{apiv1connect.AuthServiceSignInProcedure}; !slices.Equal(got, want) {
		t.Errorf("ListSessionless() = %q, want %q", got, want)
	}
}
