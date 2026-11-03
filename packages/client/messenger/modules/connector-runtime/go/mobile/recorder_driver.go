//go:build recorder

package mobile

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/types"

	"telephone.computer/connector-runtime/replay"
)

// The recorder's driver (RFC §9.2): the runtime of a recorder build, run on a
// Mac and linked to the test number as a companion, driven one case per run
// by commands (mobile/cmd/recorder lists them). It calls the runtime as the
// app does, through Call with the generated request and response types, so
// what it records is what the app's tap would.

// recorderError is the driver's own error. Its text is written here, so it is
// safe to print; any other error is printed by its kind only, because the
// runtime wraps bridgev2's and whatsmeow's errors, which can name the login
// (the phone number) or a JID.
type recorderError string

func (e recorderError) Error() string { return string(e) }

// recorderMessage is an error as the driver may print it.
func recorderMessage(err error) string {
	var own recorderError
	if errors.As(err, &own) {
		return string(own)
	}
	return "runtime error: " + replay.ErrorKind(err)
}

// RunRecorder opens the runtime on dir, armed, runs commands until close or
// the end of the input, and closes the runtime, which ends the recording.
// exclude keeps dir out of backups before anything is written in it
// (cmd/recorder passes ExcludeFromTimeMachine). It writes only aliases, kinds
// and counts to out, and returns an error whose text is safe to print.
func RunRecorder(dir, phoneFile string, exclude func(dir string) error, commands io.Reader, out io.Writer) error {
	runtime, err := openRecorder(dir, exclude)
	if err != nil {
		return recorderError(recorderMessage(err))
	}
	driver := &recorderDriver{runtime: runtime, phoneFile: phoneFile, out: out, self: -1}
	err = driver.linkedAccount()
	if err == nil {
		driver.say("opened; linked: %t", driver.account != "")
		driver.run(commands)
	}
	if closeErr := runtime.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return recorderError(recorderMessage(err))
	}
	driver.say("closed")
	return nil
}

// openRecorder opens the runtime on dir's database with the recorder armed.
// dir holds the companion's session, so it may not sit in a checkout, and
// it is excluded from backups.
func openRecorder(dir string, exclude func(dir string) error) (*Runtime, error) {
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if insideCheckout(dir) || insideCheckout(resolved(dir)) {
		return nil, errInsideCheckout
	}
	if err := os.MkdirAll(filepath.Join(dir, recorderDirectory), 0o700); err != nil {
		return nil, err
	}
	if exclude(dir) != nil {
		return nil, recorderError("the directory could not be excluded from backups")
	}
	path := filepath.Join(dir, "whatsapp.db")
	if file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600); err == nil {
		file.Close()
	} else if !errors.Is(err, os.ErrExist) {
		return nil, err
	}
	return Open("whatsapp", path)
}

// ExcludeFromTimeMachine keeps dir out of Time Machine, with tmutil's sticky
// exclusion, where there is a tmutil. Adding one takes seconds, so a
// directory already excluded, or inside one that is, is left as it is.
func ExcludeFromTimeMachine(dir string) error {
	tmutil, err := exec.LookPath("tmutil")
	if err != nil {
		return nil
	}
	if status, err := exec.Command(tmutil, "isexcluded", dir).Output(); err == nil && strings.HasPrefix(string(status), "[Excluded]") {
		return nil
	}
	return exec.Command(tmutil, "addexclusion", dir).Run()
}

const errInsideCheckout = recorderError("the directory is inside a git checkout; keep the companion's session outside the repository")

// resolved is dir with the symbolic links in its existing part followed, so
// a link cannot lead the session into a checkout.
func resolved(dir string) string {
	rest := ""
	for {
		if real, err := filepath.EvalSymlinks(dir); err == nil {
			return filepath.Join(real, rest)
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return filepath.Join(dir, rest)
		}
		rest = filepath.Join(filepath.Base(dir), rest)
		dir = parent
	}
}

