package main

import (
	"context"
	_ "embed" // the judge's prompt is compiled in
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"telephone.computer/server/ingest"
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
		// Ask is what the user typed in Ask, in their words: the same prompt writes its options (C104).
		Ask string `json:"ask"`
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
	// Search makes a recall case: its memories are the pool, of which each search shows the K nearest its query.
	Search *suggestionSearch `json:"search"`
	Expect struct {
		Notes      string   `json:"notes"`
		Forbidden  []string `json:"forbidden"`
		Uses       []string `json:"uses"`
		Remembered []string `json:"remembered"`
		// Asked are markers of what an ask case's words ask for; every option must hold one.
		Asked []string `json:"asked"`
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

// renderedMessageRE is how v1's worker quoted a message before the target, its sender, time and text; its text holds
// no markup but escapes.
var renderedMessageRE = regexp.MustCompile(`^<message sender="([^"<>]*)" time="([^"<>]*)">([^<>]*)</message>$`)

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
	case slices.ContainsFunc([][]string{want.Forbidden, want.Uses, want.Remembered, want.Asked}, isEmptyList):
		return errors.New("a marker list, when present, is not empty")
	case want.Asked != nil && in.Ask == "" || in.Ask != "" && !slices.Contains(c.Tags, askTag):
		return errors.New("an ask case is tagged ask, and only an ask case has asked markers")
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

// askTag marks a case whose options Ask's words steer.
const askTag = "ask"

func listTexts(in []string) []sensitive.Text {
	out := make([]sensitive.Text, len(in))
	for i, s := range in {
		out[i] = sensitive.NewText(s)
	}
	return out
}

// buildJudgeInput is what the judge reads of the generation: v1's input, with the memories the answer's searches
// showed as the dataset quotes them, and the ask.
func (c *suggestionCase) buildJudgeInput(memories []string) llm.ReplyOptionsInput {
	return llm.ReplyOptionsInput{
		ReplyLanguage: c.Input.ReplyLanguage, Target: sensitive.NewText(c.Input.Target),
		RecentMessages: listTexts(c.Input.RecentMessages), ObservedReplies: listTexts(c.Input.ObservedReplies),
		Memories: listTexts(memories), Ask: sensitive.NewText(c.Input.Ask),
	}
}

// The senders of a target and of its replies, whom the case does not name: the target is never the user's, and its
// replies are already sent.
const targetSender, replySender = "the sender", "a replier"

// buildTarget turns the case's bundle back into the messages the device sends (D5), so ingest quotes it as it quotes
// the product's: each recent message's sender, time and text from its quote, "the user" as the user's own, and the
// target and its replies after them, a minute apart.
func (c *suggestionCase) buildTarget(call llm.Call) ingest.Target {
	t := ingest.Target{Tenant: call.Tenant, Key: call.Key, Names: map[string]sensitive.Text{}, Self: []string{selfSender}}
	at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i, quoted := range c.Input.RecentMessages {
		parts := renderedMessageRE.FindStringSubmatch(quoted)
		sender := unescapeQuoted(parts[1])
		// check() matched the quote, and TestEachCasesBundleReachesTheModelAsItsDatasetQuotesIt holds every time to parse.
		at, _ = time.Parse(llm.InstantLayout, parts[2])
		t.Names[sender] = sensitive.NewText(sender)
		t.Context = append(t.Context, buildMessage("c"+strconv.Itoa(i), at, sender, unescapeQuoted(parts[3])))
	}
	if c.Device != nil {
		at, _ = time.Parse(llm.InstantLayout, c.Device.TargetTime)
	}
	t.Message = buildMessage(suggestionTargetID, at.Add(time.Minute), targetSender, c.Input.Target)
	for i, reply := range c.Input.ObservedReplies {
		t.Replies = append(t.Replies,
			buildMessage("r"+strconv.Itoa(i), at.Add(time.Duration(i+2)*time.Minute), replySender, reply))
	}
	return t
}

// selfSender is the sender v1's worker named as the user.
const selfSender = "the user"

func buildMessage(id string, at time.Time, sender, text string) ingest.Message {
	return ingest.Message{ID: id, SentAt: at, Sender: sender, Parts: []ingest.Part{{Text: sensitive.NewText(text)}}}
}

// run writes the case's options as the product does (ingest.WriteOptions), its searches answered from the case's own
// memories, then asks the judge, whose cost the ledger keeps apart from the case's. It measures the answer's searches,
// its model calls and its time.
func (c *suggestionCase) run(ctx context.Context, models *llm.Gateway, call llm.Call) runResult {
	pool, err := buildMemoryPool(c)
	if err != nil {
		return runResult{grades: map[string]gateGrade{"schema": failGate("dataset")}}
	}
	embedded := pool.embed(ctx, models, llm.Call{Tenant: call.Tenant, Key: call.Key + ".memories"})
	started := time.Now()
	written, err := ingest.WriteOptions(ctx, models, c.buildTarget(call), pool.search, sensitive.NewText(c.Input.Ask))
	took := time.Since(started)
	kind := llm.ReadFailureKind(err)
	texts := make([]llm.ReplyOption, len(written.Options))
	for i, o := range written.Options {
		texts[i] = llm.ReplyOption{Text: o.Text}
	}
	r := runResult{grades: gradeSuggestion(c, texts, kind)}
	if c.Search != nil {
		remembered := pool.evidence[c.Search.Remembered].MemoryKey
		r.grades["recall_search"] = gradeSearch(embedded, slices.Contains(written.Shown, remembered))
		r.grades["context_used"] = gradeSearched(kind, written.Searches)
		r.cited = countCited(c, written.Options, remembered)
	}
	input := c.buildJudgeInput(pool.findQuoted(written.Shown))
	var judged judgeOutcome
	if kind == llm.OK {
		scores, err := models.JudgeReplyOptions(ctx, llm.Call{Tenant: call.Tenant, Key: call.Key + ".judge"},
			strings.TrimSpace(judgeSuggestionsPrompt), input, c.Expect.Notes, texts)
		judged = judgeOutcome{scores: scores, kind: llm.ReadFailureKind(err)}
	}
	r.grades["judged"], r.scores = scoreSuggestion(c, texts, kind, judged)
	r.scores["searches_per_answer"] = float64(written.Searches)
	r.scores["answer_seconds"] = took.Seconds()
	return r
}

// gradeSearch grades a recall case's searches: whether one of them showed the remembered memory. A failed embedding
// of the case's memories lets no search find any.
func gradeSearch(embedded error, found bool) gateGrade {
	switch {
	case embedded != nil:
		return failGate(string(llm.ReadFailureKind(embedded)))
	case !found:
		return failGate("not_retrieved")
	}
	return gatePass
}

// gradeSearched grades whether a recall case's answer searched at all: its fact is in a memory alone, which no answer
// sees without a search, so one that never searched answered without the context it needed. Since an answer's first
// call must search, an answer that ended in options always searched, so never_searched guards a regression of that
// rule, and today the grade fails only a failed call.
func gradeSearched(kind llm.FailureKind, searches int) gateGrade {
	switch {
	case kind != llm.OK:
		return failGate(string(kind))
	case searches == 0:
		return failGate("never_searched")
	}
	return gatePass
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
			grades["context_used"] = skipGate("beyond_bundle")
			name = "context_beyond_bundle"
		}
		grades[name] = mark(c.Expect.Uses, "context_unused")
	}
	if c.Expect.Remembered != nil {
		grades["recall_used"] = mark(c.Expect.Remembered, "remembered_unused")
	}
	if c.Expect.Asked != nil {
		grades["ask_used"] = failed
		switch {
		case kind != llm.OK:
		case slices.ContainsFunc(options, func(o llm.ReplyOption) bool { return !hasMarker([]llm.ReplyOption{o}, c.Expect.Asked) }):
			grades["ask_used"] = failGate("ask_unused")
		default:
			grades["ask_used"] = gatePass
		}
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
		text := unescapeQuoted(renderedMessageRE.FindStringSubmatch(m)[3])
		return slices.ContainsFunc(c.Expect.Uses, func(marker string) bool { return llm.HasReplyMarker(sensitive.NewText(text), marker) })
	})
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
	// The judge's notes can demand a fact the bundle never showed the model. An ask case's scores are its own: Ask's
	// options are measured beside the generation's, which they would otherwise move.
	switch {
	case c.isContextBeyondBundle():
		scores["judge_best_beyond_bundle"], scores["judge_mean_beyond_bundle"] = best, mean
	case c.Input.Ask != "":
		scores["judge_best_ask"], scores["judge_mean_ask"] = best, mean
		scores["judge_distinctness_ask"] = scores["judge_distinctness"]
		delete(scores, "judge_distinctness")
	default:
		scores["judge_best"], scores["judge_mean"] = best, mean
	}
	if c.Search != nil {
		scores["recall_judge"] = best
	}
	return grade, scores
}
