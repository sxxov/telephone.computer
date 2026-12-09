package sync

import (
	"database/sql"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/window"
)

// noon is when the chat's planning began in most cases: midday, so its day holds messages before and after.
var noon = time.Date(2026, 11, 8, 12, 0, 0, 0, time.UTC)

// rowOf is a message row the chat wrote as seq, with network id id ("" for none yet), sent at, saying text. Rows of one
// message share an id, and part names each.
type rowOf struct {
	seq    int64
	id     string
	part   string
	at     time.Time
	text   string
	status corev1.MessageStatus
	gone   bool // deleted for everyone
	call   bool // a call, which no person wrote
}

func (r rowOf) buildRow() coredb.Message {
	status := r.status
	if status == corev1.MessageStatus_MESSAGE_STATUS_UNSPECIFIED {
		status = corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	}
	kind := corev1.RowKind_ROW_KIND_MESSAGE
	if r.call {
		kind = corev1.RowKind_ROW_KIND_CALL
	}
	return coredb.Message{
		Rowid: r.seq, SourceID: sql.NullString{String: r.id, Valid: r.id != ""}, Part: r.part,
		SortTs: r.at.UnixMilli(), Seq: r.seq, Text: r.text, Status: status, Deleted: r.gone,
		Kind: kind,
	}
}

// makeReceived returns n messages the chat wrote in turn from seq first, each sent a second after the last from at,
// saying text.
func makeReceived(first int64, n int, at time.Time, text string) []rowOf {
	rows := make([]rowOf, n)
	for i := range rows {
		seq := first + int64(i)
		rows[i] = rowOf{seq: seq, id: fmt.Sprintf("M%d", seq), at: at.Add(time.Duration(i) * time.Second), text: text}
	}
	return rows
}

// formatCutWindows writes each window as a case states it: its kind's stored name and its rows' seqs.
func formatCutWindows(windows []cutWindow) []string {
	var out []string
	for _, w := range windows {
		kind, _ := w.kind.Value()
		var seqs []string
		for _, row := range w.rows {
			seqs = append(seqs, fmt.Sprint(row.Seq))
		}
		out = append(out, fmt.Sprintf("%s %s", kind, strings.Join(seqs, ",")))
	}
	return out
}

// spellSeqs spells the seqs from first to last, as formatCutWindows writes them.
func spellSeqs(first, last int) string {
	var out []string
	for seq := first; seq <= last; seq++ {
		out = append(out, fmt.Sprint(seq))
	}
	return strings.Join(out, ",")
}

// cutCase is a chat's rows after the seq after, in zone (UTC if nil), with planning begun at noon, and the windows
// (formatCutWindows) and seq cutWindows gives for them.
type cutCase struct {
	rows    []rowOf
	after   int64
	zone    *time.Location
	want    []string
	through int64
}

// runCuts runs each case in a subtest of its own.
func runCuts(t *testing.T, cases map[string]cutCase) {
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var rows []coredb.Message
			for _, r := range tc.rows {
				rows = append(rows, r.buildRow())
			}
			zone := tc.zone
			if zone == nil {
				zone = time.UTC
			}
			windows, through := cutWindows(rows, tc.after, noon, zone)
			if got := formatCutWindows(windows); !slices.Equal(got, tc.want) || through != tc.through {
				t.Errorf("cutWindows = %q through %d; want %q through %d", got, through, tc.want, tc.through)
			}
		})
	}
}

