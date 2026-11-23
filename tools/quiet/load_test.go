package main

import (
	"encoding/binary"
	"fmt"
	"strings"
	"testing"
)

func TestRefusal(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name   string
		load   float64
		refuse bool
	}{
		{"a quiet host measures", 2.9, false},
		{"a host at the limit measures", maxLoad, false},
		{"a busy host refuses", 43.2, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			why := judgeLoad(c.load, maxLoad)
			if (why != "") != c.refuse {
				t.Fatalf("judgeLoad(%v, maxLoad) = %q", c.load, why)
			}
			if c.refuse && (strings.Contains(why, "\n") || !strings.Contains(why, fmt.Sprintf("43.2, over %.1f", maxLoad))) {
				t.Errorf("the refusal is not one line naming the load and the limit: %q", why)
			}
		})
	}
}

func TestParseSysctlLoadavg(t *testing.T) {
	t.Parallel()
	loadavg := func(ldavg uint32, scale uint64, size int) []byte {
		b := make([]byte, size)
		binary.NativeEndian.PutUint32(b, ldavg)
		if size >= loadavgSize {
			binary.NativeEndian.PutUint64(b[16:], scale)
		}
		return b
	}
	for _, c := range []struct {
		name string
		b    []byte
		want float64
		fail bool
	}{
		{"the first average over the scale", loadavg(5120, 2048, loadavgSize), 2.5, false},
		{"a short struct fails", loadavg(5120, 2048, 12), 0, true},
		{"a struct with no scale fails", loadavg(5120, 0, loadavgSize), 0, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			got, err := parseSysctlLoad(c.b)
			if (err != nil) != c.fail || got != c.want {
				t.Errorf("parseSysctlLoadavg = %v, %v; want %v, failing %v", got, err, c.want, c.fail)
			}
		})
	}
}

func TestParseProcLoadavg(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name string
		text string
		want float64
		fail bool
	}{
		{"the first field", "2.86 2.20 2.17 3/1234 5678\n", 2.86, false},
		{"an empty file fails", "", 0, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			got, err := parseProcLoadavg(c.text)
			if (err != nil) != c.fail || got != c.want {
				t.Errorf("parseProcLoadavg = %v, %v; want %v, failing %v", got, err, c.want, c.fail)
			}
		})
	}
}
