package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"time"

	"google.golang.org/protobuf/encoding/protodelim"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	"telephone.computer/shared/canon"
)

// Kind is what one frame does to the timeline. Snapshot is declared first and Delete last, and the code walks the
// kinds from one to the other: a new kind goes between them.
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
	// Gap inserts a late row, older than the newest, where its time puts it.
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

// errEnough ends an ObserveTimeline once it has sent what its caller needs.
var errEnough = errors.New("observed enough")

// Generate writes a group chat into s, a core.sqlite that holds no chat, until the chat holds rows rows, and returns
// what the chat's ObserveTimeline sent meanwhile: a snapshot of its newest rows, then an update for each event, which
// is one Store.Write. Each event is written once the update before it has come, so each update is one event's, as
// Observe takes the commits that land during a read together. Every event changes a row of a window that holds the
// whole chat, so every write brings its update. The same seed writes the same chat and frames, its runs' days ended in
// UTC.
func Generate(ctx context.Context, s *store.Store, seed uint64, rows int) ([]Frame, error) {
	g := newGenerator(s, seed, rows)
	if err := s.Write(ctx, g.buildSeedWrite(ctx)); err != nil {
		return nil, err
	}
	var frames []Frame
	kind := Snapshot
	err := s.ObserveTimeline(ctx, &corev1.ObserveTimelineRequest{ChatKey: chatKey, Limit: g.limit}, time.UTC,
		func(update *corev1.ObserveTimelineResponse) error {
			frames = append(frames, Frame{kind, update})
			var more bool
			if kind, more = g.pickKind(); !more {
				return errEnough
			}
			write, err := g.buildEvent(ctx, kind)
			if err != nil {
				return err
			}
			return s.Write(ctx, write)
		})
	if errors.Is(err, errEnough) {
		return frames, nil
	}
	return nil, fmt.Errorf("%s: %w", kind, err)
}

// readLatest returns the snapshot a fresh ObserveTimeline of the chat sends first: its newest rows, up to limit, in
// order.
func readLatest(ctx context.Context, s *store.Store, limit uint32) ([]*corev1.TimelineRow, error) {
	var rows []*corev1.TimelineRow
	err := s.ObserveTimeline(ctx, &corev1.ObserveTimelineRequest{ChatKey: chatKey, Limit: limit}, time.UTC,
		func(snapshot *corev1.ObserveTimelineResponse) error {
			rows = snapshot.Rows
			return errEnough
		})
	if errors.Is(err, errEnough) {
		return rows, nil
	}
	return nil, err
}

const (
	// snapshotRows is how many of the newest rows the first frame holds: about four screens.
	snapshotRows = 50
	// pageRows is how many older rows one prepend brings, as a history page does.
	pageRows = 100
	// nearRows is how many of the newest rows count as near the bottom, where half the edits, deletes and late rows
	// land, so that they happen on screen as well as far above it.
	nearRows = 20
)

// The chat is one account's group: the user, whose account is self on a network of the tool's own, and five people.
const (
	network = "timeline"
	self    = "me"
)

var (
	chatKey = canon.FormatChatKey(network, self, "group")
	people  = []string{"Aisha", "Ben", "Chen", "Dara", "Eli"}
)
