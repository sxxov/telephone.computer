package content

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"

	// The codegen fixture's messages, which the test packages use, so the registry holds their real descriptors.
	_ "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// The analyzer links the core API itself, as it does the server API, with each field's declared sensitivity: a core
// request's text and its getter are content, the platform host's secret value is a secret, and a chat key, an
// identifier, is neither. This test imports no core package, so only the analyzer's own import links it.
func TestTheCoreAPIIsJudgedByItsDeclaredSensitivity(t *testing.T) {
	t.Parallel()
	index, err := members()
	if err != nil {
		t.Fatal(err)
	}
	const core = "telephone.computer/core/api/gen/core/v1."
	for member, withheld := range map[string]bool{
		core + "SendRequest.Text": true, core + "SendRequest.GetText": true, core + "WriteSecretRequest.Value": true,
		core + "SendRequest.ChatKey": false,
		// A contact's key is their network id, often their phone number, so no error or log may quote it.
		core + "ContactRow.Key": true, core + "ContactRow.GetKey": true,
		core + "StartChatRequest.ContactKey": true, core + "StartChatRequest.GetContactKey": true,
	} {
		if _, ok := index[member]; ok != withheld {
			t.Errorf("%s is content or a secret: %t, want %t", member, ok, withheld)
		}
	}
}

// The test packages are a module (testdata/go.mod and go.work) that imports the codegen fixture's generated Go.
func TestContent(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), Analyzer,
		"telephone.computer/server/notes",
		"telephone.computer/server/notes/gen",
		"telephone.computer/server/identity",
		"telephone.computer/server/replica",
		"telephone.computer/core/client",
		"telephone.computer/core/replay",
		"telephone.computer/tools/debug",
	)
}
