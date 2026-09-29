package localmatrix

import (
	"errors"
	"strconv"
	"strings"

	meta "go.mau.fi/mautrix-meta/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
)

const maxSourceEditTargetBytes = 256

type SourceEditEvidence struct {
	Family string
	Token  string
}

func sourceEditEvidence(remote bridgev2.RemoteEvent, network, targetMessageID string) (*SourceEditEvidence, error) {
	if remote == nil || remote.GetType() != bridgev2.RemoteEventEdit {
		return nil, nil
	}

	edit, ok := remote.(*meta.FBEditEvent)
	if !ok || edit == nil {
		return nil, errors.New("unsupported source edit event")
	}
	if network != "facebook_messenger" {
		return nil, errors.New("source edit family does not match network")
	}
	if targetMessageID == "" || len(targetMessageID) > maxSourceEditTargetBytes || strings.ContainsRune(targetMessageID, '\x00') {
		return nil, errors.New("invalid source edit target")
	}
	if string(edit.GetTargetMessage()) != targetMessageID {
		return nil, errors.New("source edit target does not match")
	}
	if edit.EditCount <= 0 {
		return nil, errors.New("source edit count must be positive")
	}

	return &SourceEditEvidence{
		Family: "messenger_ls_edit",
		Token:  strconv.FormatInt(edit.EditCount, 10),
	}, nil
}
