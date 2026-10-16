package mobile

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg" // registers the decoders image.DecodeConfig reads sizes with
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// Attachments a person sends (M8): one photo, video, audio file, file or
// place. The file is read from a local URI the app holds, once, after the
// command is claimed; its bytes live in memory for that send only and never
// in the database, a file or a log (localmatrix.HoldOutgoing). The chat's
// room features, as the connector reports them, decide what it takes before
// anything is saved.

// outgoingFile is the local file a send reads once its command is claimed.
type outgoingFile struct{ path string }

// sendDeadline bounds one send: a text's, or an upload's.
func sendDeadline(command localmatrix.SendCommand) time.Duration {
	if command.Attachment == nil {
		return 5 * time.Second
	}
	return nativeSendAttachmentTimeoutMs * time.Millisecond
}

// nativeSendAttachment sends one file or place under the caller's command id.
func (runtime *Runtime) nativeSendAttachment(request sendAttachmentRequest) (sendAttachmentResponse, error) {
	started := time.Now()
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	if (request.File == nil) == (request.Location == nil) {
		return sendAttachmentResponse{}, errNativeRequest
	}
	command := localmatrix.SendCommand{
		Network: chat.Network, AccountID: chat.AccountID, PortalID: chat.ConversationID, CommandID: request.CommandID,
	}
	if request.Caption != nil {
		command.Text = *request.Caption
	}
	var file *outgoingFile
	var prepareErr error
	kind := "location"
	if request.File != nil {
		kind = request.File.Kind
		file, command.Attachment, prepareErr = prepareOutgoingFile(*request.File)
	} else {
		command.Attachment = &localmatrix.SendAttachment{
			Kind: "location", LatitudeE6: request.Location.LatitudeE6, LongitudeE6: request.Location.LongitudeE6,
		}
	}
	var view localmatrix.SendView
	err := prepareErr
	if err == nil {
		err = runtime.checkRoomFeatures(chat, command)
	}
	if err == nil {
		view, err = runtime.dispatchPaced(request.ConnectionID, request.Generation, chat, command, file, replySource(chat, request.ReplyTo))
	}
	response, err := sendOutcome(view, err)
	logSend(mediaLog(runtime.network), kind, response, err, started)
	return sendAttachmentResponse(response), err
}

// logSend writes the outcome of one attachment send: its kind and how it
// ended, never its name, caption or place.
func logSend(log devicesync.Logger, kind string, response sendMessageResponse, err error, started time.Time) {
	status := response.Outcome
	if response.Record != nil {
		status = response.Record.Status
	}
	if err != nil {
		status = "error"
	}
	log("send.attachment", devicesync.Fields{
		"kind": kind, "status": status, "durationMs": time.Since(started).Milliseconds(),
	})
}

// prepareOutgoingFile checks the file a send names (a file URI the app holds)
// and describes it. It reads at most the first bytes, to find the media type
// when the app gave none.
func prepareOutgoingFile(file sendFile) (*outgoingFile, *localmatrix.SendAttachment, error) {
	location, err := url.Parse(file.Uri)
	if err != nil || location.Scheme != "file" || location.Host != "" || !filepath.IsAbs(location.Path) || filepath.Clean(location.Path) != location.Path {
		return nil, nil, refused("file address is not a local path")
	}
	info, err := os.Lstat(location.Path)
	switch {
	case err != nil || !info.Mode().IsRegular():
		return nil, nil, refused("file is not readable")
	case info.Size() == 0:
		return nil, nil, refused("file is empty")
	case info.Size() > nativeSendAttachmentMaxBytes:
		return nil, nil, refused("file exceeds the send bound")
	}
	mime := ""
	if file.Mime != nil {
		mime = strings.ToLower(*file.Mime)
	} else if mime, err = sniffMime(location.Path); err != nil {
		return nil, nil, refused("file is not readable")
	}
	return &outgoingFile{path: location.Path},
		&localmatrix.SendAttachment{Kind: file.Kind, Name: file.Name, Mime: mime, Size: info.Size()}, nil
}

func sniffMime(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	head := make([]byte, 512)
	read, err := io.ReadFull(file, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
		return "", err
	}
	return http.DetectContentType(head[:read]), nil
}

// attachmentMsgType is the room-feature key of a file kind.
var attachmentMsgType = map[string]event.CapabilityMsgType{
	"image": event.MsgImage, "video": event.MsgVideo, "audio": event.MsgAudio, "file": event.MsgFile,
}

