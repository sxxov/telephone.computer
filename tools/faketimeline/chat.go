package main

import (
	"context"
	"math/rand/v2"
	"slices"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
)

const (
	// snapshotRows is how many of the newest rows the first frame holds: about four screens.
	snapshotRows = 50
	// pageRows is how many older rows one prepend brings, as a history page does.
	pageRows = 100
	// nearRows is how many of the newest rows count as near the bottom, where half the edits, deletes and late rows
	// land, so that they happen on screen as well as far above it.
	nearRows = 20
)

// The chat is one account's group: the user, whose login is self on a network of the tool's own, and five people.
const (
	network = "faketimeline"
	self    = "me"
)

var (
	chatKey = chatkey.Of(network, self, "group")
	people  = []string{"Aisha", "Ben", "Chen", "Dara", "Eli"}
)

// generator is the scenario: what it has written of the chat, and what remains to write.
type generator struct {
	store  *store.Store
	random *rand.Rand
	text   texts
	// limit is the most rows the chat ever holds, so the observed window is always the whole chat.
	limit uint32
	// chat is the chat's id, once seed has written it.
	chat int64
	// history is every message older than the stream's start, oldest first; late marks the ones held back from the
	// pages, which arrive as gaps; oldest is the index of the oldest one written.
	history []coredb.InsertMessageParams
	late    map[int]bool
	oldest  int
	// clock is the newest time written; writer the last message's sender.
	clock  time.Time
	writer string
	// stage holds the rowids of the user's messages that a later Ticks moves on, at each status.
	stage map[corev1.MessageStatus][]int64
	// left counts what remains of each kind but the pages, which history counts, and Ticks, which stage counts.
	left map[Kind]int
}

func newGenerator(s *store.Store, seed uint64, rows int) *generator {
	live, deletes := rows/50, rows/200
	g := &generator{
		store: s, random: rand.New(rand.NewPCG(seed, seed)), limit: uint32(rows + deletes), late: map[int]bool{},
		clock:  time.Date(2025, 3, 1, 8, 0, 0, 0, time.UTC),
		writer: self,
		stage:  map[corev1.MessageStatus][]int64{},
		left: map[Kind]int{Incoming: live * 3 / 5, Send: live - live*3/5, Gap: rows / 100, Edit: rows / 100,
			Delete: deletes},
	}
	g.text = texts{g.random}
	for range rows + deletes - live {
		g.clock = g.clock.Add(g.historyStep())
		g.history = append(g.history, g.message(g.author(), corev1.MessageStatus_MESSAGE_STATUS_READ))
	}
	// Half the late rows fall among the newest, where the snapshot shows them; never the oldest row, so a late row
	// always has a row before it once the pages reach it.
	for len(g.late) < g.left[Gap] {
		i := 1 + g.random.IntN(len(g.history)-1)
		if g.random.IntN(2) == 0 {
			i = len(g.history) - 1 - g.random.IntN(min(len(g.history)-1, 8*snapshotRows))
		}
		g.late[i] = true
	}
	g.oldest = len(g.history)
	g.clock = g.clock.Add(time.Hour)
	return g
}

// seed is the write of the account, the chat, its people, and the newest history the first snapshot shows.
func (g *generator) seed(ctx context.Context) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		account, err := q.Account(ctx, coredb.AccountParams{Network: network, LoginID: self})
		if err != nil {
			return err
		}
		if g.chat, err = q.UpsertChat(ctx, coredb.UpsertChatParams{Key: chatKey, AccountID: account,
			Capabilities: "{}"}); err != nil {
			return err
		}
		for _, name := range people {
			if err := q.UpsertPerson(ctx, coredb.UpsertPersonParams{Network: network, ID: name,
				SavedName: name}); err != nil {
				return err
			}
		}
		return g.insert(ctx, g.page(snapshotRows)...)(q)
	}
}

