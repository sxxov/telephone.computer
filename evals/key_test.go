package main

import (
	"os"
	"path/filepath"
	"testing"
)

// The key comes from the environment, or else from its one line of the dotenv file; the file's other variables are
// never taken.
func TestTheKeyIsTheOneVariableTaken(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, env, file, want string
	}{
		{"the environment first", "from-env", "OPENAI_API_KEY=from-file\n", "from-env"},
		{"its line alone", "", "TURSO_TOKEN=other\n# a comment\nOPENAI_API_KEY=from-file\nFLY_TOKEN=other\n", "from-file"},
		{"quoted", "", `OPENAI_API_KEY="from-file"` + "\n", "from-file"},
		{"exported", "", "export OPENAI_API_KEY='from-file'\n", "from-file"},
		{"a longer name is another variable", "", "OPENAI_API_KEY_OLD=other\n", ""},
		{"none", "", "TURSO_TOKEN=other\n", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			file := filepath.Join(t.TempDir(), ".env")
			if err := os.WriteFile(file, []byte(tc.file), 0o600); err != nil {
				t.Fatal(err)
			}
			if got, err := readAPIKey(tc.env, file); err != nil || got != tc.want {
				t.Errorf("apiKey = %q, %v; want %q", got, err, tc.want)
			}
		})
	}
	if got, err := readAPIKey("", filepath.Join(t.TempDir(), ".env")); err != nil || got != "" {
		t.Errorf("no file: apiKey = %q, %v; want none", got, err)
	}
}
