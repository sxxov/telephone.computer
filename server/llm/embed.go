package llm

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"telephone.computer/shared/sensitive"
)

// Embeddings, ported from v1's server/common/llm/embeddings.ts.

const (
	// embedModel is the embedding model (C81).
	embedModel = "text-embedding-3-small"
	// EmbeddingDims is every vector's width: text-embedding-3 shortens natively, and 512 keeps a memory's vector to
	// 2 KB in its tenant file (RFC §7.2).
	EmbeddingDims = 512
	// EmbedInputsMax bounds one call's texts: a window's memories (at most MemoriesMax) fit in one call.
	EmbedInputsMax = 128
	// EmbedInputBytesMax bounds one text: CJK runs about a token per 3 bytes, so 16 KiB stays under the model's
	// 8,192-token input.
	EmbedInputBytesMax = 16 << 10
	// embedTimeout bounds one request.
	embedTimeout = 20 * time.Second
	// A float coordinate takes at most about 24 characters in JSON with its separator; the rest is the envelope.
	bytesPerCoordinate  = 32
	embedAnswerOverhead = 64 << 10
)

// errEmbedInput is input the caller should have bounded: no text, too many, an empty one or one too long.
var errEmbedInput = errors.New("llm: embedding input out of bounds")

type (
	embedRequest struct {
		Model          string   `json:"model"`
		Input          []string `json:"input"`
		Dimensions     int      `json:"dimensions"`
		EncodingFormat string   `json:"encoding_format"`
	}
	embedAnswer struct {
		Object string `json:"object"`
		Model  string `json:"model"`
		Data   []struct {
			Object    string    `json:"object"`
			Index     int       `json:"index"`
			Embedding []float64 `json:"embedding"`
		} `json:"data"`
		Usage *struct {
			PromptTokens int64 `json:"prompt_tokens"`
			TotalTokens  int64 `json:"total_tokens"`
		} `json:"usage"`
	}
)

// Embed returns a vector of EmbeddingDims for each text, in order.
func (g *Gateway) Embed(ctx context.Context, call Call, texts []sensitive.Text) ([][]float32, error) {
	if len(texts) == 0 || len(texts) > EmbedInputsMax {
		return nil, errEmbedInput
	}
	for _, text := range texts {
		if text.Len() > EmbedInputBytesMax || strings.TrimSpace(sensitive.RevealText(text)) == "" {
			return nil, errEmbedInput
		}
	}
	body, err := encode(embedRequest{Model: embedModel, Input: wireEmbed(texts), Dimensions: g.dims,
		EncodingFormat: "float"})
	if err != nil {
		return nil, err
	}
	cost := reserved(embedModel, int64(len(body)), 0)
	answer, spent, err := g.send(ctx, exchange{
		call: call, path: "embeddings", body: body, contentType: "application/json", timeout: embedTimeout,
		reserved: cost, answerMax: embedAnswerOverhead + int64(len(texts)*g.dims*bytesPerCoordinate),
	})
	var vectors [][]float32
	if err == nil {
		vectors, spent, err = g.readEmbeddings(answer, len(texts), cost)
	}
	g.record(ctx, call, Embed, embedModel, KindOf(err), spent)
	return vectors, err
}

// readEmbeddings reads count vectors of the gateway's width, each finite and not zero, one per index.
func (g *Gateway) readEmbeddings(body []byte, count int, cost int64) ([][]float32, usage, error) {
	var answer embedAnswer
	if json.Unmarshal(body, &answer) != nil || answer.Object != "list" || !modelMatches(embedModel, answer.Model) {
		return nil, unknownUsage(cost), fail(InvalidOutput, true, "envelope")
	}
	spent := unknownUsage(cost)
	if u := answer.Usage; u != nil && u.PromptTokens >= 0 && u.TotalTokens >= u.PromptTokens {
		spent = tokenUsage(embedModel, usage{input: u.PromptTokens})
	}
	if len(answer.Data) != count {
		return nil, spent, fail(InvalidOutput, true, "vectors")
	}
	vectors := make([][]float32, count)
	for _, item := range answer.Data {
		if item.Object != "embedding" || item.Index < 0 || item.Index >= count || vectors[item.Index] != nil ||
			len(item.Embedding) != g.dims {
			return nil, spent, fail(InvalidOutput, true, "vectors")
		}
		vector, norm := make([]float32, g.dims), 0.0
		for i, x := range item.Embedding {
			vector[i], norm = float32(x), norm+x*x
		}
		if math.IsNaN(norm) || math.IsInf(norm, 0) || norm == 0 {
			return nil, spent, fail(InvalidOutput, true, "vectors")
		}
		vectors[item.Index] = vector
	}
	return vectors, spent, nil
}
