package replay

import (
	"fmt"
	"math"
	"strconv"
	"testing"
)

// The digit map is a keyed permutation at every width: no two runs of one length map to the same run, a run keeps its
// length, and it starts with 0 exactly when the original does, so a phone number stays one. Checked exhaustively up to
// four digits, where a hash that is not one to one merges values at once.
func TestTheDigitMapIsOneToOneAtEveryWidth(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for width := 1; width <= 4; width++ {
		seen := map[string]string{}
		for n := range int(math.Pow10(width)) {
			run := fmt.Sprintf("%0*d", width, n)
			mapped := scrubber.digits(run)
			switch {
			case len(mapped) != width || !isDigits(mapped):
				t.Fatalf("%q became %q", run, mapped)
			case (mapped[0] == '0') != (run[0] == '0'):
				t.Fatalf("%q became %q: a leading zero came or went", run, mapped)
			case seen[mapped] != "":
				t.Fatalf("%q and %q both became %q", seen[mapped], run, mapped)
			}
			seen[mapped] = run
		}
	}
	if long := "601234567890123456789012345"; scrubber.digits(long) == long || len(scrubber.digits(long)) != len(long) {
		t.Errorf("a %d-digit run became %q", len(long), scrubber.digits(long))
	}
}

// The map depends on the recording's key, so another key maps the same run elsewhere, and maps alike within itself.
func TestTheDigitMapIsKeyed(t *testing.T) {
	t.Parallel()
	first, second := NewScrubber(testKey, testBase), NewScrubber([]byte("another recording's key"), testBase)
	differ := 0
	for n := 1000; n < 1100; n++ {
		run := strconv.Itoa(n)
		if first.digits(run) != NewScrubber(testKey, testBase).digits(run) {
			t.Fatalf("%s mapped two ways under one key", run)
		}
		if first.digits(run) != second.digits(run) {
			differ++
		}
	}
	if differ < 90 {
		t.Errorf("only %d of 100 runs mapped differently under another key", differ)
	}
}

// An integer id maps as its decimal does in a JID or text wherever that fits its type, and otherwise to another value
// its type holds, still one to one: every id of a byte-sized field maps to a distinct non-zero byte.
func TestAnIntegerIDMapsLikeItsDigitsAndStaysOneToOneInItsType(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for _, n := range []uint64{4821, 60123456789, 100012345678901, math.MaxInt64} {
		want, err := strconv.ParseUint(scrubber.digits(strconv.FormatUint(n, 10)), 10, 64)
		if err == nil && want <= math.MaxInt64 && scrubber.idNumber(n, math.MaxInt64) != want {
			t.Errorf("%d maps to %d as an integer and to %d as digits", n, scrubber.idNumber(n, math.MaxInt64), want)
		}
	}
	for _, limit := range []uint64{math.MaxUint8, 1000} {
		seen := map[uint64]uint64{}
		for n := uint64(1); n <= limit; n++ {
			mapped := scrubber.idNumber(n, limit)
			if mapped == 0 || mapped > limit || seen[mapped] != 0 {
				t.Fatalf("under %d, %d became %d (already %d's)", limit, n, mapped, seen[mapped])
			}
			seen[mapped] = n
		}
	}
	if got := scrubber.integer(math.MinInt64, field{name: "senderFbid"}, math.MaxInt64); got >= 0 {
		t.Errorf("the least int64 id became %d, not another negative id", got)
	}
}
