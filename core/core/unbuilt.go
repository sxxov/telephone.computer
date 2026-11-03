package core

import (
	"context"
	"errors"
	"fmt"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// The core API's methods whose machinery is not built yet: each fails with errors.ErrUnsupported, so an app sees the
// gap at once, and each moves out of this file when its machinery lands.

func unbuilt(method string) error {
	return fmt.Errorf("%s: %w", method, errors.ErrUnsupported)
}

// Send fails: the outbox is not built.
func (c *Core) Send(context.Context, *corev1.SendRequest) (*corev1.SendResponse, error) {
	return nil, unbuilt("send")
}

// SendAttachment fails: the outbox is not built.
func (c *Core) SendAttachment(context.Context, *corev1.SendAttachmentRequest) (*corev1.SendAttachmentResponse, error) {
	return nil, unbuilt("send attachment")
}

// MarkRead fails: the outbox is not built.
func (c *Core) MarkRead(context.Context, *corev1.MarkReadRequest) (*corev1.MarkReadResponse, error) {
	return nil, unbuilt("mark read")
}

// SetTyping fails: the core links no network yet.
func (c *Core) SetTyping(context.Context, *corev1.SetTypingRequest) (*corev1.SetTypingResponse, error) {
	return nil, unbuilt("set typing")
}

// Retry fails: the outbox is not built.
func (c *Core) Retry(context.Context, *corev1.RetryRequest) (*corev1.RetryResponse, error) {
	return nil, unbuilt("retry")
}

// React fails: the outbox is not built.
func (c *Core) React(context.Context, *corev1.ReactRequest) (*corev1.ReactResponse, error) {
	return nil, unbuilt("react")
}

// Unreact fails: the outbox is not built.
func (c *Core) Unreact(context.Context, *corev1.UnreactRequest) (*corev1.UnreactResponse, error) {
	return nil, unbuilt("unreact")
}

// Edit fails: the outbox is not built.
func (c *Core) Edit(context.Context, *corev1.EditRequest) (*corev1.EditResponse, error) {
	return nil, unbuilt("edit")
}

// Delete fails: the outbox is not built.
func (c *Core) Delete(context.Context, *corev1.DeleteRequest) (*corev1.DeleteResponse, error) {
	return nil, unbuilt("delete")
}

// Forward fails: the outbox is not built.
func (c *Core) Forward(context.Context, *corev1.ForwardRequest) (*corev1.ForwardResponse, error) {
	return nil, unbuilt("forward")
}

// SetPinned fails: the outbox is not built.
func (c *Core) SetPinned(context.Context, *corev1.SetPinnedRequest) (*corev1.SetPinnedResponse, error) {
	return nil, unbuilt("set pinned")
}

// SetArchived fails: the outbox is not built.
func (c *Core) SetArchived(context.Context, *corev1.SetArchivedRequest) (*corev1.SetArchivedResponse, error) {
	return nil, unbuilt("set archived")
}

// SetMuted fails: the outbox is not built.
func (c *Core) SetMuted(context.Context, *corev1.SetMutedRequest) (*corev1.SetMutedResponse, error) {
	return nil, unbuilt("set muted")
}

// SetMarkedUnread fails: the outbox is not built.
func (c *Core) SetMarkedUnread(context.Context, *corev1.SetMarkedUnreadRequest,
) (*corev1.SetMarkedUnreadResponse, error) {
	return nil, unbuilt("set marked unread")
}

// LoginFlows fails: the core links no network yet.
func (c *Core) LoginFlows(context.Context, *corev1.LoginFlowsRequest) (*corev1.LoginFlowsResponse, error) {
	return nil, unbuilt("login flows")
}

// StartLogin fails: the core links no network yet.
func (c *Core) StartLogin(context.Context, *corev1.StartLoginRequest) (*corev1.StartLoginResponse, error) {
	return nil, unbuilt("start login")
}

// SubmitLoginStep fails: the core links no network yet.
func (c *Core) SubmitLoginStep(context.Context, *corev1.SubmitLoginStepRequest,
) (*corev1.SubmitLoginStepResponse, error) {
	return nil, unbuilt("submit login step")
}

// CancelLogin fails: the core links no network yet.
func (c *Core) CancelLogin(context.Context, *corev1.CancelLoginRequest) (*corev1.CancelLoginResponse, error) {
	return nil, unbuilt("cancel login")
}

// Logout fails: the core links no network yet.
func (c *Core) Logout(context.Context, *corev1.LogoutRequest) (*corev1.LogoutResponse, error) {
	return nil, unbuilt("logout")
}

// StartChat fails: the core links no network yet.
func (c *Core) StartChat(context.Context, *corev1.StartChatRequest) (*corev1.StartChatResponse, error) {
	return nil, unbuilt("start chat")
}

// ObserveInbox fails: the inbox's query is not built.
func (c *Core) ObserveInbox(context.Context, *corev1.ObserveInboxRequest,
	func(*corev1.ObserveInboxResponse) error,
) error {
	return unbuilt("observe inbox")
}

// ObserveChat fails: the chat's query is not built.
func (c *Core) ObserveChat(context.Context, *corev1.ObserveChatRequest, func(*corev1.ObserveChatResponse) error) error {
	return unbuilt("observe chat")
}

// ObserveLogin fails: the core links no network yet.
func (c *Core) ObserveLogin(context.Context, *corev1.ObserveLoginRequest, func(*corev1.ObserveLoginResponse) error,
) error {
	return unbuilt("observe login")
}

// ObserveSyncStatus fails: the core links no network yet.
func (c *Core) ObserveSyncStatus(context.Context, *corev1.ObserveSyncStatusRequest,
	func(*corev1.ObserveSyncStatusResponse) error,
) error {
	return unbuilt("observe sync status")
}

// ObserveContacts fails: the core links no network yet.
func (c *Core) ObserveContacts(context.Context, *corev1.ObserveContactsRequest,
	func(*corev1.ObserveContactsResponse) error,
) error {
	return unbuilt("observe contacts")
}