func TestCutCutsByKindDayAndBudget(t *testing.T) {
	t.Parallel()
	kl := time.FixedZone("+08", 8*60*60)
	thousand := strings.Repeat("abcd", window.TokensMax/24) // a thousand tokens
	const most = apiv1.UploadWindowRequest_MessagesMaxItems
	runCuts(t, map[string]cutCase{
		"nothing new": {after: 7, want: nil, through: 7},
		"a day's messages are one live window": {
			rows: makeReceived(1, 3, noon, "hi"), want: []string{"live 1,2,3"}, through: 3,
		},
		"messages from before planning began are history, the rest live": {
			rows: makeReceived(1, 4, noon.Add(-2*time.Second), "hi"),
			want: []string{"history 1,2", "live 3,4"}, through: 4,
		},
		"a midnight in the device's zone cuts two windows, though UTC's day is one": {
			rows: append(makeReceived(1, 1, time.Date(2026, 11, 8, 15, 59, 0, 0, time.UTC), "hi"),
				makeReceived(2, 1, time.Date(2026, 11, 8, 16, 1, 0, 0, time.UTC), "hi")...),
			zone: kl, want: []string{"live 1", "live 2"}, through: 2,
		},
		"older history the network sends later takes its place in the timeline": {
			rows: append(makeReceived(1, 1, noon, "hi"), makeReceived(2, 2, noon.Add(-48*time.Hour), "old")...),
			want: []string{"history 2,3", "live 1"}, through: 3,
		},
		"a busy day is cut at the token budget": {
			rows: makeReceived(1, 30, noon, thousand), want: []string{"live " + spellSeqs(1, 24), "live " + spellSeqs(25, 30)},
			through: 30,
		},
		"a day is cut at the message bound": {
			rows:    makeReceived(1, most+1, noon, "ok"),
			want:    []string{"live " + spellSeqs(1, most), fmt.Sprintf("live %d", most+1)},
			through: most + 1,
		},
		"a message over the budget alone is a window alone": {
			rows: append(makeReceived(1, 1, noon, strings.Repeat("abcd", window.TokensMax+1)),
				makeReceived(2, 2, noon.Add(time.Minute), "hi")...),
			want: []string{"live 1", "live 2,3"}, through: 3,
		},
		"a message's parts count once, and stay together": {
			rows: append(makeReceived(1, most-1, noon, "ok"),
				rowOf{seq: most, id: "album", part: "1", at: noon.Add(time.Hour)},
				rowOf{seq: most + 1, id: "album", part: "2", at: noon.Add(time.Hour)},
				rowOf{seq: most + 2, id: "after", at: noon.Add(2 * time.Hour)}),
			want:    []string{"live " + spellSeqs(1, most+1), fmt.Sprintf("live %d", most+2)},
			through: most + 2,
		},
	})
}

func TestCutReadsUpToTheOutboxsSendsAndLeavesOutWhatNoOneCanCite(t *testing.T) {
	t.Parallel()
	runCuts(t, map[string]cutCase{
		"a send the outbox owns holds the plan before it": {
			rows: []rowOf{
				{seq: 1, id: "M1", at: noon}, {seq: 2, at: noon.Add(time.Second), status: pending},
				{seq: 3, id: "M3", at: noon.Add(2 * time.Second)},
			},
			want: []string{"live 1"}, through: 1,
		},
		"a send waiting for the network holds it too, from the first row": {
			rows:  []rowOf{{seq: 5, at: noon, status: waiting}, {seq: 6, id: "M6", at: noon.Add(time.Second)}},
			after: 4, want: nil, through: 4,
		},
		"a send the outbox let go of and a deleted message are read and left out": {
			rows: []rowOf{
				{seq: 1, id: "M1", at: noon}, {seq: 2, at: noon, status: failed}, {seq: 3, at: noon, status: unknown},
				{seq: 4, id: "M4", at: noon, gone: true}, {seq: 5, id: "M5", at: noon.Add(time.Second)},
			},
			want: []string{"live 1,5"}, through: 5,
		},
		"a call is read and left out": {
			rows: []rowOf{
				{seq: 1, id: "M1", at: noon}, {seq: 2, id: "call-2", at: noon.Add(time.Second), call: true},
				{seq: 3, id: "M3", at: noon.Add(2 * time.Second)},
			},
			want: []string{"live 1,3"}, through: 3,
		},
	})
}

const (
	pending = corev1.MessageStatus_MESSAGE_STATUS_PENDING
	waiting = corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
	failed  = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT
	unknown = corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN
)