// checkRoomFeatures refuses a send the chat's network does not take, from the
// room features its connector reports, before anything is saved.
func (runtime *Runtime) checkRoomFeatures(chat chatRef, command localmatrix.SendCommand) error {
	ctx, cancel := context.WithTimeout(context.Background(), sendTimeout)
	defer cancel()
	login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(chat.AccountID))
	if login == nil || login.Client == nil {
		return errors.Join(errSendUnavailable, errors.New("account is not connected"))
	}
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	portal, err := runtime.bridge.DB.Portal.GetByKey(ctx, key)
	if err != nil {
		return fmt.Errorf("read send portal: %w", err)
	}
	if portal == nil {
		return refused("send portal unavailable")
	}
	return acceptsAttachment(login.Client.GetCapabilities(ctx, &bridgev2.Portal{Bridge: runtime.bridge, Portal: portal}), command)
}

// acceptsAttachment is nil when the room features take the command's
// attachment: its kind, media type, size and caption, or a location.
func acceptsAttachment(features *event.RoomFeatures, command localmatrix.SendCommand) error {
	attachment := command.Attachment
	if features == nil {
		return refused("chat reports no features")
	}
	if attachment.Kind == "location" {
		if !features.LocationMessage.Partial() {
			return refused("chat takes no location")
		}
		return nil
	}
	file := features.File[attachmentMsgType[attachment.Kind]]
	switch {
	case file == nil:
		return refused("chat takes no " + attachment.Kind)
	case !file.GetMimeSupport(attachment.Mime).Partial():
		return refused("chat takes no file of this type")
	case file.MaxSize > 0 && attachment.Size > file.MaxSize:
		return refused("file exceeds the chat's size")
	case command.Text != "" && (!file.Caption.Partial() || (file.MaxCaptionLength > 0 && utf8.RuneCountInString(command.Text) > file.MaxCaptionLength)):
		return refused("chat takes no such caption")
	}
	return nil
}

// outgoingContent builds the Matrix content the source's conversion turns into
// the message, and holds a file's bytes for it until release runs.
func (runtime *Runtime) outgoingContent(command localmatrix.SendCommand, file *outgoingFile) (*event.MessageEventContent, func(), error) {
	attachment := command.Attachment
	switch {
	case attachment == nil:
		return &event.MessageEventContent{MsgType: event.MsgText, Body: command.Text, BeeperLinkPreviews: []*event.BeeperLinkPreview{}}, func() {}, nil
	case attachment.Kind == "location":
		return &event.MessageEventContent{
			MsgType: event.MsgLocation, Body: command.Text,
			GeoURI: "geo:" + formatE6(attachment.LatitudeE6) + "," + formatE6(attachment.LongitudeE6),
		}, func() {}, nil
	case file == nil:
		return nil, nil, errors.New("file send has no file")
	}
	matrix, ok := runtime.bridge.Matrix.(*localmatrix.Connector)
	if !ok {
		return nil, nil, errors.New("send has no local connector")
	}
	data, err := readOutgoing(file.path, nativeSendAttachmentMaxBytes)
	if err != nil {
		return nil, nil, err
	}
	uri, release, err := matrix.HoldOutgoing(data)
	if err != nil {
		return nil, nil, err
	}
	return fileContent(command, uri, data), release, nil
}

// fileContent describes a held file as a Matrix media message: a caption is
// the body beside the file name, and no caption leaves the name as the body.
func fileContent(command localmatrix.SendCommand, uri id.ContentURIString, data []byte) *event.MessageEventContent {
	attachment := command.Attachment
	content := &event.MessageEventContent{
		MsgType: attachmentMsgType[attachment.Kind], Body: attachment.Name, FileName: attachment.Name, URL: uri,
		Info: &event.FileInfo{MimeType: attachment.Mime, Size: len(data)},
	}
	if command.Text != "" {
		content.Body = command.Text
	}
	if attachment.Kind == "image" {
		// A picture the decoders do not know simply has no stated size.
		if config, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil {
			content.Info.Width, content.Info.Height = config.Width, config.Height
		}
	}
	return content
}

// readOutgoing reads a whole file of at most maxBytes into memory.
func readOutgoing(path string, maxBytes int64) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open send file: %w", err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, fmt.Errorf("measure send file: %w", err)
	}
	if info.Size() <= 0 || info.Size() > maxBytes {
		return nil, errors.New("send file is empty or exceeds the bound")
	}
	data := make([]byte, info.Size())
	if _, err := io.ReadFull(file, data); err != nil {
		return nil, fmt.Errorf("read send file: %w", err)
	}
	return data, nil
}

// formatE6 writes millionths of a degree as a decimal number of degrees.
func formatE6(value int64) string {
	sign := ""
	if value < 0 {
		sign, value = "-", -value
	}
	return fmt.Sprintf("%s%d.%06d", sign, value/1_000_000, value%1_000_000)
}
