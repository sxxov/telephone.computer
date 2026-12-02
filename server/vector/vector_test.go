package vector_test

import (
	"math"
	"slices"
	"testing"

	"telephone.computer/server/vector"
)

func TestAnEncodedVectorDecodesAsItWasAndCosineRanksByAngle(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		a, b []float32
		want float64
	}{
		"the same":   {[]float32{1, 2, 3}, []float32{2, 4, 6}, 1},
		"orthogonal": {[]float32{1, 0}, []float32{0, -3}, 0},
		"opposite":   {[]float32{1, -1}, []float32{-2, 2}, -1},
		"a zero":     {[]float32{0, 0}, []float32{1, 1}, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := vector.Decode(vector.Encode(tc.a)); !slices.Equal(got, tc.a) {
				t.Errorf("Decode(Encode(%v)) = %v", tc.a, got)
			}
			if got := vector.MeasureCosine(tc.a, tc.b); math.Abs(got-tc.want) > 1e-9 {
				t.Errorf("MeasureCosine(%v, %v) = %v, want %v", tc.a, tc.b, got, tc.want)
			}
		})
	}
}
