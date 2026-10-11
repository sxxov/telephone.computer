package localmatrix

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

type terminalGoldenVector struct {
	Name   string   `json:"name"`
	Domain string   `json:"domain"`
	Fields []string `json:"fields"`
	Hex    string   `json:"hex"`
	SHA256 string   `json:"sha256"`
}

type terminalGoldenFixture struct {
	Vectors      []terminalGoldenVector `json:"vectors"`
	FramingCases []terminalGoldenVector `json:"framingCases"`
	Limits       struct {
		Fields     int `json:"fields"`
		FieldBytes int `json:"fieldBytes"`
		TotalBytes int `json:"totalBytes"`
		Members    int `json:"members"`
	} `json:"limits"`
}

func readTerminalGoldenFixture(t *testing.T) terminalGoldenFixture {
	t.Helper()
	_, source, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("resolve test source path")
	}
	root := filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", "..", "..")
	data, err := os.ReadFile(filepath.Join(root, "tests", "fixtures", "terminal-binding.json"))
	if err != nil {
		t.Fatalf("read shared terminal golden fixture: %v", err)
	}
	var fixture terminalGoldenFixture
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatalf("decode shared terminal golden fixture: %v", err)
	}
	return fixture
}

func TestEncodeTerminalFieldsMatchesSharedGoldenBytesAndHashes(t *testing.T) {
	fixture := readTerminalGoldenFixture(t)
	if len(fixture.Vectors) != 3 {
		t.Fatalf("golden vector count = %d, want 3", len(fixture.Vectors))
	}
	all := append(fixture.Vectors, fixture.FramingCases...)
	for _, vector := range all {
		t.Run(vector.Name, func(t *testing.T) {
			actual, err := encodeTerminalFields(vector.Domain, vector.Fields)
			if err != nil {
				t.Fatalf("encode golden fields: %v", err)
			}
			want, err := hex.DecodeString(vector.Hex)
			if err != nil {
				t.Fatalf("decode golden bytes: %v", err)
			}
			if !bytes.Equal(actual, want) {
				t.Fatalf("encoded bytes differ from shared fixture (%d bytes)", len(actual))
			}
			digest := sha256.Sum256(actual)
			if got := hex.EncodeToString(digest[:]); got != vector.SHA256 {
				t.Fatalf("sha256 = %s, want %s", got, vector.SHA256)
			}
		})
	}
}

func TestEncodeTerminalFieldsEnforcesFramingBounds(t *testing.T) {
	fixture := readTerminalGoldenFixture(t)
	maxField := strings.Repeat("界", 1365) + "a"
	if len(maxField) != fixture.Limits.FieldBytes {
		t.Fatalf("max multibyte field size = %d, want %d", len(maxField), fixture.Limits.FieldBytes)
	}
	if _, err := encodeTerminalFields(terminalBindingDomain, []string{maxField}); err != nil {
		t.Fatalf("accept exact field byte limit: %v", err)
	}
	if _, err := encodeTerminalFields(terminalBindingDomain, []string{maxField + "a"}); err == nil {
		t.Fatal("accepted field larger than byte limit")
	}
	if _, err := encodeTerminalFields(terminalBindingDomain, make([]string, fixture.Limits.Fields)); err != nil {
		t.Fatalf("accept exact field count limit: %v", err)
	}
	if _, err := encodeTerminalFields(terminalBindingDomain, make([]string, fixture.Limits.Fields+1)); err == nil {
		t.Fatal("accepted field count over limit")
	}
	if _, err := encodeTerminalFields("telephone.unknown.lp1", []string{"x"}); err == nil {
		t.Fatal("accepted an unknown domain")
	}
	if _, err := encodeTerminalFields(terminalBindingDomain, nil); err == nil {
		t.Fatal("accepted an empty field list")
	}
	if _, err := encodeTerminalFields(terminalBindingDomain, []string{"has\x00nul"}); err == nil {
		t.Fatal("accepted a NUL field")
	}
	if _, err := encodeTerminalFields(terminalBindingDomain, []string{string([]byte{0xff})}); err == nil {
		t.Fatal("accepted invalid UTF-8")
	}

	fieldCount := 64
	framingBytes := len(terminalBindingDomain) + 1 + 4 + fieldCount*4
	payloadBytes := fixture.Limits.TotalBytes - framingBytes
	fields := make([]string, fieldCount)
	for index := 0; index < fieldCount-1; index++ {
		fields[index] = strings.Repeat("x", fixture.Limits.FieldBytes)
	}
	fields[fieldCount-1] = strings.Repeat("x", payloadBytes-(fieldCount-1)*fixture.Limits.FieldBytes)
	encoded, err := encodeTerminalFields(terminalBindingDomain, fields)
	if err != nil {
		t.Fatalf("accept exact total byte limit: %v", err)
	}
	if len(encoded) != fixture.Limits.TotalBytes {
		t.Fatalf("total encoded bytes = %d, want %d", len(encoded), fixture.Limits.TotalBytes)
	}
	fields[fieldCount-1] += "x"
	if _, err := encodeTerminalFields(terminalBindingDomain, fields); err == nil {
		t.Fatal("accepted total encoding over byte limit")
	}
}