// pick chooses the next frame's kind, in proportion to what remains of each, and false once nothing does.
func (g *generator) pick() (Kind, bool) {
	weights := map[Kind]int{}
	for kind, n := range g.left {
		weights[kind] = n
	}
	if !g.eligibleGap() {
		weights[Gap] = 0
	}
	if g.olderLeft() {
		weights[Prepend] = max(1, g.oldest/pageRows)
	}
	for _, step := range ticks {
		if len(g.stage[step.from]) > 0 {
			weights[Ticks] += step.weight
		}
	}
	// The events are the kinds declared from Prepend through Delete, weighed in that order.
	total := 0
	for kind := Prepend; kind <= Delete; kind++ {
		total += weights[kind]
	}
	if total == 0 {
		return 0, false
	}
	n := g.random.IntN(total)
	for kind := Prepend; kind <= Delete; kind++ {
		if n -= weights[kind]; n < 0 {
			return kind, true
		}
	}
	panic("unreachable: n is below total")
}

// tickStep is one step a Ticks frame moves the user's messages by: from a status to the next, weighted by how soon it
// comes.
type tickStep struct {
	from, to corev1.MessageStatus
	weight   int
}

// ticks are the steps of a send: a pending send is sent within a frame or two, a read receipt takes longer, and a
// failed send is retried.
var ticks = []tickStep{
	{corev1.MessageStatus_MESSAGE_STATUS_PENDING, corev1.MessageStatus_MESSAGE_STATUS_SENT, 60},
	{corev1.MessageStatus_MESSAGE_STATUS_SENT, corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, 20},
	{corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, corev1.MessageStatus_MESSAGE_STATUS_READ, 5},
	{corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE, corev1.MessageStatus_MESSAGE_STATUS_PENDING, 10},
}

// event returns the write of one event of kind, and counts it done.
func (g *generator) event(ctx context.Context, kind Kind) (func(*coredb.Queries) error, error) {
	if kind != Prepend && kind != Ticks {
		g.left[kind]--
	}
	switch kind {
	case Prepend:
		return g.insert(ctx, g.page(pageRows)...), nil
	case Incoming:
		var messages []coredb.InsertMessageParams
		for range g.burst() {
			g.clock = g.clock.Add(g.liveStep())
			author := g.author()
			for author == self {
				author = g.author()
			}
			messages = append(messages, g.message(author, corev1.MessageStatus_MESSAGE_STATUS_DELIVERED))
		}
		return g.insert(ctx, messages...), nil
	case Send:
		g.clock = g.clock.Add(g.liveStep())
		message := g.message(self, corev1.MessageStatus_MESSAGE_STATUS_PENDING)
		return func(q *coredb.Queries) error {
			message.ChatID = g.chat
			rowid, err := q.InsertMessage(ctx, message)
			if err != nil {
				return err
			}
			g.stage[message.Status] = append(g.stage[message.Status], rowid)
			return nil
		}, nil
	case Ticks:
		return g.tick(ctx), nil
	case Gap:
		return g.insert(ctx, g.gap()), nil
	case Edit:
		row, rowid, err := g.target(ctx)
		if err != nil {
			return nil, err
		}
		edit := coredb.EditMessageParams{Text: g.text.other(row.Text), EditedTs: g.clock.UnixMilli(), Rowid: rowid}
		return func(q *coredb.Queries) error { return q.EditMessage(ctx, edit) }, nil
	case Delete:
		_, rowid, err := g.target(ctx)
		if err != nil {
			return nil, err
		}
		for status, rowids := range g.stage {
			g.stage[status] = slices.DeleteFunc(rowids, func(r int64) bool { return r == rowid })
		}
		return func(q *coredb.Queries) error { return q.DeleteMessage(ctx, rowid) }, nil
	case Snapshot:
	}
	panic("unreachable: the snapshot is the observer's first update, which no write makes")
}

// insert is the write of messages to the chat, in order.
func (g *generator) insert(ctx context.Context, messages ...coredb.InsertMessageParams) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		for _, message := range messages {
			message.ChatID = g.chat
			if _, err := q.InsertMessage(ctx, message); err != nil {
				return err
			}
		}
		return nil
	}
}

// burst is how many messages one Incoming frame brings, counted done: one, or a few at once as after a reconnect.
func (g *generator) burst() int {
	if g.left[Incoming] > 0 && g.random.IntN(5) == 0 {
		more := min(g.left[Incoming], 1+g.random.IntN(4))
		g.left[Incoming] -= more
		return 1 + more
	}
	return 1
}

