package main

import (
	"io"
	"math/rand/v2"
	"slices"
	"strconv"
	"time"

	"google.golang.org/protobuf/encoding/protodelim"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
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

// Kind is what one frame does to the timeline.
type Kind int

const (
	// Snapshot is the first frame: the newest rows, complete.
	Snapshot Kind = iota
	// Prepend inserts a page of older rows above the oldest.
	Prepend
	// Incoming appends someone else's new messages: one, or a burst, as after a reconnect.
	Incoming
	// Send appends the user's new message, pending, as the core writes it from the tap.
	Send
	// Ticks moves the user's messages on: pending to sent (or failed), sent to delivered, delivered to read, a stage
	// at a time for every message at that stage, as a read receipt reads them all.
	Ticks
	// Gap inserts a late row between the two rows it falls between in time.
	Gap
	// Edit replaces a row's text with a text of another length, which changes its height.
	Edit
	// Delete removes a row.
	Delete
)

var kindNames = [...]string{"snapshot", "prepend", "incoming", "send", "ticks", "gap", "edit", "delete"}

func (k Kind) String() string { return kindNames[k] }

// Frame is one update of the stream, and what made it.
type Frame struct {
	Kind     Kind
	Response *corev1.ObserveTimelineResponse
}

// Write writes frames to w as the stream's file holds them: each response's bytes, deterministic, after their length
// as a varint (protodelim).
func Write(w io.Writer, frames []Frame) error {
	options := protodelim.MarshalOptions{MarshalOptions: proto.MarshalOptions{Deterministic: true}}
	for _, frame := range frames {
		if _, err := options.MarshalTo(w, frame.Response); err != nil {
			return err
		}
	}
	return nil
}

// Generate returns the stream of a group chat that ends holding rows rows, the same for the same seed. Each frame is
// what core/store's Diff sends for the rows before and after its event, as ObserveTimeline would, but the first, a
// snapshot, as Observe sends first. Rows pass in time order: the stream never moves one.
func Generate(seed uint64, rows int) []Frame {
	g := newGenerator(seed, rows)
	g.frames = []Frame{{Snapshot, corev1.NewObserveTimelineResponse(true, g.list, nil)}}
	for {
		kind, ok := g.pick()
		if !ok {
			return g.frames
		}
		g.emit(kind, g.next(kind))
	}
}

// generator is the chat as the stream has sent it so far, and what remains to send.
type generator struct {
	random *rand.Rand
	text   texts
	// history is every row older than the stream's start, oldest first; late marks the ones held back from the
	// pages, which arrive as gaps; oldest is the index of the oldest one sent.
	history []*corev1.TimelineRow
	late    map[int]bool
	oldest  int
	// list is the rows sent, as the apps hold them; clock is the newest time sent; writer the last row's sender, or
	// "" for the user.
	list   []*corev1.TimelineRow
	clock  time.Time
	writer string
	// stage holds the keys of the user's messages that a later Ticks moves on, at each status.
	stage map[corev1.MessageStatus][]string
	// left counts what remains of each kind but the pages, which history counts, and Ticks, which stage counts.
	left    map[Kind]int
	keys    int
	frames  []Frame
	senders []string
}

func newGenerator(seed uint64, rows int) *generator {
	live, deletes := rows/50, rows/200
	g := &generator{
		random: rand.New(rand.NewPCG(seed, seed)), late: map[int]bool{},
		clock:   time.Date(2025, 3, 1, 8, 0, 0, 0, time.UTC),
		stage:   map[corev1.MessageStatus][]string{},
		senders: []string{"Aisha", "Ben", "Chen", "Dara", "Eli"},
		left: map[Kind]int{Incoming: live * 3 / 5, Send: live - live*3/5, Gap: rows / 100, Edit: rows / 100,
			Delete: deletes},
	}
	g.text = texts{g.random}
	for range rows + deletes - live {
		g.clock = g.clock.Add(g.historyStep())
		row := g.row(g.author(), corev1.MessageStatus_MESSAGE_STATUS_READ)
		g.history = append(g.history, row)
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
	g.list = g.page(snapshotRows)
	g.clock = g.clock.Add(time.Hour)
	return g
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
	for i, status := range ticked {
		if len(g.stage[status]) > 0 {
			weights[Ticks] += tickWeights[i]
		}
	}
	total := 0
	for _, kind := range kinds {
		total += weights[kind]
	}
	if total == 0 {
		return 0, false
	}
	n := g.random.IntN(total)
	for _, kind := range kinds {
		if n -= weights[kind]; n < 0 {
			return kind, true
		}
	}
	panic("unreachable: n is below total")
}

// kinds is every kind but Snapshot, in the order pick weighs them.
var kinds = []Kind{Prepend, Incoming, Send, Ticks, Gap, Edit, Delete}

// ticked lists the statuses a Ticks frame moves on, tickWeights how soon (a pending send is sent within a frame or
// two, a read receipt takes longer), and moved what each becomes.
var (
	ticked = []corev1.MessageStatus{corev1.MessageStatus_MESSAGE_STATUS_PENDING,
		corev1.MessageStatus_MESSAGE_STATUS_SENT, corev1.MessageStatus_MESSAGE_STATUS_DELIVERED,
		corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE}
	tickWeights = []int{60, 20, 5, 10}
	moved       = map[corev1.MessageStatus]corev1.MessageStatus{
		corev1.MessageStatus_MESSAGE_STATUS_PENDING:          corev1.MessageStatus_MESSAGE_STATUS_SENT,
		corev1.MessageStatus_MESSAGE_STATUS_SENT:             corev1.MessageStatus_MESSAGE_STATUS_DELIVERED,
		corev1.MessageStatus_MESSAGE_STATUS_DELIVERED:        corev1.MessageStatus_MESSAGE_STATUS_READ,
		corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE: corev1.MessageStatus_MESSAGE_STATUS_PENDING,
	}
)

// emit sends the frame that turns the list into next, through the core's Diff.
func (g *generator) emit(kind Kind, next []*corev1.TimelineRow) {
	response, changed := store.Diff(g.list, next, corev1.NewObserveTimelineResponse)
	if changed {
		g.frames = append(g.frames, Frame{kind, response})
	}
	g.list = next
}

// next returns the rows after an event of kind, and counts it done.
func (g *generator) next(kind Kind) []*corev1.TimelineRow {
	if kind != Prepend && kind != Ticks {
		g.left[kind]--
	}
	list := slices.Clone(g.list)
	switch kind {
	case Prepend:
		return append(g.page(pageRows), list...)
	case Incoming:
		for range g.burst() {
			g.clock = g.clock.Add(time.Duration(2+g.random.IntN(40)) * time.Second)
			author := g.author()
			for author == "" {
				author = g.author()
			}
			list = append(list, g.row(author, corev1.MessageStatus_MESSAGE_STATUS_DELIVERED))
		}
		return list
	case Send:
		g.clock = g.clock.Add(time.Duration(2+g.random.IntN(40)) * time.Second)
		row := g.row("", corev1.MessageStatus_MESSAGE_STATUS_PENDING)
		g.stage[row.Status] = append(g.stage[row.Status], row.Key)
		return append(list, row)
	case Ticks:
		return g.tick(list)
	case Gap:
		return g.gap(list)
	case Edit:
		i := g.target(list)
		list[i] = proto.CloneOf(list[i])
		list[i].Text = g.text.other(list[i].Text)
		return list
	case Delete:
		i := g.target(list)
		for status, keys := range g.stage {
			g.stage[status] = slices.DeleteFunc(keys, func(key string) bool { return key == list[i].Key })
		}
		return slices.Delete(list, i, i+1)
	case Snapshot:
	}
	panic("unreachable: Generate sends the one snapshot itself")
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

// tick moves every message at one stage on to the next; one pending send in ten fails instead, and a later tick
// retries it.
func (g *generator) tick(list []*corev1.TimelineRow) []*corev1.TimelineRow {
	var at []corev1.MessageStatus
	for _, status := range ticked {
		if len(g.stage[status]) > 0 {
			at = append(at, status)
		}
	}
	from := at[g.random.IntN(len(at))]
	keys := g.stage[from]
	delete(g.stage, from)
	for _, key := range keys {
		to := moved[from]
		if from == corev1.MessageStatus_MESSAGE_STATUS_PENDING && g.random.IntN(10) == 0 {
			to = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE
		}
		i := slices.IndexFunc(list, func(row *corev1.TimelineRow) bool { return row.Key == key })
		list[i] = proto.CloneOf(list[i])
		list[i].Status = to
		if to != corev1.MessageStatus_MESSAGE_STATUS_READ {
			g.stage[to] = append(g.stage[to], key)
		}
	}
	return list
}

// gap inserts a late row that some sent row comes before, where its time puts it.
func (g *generator) gap(list []*corev1.TimelineRow) []*corev1.TimelineRow {
	var eligible []int
	for i := range g.late {
		if i > g.oldest {
			eligible = append(eligible, i)
		}
	}
	slices.Sort(eligible)
	i := eligible[g.random.IntN(len(eligible))]
	delete(g.late, i)
	row := g.history[i]
	at, _ := slices.BinarySearchFunc(list, row, func(a, b *corev1.TimelineRow) int {
		return a.SentAt.AsTime().Compare(b.SentAt.AsTime())
	})
	return slices.Insert(list, at, row)
}

func (g *generator) eligibleGap() bool {
	for i := range g.late {
		if i > g.oldest {
			return true
		}
	}
	return false
}

// olderLeft reports whether history rows older than the oldest sent remain, other than late ones.
func (g *generator) olderLeft() bool {
	for i := g.oldest - 1; i >= 0; i-- {
		if !g.late[i] {
			return true
		}
	}
	return false
}

// page takes up to n history rows older than the oldest sent, skipping late ones, and returns them oldest first.
func (g *generator) page(n int) []*corev1.TimelineRow {
	var page []*corev1.TimelineRow
	for g.oldest > 0 && len(page) < n {
		g.oldest--
		if !g.late[g.oldest] {
			page = append(page, g.history[g.oldest])
		}
	}
	slices.Reverse(page)
	return page
}

// target is the index of a row to edit or delete: half the time among the newest, on screen at the bottom.
func (g *generator) target(list []*corev1.TimelineRow) int {
	if g.random.IntN(2) == 0 {
		return len(list) - 1 - g.random.IntN(min(len(list), nearRows))
	}
	return g.random.IntN(len(list))
}

// author picks who writes the next history row: mostly whoever wrote the last, as a chat runs; "" is the user, about
// two rows in five.
func (g *generator) author() string {
	if g.random.IntN(100) < 65 {
		return g.writer
	}
	if g.random.IntN(5) < 2 {
		return ""
	}
	return g.senders[g.random.IntN(len(g.senders))]
}

// row is a new row by author ("" for the user) at the clock, keyed as the core keys rows, by the next rowid.
func (g *generator) row(author string, status corev1.MessageStatus) *corev1.TimelineRow {
	g.keys++
	g.writer = author
	return &corev1.TimelineRow{Key: strconv.Itoa(g.keys), SenderName: author, FromMe: author == "",
		Text: g.text.message(), SentAt: timestamppb.New(g.clock), Status: status}
}

// historyStep is the time between two history rows: mostly seconds within a conversation, sometimes hours, and now
// and then a day or more, so the timeline crosses days.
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
