package chat

import (
	"context"
	"errors"
	"image"
	"io"
	"os"
	"time"

	// The image formats whose size a photo's header declares: a camera's, a screenshot's and the web's.
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"

	_ "go.mau.fi/webp"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
	"telephone.computer/shared/sensitive"
)

// errNoKind is an attachment that names no kind to send it as.
var errNoKind = errors.New("send attachment: the attachment names no kind")

// SendAttachment sends the file at req's path, as its kind, with its caption, as Send sends text: the outbox stages a
// copy of it (bridge's WriteStaged), which it sends and then deletes, writes the pending row and answers its key, and
// the app's file goes once bridgev2 has taken the send; one it did not take stays, as the row stays pending. A chat
// the account may not post in, a file larger than the outbox stages, or one of a kind the chat's room features do not
// state it takes, is refused, and the file stays where the app wrote it. A photo goes with the size its header declares, as a Matrix client sends one; a header the
// core cannot read sends it with none, and the network sizes it.
func (s *Service) SendAttachment(ctx context.Context, req *corev1.SendAttachmentRequest) (
	*corev1.SendAttachmentResponse, error,
) {
	file, err := describeAttachment(req)
	if err != nil {
		return nil, err
	}
	target, err := s.findSendTarget(ctx, req.GetChatKey(), req.GetReplyToKey())
	if err != nil {
		return nil, err
	}
	if !target.mayPost {
		return &corev1.SendAttachmentResponse{Outcome: &corev1.SendAttachmentResponse_Refused_{
			Refused: &corev1.SendAttachmentResponse_Refused{Reason: corev1.SendRefusal_SEND_REFUSAL_CHAT_READ_ONLY}}}, nil
	}
	if !store.HasFeaturesForKind(target.features, req.GetKind()) {
		return &corev1.SendAttachmentResponse{Outcome: &corev1.SendAttachmentResponse_Refused_{
			Refused: &corev1.SendAttachmentResponse_Refused{Reason: corev1.SendRefusal_SEND_REFUSAL_KIND_NOT_ALLOWED}}}, nil
	}
	fits, err := stageAttachment(target.matrix, req.GetPath(), &file)
	if err != nil {
		return nil, err
	} else if !fits {
		return &corev1.SendAttachmentResponse{Outcome: &corev1.SendAttachmentResponse_Refused_{
			Refused: &corev1.SendAttachmentResponse_Refused{Reason: corev1.SendRefusal_SEND_REFUSAL_TOO_LARGE}}}, nil
	}
	// A staged file no row names goes at the bridge's next start (bridge's sweepStaged).
	rowid, taken, err := s.sendViaOutbox(ctx, target, bridge.OutboxText{Body: req.GetCaption(), File: &file,
		ReplyTo: target.replyTo, At: time.Now()})
	if err != nil {
		return nil, err
	}
	// A send bridgev2 did not take has had its staged copy let go (bridge's releaseIgnoredSend), so the app's file is
	// the one copy left to send it again.
	if taken {
		if err := os.Remove(req.GetPath()); err != nil {
			// The error quotes the path, which can hold the file's name, so the log says only what failed.
			s.log.ErrorContext(ctx, "a sent attachment's file was not removed")
		}
	}
	return &corev1.SendAttachmentResponse{Outcome: &corev1.SendAttachmentResponse_Queued_{
		Queued: &corev1.SendAttachmentResponse_Queued{Key: store.FormatTimelineKey(rowid)}}}, nil
}

// describeAttachment returns the file req sends, as the outbox sends one, but for where it is staged and its size.
func describeAttachment(req *corev1.SendAttachmentRequest) (bridge.OutboxFile, error) {
	file := bridge.OutboxFile{Name: req.GetFileName(), Mime: req.GetMimeType()}
	switch req.GetKind() {
	case corev1.AttachmentKind_ATTACHMENT_KIND_FILE:
		file.Kind = event.MsgFile
	case corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE:
		file.Kind = event.MsgImage
	case corev1.AttachmentKind_ATTACHMENT_KIND_VIDEO:
		file.Kind = event.MsgVideo
	case corev1.AttachmentKind_ATTACHMENT_KIND_AUDIO:
		file.Kind = event.MsgAudio
	case corev1.AttachmentKind_ATTACHMENT_KIND_VOICE:
		file.Kind, file.Voice = event.MsgAudio, true
	case corev1.AttachmentKind_ATTACHMENT_KIND_UNSPECIFIED:
	}
	if file.Kind == "" {
		return bridge.OutboxFile{}, errNoKind
	}
	return file, nil
}

// stageAttachment stages a copy of the file at path in the outbox's media directory as file's Staged, with a photo's
// size as its header declares it, and reports whether it fits what the outbox stages; one that does not is not staged.
// An error can quote the path, so it is a sensitive.Err.
func stageAttachment(matrix *bridge.Connector, path string, file *bridge.OutboxFile) (fits bool, err error) {
	src, err := os.Open(path)
	if err != nil {
		return false, sensitive.WrapErr(err)
	}
	defer func() {
		if closed := src.Close(); err == nil && closed != nil {
			err = sensitive.WrapErr(closed)
		}
	}()
	if file.Kind == event.MsgImage {
		file.Width, file.Height = readImageSize(src)
		if _, err := src.Seek(0, io.SeekStart); err != nil {
			return false, sensitive.WrapErr(err)
		}
	}
	file.Staged, fits, err = matrix.WriteStaged(src)
	return fits, err
}

// readImageSize returns the pixel size an image's header declares, decoding no pixel, so a photo of any declared size
// takes a header's memory; zeros for a header of no format it reads.
func readImageSize(src io.Reader) (width, height int) {
	config, _, err := image.DecodeConfig(src)
	if err != nil {
		return 0, 0
	}
	return config.Width, config.Height
}
