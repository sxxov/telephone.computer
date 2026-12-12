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
	datasetHeader
	Input  extractInput  `json:"input"`
	Expect extractExpect `json:"expect"`
}

type extractInput struct {
	MaxMemories  int                  `json:"maxMemories"`
	Participants []extractParticipant `json:"participants"`
	Messages     []extractMessage     `json:"messages"`
	Memories     []prior              `json:"memories"`
	Remember     string               `json:"remember"`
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

// extractParticipant and extractMessage are a call's senders and messages as a case writes them, which are v1's
// input's.
type extractParticipant struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Self bool   `json:"self"`
}

type extractMessage struct {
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

func (c *extractCase) readHeader() *datasetHeader { return &c.datasetHeader }

func (c *extractCase) countMessages() int { return len(c.Input.Messages) }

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

func listExtractParticipants(in []extractParticipant) []llm.ExtractParticipant {
	out := make([]llm.ExtractParticipant, len(in))
	for i, p := range in {
		out[i] = llm.ExtractParticipant{ID: p.ID, Name: sensitive.NewText(p.Name), Self: p.Self}
	}
	return out
}

func listExtractMessages(in []extractMessage) []llm.ExtractMessage {
	out := make([]llm.ExtractMessage, len(in))
	for i, m := range in {
		out[i] = llm.ExtractMessage{
			ID: m.ID, SentAt: m.SentAt, Sender: m.Sender, Text: sensitive.NewText(m.Text), ReplyTo: m.ReplyTo,
			Truncated: m.Truncated,
		}
	}
	return out
}

func (c *extractCase) buildInput() llm.ExtractInput {
	in := llm.ExtractInput{
		MaxMemories: c.Input.MaxMemories, Participants: listExtractParticipants(c.Input.Participants),
		Messages: listExtractMessages(c.Input.Messages), Remember: c.Input.Remember,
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
func (c *extractCase) run(ctx context.Context, models *llm.Gateway, call llm.Call) (map[string]gateGrade, *replyabilityConfusion) {
	out, err := models.Extract(ctx, call, c.buildInput())
	return gradeExtract(c, out, llm.ReadFailureKind(err)), nil
}

// gradeExtract grades an answer as v1's evals/graders/extract-window.ts graded the raw answer: every grade but
// citations reads every memory the answer wrote, those the gateway kept and those it dropped alike (listWritten).
// remember applies only to a case with the hint, and created only to a case of a kind of memory that expects some.
func gradeExtract(c *extractCase, out llm.ExtractOutput, kind llm.FailureKind) map[string]gateGrade {
	all := listWritten(out)
	grades := map[string]gateGrade{
		"schema":    gradeSchema(out, kind),
		"candidate": gradeCandidate(c, all, kind),
		"citations": gradeCitations(c, out, kind),
		"calendar":  gradeCalendar(c, all, kind),
	}
	if c.Input.Remember != "" {
		grades["remember"] = gradeRemember(c, all, kind)
	}
	if c.Expect.Memories == "some" && slices.ContainsFunc(c.Tags, func(tag string) bool {
		return slices.Contains(datasetMemoryKinds, tag)
	}) {
		grades["created"] = gradeCreated(c, all, kind)
	}
	return grades
}

// listWritten returns every memory an answer wrote: those the gateway kept, then those it dropped.
func listWritten(out llm.ExtractOutput) []llm.ExtractMemory {
	all := slices.Clone(out.Memories)
	for _, d := range out.Dropped {
		all = append(all, d.Memory)
	}
	return all
}

// gradeSchema: an answer whose every memory keeps the memory contract, which the gateway drops one for breaking.
func gradeSchema(out llm.ExtractOutput, kind llm.FailureKind) gateGrade {
	if kind != llm.OK {
		return failGate(string(kind))
	}
	for _, d := range out.Dropped {
		if d.Reason == llm.InvalidShape {
			return failGate("contract")
		}
	}
	return gatePass
}

func (c *extractCase) readMinMemories() int { return max(c.Expect.MinMemories, 1) }

// gradeCandidate: memories exactly when the case expects some, at least its minimum, superseding exactly the expected
// prior memories between them, each attributed to the expected speaker.
func gradeCandidate(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) gateGrade {
	if kind != llm.OK {
		return failGate(string(kind))
	}
	n := len(memories)
	switch {
	case c.Expect.Memories == "none" && n == 0:
		return gatePass
	case c.Expect.Memories == "none":
		return failGate("unexpected")
	case n == 0:
		return failGate("missing")
	case n < c.readMinMemories():
		return failGate("too_few")
	}
	var superseded []string
	for _, m := range memories {
		superseded = append(superseded, m.SupersedesIDs...)
	}
	if !isSameSet(c.Expect.Supersedes, superseded) {
		return failGate("supersedes")
	}
	for _, s := range c.Expect.Speakers {
		for _, m := range memories {
			if slices.Contains(m.SourceRefIDs, s.Source) && m.SpeakerRef != s.Speaker {
				return failGate("speaker")
			}
		}
	}
	return gatePass
}

func isSameSet(a, b []string) bool {
	set := func(ids []string) map[string]bool {
		m := map[string]bool{}
		for _, id := range ids {
			m[id] = true
		}
		return m
	}
	return maps.Equal(set(a), set(b))
}

// gradeCitations: the gateway kept every memory, and some memory cites each message the case requires. No memories
// passes. A failure names the first memory's reason that the gateway dropped.
func gradeCitations(c *extractCase, out llm.ExtractOutput, kind llm.FailureKind) gateGrade {
	switch {
	case kind != llm.OK:
		return failGate(string(kind))
	case len(out.Dropped) > 0:
		return failGate(string(out.Dropped[0].Reason))
	case len(out.Memories) == 0:
		return gatePass
	}
	return gradeCitesAll(c, out.Memories, "required_not_cited")
}

func gradeCitesAll(c *extractCase, memories []llm.ExtractMemory, code string) gateGrade {
	cited := map[string]bool{}
	for _, m := range memories {
		for _, ref := range m.SourceRefIDs {
			cited[ref] = true
		}
	}
	for _, ref := range c.Expect.Cites {
		if !cited[ref] {
			return failGate(code)
		}
	}
	return gatePass
}

// gradeCalendar: the memories' calendar entries together equal the expected ones as a multiset: no invented midnight,
// time, zone or date, no entry twice, none missing.
func gradeCalendar(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) gateGrade {
	if kind != llm.OK {
		return failGate(string(kind))
	}
	var actual, expected []string
	for _, m := range memories {
		for _, e := range m.Calendar {
			actual = append(actual, formatEntryKey(e))
		}
	}
	for _, e := range c.Expect.Calendar {
		expected = append(expected, formatEntryKey(llm.CalendarEntry{
			Kind: e.Kind, PreviousEntryID: e.PreviousEntryID, FromDate: e.FromDate, ToDate: e.ToDate,
			FromAt: e.FromAt, ToAt: e.ToAt, TimeZone: e.TimeZone,
		}))
	}
	slices.Sort(actual)
	slices.Sort(expected)
	switch {
	case len(actual) > len(expected):
		return failGate("extra_entry")
	case len(actual) < len(expected):
		return failGate("missing_entry")
	case !slices.Equal(actual, expected):
		return failGate("wrong_entry")
	}
	return gatePass
}

// formatEntryKey returns what the calendar grade compares of an entry: its kind's own fields and its predecessor.
func formatEntryKey(e llm.CalendarEntry) string {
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

// gradeRemember: the message Remember this names (ME-5) ends in memories that all cite it, as many as the case expects,
// or in none when it holds nothing worth keeping.
func gradeRemember(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) gateGrade {
	if kind != llm.OK {
		return failGate(string(kind))
	}
	n := len(memories)
	switch {
	case c.Expect.Memories == "none" && n == 0:
		return gatePass
	case c.Expect.Memories == "none":
		return failGate("unexpected")
	case n == 0:
		return failGate("missing")
	}
	for _, m := range memories {
		if !slices.Contains(m.SourceRefIDs, c.Input.Remember) {
			return failGate("hint_not_cited")
		}
	}
	if n < c.readMinMemories() {
		return failGate("too_few")
	}
	return gatePass
}

// gradeCreated: a case of a kind of useful message returns the expected number of memories, each required message
// cited.
func gradeCreated(c *extractCase, memories []llm.ExtractMemory, kind llm.FailureKind) gateGrade {
	if kind != llm.OK {
		return failGate(string(kind))
	}
	if len(memories) < c.readMinMemories() {
		return failGate("missing")
	}
	return gradeCitesAll(c, memories, "required_not_cited")
}
