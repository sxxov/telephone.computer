package digest

import (
	"strings"
	"testing"
)

// The sums were computed by the server's former TypeScript digest, an independent implementation of the same rules.
func TestSumMatchesCanonicalJSONVectors(t *testing.T) {
	cases := []struct {
		name  string
		value any
		json  string
		sum   string
	}{
		{"null", nil, `null`, "c709678aaf11f5e3892ed36481f902b18364c18e8b902e4bb6a48fe8ea728682"},
		{"true", true, `true`, "d2724ef6fe11689da2cb969d7b7744e7cfeed3181213d8abe30a5e8591b9f630"},
		{"false", false, `false`, "0523b76ec0e387c4b99c5733ee6904bea65ec8739d503edfda6508011bf270c3"},
		{"empty string", "", `""`, "8cdc9b8c49ed4365f2a784d0ee77f70fd3eb27b35e585b61f2250c5e5c74571c"},
		{"integer", 42, `42`, "805e98d2d655f6a360e909e8ba1d08b58db95103b77c4bff6ab1a7a80ac186ba"},
		{"negative integer", -7, `-7`, "abe7e73f5eac60465bcd25dc21e07bcdcc6631720c3f9047554b5ecb3b49e1a7"},
		{
			"largest integer JavaScript kept exact", int64(9007199254740991), `9007199254740991`,
			"8e7dc686381c54c7d812ef60272cdf450f285ca4f1905845cbdef51209e08376",
		},
		{
			"array", []any{"a", 1, false, nil}, `["a",1,false,null]`,
			"c57bae951306391294f871ef956412d5ff5db49d5b1a7306c513656fd8b51288",
		},
		{
			"nested object keys are sorted",
			map[string]any{"b": []any{1, map[string]any{"d": "x", "c": nil}}, "a": "y"},
			`{"a":"y","b":[1,{"c":null,"d":"x"}]}`,
			"e394f49356d7a36f978e84aff23c50b62fc82a9b2002193201d46f9ee9c89d05",
		},
		{
			"only quote, backslash and control characters are escaped",
			"q\"b\\s/\b\f\n\r\t\x00\x1f\x7f ",
			`"q\"b\\s/\b\f\n\r\t\u0000\u001f` + "\x7f " + `"`,
			"ba35801acc3654dd286aef131ac6513824ef8913d8b8a38ce3fcf58ac2be78c6",
		},
		{
			"non-ASCII is written as UTF-8", "Malay é 中文 😀", `"Malay é 中文 😀"`,
			"9810b5cd6e8683fe497f5c050334961cd1c673e55a7e3817c94a9616687a3c2f",
		},
		{
			"ASCII keys sort by byte", map[string]any{"b": 1, "a": 2, "B": 3, "": 4, "aa": 5},
			`{"":4,"B":3,"a":2,"aa":5,"b":1}`,
			"e3f2e60f5a07d6a5bded09c35d74a24bf59517abc06c5620e7749639d7479ca8",
		},
		{
			"empty containers", map[string]any{"a": []any{}, "b": map[string]any{}}, `{"a":[],"b":{}}`,
			"41306e19498267b1d0fa070c71cc924b61010314a4455d5983cae7f1cd98a2a6",
		},
		{
			"a string list is an array", []string{"x", "y"}, `["x","y"]`,
			"98a478d20aa6c48b8f4ca0cb49a555aa4aad45c94836a9320fd3571c10543185",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := string(appendCanonical(nil, tc.value)); got != tc.json {
				t.Errorf("canonical JSON %s, want %s", got, tc.json)
			}
			if got := Sum("test.v1", tc.value); got != tc.sum {
				t.Errorf("Sum %s, want %s", got, tc.sum)
			}
		})
	}
}

// These rules have no TypeScript vector: they are where the two former implementations disagreed, and Go's choice
// stands.
func TestCanonicalJSONEdgeRules(t *testing.T) {
	cases := []struct {
		name  string
		value any
		json  string
	}{
		// TypeScript sorted keys by UTF-16 unit, which puts 😀 (a surrogate pair) before U+FF01.
		{"keys sort by code point", map[string]any{"😀": 2, "！": 1}, `{"！":1,"😀":2}`},
		{"invalid UTF-8 becomes U+FFFD", "a\xffb", "\"a�b\""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := string(appendCanonical(nil, tc.value)); got != tc.json {
				t.Errorf("canonical JSON %s, want %s", got, tc.json)
			}
		})
	}
}

// SumBytes reads every byte, where Sum of the same bytes as a string reads each invalid one as U+FFFD, and keeps the
// form the digests of bytes always had, the Sum of their lowercase hex, so no ETag or stamp changes.
func TestSumBytesCountsEveryByte(t *testing.T) {
	if Sum("a.v1", string([]byte{0xfe})) != Sum("a.v1", string([]byte{0xff})) {
		t.Fatal("Sum no longer reads invalid UTF-8 alike; this test shows nothing")
	}
	if SumBytes("a.v1", []byte{0xfe}) == SumBytes("a.v1", []byte{0xff}) {
		t.Error("two different bytes share a digest")
	}
	if SumBytes("a.v1", []byte{0xab, 0x01}) != Sum("a.v1", "ab01") {
		t.Error("the digest of bytes is not the Sum of their lowercase hex")
	}
}

func TestSumSeparatesDomains(t *testing.T) {
	if Sum("a.v1", "x") == Sum("b.v1", "x") {
		t.Error("two domains share a digest")
	}
	// The NUL byte keeps a domain from running into its value.
	if Sum("a", "bc") == Sum("ab", "c") {
		t.Error("a domain ran into its value")
	}
}

func TestSumPanicsOnValuesWithoutCanonicalJSON(t *testing.T) {
	cases := []struct {
		name  string
		value any
	}{
		{"a float", 1.5},
		{"a struct", struct{ A string }{"x"}},
		{"a nested float", []any{"x", 1.5}},
		{"an int32", int32(1)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			defer func() {
				recovered := recover()
				if message, ok := recovered.(string); !ok || !strings.HasPrefix(message, "digest: no canonical JSON") {
					t.Errorf("panic %v, want the canonical JSON panic", recovered)
				}
			}()
			Sum("test.v1", tc.value)
		})
	}
}
