package replay

import (
	"encoding/binary"
	"fmt"
	"math/big"
	"math/bits"
	"strconv"
)

// feistelRounds is how many rounds permuteDigits runs: FF1's count, enough that each output digit depends on every
// input digit through the key.
const feistelRounds = 10

// digits maps a run of ASCII digits to another run of the same length, one to one at every length, under the
// recording's key: so two numbers never merge, a number maps alike wherever it appears, and a run starts with 0
// exactly when the original does. It walks the keyed permutation of the runs of its length (permuteDigits) until it
// reaches a run of the original's class; a walk restricted to a class is a permutation of that class.
func (s *Scrubber) digits(run string) string {
	mapped := run
	for {
		mapped = s.permuteDigits(mapped)
		if (mapped[0] == '0') == (run[0] == '0') {
			return mapped
		}
	}
}

// permuteDigits is a keyed permutation of the runs of digits of run's length: a balanced Feistel network over the run's
// two halves, as FF1 builds one, with a round function keyed by the recording's key, the length and the round. A
// single digit is shuffled by the key instead.
func (s *Scrubber) permuteDigits(run string) string {
	n := len(run)
	if n == 1 {
		return string('0' + s.digitShuffle()[run[0]-'0'])
	}
	a, b := run[:n/2], run[n/2:]
	for round := range feistelRounds {
		a, b = b, s.feistelHalf(a, s.keystream(roundDomain(n, round), b, len(b)/2+16))
	}
	return a + b
}

// roundDomain names the round function of one round at one length, so no two share a keystream.
func roundDomain(n, round int) string {
	return "digits " + strconv.Itoa(n) + " " + strconv.Itoa(round)
}

// maxWordDigits is the widest half feistelHalf adds in a machine word: two 18-digit numbers sum below 2^64.
const maxWordDigits = 18

// feistelHalf is half plus the round's keyed bytes, modulo 10 to the half's width, written at that width. The bytes
// run well past the width, so their residue is near uniform.
func (s *Scrubber) feistelHalf(half string, keyed []byte) string {
	width := len(half)
	if width <= maxWordDigits {
		modulus := pow10[width]
		var value uint64
		for _, digit := range []byte(half) {
			value = value*10 + uint64(digit-'0')
		}
		hi, lo := binary.BigEndian.Uint64(keyed[:8]), binary.BigEndian.Uint64(keyed[8:16])
		_, residue := bits.Div64(hi%modulus, lo, modulus)
		return fmt.Sprintf("%0*d", width, (value+residue)%modulus)
	}
	sum, _ := new(big.Int).SetString(half, 10)
	sum.Add(sum, new(big.Int).SetBytes(keyed))
	sum.Mod(sum, new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(width)), nil))
	return fmt.Sprintf("%0*s", width, sum.String())
}

// pow10 are the powers of ten a machine word holds, to maxWordDigits.
var pow10 = func() [maxWordDigits + 1]uint64 {
	var out [maxWordDigits + 1]uint64
	out[0] = 1
	for i := 1; i < len(out); i++ {
		out[i] = out[i-1] * 10
	}
	return out
}()

// digitShuffle is the keyed permutation of the ten digits: a Fisher-Yates shuffle drawn from the key.
func (s *Scrubber) digitShuffle() [10]byte {
	order := [10]byte{0, 1, 2, 3, 4, 5, 6, 7, 8, 9}
	stream := s.keystream("digits 1", "", 2*len(order))
	for i := len(order) - 1; i > 0; i-- {
		j := (int(stream[2*i])<<8 | int(stream[2*i+1])) % (i + 1)
		order[i], order[j] = order[j], order[i]
	}
	return order
}