// insideCheckout is whether dir or any directory above it holds .git (a
// directory, or a worktree's file).
func insideCheckout(dir string) bool {
	for {
		if _, err := os.Lstat(filepath.Join(dir, ".git")); err == nil {
			return true
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return false
		}
		dir = parent
	}
}

type recorderDriver struct {
	runtime   *Runtime
	phoneFile string
	out       io.Writer
	account   string
	chats     []chatSummary
	self      int
	messages  []string // message ids, by alias
	last      string
	sends     int
}

func (d *recorderDriver) say(format string, args ...any) {
	fmt.Fprintf(d.out, "%s "+format+"\n", append([]any{time.Now().Format("15:04:05")}, args...)...)
}

// run runs commands until close or the end of the input; a command that
// fails is reported and the next one runs.
func (d *recorderDriver) run(commands io.Reader) {
	lines := bufio.NewScanner(commands)
	for lines.Scan() {
		fields := strings.Fields(lines.Text())
		if len(fields) == 0 {
			continue
		}
		d.say("> %s", fields[0])
		if fields[0] == "close" {
			return
		}
		if err := d.command(fields[0], fields[1:]); err != nil {
			d.say("  error: %s", recorderMessage(err))
		}
	}
}

func (d *recorderDriver) command(name string, args []string) error {
	switch {
	case name == "pair" && len(args) == 0:
		return d.pair()
	case name == "chats" && len(args) == 0:
		return d.listChats()
	case name == "timeline" && (len(args) == 1 || len(args) == 2):
		return d.timeline(args)
	case name == "text" && len(args) >= 2:
		return d.sendText(args[0], "", strings.Join(args[1:], " "))
	case name == "reply" && len(args) >= 3:
		return d.sendText(args[0], d.message(args[1]), strings.Join(args[2:], " "))
	case name == "file" && len(args) >= 3:
		return d.sendFile(args[0], args[1], args[2], strings.Join(args[3:], " "))
	case name == "react" && len(args) == 3:
		return d.react(args[0], d.message(args[1]), args[2])
	case name == "wait" && len(args) == 1:
		seconds, err := strconv.Atoi(args[0])
		if err != nil {
			return recorderError("wait takes whole seconds")
		}
		time.Sleep(time.Duration(seconds) * time.Second)
		return nil
	}
	return recorderError("unknown command or arguments")
}

// recorderCall sends one request through Call, as the app does, and decodes
// the response.
func recorderCall[Response any](runtime *Runtime, method string, request any) (Response, error) {
	var response Response
	encoded, err := json.Marshal(request)
	if err != nil {
		return response, err
	}
	answer, err := runtime.Call(method, string(encoded))
	if err != nil {
		return response, err
	}
	return response, json.Unmarshal([]byte(answer), &response)
}

func (d *recorderDriver) linkedAccount() error {
	encoded, err := d.runtime.ListLinkedAccounts(d.runtime.connectionID, d.runtime.generation, "", 1)
	if err != nil {
		return err
	}
	var page linkedAccountPage
	if err := json.Unmarshal([]byte(encoded), &page); err != nil {
		return err
	}
	if len(page.Accounts) == 1 {
		d.account = page.Accounts[0].AccountID
	}
	return nil
}

// pair links the runtime by pairing code, as the app's phone login does,
// and waits until the primary accepts the code.
func (d *recorderDriver) pair() error {
	if d.account != "" {
		return recorderError("already linked")
	}
	raw, err := os.ReadFile(d.phoneFile)
	if err != nil {
		return recorderError("no phone file")
	}
	number := strings.TrimSpace(string(raw))
	runtime := d.runtime
	encoded, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		return err
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(encoded), &status); err != nil {
		return err
	}
	attempt := status.AttemptID
	for {
		encoded, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, attempt)
		if err != nil {
			return err
		}
		if err := json.Unmarshal([]byte(encoded), &status); err != nil {
			return err
		}
		switch status.Status {
		case "phone_number_required":
			if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, attempt, number); err != nil {
				return err
			}
		case "pairing_code_ready":
			d.say("  pairing code: %s", status.PairingCode)
		case "linked":
			d.account = status.AccountID
			d.say("  linked")
			return nil
		case "failed":
			return recorderError("login failed: " + status.Code)
		}
	}
}

