package config

import (
	"os"
	"strings"
	"testing"
)

func TestLoadReadsEveryVariable(t *testing.T) {
	t.Parallel()
	env := map[string]string{"DATA_DIR": "/data", "ADDR": ":8080"}
	c, err := Load(func(name string) string { return env[name] })
	if err != nil {
		t.Fatal(err)
	}
	if want := (Config{DataDir: "/data", Addr: ":8080"}); c != want {
		t.Fatalf("Load = %+v, want %+v", c, want)
	}
}

func TestLoadNamesEveryMissingVariableAtOnce(t *testing.T) {
	t.Parallel()
	_, err := Load(func(string) string { return "" })
	if err == nil {
		t.Fatal("Load succeeded with an empty environment")
	}
	for _, name := range []string{"DATA_DIR is not set", "ADDR is not set"} {
		if !strings.Contains(err.Error(), name) {
			t.Errorf("error %q does not say %q", err, name)
		}
	}
}

// gen/.env.example is what mise run gen writes from Example, and check:gen fails when it drifts; this test fails as
// soon as vars changes, and checks that every variable is listed.
func TestEnvExampleIsCurrent(t *testing.T) {
	t.Parallel()
	have, err := os.ReadFile("gen/.env.example")
	if err != nil {
		t.Fatal(err)
	}
	if string(have) != Example() {
		t.Fatalf("server/config/gen/.env.example is stale: run mise run gen\nhave:\n%s\nwant:\n%s", have, Example())
	}
	for _, v := range vars {
		if !strings.Contains(string(have), "\n"+v.name+"=") {
			t.Errorf("server/config/gen/.env.example lacks %s", v.name)
		}
	}
}
