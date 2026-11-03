package main

import (
	"testing"
	"testing/fstest"
)

const chatGo = `package api

type ChatService struct{ store Store }

type Store interface{ Get(id string) error }

func (s *ChatService) Remember() {}

func New() *ChatService { return nil }

const Limit = 3
`

func TestResolve(t *testing.T) {
	fsys := fstest.MapFS{
		"mise.toml":                          {Data: []byte("[tasks.check]\nrun = \"a\"\n\n[tasks.\"check:recipes\"]\nrun = \"b\"\n")},
		"server/api/chat.go":                 {Data: []byte(chatGo)},
		"server/api/chat_test.go":            {Data: []byte("package api\n\nfunc OnlyInTests() {}\n")},
		"server/store/control/0001_init.sql": {Data: []byte("CREATE TABLE IF NOT EXISTS spaces (id INTEGER);\n")},
		"ios/Chats.swift":                    {Data: []byte("struct ChatsView: View {\n  func reload() {}\n}\n")},
		".claude/skills/add-test/SKILL.md":   {Data: []byte("---\n")},
	}
	tasks, err := miseTasks(fsys)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		n  name
		ok bool
	}{
		{name{kind: pathName, target: "server/api"}, true},
		{name{kind: pathName, target: "server/api/missing.go"}, false},
		{name{kind: pathName, target: "../outside"}, false},
		{name{kind: pathName, target: "*/store/*/NNNN_*.sql"}, true},
		{name{kind: pathName, target: "core/store/NNNN_*.sql"}, false},
		{name{kind: pathName, target: "server/{api,store}"}, true},
		{name{kind: pathName, target: "server/{api,authz}"}, false},
		{name{kind: symbolName, target: "server/api", symbol: "ChatService.Remember"}, true},
		{name{kind: symbolName, target: "server/api/chat.go", symbol: "ChatService.store"}, true},
		{name{kind: symbolName, target: "server/api", symbol: "Store.Get"}, true},
		{name{kind: symbolName, target: "server/api", symbol: "Limit"}, true},
		{name{kind: symbolName, target: "server/api", symbol: "New"}, true},
		{name{kind: symbolName, target: "server/api", symbol: "ChatService.Forget"}, false},
		{name{kind: symbolName, target: "server/api", symbol: "OnlyInTests"}, false},
		{name{kind: symbolName, target: "server/store", symbol: "Anything"}, false},
		{name{kind: symbolName, target: "server/*", symbol: "New"}, false},
		{name{kind: symbolName, target: "ios/Chats.swift", symbol: "ChatsView.reload"}, true},
		{name{kind: symbolName, target: "ios/Chats.swift", symbol: "ChatsView.refresh"}, false},
		{name{kind: symbolName, target: "server/store/control/0001_init.sql", symbol: "spaces"}, true},
		{name{kind: taskName, target: "check:recipes"}, true},
		{name{kind: taskName, target: "check"}, true},
		{name{kind: taskName, target: "gate"}, false},
		{name{kind: recipeName, target: "add-test"}, true},
		{name{kind: recipeName, target: "upstream-patch"}, false},
	}
	for _, c := range cases {
		err := resolve(fsys, c.n, tasks)
		if (err == nil) != c.ok {
			t.Errorf("resolve(%s) = %v, want ok %v", c.n, err, c.ok)
		}
	}
}