// tick is the write that moves every message at one stage on to the next; one pending send in ten fails instead, and
// a later tick retries it.
func (g *generator) tick(ctx context.Context) func(*coredb.Queries) error {
	var at []tickStep
	for _, step := range ticks {
		if len(g.stage[step.from]) > 0 {
			at = append(at, step)
		}
	}
	step := at[g.random.IntN(len(at))]
	rowids := g.stage[step.from]
	delete(g.stage, step.from)
	statuses := make([]coredb.SetMessageStatusParams, 0, len(rowids))
	for _, rowid := range rowids {
		to := step.to
		if step.from == corev1.MessageStatus_MESSAGE_STATUS_PENDING && g.random.IntN(10) == 0 {
			to = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE
		}
		statuses = append(statuses, coredb.SetMessageStatusParams{Status: to, Rowid: rowid})
		if to != corev1.MessageStatus_MESSAGE_STATUS_READ {
			g.stage[to] = append(g.stage[to], rowid)
		}
	}
	return func(q *coredb.Queries) error {
		for _, status := range statuses {
			if err := q.SetMessageStatus(ctx, status); err != nil {
				return err
			}
		}
		return nil
	}
}

// gap takes a late message that some written message comes before.
func (g *generator) gap() coredb.InsertMessageParams {
	var eligible []int
	for i := range g.late {
		if i > g.oldest {
			eligible = append(eligible, i)
		}
	}
	slices.Sort(eligible)
	i := eligible[g.random.IntN(len(eligible))]
	delete(g.late, i)
	return g.history[i]
}

func (g *generator) eligibleGap() bool {
	for i := range g.late {
		if i > g.oldest {
			return true
		}
	}
	return false
}

// olderLeft reports whether history messages older than the oldest written remain, other than late ones.
func (g *generator) olderLeft() bool {
	for i := g.oldest - 1; i >= 0; i-- {
		if !g.late[i] {
			return true
		}
	}
	return false
}

// page takes up to n history messages older than the oldest written, skipping late ones, and returns them oldest
// first.
func (g *generator) page(n int) []coredb.InsertMessageParams {
	var page []coredb.InsertMessageParams
	for g.oldest > 0 && len(page) < n {
		g.oldest--
		if !g.late[g.oldest] {
			page = append(page, g.history[g.oldest])
		}
	}
	slices.Reverse(page)
	return page
}

// target is a row to edit or delete and its rowid, read from the chat as the store holds it: half the time among the
// newest, on screen at the bottom, and otherwise any.
func (g *generator) target(ctx context.Context) (*corev1.TimelineRow, int64, error) {
	limit := g.limit
	near := g.random.IntN(2) == 0
	if near {
		limit = nearRows
	}
	rows, err := latest(ctx, g.store, limit)
	if err != nil {
		return nil, 0, err
	}
	i := g.random.IntN(len(rows))
	if near {
		i = len(rows) - 1 - i
	}
	rowid, _ := store.RowidOf(rows[i].Key)
	return rows[i], rowid, nil
}

// author picks who writes the next history message: mostly whoever wrote the last, as a chat runs; the user about two
// in five of the rest.
func (g *generator) author() string {
	if g.random.IntN(100) < 65 {
		return g.writer
	}
	if g.random.IntN(5) < 2 {
		return self
	}
	return people[g.random.IntN(len(people))]
}

// message is a new message by sender at the clock.
func (g *generator) message(sender string, status corev1.MessageStatus) coredb.InsertMessageParams {
	g.writer = sender
	return coredb.InsertMessageParams{SortTs: g.clock.UnixMilli(), Sender: sender,
		FromMe: sender == self, Text: g.text.message(), Status: status}
}

// liveStep is the time between two live messages: seconds, as a chat runs while it is open.
func (g *generator) liveStep() time.Duration {
	return time.Duration(2+g.random.IntN(40)) * time.Second
}

// historyStep is the time between two history messages: mostly seconds within a conversation, sometimes hours, and
// now and then a day or more, so the timeline crosses days.
func (g *generator) historyStep() time.Duration {
	switch n := g.random.IntN(100); {
	case n < 70:
		return time.Duration(5+g.random.IntN(115)) * time.Second
	case n < 95:
		return time.Duration(2+g.random.IntN(118)) * time.Minute
	default:
		return time.Duration(8+g.random.IntN(32)) * time.Hour
	}
}
