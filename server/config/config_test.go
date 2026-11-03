package config

import (
	"flag"
	"os"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "rewrite server/.env.example from Example")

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

// .env.example is generated: this test fails when it differs from Example, and -update rewrites it.
func TestEnvExampleIsCurrent(t *testing.T) {
	const path = "../.env.example"
	if *update {
		if err := os.WriteFile(path, []byte(Example()), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	have, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(have) != Example() {
		t.Fatalf("server/.env.example is stale: run go test ./server/config -update\nhave:\n%s\nwant:\n%s", have, Example())
	}
	for _, v := range vars {
		if !strings.Contains(string(have), "\n"+v.name+"=") {
			t.Errorf("server/.env.example lacks %s", v.name)
		}
	}
}
