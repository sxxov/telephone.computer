package config

import (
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
