package content

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	// The codegen fixture's messages, which the test packages use, so the registry holds their real descriptors.
	_ "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
)

// The analyzer links the core API itself, as it does the server API, with each field's declared sensitivity: a core
// request's text and its getter are content, and its chat key, an identifier, is not. This test imports no core
// package, so only the analyzer's own import links it.
func TestTheCoreAPIIsJudgedByItsDeclaredSensitivity(t *testing.T) {
	t.Parallel()
	index, err := members()
	if err != nil {
		t.Fatal(err)
	}
	const send = "telephone.computer/core/api/gen/core/v1.SendRequest."
	for member, content := range map[string]bool{send + "Text": true, send + "GetText": true, send + "ChatKey": false} {
		if _, ok := index[member]; ok != content {
			t.Errorf("%s is content: %t, want %t", member, ok, content)
		}
	}
}

// The test packages are a module (testdata/go.mod and go.work) that imports the codegen fixture's generated Go.
func TestContent(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), Analyzer,
		"telephone.computer/server/notes",
		"telephone.computer/server/notes/gen",
		"telephone.computer/core/client",
		"telephone.computer/tools/debug",
	)
}
