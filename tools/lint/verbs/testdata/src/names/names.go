package names

import "errors"

type chat struct{ title string }

func parseChatRoomID(s string) string { return s }

func sendHTTPRequest() {}

func chatTitle(c chat) string { return c.title } // want `chatTitle does not begin with a verb from tools/lint/verbs.txt`

func woken() {} // want `woken does not begin with a verb`

func getChat() chat { return chat{} } // want `getChat begins with "get", which names no action`

func handleEvent() {} // want `handleEvent begins with "handle", which names no action`

func processQueue() {} // want `processQueue begins with "process", which names no action`

func performSync() {} // want `performSync begins with "perform", which names no action`

func executePlan() {} // want `executePlan begins with "execute", which names no action`

func doWork() {} // want `doWork begins with "do", which names no action`

func manageSessions() {} // want `manageSessions begins with "manage", which names no action`

func chatOf(id string) chat { return chat{title: id} } // want `chatOf is a bare xOf`

func countOf(chats []chat) int { return len(chats) } // want `countOf is a bare xOf`

func Of(id string) chat { return chat{title: id} } // want `Of is a bare xOf`

// A method ending in Of is no bare xOf, as its receiver says what it is of: its first word is judged instead.
func (c chat) titleOf(prefix string) string { return prefix + c.title } // want `titleOf does not begin with a verb`

func (c chat) countWordsOf() int { return len(c.title) }

func isEmpty(c chat) bool { return c.title == "" }

func hasTitle(c chat) bool { return c.title != "" }

func canSend(c chat) bool { return c.title != "" }

func shouldRetry(err error) bool { return err != nil }

func matchesTitle(c chat, title string) bool { return c.title == title }

func appliesTo(c chat) bool { return c.title != "" }

func isMember(id string) (bool, error) { return id != "", nil }

type flag bool

func isFlagged() flag { return true }

func isOpen(c chat) int { return len(c.title) } // want `isOpen begins with "is", which asks a yes/no question, but returns neither a bool nor a bool and an error`

func hasMembers() (bool, int) { return true, 0 } // want `hasMembers begins with "has", which asks a yes/no question`

func matches(c chat) []chat { return []chat{c} } // want `matches begins with "matches", which asks a yes/no question`

func builds() (bool, bool, error) { return true, true, errors.New("x") } // want `builds begins with "builds", which asks a yes/no question`

// An interface's methods name what each implementation does, so the interface is judged where the methods are exempt.
type leaves interface {
	str(value string) string // want `str does not begin with a verb`
	drop(path string)
	isLeaf() int // want `isLeaf begins with "is", which asks a yes/no question`
}

var tabOf = func(c chat) string { return c.title } // want `tabOf is a bare xOf`

var rowOf = (func(c chat) string { return c.title }) // want `rowOf is a bare xOf`

var trimTitle = func(c chat) string { return c.title }

var titled, hasTab = func(c chat) string { return c.title }, func() bool { return true } // want `titled does not begin with a verb`

var _ = func() {}

// A literal called at once makes a value, so the name is a noun.
var titles = func() []string { return nil }()
