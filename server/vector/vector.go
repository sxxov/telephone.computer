// Package vector is how a tenant file holds a memory's embedding, and how near two embeddings are: what a window's
// extraction ranks its chat's memories by (server/chats), what Space search reranks its candidates by
// (server/search), exactly (RFC §7.5), and what the evals' recall search ranks a case's memories by.
package vector

import (
	"cmp"
	"encoding/binary"
	"math"
	"slices"
)

// Encode is v as memories.vector holds it: little-endian float32s.
func Encode(v []float32) []byte {
	b := make([]byte, 0, 4*len(v))
	for _, x := range v {
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(x))
	}
	return b
}

func Decode(b []byte) []float32 {
	v := make([]float32, len(b)/4)
	for i := range v {
		v[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	return v
}

// MeasureCosine checks no width: both vectors are llm.EmbedDims wide, since the stored ones were written from the
// gateway's embeddings, which it checks against that width.
func MeasureCosine(a, b []float32) float64 {
	var dot, na, nb float64
	for i := range a {
		dot += float64(a[i]) * float64(b[i])
		na += float64(a[i]) * float64(a[i])
		nb += float64(b[i]) * float64(b[i])
	}
	if na == 0 || nb == 0 {
		return 0
	}
	return dot / math.Sqrt(na*nb)
}

// RankNearest returns the indexes of the k vectors nearest query by cosine, nearest first, a tie to the earlier.
func RankNearest(query []float32, vectors [][]float32, k int) []int {
	near := make([]float64, len(vectors))
	order := make([]int, len(vectors))
	for i, v := range vectors {
		near[i], order[i] = MeasureCosine(query, v), i
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(near[b], near[a]) })
	return order[:min(k, len(order))]
}
