package chat

// The package's own word is left out of the file's: an ID is all this file needs.
func FormatID(id RoomID) string { return string(id) }

func Format() {} // want `Format does not carry "ids" of chat_ids.go`
