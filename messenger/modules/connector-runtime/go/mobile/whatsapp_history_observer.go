package mobile

import (
	"context"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"telephone.computer/connector-runtime/localmatrix"
)

const whatsAppHistoryCallbackLimit = 500 * time.Millisecond
const whatsAppHistoryOperationBudget = 400 * time.Millisecond

type whatsAppHistoryCallbackOutcome string

const (
	whatsAppHistoryDurabilityUnconfirmed whatsAppHistoryCallbackOutcome = "durability_unconfirmed"
	whatsAppHistoryIgnoredControl        whatsAppHistoryCallbackOutcome = "ignored_control"
	whatsAppHistoryNotEligible           whatsAppHistoryCallbackOutcome = "not_eligible"
)

type whatsAppHistoryObserver struct {
	capture   whatsAppCapture
	scope     localmatrix.WhatsAppHistoryScope
	self      types.JID
	ctx       context.Context
	cancel    context.CancelFunc
	handlerID uint32
	active    sync.WaitGroup
}

func (source *nativeWhatsAppConnector) handleWhatsAppHistoryEvent(observer *whatsAppHistoryObserver, raw any) whatsAppHistoryCallbackOutcome {
	started := time.Now()
	observer.active.Add(1)
	defer observer.active.Done()
	ctx, cancel := context.WithDeadline(observer.ctx, started.Add(whatsAppHistoryOperationBudget))
	defer cancel()
	if ctx.Err() != nil || !source.mu.TryRLock() {
		return whatsAppHistoryDurabilityUnconfirmed
	}
	defer source.mu.RUnlock()
	if ctx.Err() != nil || source.historyClosed || source.observers[observer.scope.AccountID] != observer ||
		source.captures[observer.scope.AccountID] != observer.capture {
		return whatsAppHistoryDurabilityUnconfirmed
	}
	event, ok := raw.(*events.Message)
	if !ok || event == nil || !event.Info.IsFromMe || event.Info.ID == "" || event.Message == nil {
		return whatsAppHistoryNotEligible
	}
	notification := event.Message.GetProtocolMessage().GetHistorySyncNotification()
	if notification == nil {
		return whatsAppHistoryNotEligible
	}
	// Check bounds before String allocates from source-controlled JID fields.
	if len(event.Info.Sender.User)+len(event.Info.Sender.Server) > 256 || len(event.Info.Chat.User)+len(event.Info.Chat.Server) > 256 ||
		len(event.Info.Sender.String()) > 256 || len(event.Info.Chat.String()) > 256 || event.Info.IsGroup ||
		event.Info.Sender.ToNonAD() != observer.self || event.Info.Chat != observer.self {
		return whatsAppHistoryNotEligible
	}
	observedAt := time.Now().UTC()
	reason := localmatrix.WhatsAppHistoryGapReason("")
	if notification.InitialHistBootstrapInlinePayload != nil {
		reason = localmatrix.WhatsAppHistoryGapInlinePayload
	} else if notification.SyncType != nil && (*notification.SyncType == 7 || *notification.SyncType == 8) {
		return whatsAppHistoryIgnoredControl
	} else {
		for _, field := range []struct {
			value    *string
			bound    int
			required bool
		}{
			{notification.DirectPath, 2048, true}, {notification.EncHandle, 512, false}, {notification.OriginalMessageID, 256, false},
		} {
			if field.value == nil {
				continue
			}
			if len(*field.value) > field.bound {
				reason = localmatrix.WhatsAppHistoryGapMetadataOverLimit
				break
			}
			if (field.required && *field.value == "") || !utf8.ValidString(*field.value) || strings.ContainsRune(*field.value, '\x00') {
				reason = localmatrix.WhatsAppHistoryGapInvalidMetadata
				break
			}
		}
		if reason == "" && (len(event.Info.ID) > 256 || (notification.FileLength != nil && *notification.FileLength > 8_388_608)) {
			reason = localmatrix.WhatsAppHistoryGapMetadataOverLimit
		}
		if reason == "" && (notification.DirectPath == nil || notification.SyncType == nil || *notification.SyncType < 0 || *notification.SyncType > 6 ||
			len(notification.MediaKey) != 32 || len(notification.FileSHA256) != 32 || len(notification.FileEncSHA256) != 32 ||
			!utf8.ValidString(event.Info.ID) || strings.ContainsRune(event.Info.ID, '\x00') || (notification.FileLength != nil && *notification.FileLength == 0)) {
			reason = localmatrix.WhatsAppHistoryGapInvalidMetadata
		}
	}
	if reason != "" {
		if err := source.historyStore.RecordWhatsAppHistoryGap(ctx, observer.scope, reason, observedAt); err != nil {
			return whatsAppHistoryDurabilityUnconfirmed
		}
		return whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryKnownGap)
	}
	notice := localmatrix.WhatsAppHistoryObservation{
		WhatsAppHistoryScope: observer.scope, SourceNotificationID: strings.Clone(event.Info.ID),
		DirectPath: strings.Clone(*notification.DirectPath), SyncType: int32(*notification.SyncType), ObservedAt: observedAt,
	}
	copy(notice.MediaKey[:], notification.MediaKey)
	copy(notice.FileSHA256[:], notification.FileSHA256)
	copy(notice.FileEncSHA256[:], notification.FileEncSHA256)
	if notification.EncHandle != nil {
		value := strings.Clone(*notification.EncHandle)
		notice.EncHandle = &value
	}
	if notification.FileLength != nil {
		value := *notification.FileLength
		notice.FileLength = &value
	}
	if notification.ChunkOrder != nil {
		value := *notification.ChunkOrder
		notice.ChunkOrder = &value
	}
	if notification.Progress != nil {
		value := *notification.Progress
		notice.Progress = &value
	}
	if notification.OldestMsgInChunkTimestampSec != nil {
		value := *notification.OldestMsgInChunkTimestampSec
		notice.OldestMessageSeconds = &value
	}
	if notification.OriginalMessageID != nil {
		value := strings.Clone(*notification.OriginalMessageID)
		notice.OriginalMessageID = &value
	}
	outcome, err := source.historyStore.EnqueueWhatsAppHistoryNotice(ctx, notice)
	if err != nil {
		return whatsAppHistoryDurabilityUnconfirmed
	}
	return whatsAppHistoryCallbackOutcome(outcome)
}

// Cancellation precedes the publication fence. Handler removal is outside all
// first-party locks and is the public-dispatch barrier before WaitGroup.Wait.
func (source *nativeWhatsAppConnector) closeWhatsAppHistoryObservers() {
	source.loadMu.Lock()
	source.mu.Lock()
	source.historyClosed = true
	captures := make([]whatsAppCapture, 0, len(source.captures))
	for _, capture := range source.captures {
		captures = append(captures, capture)
	}
	observers := make([]*whatsAppHistoryObserver, 0, len(source.observers))
	for _, observer := range source.observers {
		observers = append(observers, observer)
	}
	clear(source.observers)
	clear(source.captures)
	source.mu.Unlock()
	source.loadMu.Unlock()
	for _, capture := range captures {
		if capture.changeHandlerID != 0 {
			capture.inner.RemoveEventHandler(capture.changeHandlerID)
		}
	}
	for _, observer := range observers {
		observer.capture.inner.RemoveEventHandler(observer.handlerID)
		observer.active.Wait()
	}
}
