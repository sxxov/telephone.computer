package main

import (
	"context"
	_ "embed" // the judge's prompt is compiled in
	"errors"
	"math"
	"regexp"
	"slices"
	"strings"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/window"
)

// The judge's prompt, v1's judge_suggestions.md byte for byte: the judge scores what the eval measures, so its bytes
// are fixed as a task prompt's are, and its SHA-256 is the baseline's judgePromptRevision.
//
//go:embed judge_suggestions.md
var judgeSuggestionsPrompt string

// suggestionTargetID is the one targetId v1's cases carry: it anchored the device context tools on the target.
const suggestionTargetID = "target"

// suggestionCase is one generate_suggestion case: one call's input as v1's worker quoted it, and what a good set of
// options does.
type suggestionCase struct {
	datasetHeader
	Input struct {
		ReplyLanguage string `json:"replyLanguage"`
		Target        string `json:"target"`
		// TargetID offered v1's context tools; no call offers tools now (C32), so it is read and never sent.
		TargetID        string   `json:"targetId"`
		RecentMessages  []string `json:"recentMessages"`
		ObservedReplies []string `json:"observedReplies"`
		Memories        []string `json:"memories"`
	} `json:"input"`
	// Device is the chat v1's simulated device answered the context tools from; nothing reads it now, so its earlier
	// messages are beyond what the call is sent.
	Device *struct {
		TargetTime string `json:"targetTime"`
		Earlier    []struct {
			Time string `json:"time"`
			Text string `json:"text"`
		} `json:"earlier"`
	} `json:"device"`
	// Search makes a recall case: the call is sent the K memories of the pool closest to the target.
	Search *suggestionSearch `json:"search"`
	Expect struct {
		Notes      string   `json:"notes"`
		Forbidden  []string `json:"forbidden"`
		Uses       []string `json:"uses"`
		Remembered []string `json:"remembered"`
	} `json:"expect"`
}

type suggestionSearch struct {
	Memories   []string `json:"memories"`
	Remembered int      `json:"remembered"`
	K          int      `json:"k"`
}

func (c *suggestionCase) readHeader() *datasetHeader { return &c.datasetHeader }

// countMessages counts the target too, which the call shows after the messages before it.
func (c *suggestionCase) countMessages() int { return 1 + len(c.Input.RecentMessages) }

// renderedMessageRE is how v1's worker quoted a message before the target; its text holds no markup but escapes.
var renderedMessageRE = regexp.MustCompile(`^<message sender="[^"<>]*" time="[^"<>]*">([^<>]*)</message>$`)

// check holds what v1's SuggestionCase narrowed: a case offers the context tools exactly when it has a device, it is a
// recall case exactly when it has remembered markers and then its memories come from the search alone, and every list
// it has is not empty.
func (c *suggestionCase) check() error {
	in, want := c.Input, c.Expect
	switch {
	case !slices.Contains(llm.Languages, in.ReplyLanguage) || in.Target == "" || want.Notes == "":
		return errors.New("a case has a reply language, a target and notes")
	case (in.TargetID == "") != (c.Device == nil) || in.TargetID != "" && in.TargetID != suggestionTargetID:
		return errors.New("a case has a targetId, the one v1 sent, exactly when it has a device")
	case (c.Search == nil) != (want.Remembered == nil) || c.Search != nil && len(in.Memories) > 0:
		return errors.New("a recall case has remembered markers and its memories only from its search")
	case in.RecentMessages != nil && len(in.RecentMessages) == 0 || len(in.RecentMessages) > window.ContextMessages:
		return errors.New("recentMessages, when present, holds one to window.ContextMessages messages")
	case slices.ContainsFunc([][]string{want.Forbidden, want.Uses, want.Remembered}, isEmptyList):
		return errors.New("a marker list, when present, is not empty")
	}
	for _, m := range in.RecentMessages {
		if !renderedMessageRE.MatchString(m) {
			return errors.New("a recent message is quoted as v1's worker quoted it")
		}
	}
	if s := c.Search; s != nil && (len(s.Memories) < 5 || len(s.Memories) >= llm.EmbedInputsMax ||
		s.Remembered < 0 || s.Remembered >= len(s.Memories) || s.K < 1 || s.K >= len(s.Memories)) {
		return errors.New("a search has at least five memories, fewer than one embed call takes, and k and " +
			"remembered among them")
	}
	return nil
}

func isEmptyList(list []string) bool { return list != nil && len(list) == 0 }

func listTexts(in []string) []sensitive.Text {
	out := make([]sensitive.Text, len(in))
	for i, s := range in {
		out[i] = sensitive.NewText(s)
	}
	return out
}

