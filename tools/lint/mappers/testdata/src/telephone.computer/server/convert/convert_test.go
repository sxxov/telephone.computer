package convert

import "telephone.computer/shared/gen/api"

// A test's fixture that wraps a generated value in another builds what a case expects: no mapper.
func makeChatRow(c *api.Chat) *api.ChatRow { return &api.ChatRow{ID: c.ID} }
