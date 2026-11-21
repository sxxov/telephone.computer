package replay

import (
	"context"
	"errors"
	"reflect"
	"strconv"
	"strings"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// Line kinds. An event is what whatsmeow dispatched, before the connector
// handled it. A history chunk is the blob a history notification names,
// fetched and decoded the way whatsmeow does it. A send result is what
// whatsmeow returned for a send. A Matrix result is what the connector said
// of a Matrix event it handled: its type and the error's kind, nothing more.
const (
	KindEvent        = "event"
	KindHistoryChunk = "history_chunk"
	KindSendResult   = "send_result"
	KindMatrixResult = "matrix_result"
	// KindWithheld replaces a value the recorder could not encode. It names
	// the value's type and why, never its content.
	KindWithheld = "withheld"
)

// SendResult is one send through whatsmeow and what it returned.
type SendResult struct {
	To       types.JID
	Message  *waE2E.Message
	Response whatsmeow.SendResponse
	Error    string
}

// MatrixResult is the connector's outcome for one Matrix event: the event's
// type and the kind of error, if any.
type MatrixResult struct {
	Event string
	Error string
}

// Failure is a recorder-side failure to observe something, by kind.
type Failure struct {
	Of    string
	Error string
}

// whatsAppTypes are the values a WhatsApp recording holds: every event type
// whatsmeow's events package declares, and the recorder's own results.
var whatsAppTypes = []any{
	&events.CallOffer{}, &events.CallAccept{}, &events.CallPreAccept{}, &events.CallTransport{},
	&events.CallOfferNotice{}, &events.CallRelayLatency{}, &events.CallTerminate{}, &events.CallReject{},
	&events.UnknownCallEvent{}, &events.Contact{}, &events.PushName{}, &events.BusinessName{}, &events.Pin{},
	&events.Star{}, &events.DeleteForMe{}, &events.Mute{}, &events.Archive{}, &events.MarkChatAsRead{},
	&events.ClearChat{}, &events.DeleteChat{}, &events.PushNameSetting{}, &events.UnarchiveChatsSetting{},
	&events.UserStatusMute{}, &events.LabelEdit{}, &events.LabelAssociationChat{}, &events.LabelAssociationMessage{},
	&events.AppState{}, &events.AppStateSyncComplete{}, &events.AppStateSyncError{}, &events.QR{},
	&events.RotateADVSecret{}, &events.PairSuccess{}, &events.PairError{}, &events.PairPasskeyRequest{},
	&events.PairPasskeyError{}, &events.PairPasskeyConfirmation{}, &events.QRScannedWithoutMultidevice{},
	&events.Connected{}, &events.KeepAliveTimeout{}, &events.KeepAliveRestored{}, &events.LoggedOut{},
	&events.StreamReplaced{}, &events.ManualLoginReconnect{}, &events.TemporaryBan{}, &events.ConnectFailure{},
	&events.ClientOutdated{}, &events.CATRefreshError{}, &events.StreamError{}, &events.Disconnected{},
	&events.HistorySync{}, &events.UndecryptableMessage{}, &events.NewsletterMessageMeta{}, &events.Message{},
	&events.FBMessage{}, &events.Receipt{}, &events.ChatPresence{}, &events.Presence{}, &events.JoinedGroup{},
	&events.GroupInfo{}, &events.Picture{}, &events.UserAbout{}, &events.IdentityChange{},
	&events.PrivacySettings{}, &events.OfflineSyncPreview{}, &events.OfflineSyncCompleted{},
	&events.MediaRetryError{}, &events.MediaRetry{}, &events.Blocklist{}, &events.BlocklistChange{},
	&events.MexNotificationData{}, &events.NewsletterJoin{}, &events.NewsletterLeave{},
	&events.NewsletterMuteChange{}, &events.NewsletterMilestone{}, &events.NewsletterLiveUpdate{},
	&events.NotifyAccountReachoutTimelock{},
	&SendResult{}, &MatrixResult{}, &Failure{},
}

// recordedTypes finds a recorded type by the tag its line carries.
var recordedTypes = func() map[string]reflect.Type {
	found := make(map[string]reflect.Type, len(whatsAppTypes))
	for _, value := range whatsAppTypes {
		found[typeTag(value)] = reflect.TypeOf(value)
	}
	return found
}()

// typeTag names a value's type the way a line carries it, for example
// "*events.Message".
func typeTag(value any) string {
	return reflect.TypeOf(value).String()
}

// whatsmeowErrors are the sentinel errors a result's kind names. Order
// matters only where one wraps another.
var whatsmeowErrors = []struct {
	name string
	err  error
}{
	{"rate_limited", whatsmeow.ErrIQRateOverLimit},
	{"server_error", whatsmeow.ErrServerReturnedError},
	{"not_connected", whatsmeow.ErrNotConnected},
	{"not_logged_in", whatsmeow.ErrNotLoggedIn},
	{"message_timed_out", whatsmeow.ErrMessageTimedOut},
	{"iq_timed_out", whatsmeow.ErrIQTimedOut},
	{"no_session", whatsmeow.ErrNoSession},
	{"unknown_server", whatsmeow.ErrUnknownServer},
	{"recipient_ad_jid", whatsmeow.ErrRecipientADJID},
	{"broadcast_unsupported", whatsmeow.ErrBroadcastListUnsupported},
	{"media_gone", whatsmeow.ErrMediaDownloadFailedWith410},
	{"media_not_found", whatsmeow.ErrMediaDownloadFailedWith404},
	{"media_forbidden", whatsmeow.ErrMediaDownloadFailedWith403},
	{"media_hmac", whatsmeow.ErrInvalidMediaHMAC},
	{"no_url", whatsmeow.ErrNoURLPresent},
	{"deadline", context.DeadlineExceeded},
	{"canceled", context.Canceled},
}

// ErrorKind names an error by the whatsmeow sentinel it wraps, never by its
// text, which can carry identifiers. A server error keeps its numeric code.
func ErrorKind(err error) string {
	if err == nil {
		return ""
	}
	for _, known := range whatsmeowErrors {
		if !errors.Is(err, known.err) {
			continue
		}
		if code := serverCode(err); code != "" && known.err == whatsmeow.ErrServerReturnedError {
			return known.name + "_" + code
		}
		return known.name
	}
	return "other"
}

// serverCode is the code WhatsApp answered a message with, for an error that wraps whatsmeow.ErrServerReturnedError
// ("429" for a rate limit), or "" for any other error. whatsmeow carries the code only at the end of the error's text
// ("%w %d", in send.go and sendfb.go).
func serverCode(err error) string {
	if !errors.Is(err, whatsmeow.ErrServerReturnedError) {
		return ""
	}
	text := err.Error()
	code, parseErr := strconv.Atoi(text[strings.LastIndexByte(text, ' ')+1:])
	if parseErr != nil || code < 100 || code > 999 {
		return ""
	}
	return strconv.Itoa(code)
}