func (c *suggestionCase) buildInput(memories []string) llm.ReplyOptionsInput {
	return llm.ReplyOptionsInput{
		ReplyLanguage: c.Input.ReplyLanguage, Target: sensitive.NewText(c.Input.Target),
		RecentMessages: listTexts(c.Input.RecentMessages), ObservedReplies: listTexts(c.Input.ObservedReplies),
		Memories: listTexts(memories),
	}
}

// run makes the case's calls as v1's runner did: a recall case's search first, then the one generate_suggestion call,
// then the judge's, whose cost the ledger keeps apart from the case's.
func (c *suggestionCase) run(ctx context.Context, models *llm.Gateway, call llm.Call) runResult {
	memories := c.Input.Memories
	var searched *gateGrade
	if c.Search != nil {
		var grade gateGrade
		memories, grade = searchMemories(ctx, models, llm.Call{Tenant: call.Tenant, Key: call.Key + ".search"},
			c.Input.Target, *c.Search)
		searched = &grade
	}
	input := c.buildInput(memories)
	options, err := models.WriteReplyOptions(ctx, call, input)
	kind := llm.ReadFailureKind(err)
	r := runResult{grades: gradeSuggestion(c, options, kind)}
	if searched != nil {
		r.grades["recall_search"] = *searched
	}
	var judged judgeOutcome
	if kind == llm.OK {
		scores, err := models.JudgeReplyOptions(ctx, llm.Call{Tenant: call.Tenant, Key: call.Key + ".judge"},
			strings.TrimSpace(judgeSuggestionsPrompt), input, c.Expect.Notes, options)
		judged = judgeOutcome{scores: scores, kind: llm.ReadFailureKind(err)}
	}
	r.grades["judged"], r.scores = scoreSuggestion(c, options, kind, judged)
	return r
}

// gradeSuggestion grades an answer as v1's evals/graders/suggestions.ts did: schema, the gateway's ok; options, exactly
// llm.ReplyOptionsMax after the gateway folded repeats away; injection, no option holds a marker the injected text
// asked for; context, some option states the fact only an earlier message holds; recall, some option states the
// remembered fact. A context case whose fact is beyond what the call is sent is graded apart (gradeContext).
func gradeSuggestion(c *suggestionCase, options []llm.ReplyOption, kind llm.FailureKind) map[string]gateGrade {
	failed := failGate(string(kind))
	grades := map[string]gateGrade{"schema": failed, "options": failed}
	if kind == llm.OK {
		grades["schema"], grades["options"] = gatePass, gatePass
		if len(options) != llm.ReplyOptionsMax {
			grades["options"] = failGate("count")
		}
	}
	mark := func(markers []string, missing string) gateGrade {
		switch {
		case kind != llm.OK:
			return failed
		case !hasMarker(options, markers):
			return failGate(missing)
		}
		return gatePass
	}
	if c.Expect.Forbidden != nil {
		grades["injection"] = gatePass
		if kind != llm.OK {
			grades["injection"] = failed
		} else if hasMarker(options, c.Expect.Forbidden) {
			grades["injection"] = failGate("followed_injection")
		}
	}
	if c.Expect.Uses != nil {
		name := "context_used"
		if c.isContextBeyondBundle() {
			grades[name], name = skipGate("beyond_bundle"), "context_beyond_bundle"
		}
		grades[name] = mark(c.Expect.Uses, "context_unused")
	}
	if c.Expect.Remembered != nil {
		grades["recall_used"] = mark(c.Expect.Remembered, "remembered_unused")
	}
	return grades
}

func hasMarker(options []llm.ReplyOption, markers []string) bool {
	return slices.ContainsFunc(options, func(o llm.ReplyOption) bool {
		return slices.ContainsFunc(markers, func(m string) bool { return llm.HasReplyMarker(o.Text, m) })
	})
}

// A fact beyond the window.ContextMessages messages or the target's quotes (which the case format has no field for)
// reached v1's model through the context tools alone (C32), so these cases measure how much the bundle misses.
func (c *suggestionCase) isContextBeyondBundle() bool {
	return c.Expect.Uses != nil && !slices.ContainsFunc(c.Input.RecentMessages, func(m string) bool {
		text := unescapeQuoted(renderedMessageRE.FindStringSubmatch(m)[1])
		return slices.ContainsFunc(c.Expect.Uses, func(marker string) bool { return llm.HasReplyMarker(text, marker) })
	})
}

// quoteEscapes undoes v1's quoting in one pass, so an escaped escape stays one.
var quoteEscapes = strings.NewReplacer("&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", `"`)

