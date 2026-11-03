//go:build recorder

// Command recorder runs the recorder build of the connector runtime on a
// Mac, linked to the test number as a companion, and records one case per
// run (RFC §9.2; the workflow is in the replay package's doc). The driver is
// mobile.RunRecorder.
//
//	go run -tags 'sqlite_fts5 recorder' ./mobile/cmd/recorder -dir DIR [-phone-file FILE] < commands
//
// DIR holds the companion's session: it must be outside any checkout (the
// command refuses one inside), and is deleted after unlinking. Commands come
// one per line, so a person or a script drives the case at human pace (C130):
//
//	pair                          link to the number in -phone-file; prints the pairing code
//	chats                         list chats by index: kind, members, unread, muted, the self-chat
//	timeline CHAT [N]             list a chat's newest N messages by alias (m0, m1...) and kind
//	text CHAT WORDS...            send text
//	reply CHAT MSG WORDS...       send text quoting MSG
//	file CHAT KIND PATH [WORDS]   send a file (KIND: file, image, video or audio), with a caption
//	react CHAT MSG EMOJI          react to MSG; EMOJI "-" removes the reaction
//	wait SECONDS                  pause
//	close                         close the runtime, which ends the recording
//
// CHAT is an index from the last chats listing, or "self". MSG is an alias
// from a timeline listing or a send, or "last" for the last send. It prints
// no content and no identifier, and an error from the runtime by its kind.
package main

import (
	"flag"
	"fmt"
	"os"

	"telephone.computer/connector-runtime/mobile"
)

func main() {
	dir := flag.String("dir", "", "the companion's directory, outside any checkout")
	phoneFile := flag.String("phone-file", "", "a file holding the test number in international format (+...)")
	flag.Parse()
	if *dir == "" || flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "usage: recorder -dir DIR [-phone-file FILE] < commands")
		os.Exit(2)
	}
	if err := mobile.RunRecorder(*dir, *phoneFile, mobile.ExcludeFromTimeMachine, os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
