package convert

import (
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/gen/api"
)

func Row(c *api.Chat) *api.ChatRow { return &api.ChatRow{ID: c.ID} } // want `Row maps between generated types by hand`

func Rows(chats []*api.Chat) map[string]api.ChatRow { return nil } // want `Rows maps between generated types by hand`

type wrapper struct{}

func (wrapper) Status(c api.Chat) api.Status { return 0 } // want `Status maps between generated types by hand`

// A store's rows are generated too, under its gen/.
func FromStore(r controldb.Chat) *api.Chat { return &api.Chat{ID: r.ID} } // want `FromStore maps between generated types by hand`

// service implements a generated service, whose methods take one generated type and return another because the
// schema says so: no mapping.
type service struct{}

func (service) GetChat(*api.GetChatRequest) (*api.Chat, error)        { return nil, nil }
func (*service) ListChats(*api.ListChatsRequest) ([]*api.Chat, error) { return nil, nil }

// Row is no method of the service it implements, so it maps.
func (service) Row(*api.Chat) *api.ChatRow { return nil } // want `Row maps between generated types by hand`

// half has one of the service's methods but implements no generated interface, so it maps.
type half struct{}

func (half) GetChat(*api.GetChatRequest) (*api.Chat, error) { return nil, nil } // want `GetChat maps between generated types by hand`

// Same returns the type it takes: no mapping.
func Same(c *api.Chat) *api.Chat { return c }

// Name reads a field into a plain value: no second generated type.
func Name(c *api.Chat) string { return c.ID }

// FromString builds a generated type from plain values: not a mapper between two.
func FromString(id string) *api.Chat { return &api.Chat{ID: id} }