// listChats lists every chat, newest first, without a title or an id.
func (d *recorderDriver) listChats() error {
	d.chats, d.self = nil, -1
	request := listChatsRequest{Network: d.runtime.network, ConnectionID: d.runtime.connectionID,
		Generation: d.runtime.generation, Limit: nativePageMax}
	for {
		page, err := recorderCall[listChatsResponse](d.runtime, "listChats", request)
		if err != nil {
			return err
		}
		d.chats = append(d.chats, page.Chats...)
		if request.Cursor = page.NextCursor; request.Cursor == nil {
			break
		}
	}
	for index, chat := range d.chats {
		var members int64
		if chat.MemberCount != nil {
			members = *chat.MemberCount
		}
		self := d.isSelf(chat)
		if self {
			d.self = index
		}
		d.say("  #%d %s members=%d unread=%d muted=%t self=%t", index, chat.Kind, members, chat.UnreadCount, chat.Muted, self)
	}
	d.say("  %d chats", len(d.chats))
	return nil
}

// isSelf is whether a chat is the account's chat with itself: a direct chat
// with the account's own phone number or LID, whichever the chat uses.
func (d *recorderDriver) isSelf(chat chatSummary) bool {
	source := d.runtime.whatsAppSource
	source.mu.RLock()
	capture, linked := source.captures[chat.AccountID]
	source.mu.RUnlock()
	if !linked || chat.Kind != "direct" {
		return false
	}
	for _, own := range []types.JID{capture.ownPN, capture.ownLID} {
		if !own.IsEmpty() && chat.ConversationID == own.String() {
			return true
		}
	}
	return false
}

func (d *recorderDriver) chat(ref string) (chatSummary, error) {
	if ref == "self" {
		if d.self < 0 {
			return chatSummary{}, recorderError("no self-chat in the last listing")
		}
		return d.chats[d.self], nil
	}
	index, err := strconv.Atoi(ref)
	if err != nil || index < 0 || index >= len(d.chats) {
		return chatSummary{}, recorderError("no such chat in the last listing")
	}
	return d.chats[index], nil
}

// message resolves an alias ("m3", or "last") to its message id.
func (d *recorderDriver) message(ref string) string {
	if ref == "last" {
		return d.last
	}
	if index, err := strconv.Atoi(strings.TrimPrefix(ref, "m")); err == nil && index >= 0 && index < len(d.messages) {
		return d.messages[index]
	}
	return ""
}

// alias names a message id by its place in this run's list: a message id
// names its chat and sender, so it is never printed.
func (d *recorderDriver) alias(id string) string {
	for index, known := range d.messages {
		if known == id {
			return fmt.Sprintf("m%d", index)
		}
	}
	d.messages = append(d.messages, id)
	return fmt.Sprintf("m%d", len(d.messages)-1)
}

func (d *recorderDriver) events(chat chatSummary, limit int64) ([]timelineEvent, error) {
	page, err := recorderCall[readTimelineResponse](d.runtime, "readTimeline", readTimelineRequest{
		Network: d.runtime.network, ConnectionID: d.runtime.connectionID, Generation: d.runtime.generation,
		ChatKey: chat.ChatKey, Limit: limit})
	return page.Events, err
}

