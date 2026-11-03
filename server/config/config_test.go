package config

import (
	"strings"
	"testing"

	"telephone.computer/shared/logtest"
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

// A value that does not parse is reported by its variable's name. The parse error, which quotes the value, is not: a
// variable may be a secret.
func TestLoadNamesAValueThatDoesNotParseWithoutTheValue(t *testing.T) {
	t.Parallel()
	env := map[string]string{"DATA_DIR": "/data", "ADDR": logtest.Sentinel}
	_, err := Load(func(name string) string { return env[name] })
	if err == nil || !strings.Contains(err.Error(), "ADDR does not parse") {
		t.Fatalf("Load = %v, want ADDR named as not parsing", err)
	}
	if form, holds := logtest.Holds(err.Error()); holds {
		t.Errorf("the error quotes the value, %s: %v", form, err)
	}
}
