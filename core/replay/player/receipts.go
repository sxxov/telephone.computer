package player

import (
	"errors"
	"strconv"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waMmsRetry"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"go.mau.fi/whatsmeow/util/hkdfutil"
	"google.golang.org/protobuf/proto"
)

// A re-upload request's key, as whatsmeow's mediaretry.go expands it from the media key.
const (
	mediaRetryInfo      = "WhatsApp Media Retry Notification"
	mediaRetryKeyLength = 32
)

// ServeReceipt sends receipt to a companion made by LinkedWithLID, as WhatsApp's server relays one to a chat outside
// a group: from its sender's device, about its first message and the rest in a list, with the account whose message
// it is as recipient when it has one. Whatsmeow reads the event back off its socket.
func (s *Server) ServeReceipt(to types.JID, receipt *events.Receipt) error {
	if receipt.IsGroup {
		return errors.New("a group's receipt names its participants, which the player does not serve yet")
	}
	if len(receipt.MessageIDs) == 0 {
		return errors.New("a receipt about no message")
	}
	_, transport := s.findCompanionSocket(to)
	if transport == nil {
		return ErrNoLogin
	}
	attrs := waBinary.Attrs{"from": receipt.Sender, "id": receipt.MessageIDs[0],
		"t": strconv.FormatInt(receipt.Timestamp.Unix(), 10)}
	if receipt.Type != "" {
		attrs["type"] = string(receipt.Type)
	}
	if !receipt.MessageSender.IsEmpty() {
		attrs["recipient"] = receipt.MessageSender
	}
	var content []waBinary.Node
	if more := receipt.MessageIDs[1:]; len(more) > 0 {
		items := make([]waBinary.Node, len(more))
		for i, id := range more {
			items[i] = waBinary.Node{Tag: "item", Attrs: waBinary.Attrs{"id": id}}
		}
		content = []waBinary.Node{{Tag: "list", Content: items}}
	}
	return transport.write(waBinary.Node{Tag: "receipt", Attrs: attrs, Content: content})
}

// ReceiptRetry is a request a companion sent to re-upload the media of one of its messages, a server-error receipt, as
// the account's phone opens it: the message's id, where it went, its category and the jid its rmr names, if any, and
// the stanza id it holds, sealed under the media key of a history blob the player keeps ("" when none opens it).
type ReceiptRetry struct {
	ID       types.MessageID
	To       types.JID
	Category string
	RMRJID   types.JID
	StanzaID string
}

// ListReceiptRetries is each re-upload request a companion sent since the last call, in the order the player took them.
func (s *Server) ListReceiptRetries() []ReceiptRetry {
	s.mu.Lock()
	defer s.mu.Unlock()
	retries := s.retries
	s.retries = nil
	return retries
}

// recordReceiptRetry keeps node, a server-error receipt a companion sent, opened as the phone opens it: its payload is
// a ServerErrorReceipt sealed by AES-GCM, with the id as additional data, under a key the media key expands into
// (whatsmeow's mediaretry.go).
func (s *Server) recordReceiptRetry(node *waBinary.Node) error {
	attrs := node.AttrGetter()
	retry := ReceiptRetry{ID: attrs.String("id"), To: attrs.JID("to"), Category: attrs.OptionalString("category")}
	if err := attrs.Error(); err != nil {
		return err
	}
	if rmr, ok := node.GetOptionalChildByTag("rmr"); ok {
		retry.RMRJID = rmr.AttrGetter().OptionalJIDOrEmpty("jid")
	}
	encrypt := node.GetChildByTag("encrypt")
	payload, _ := encrypt.GetChildByTag("enc_p").Content.([]byte)
	iv, _ := encrypt.GetChildByTag("enc_iv").Content.([]byte)
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, mediaKey := range s.mediaKeys {
		key := hkdfutil.SHA256(mediaKey, nil, []byte(mediaRetryInfo), mediaRetryKeyLength)
		plaintext, err := gcmutil.Decrypt(key, iv, payload, []byte(retry.ID))
		if err != nil {
			continue
		}
		var receipt waMmsRetry.ServerErrorReceipt
		if err := proto.Unmarshal(plaintext, &receipt); err != nil {
			return err
		}
		retry.StanzaID = receipt.GetStanzaID()
		break
	}
	s.retries = append(s.retries, retry)
	return nil
}

// recordReceipt notes the messages a companion's delivery receipt names as taken: the one its id names, and each its
// list names. A receipt for the message SetOfflineOnReceipt names takes the network away. A retry receipt says the
// companion could not open the message: a failure, which the player reports, for a replay serves each message once.
func (s *Server) recordReceipt(node *waBinary.Node) {
	switch types.ReceiptType(node.AttrGetter().OptionalString("type")) {
	case types.ReceiptTypeRetry:
		s.reporter.ReportError("player: a companion could not open a message it was served, and asked for it again")
		return
	case types.ReceiptTypeDelivered, types.ReceiptTypeSender, types.ReceiptTypePeerMsg, types.ReceiptTypeInactive:
	case types.ReceiptTypeRead, types.ReceiptTypeReadSelf, types.ReceiptTypePlayed, types.ReceiptTypePlayedSelf,
		types.ReceiptTypeServerError, types.ReceiptTypeHistorySync:
		return
	default:
		return
	}
	s.mu.Lock()
	if id, ok := node.Attrs["id"].(string); ok {
		s.receipted[id] = true
	}
	if list, ok := node.GetOptionalChildByTag("list"); ok {
		for _, item := range list.GetChildren() {
			if id, ok := item.Attrs["id"].(string); ok {
				s.receipted[id] = true
			}
		}
	}
	drop := s.offlineOn != "" && s.receipted[s.offlineOn]
	if drop {
		s.offline, s.offlineOn = true, ""
	}
	s.wakeAwaitsLocked()
	s.mu.Unlock()
	if drop {
		s.closeSessions()
	}
}