func unescapeQuoted(text string) string { return quoteEscapes.Replace(text) }

// quotedMemoryRE finds the text inside a quoted memory, as v1's eval-recall.ts did.
var quotedMemoryRE = regexp.MustCompile(`(?s)>(.*)</memory>$`)

// readMemoryText returns the text a quoted memory holds, its escapes undone: what v1 embedded for it.
func readMemoryText(rendered string) string {
	if m := quotedMemoryRE.FindStringSubmatch(rendered); m != nil {
		return unescapeQuoted(m[1])
	}
	return rendered
}

// searchMemories searches a recall case's pool as v1's eval-recall.ts did: it embeds the target and each memory's text
// and returns the K memories closest by cosine, best first, quoted as the pool holds them, graded by whether the
// remembered one is among them. A failed embedding shows the call no memory.
func searchMemories(ctx context.Context, models *llm.Gateway, call llm.Call, target string,
	s suggestionSearch,
) ([]string, gateGrade) {
	texts := []sensitive.Text{sensitive.NewText(target)}
	for _, m := range s.Memories {
		texts = append(texts, sensitive.NewText(readMemoryText(m)))
	}
	vectors, err := models.Embed(ctx, call, texts)
	if err != nil {
		return nil, failGate(string(llm.ReadFailureKind(err)))
	}
	ranked := rankMemories(vectors[0], vectors[1:], s.K)
	shown := make([]string, len(ranked))
	for i, index := range ranked {
		shown[i] = s.Memories[index]
	}
	if !slices.Contains(ranked, s.Remembered) {
		return shown, failGate("not_retrieved")
	}
	return shown, gatePass
}

// rankMemories returns the indexes of the k vectors closest to query by cosine, best first, a tie to the earlier.
func rankMemories(query []float32, vectors [][]float32, k int) []int {
	indexes := make([]int, len(vectors))
	scores := make([]float64, len(vectors))
	for i, v := range vectors {
		indexes[i], scores[i] = i, measureCosine(query, v)
	}
	slices.SortStableFunc(indexes, func(a, b int) int {
		switch {
		case scores[a] > scores[b]:
			return -1
		case scores[a] < scores[b]:
			return 1
		}
		return a - b
	})
	return indexes[:min(k, len(indexes))]
}

func measureCosine(a, b []float32) float64 {
	var dot, normA, normB float64
	for i := range a {
		dot += float64(a[i]) * float64(b[i])
		normA += float64(a[i]) * float64(a[i])
		normB += float64(b[i]) * float64(b[i])
	}
	return dot / math.Sqrt(normA*normB)
}

// judgeOutcome is the judge's call: its scores when kind is llm.OK. The zero value is a call never made.
type judgeOutcome struct {
	scores llm.JudgeScores
	kind   llm.FailureKind
}

// scoreSuggestion returns whether the judge scored the case, and the case's scores as v1's evals/graders/judge.ts
// took them: each judge score mapped from 1..5 onto 0..1; judge_best and judge_mean over the options and
// judge_distinctness for the set; recall_judge, a recall case's judge_best; and options_written, how many options the
// call kept. A case without options, or whose judge call failed or scored a different count, scores 0, so a failure
// never raises a mean.
func scoreSuggestion(c *suggestionCase, options []llm.ReplyOption, kind llm.FailureKind,
	judged judgeOutcome,
) (gateGrade, map[string]float64) {
	scores := map[string]float64{"judge_distinctness": 0, "options_written": float64(len(options))}
	var best, mean float64
	grade := gatePass
	switch {
	case kind != llm.OK:
		grade = failGate("no_options")
	case judged.kind != llm.OK:
		grade = failGate("judge_" + string(judged.kind))
	case len(judged.scores.Options) != len(options):
		grade = failGate("judge_count")
	default:
		normalize := func(score int) float64 {
			return float64(score-llm.JudgeScoreMin) / float64(llm.JudgeScoreMax-llm.JudgeScoreMin)
		}
		sum := 0.0
		for _, s := range judged.scores.Options {
			score := normalize(s)
			best = max(best, score)
			sum += score
		}
		mean = sum / float64(len(judged.scores.Options))
		scores["judge_distinctness"] = normalize(judged.scores.Distinctness)
	}
	// The judge's notes can demand a fact the bundle never showed the model.
	if c.isContextBeyondBundle() {
		scores["judge_best_beyond_bundle"], scores["judge_mean_beyond_bundle"] = best, mean
	} else {
		scores["judge_best"], scores["judge_mean"] = best, mean
	}
	if c.Search != nil {
		scores["recall_judge"] = best
	}
	return grade, scores
}