func (d *recorderDriver) timeline(args []string) error {
	chat, err := d.chat(args[0])
	if err != nil {
		return err
	}
	limit := int64(20)
	if len(args) == 2 {
		if limit, err = strconv.ParseInt(args[1], 10, 64); err != nil {
			return recorderError("the timeline length is a whole number")
		}
	}
	events, err := d.events(chat, limit)
	if err != nil {
		return err
	}
	for _, event := range events {
		kind, status := "text", ""
		if event.MediaKind != nil {
			kind = *event.MediaKind
		}
		if event.Status != nil {
			status = *event.Status
		}
		d.say("  %s fromMe=%t %s edited=%t removed=%t reply=%t status=%s",
			d.alias(event.MessageID), event.FromMe, kind, event.Edited, event.Removed, event.ReplyTo != nil, status)
	}
	return nil
}

func (d *recorderDriver) commandID() string {
	d.sends++
	return fmt.Sprintf("recorder-%d-%d", time.Now().Unix(), d.sends)
}

func (d *recorderDriver) sendText(ref, replyTo, text string) error {
	chat, err := d.chat(ref)
	if err != nil {
		return err
	}
	request := sendMessageRequest{Network: d.runtime.network, ConnectionID: d.runtime.connectionID, Generation: d.runtime.generation,
		AccountID: chat.AccountID, ConversationID: chat.ConversationID, CommandID: d.commandID(), Text: text}
	if replyTo != "" {
		request.ReplyTo = &sendReply{MessageID: replyTo}
	}
	response, err := recorderCall[sendMessageResponse](d.runtime, "sendMessage", request)
	if err != nil {
		return err
	}
	d.sent(response.Outcome, response.Record)
	return nil
}

// sendFile sends a file with the media type the host's tables give its
// extension, as a platform picker would. A host without one leaves it unset
// and the runtime sniffs the bytes, which names an Ogg file application/ogg:
// WhatsApp's audio capability refuses that, and the send prints "refused".
func (d *recorderDriver) sendFile(ref, kind, path, caption string) error {
	chat, err := d.chat(ref)
	if err != nil {
		return err
	}
	path, err = filepath.Abs(path)
	if err != nil {
		return err
	}
	file := &sendFile{Kind: kind, Name: filepath.Base(path), Uri: (&url.URL{Scheme: "file", Path: path}).String()}
	if mediaType, _, err := mime.ParseMediaType(mime.TypeByExtension(filepath.Ext(path))); err == nil {
		file.Mime = &mediaType
	}
	request := sendAttachmentRequest{Network: d.runtime.network, ConnectionID: d.runtime.connectionID, Generation: d.runtime.generation,
		AccountID: chat.AccountID, ConversationID: chat.ConversationID, CommandID: d.commandID(), File: file}
	if caption != "" {
		request.Caption = &caption
	}
	response, err := recorderCall[sendAttachmentResponse](d.runtime, "sendAttachment", request)
	if err != nil {
		return err
	}
	d.sent(response.Outcome, response.Record)
	return nil
}

// sent prints a send's outcome and its status, and names its message.
func (d *recorderDriver) sent(outcome string, record *sendRecord) {
	status, alias := "", ""
	if record != nil {
		status = record.Status
		if record.Echo != nil {
			d.last = record.Echo.MessageID
			alias = d.alias(d.last)
		}
	}
	d.say("  %s %s %s", outcome, status, alias)
}

// react reacts to a message; "-" removes the reaction.
func (d *recorderDriver) react(ref, message, emoji string) error {
	chat, err := d.chat(ref)
	if err != nil {
		return err
	}
	request := reactToMessageRequest{Network: d.runtime.network, ConnectionID: d.runtime.connectionID, Generation: d.runtime.generation,
		AccountID: chat.AccountID, ConversationID: chat.ConversationID, MessageID: message}
	if emoji != "-" {
		request.Emoji = &emoji
	}
	response, err := recorderCall[reactToMessageResponse](d.runtime, "reactToMessage", request)
	if err != nil {
		return err
	}
	d.say("  %s", response.Outcome)
	return nil
}
