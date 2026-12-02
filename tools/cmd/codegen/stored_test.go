package main

import (
	"strings"
	"testing"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// Each case stores as its stored name and scans back from it, as text or bytes; the zero value, another name and
// another type fail. The fixture's enum stands for every enum, so a product enum's change never breaks this test.
func TestEnumsStoreByName(t *testing.T) {
	t.Parallel()
	values := fixturev1.Kind(0).Descriptor().Values()
	var names []string
	for i := 1; i < values.Len(); i++ {
		x := fixturev1.Kind(values.Get(i).Number())
		v, err := x.Value()
		if err != nil {
			t.Fatal(err)
		}
		var text, bytes fixturev1.Kind
		if err := text.Scan(v); err != nil || text != x {
			t.Errorf("Scan(%v) = %v, %v; want %v", v, text, err, x)
		}
		if err := bytes.Scan([]byte(v.(string))); err != nil || bytes != x {
			t.Errorf("Scan([]byte(%v)) = %v, %v; want %v", v, bytes, err, x)
		}
		names = append(names, v.(string))
	}
	if got, want := strings.Join(names, " "), "a two_words"; got != want {
		t.Errorf("stored names = %s, want %s", got, want)
	}
	if v, err := fixturev1.Kind(0).Value(); err == nil {
		t.Errorf("the zero value stores as %v", v)
	}
	var x fixturev1.Kind
	for _, src := range []any{"A", int64(1), nil} {
		if err := x.Scan(src); err == nil {
			t.Errorf("Scan(%#v) = %v, want an error", src, x)
		}
	}
}
