package localmatrix

import (
	"math"
	"strings"
	"testing"

	meta "go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/messagix/table"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/simplevent"
)

func TestSourceEditEvidence(t *testing.T) {
	tests := []struct {
		name       string
		remote     bridgev2.RemoteEvent
		network    string
		target     string
		wantToken  string
		wantFamily string
		wantError  bool
	}{
		{
			name: "messenger edit counter",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: "message-1",
				EditCount: 3,
			}},
			network: "facebook_messenger", target: "fb:message-1",
			wantToken: "3", wantFamily: "messenger_ls_edit",
		},
		{
			name: "max int64 remains exact decimal",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: "message-1",
				EditCount: math.MaxInt64,
			}},
			network: "facebook_messenger", target: "fb:message-1",
			wantToken: "9223372036854775807", wantFamily: "messenger_ls_edit",
		},
		{
			name: "nil event",
		},
		{
			name:   "non edit event",
			remote: &simplevent.EventMeta{Type: bridgev2.RemoteEventMessage},
		},
		{
			name: "zero edit count",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: "message-1",
			}},
			network: "facebook_messenger", target: "fb:message-1", wantError: true,
		},
		{
			name: "negative edit count",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: "message-1", EditCount: -1,
			}},
			network: "facebook_messenger", target: "fb:message-1", wantError: true,
		},
		{
			name: "wrong network",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: "message-1", EditCount: 1,
			}},
			network: "instagram", target: "message-1", wantError: true,
		},
		{
			name: "wrong target",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: "message-1", EditCount: 1,
			}},
			network: "facebook_messenger", target: "other-message", wantError: true,
		},
		{
			name: "empty target",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: "message-1", EditCount: 1,
			}},
			network: "facebook_messenger", wantError: true,
		},
		{
			name: "oversized target",
			remote: &meta.FBEditEvent{LSEditMessage: &table.LSEditMessage{
				MessageID: strings.Repeat("x", maxSourceEditTargetBytes+1), EditCount: 1,
			}},
			network: "facebook_messenger", target: strings.Repeat("x", maxSourceEditTargetBytes+1), wantError: true,
		},
		{
			name:    "unsupported edit type",
			remote:  &simplevent.Message[any]{EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventEdit}, TargetMessage: "message-1"},
			network: "facebook_messenger", target: "message-1", wantError: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := sourceEditEvidence(tt.remote, tt.network, tt.target)
			if (err != nil) != tt.wantError {
				t.Fatalf("sourceEditEvidence() error = %v, want error %t", err, tt.wantError)
			}
			if tt.wantError {
				return
			}
			if tt.wantFamily == "" {
				if got != nil {
					t.Fatalf("sourceEditEvidence() = %#v, want nil", got)
				}
				return
			}
			if got == nil || got.Family != tt.wantFamily || got.Token != tt.wantToken {
				t.Fatalf("sourceEditEvidence() = %#v, want family %q token %q", got, tt.wantFamily, tt.wantToken)
			}
		})
	}
}
