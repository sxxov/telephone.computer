package main

import (
	"context"
	"errors"
	"maps"
	"slices"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// extractCase is one extract_window case: what the pipeline sends for one window, and what a good answer holds.
type extractCase struct {
	header
	Input  extractInput  `json:"input"`
	Expect extractExpect `json:"expect"`
}

type extractInput struct {
	MaxMemories  int           `json:"maxMemories"`
	Participants []participant `json:"participants"`
	Messages     []message     `json:"messages"`
	Memories     []prior       `json:"memories"`
	Remember     string        `json:"remember"`
}

type extractExpect struct {
	// Memories is "some" or "none".
	Memories string `json:"memories"`
	// MinMemories is the fewest memories a window of several facts supports (1 when unset).
	MinMemories int `json:"minMemories"`
	// Calendar is every calendar entry of the memories together.
	Calendar []expectedEntry `json:"calendar"`
	// Supersedes are the prior memories the memories supersede between them.
	Supersedes []string `json:"supersedes"`
	// Cites are messages some memory must cite.
	Cites []string `json:"cites"`
	// Speakers: every memory citing Source names Speaker, who said it, as its speaker.
	Speakers []struct {
		Source  string `json:"source"`
		Speaker string `json:"speaker"`
	} `json:"speakers"`
}

// participant and message are a call's senders and messages as a case writes them, which are v1's input's.
type participant struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Self bool   `json:"self"`
}

type message struct {
	ID        string `json:"id"`
	SentAt    string `json:"sentAt"`
	Sender    string `json:"sender"`
	Text      string `json:"text"`
	ReplyTo   string `json:"replyTo"`
	Truncated bool   `json:"truncated"`
}

type prior struct {
	ID       string `json:"id"`
	Memory   string `json:"memory"`
	Calendar []struct {
		ID       string           `json:"id"`
		Kind     llm.CalendarKind `json:"kind"`
		FromDate string           `json:"fromDate"`
		ToDate   string           `json:"toDate"`
		FromAt   string           `json:"fromAt"`
		ToAt     string           `json:"toAt"`
		TimeZone string           `json:"timeZone"`
	} `json:"calendar"`
}

type expectedEntry struct {
	Kind            llm.CalendarKind `json:"kind"`
	FromDate        string           `json:"fromDate"`
	ToDate          string           `json:"toDate"`
	FromAt          string           `json:"fromAt"`
	ToAt            string           `json:"toAt"`
	TimeZone        string           `json:"timeZone"`
	PreviousEntryID string           `json:"previousEntryId"`
}

func (c *extractCase) head() *header { return &c.header }

// check holds what v1's ExtractCase narrowed: only an expectation of memories has calendar entries, and a remember
// hint on a message worth keeping must end in a memory citing it.
func (c *extractCase) check() error {
	e := c.Expect
	switch {
	case e.Memories != "some" && e.Memories != "none":
		return errors.New(`expect.memories is "some" or "none"`)
	case e.Memories == "none" && len(e.Calendar) > 0:
		return errors.New("a case expecting no memories expects no calendar entry")
	case c.Input.Remember != "" && e.Memories == "some" && !slices.Contains(e.Cites, c.Input.Remember):
		return errors.New("a remember hint on a message worth keeping is among expect.cites")
	case len(c.Input.Messages) == 0 || c.Input.MaxMemories < 1:
		return errors.New("a window has messages and a memory limit")
	}
	return nil
}

func participants(in []participant) []llm.ExtractParticipant {
	out := make([]llm.ExtractParticipant, len(in))
	for i, p := range in {
		out[i] = llm.ExtractParticipant{ID: p.ID, Name: sensitive.NewText(p.Name), Self: p.Self}
	}
	return out
}

func messages(in []message) []llm.ExtractMessage {
	out := make([]llm.ExtractMessage, len(in))
	for i, m := range in {
		out[i] = llm.ExtractMessage{
			ID: m.ID, SentAt: m.SentAt, Sender: m.Sender, Text: sensitive.NewText(m.Text), ReplyTo: m.ReplyTo,
			Truncated: m.Truncated,
		}
	}
	return out
}

