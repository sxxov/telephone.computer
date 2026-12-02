package signatures

import (
	"go/types"
	"time"
)

// A doc comment that opens with its declaration's name, after an article or none, and says only the words of its
// signature in their forms, is reported at the name; one that adds a word, or opens otherwise, is not.

type chat struct {
	// title is the chat's title.
	title string // want "^the comment only restates title and its signature"
	// rows are its rows, newest first.
	rows []string
}

// loadChat loads the chat.
func loadChat(chat string) string { return chat } // want "^the comment only restates loadChat and its signature"

// A Config is a config.
type Config struct{} // want "^the comment only restates Config and its signature"

// newConfig returns the configuration.
func newConfig() Config { return Config{} } // want "^the comment only restates newConfig and its signature"

type failure struct{}

// Error implements error.
func (failure) Error() string { return "" } // want "^the comment only restates Error and its signature"

// countRows counts c's rows.
func countRows(c chat) int { return len(c.rows) } // want "^the comment only restates countRows and its signature"

// loadRows loads a chat's rows before its title, so the timeline draws first.
func loadRows(c chat) []string { return c.rows }

// logElapsed logs a duration, in milliseconds.
func logElapsed(d time.Duration) int64 { return d.Milliseconds() }

// Loads the chat.
func loadOther(chat string) string { return chat }

// loadContext loads the content.
func loadContext() {}

var errorType = types.Universe.Lookup("error").Type()

// errorFace is error's interface, for implements.
var errorFace = errorType.Underlying().(*types.Interface)

func placeholder() rune { return '?' }

// placeholders are the runes placeholder writes.
var placeholders = func() map[rune]bool { written := map[rune]bool{placeholder(): true}; return written }()
