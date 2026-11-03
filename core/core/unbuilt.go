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