// input is the call's input.
func (c *extractCase) input() llm.ExtractInput {
	in := llm.ExtractInput{
		MaxMemories: c.Input.MaxMemories, Participants: participants(c.Input.Participants),
		Messages: messages(c.Input.Messages), Remember: c.Input.Remember,
	}
	for _, m := range c.Input.Memories {
		p := llm.ExtractPriorMemory{ID: m.ID, Memory: m.Memory}
		for _, h := range m.Calendar {
			p.Calendar = append(p.Calendar, llm.CalendarHead{
				ID: h.ID, Kind: h.Kind, FromDate: h.FromDate, ToDate: h.ToDate, FromAt: h.FromAt, ToAt: h.ToAt,
				TimeZone: h.TimeZone,
			})
		}
		in.Memories = append(in.Memories, p)
	}
	return in
}

// run makes the case's one extract_window call, as v1's runner did, and grades the answer.
func (c *extractCase) run(ctx context.Context, models *llm.Gateway, call llm.Call) (map[string]grade, *confusion) {
	out, err := models.Extract(ctx, call, c.input())
	return gradeExtract(c, out, llm.ReadFailureKind(err)), nil
}

// gradeExtract grades an answer as v1's evals/graders/extract-window.ts graded the raw answer: every grade but
// citations reads every memory the answer wrote, those the gateway kept and those it dropped alike (written).
// remember applies only to a case with the hint, and created only to a case of a kind of memory that expects some.
func gradeExtract(c *extractCase, out llm.ExtractOutput, kind llm.FailureKind) map[string]grade {
	all := written(out)
	grades := map[string]grade{
		"schema":    extractSchema(out, kind),
		"candidate": candidate(c, all, kind),
		"citations": citations(c, out, kind),
		"calendar":  calendar(c, all, kind),
	}
	if c.Input.Remember != "" {
		grades["remember"] = remember(c, all, kind)
	}
	if c.Expect.Memories == "some" && slices.ContainsFunc(c.Tags, func(tag string) bool {
		return slices.Contains(memoryKindTags, tag)
	}) {
		grades["created"] = created(c, all, kind)
	}
	return grades
}

// written is every memory an answer wrote: those the gateway kept, then those it dropped.
func written(out llm.ExtractOutput) []llm.ExtractMemory {
	all := slices.Clone(out.Memories)
	for _, d := range out.Dropped {
		all = append(all, d.Memory)
	}
	return all
}

// extractSchema: an answer whose every memory keeps the memory contract, which the gateway drops one for breaking.
func extractSchema(out llm.ExtractOutput, kind llm.FailureKind) grade {
	if kind != llm.OK {
		return failed(string(kind))
	}
	for _, d := range out.Dropped {
		if d.Reason == llm.InvalidShape {
			return failed("contract")
		}
	}
	return pass
}

func (c *extractCase) least() int { return max(c.Expect.MinMemories, 1) }

// candidate: memories exactly when the case expects some, at least its minimum, superseding exactly the expected prior
// memories between them, each attributed to the expected speaker.
func candidate(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) grade {
	if kind != llm.OK {
		return failed(string(kind))
	}
	n := len(memories)
	switch {
	case c.Expect.Memories == "none" && n == 0:
		return pass
	case c.Expect.Memories == "none":
		return failed("unexpected")
	case n == 0:
		return failed("missing")
	case n < c.least():
		return failed("too_few")
	}
	var superseded []string
	for _, m := range memories {
		superseded = append(superseded, m.SupersedesIDs...)
	}
	if !sameSet(c.Expect.Supersedes, superseded) {
		return failed("supersedes")
	}
	for _, s := range c.Expect.Speakers {
		for _, m := range memories {
			if slices.Contains(m.SourceRefIDs, s.Source) && m.SpeakerRef != s.Speaker {
				return failed("speaker")
			}
		}
	}
	return pass
}

