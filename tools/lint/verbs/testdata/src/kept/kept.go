package kept

func chatOf(id string) string { return id }

type chat struct{}

func (chat) title() string { return "" }