func sameSet(a, b []string) bool {
	set := func(ids []string) map[string]bool {
		m := map[string]bool{}
		for _, id := range ids {
			m[id] = true
		}
		return m
	}
	return maps.Equal(set(a), set(b))
}

// citations: the gateway kept every memory, and some memory cites each message the case requires. No memories
// passes. A failure names the first memory's reason that the gateway dropped.
func citations(c *extractCase, out llm.ExtractOutput, kind llm.FailureKind) grade {
	switch {
	case kind != llm.OK:
		return failed(string(kind))
	case len(out.Dropped) > 0:
		return failed(string(out.Dropped[0].Reason))
	case len(out.Memories) == 0:
		return pass
	}
	return citesAll(c, out.Memories, "required_not_cited")
}

func citesAll(c *extractCase, memories []llm.ExtractMemory, code string) grade {
	cited := map[string]bool{}
	for _, m := range memories {
		for _, ref := range m.SourceRefIDs {
			cited[ref] = true
		}
	}
	for _, ref := range c.Expect.Cites {
		if !cited[ref] {
			return failed(code)
		}
	}
	return pass
}

// calendar: the memories' calendar entries together equal the expected ones as a multiset: no invented midnight,
// time, zone or date, no entry twice, none missing.
func calendar(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) grade {
	if kind != llm.OK {
		return failed(string(kind))
	}
	var actual, expected []string
	for _, m := range memories {
		for _, e := range m.Calendar {
			actual = append(actual, entryKey(e))
		}
	}
	for _, e := range c.Expect.Calendar {
		expected = append(expected, entryKey(llm.CalendarEntry{
			Kind: e.Kind, PreviousEntryID: e.PreviousEntryID, FromDate: e.FromDate, ToDate: e.ToDate,
			FromAt: e.FromAt, ToAt: e.ToAt, TimeZone: e.TimeZone,
		}))
	}
	slices.Sort(actual)
	slices.Sort(expected)
	switch {
	case len(actual) > len(expected):
		return failed("extra_entry")
	case len(actual) < len(expected):
		return failed("missing_entry")
	case !slices.Equal(actual, expected):
		return failed("wrong_entry")
	}
	return pass
}

// entryKey is what the calendar grade compares of an entry: its kind's own fields and its predecessor.
func entryKey(e llm.CalendarEntry) string {
	kind := string(e.Kind)
	switch e.Kind {
	case llm.CalendarDate:
		return kind + "|" + e.FromDate + "|" + e.ToDate + "|" + e.PreviousEntryID
	case llm.CalendarInstant, llm.CalendarRange:
		return kind + "|" + e.FromAt + "|" + e.ToAt + "|" + e.TimeZone + "|" + e.PreviousEntryID
	case llm.CalendarCancel:
	}
	return kind + "|" + e.PreviousEntryID
}

// remember: the message Remember this names (ME-5) ends in memories that all cite it, as many as the case expects,
// or in none when it holds nothing worth keeping.
func remember(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) grade {
	if kind != llm.OK {
		return failed(string(kind))
	}
	n := len(memories)
	switch {
	case c.Expect.Memories == "none" && n == 0:
		return pass
	case c.Expect.Memories == "none":
		return failed("unexpected")
	case n == 0:
		return failed("missing")
	}
	for _, m := range memories {
		if !slices.Contains(m.SourceRefIDs, c.Input.Remember) {
			return failed("hint_not_cited")
		}
	}
	if n < c.least() {
		return failed("too_few")
	}
	return pass
}

// created: a case of a kind of useful message returns the expected number of memories, each required message
// cited.
func created(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) grade {
	if kind != llm.OK {
		return failed(string(kind))
	}
	if len(memories) < c.least() {
		return failed("missing")
	}
	return citesAll(c, memories, "required_not_cited")
}
