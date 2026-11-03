package ingest

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"time"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// Normalizing (RFC §7.5 steps 1 and 2), ported from v1's pipeline/media.ts and extract-input.ts: each message's parts
// fold into one text, an image's printed text and a voice note's words joining it after their part.

// folded is one message as the steps after normalizing read it.
type folded struct {
	id, revision, sender, replyTo string
	sentAt                        time.Time
	// text is the parts' text and their media's, a line apart; blank for a message of media that gave none.
	text sensitive.Text
	// context marks a message of the context bundle, which is read and never processed.
	context bool
}

// mediaConcurrency is how many media calls one window makes at once: a voice-heavy window finishes in a few round
// trips without one window holding many of the provider's connections.
const mediaConcurrency = 4

// The labels media text carries inside its message.
const (
	audioLabel = "audio transcript"
	imageLabel = "text in image"
)

// normalize folds w's messages, then its context bundle's, and counts the media parts that gave no text. A provider
// that is down, slow or out of budget fails the window; media no call can read (refused, unusable, of a type no model
// takes) is skipped.
func normalize(ctx context.Context, models *llm.Gateway, w Window) ([]folded, int, error) {
	texts, skipped, err := mediaTexts(ctx, models, w)
	if err != nil {
		return nil, 0, err
	}
	out := make([]folded, 0, len(w.Context)+len(w.Messages))
	for _, m := range w.Context {
		parts := make([]sensitive.Text, len(m.Parts))
		for i, part := range m.Parts {
			parts[i] = part.Text
		}
		out = append(out, folded{id: m.ID, revision: m.Revision, sender: m.Sender, replyTo: m.ReplyTo, sentAt: m.SentAt,
			text: fold(parts), context: true})
	}
	for i, m := range w.Messages {
		var parts []sensitive.Text
		for j, part := range m.Parts {
			parts = append(parts, part.Text)
			if text, ok := texts[[2]int{i, j}]; ok {
				parts = append(parts, text)
			}
		}
		out = append(out, folded{id: m.ID, revision: m.Revision, sender: m.Sender, replyTo: m.ReplyTo, sentAt: m.SentAt,
			text: fold(parts)})
	}
	return out, skipped, nil
}

// mediaTexts reads every media part of w's messages, at most mediaConcurrency at once, and returns each one's quoted
// text by message and part.
func mediaTexts(ctx context.Context, models *llm.Gateway, w Window) (map[[2]int]sensitive.Text, int, error) {
	window, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		mu      sync.Mutex
		texts   = map[[2]int]sensitive.Text{}
		skipped int
		failed  []error
		calls   sync.WaitGroup
		slots   = make(chan struct{}, mediaConcurrency)
	)
	var parts [][2]int
	for i, m := range w.Messages {
		for j, part := range m.Parts {
			if part.Media.Bytes.Len() > 0 {
				parts = append(parts, [2]int{i, j})
			}
		}
	}
	for _, at := range parts {
		slots <- struct{}{}
		if window.Err() != nil { // a call failed the window, or its caller left: start no other
			break
		}
		calls.Go(func() {
			defer func() { <-slots }()
			key := "media." + strconv.Itoa(at[0]) + "." + strconv.Itoa(at[1])
			text, err := mediaText(window, models, call(w, key), w.Messages[at[0]].Parts[at[1]].Media)
			mu.Lock()
			defer mu.Unlock()
			switch {
			case transient(err):
				failed = append(failed, err)
				cancel()
			case err != nil:
				skipped++
			default:
				texts[at] = text
			}
		})
	}
	calls.Wait()
	switch {
	case len(failed) > 0:
		return nil, 0, firstFailure(failed)
	case ctx.Err() != nil:
		return nil, 0, &llm.Failure{Kind: llm.Timeout, Retryable: true, Code: "aborted"}
	}
	return texts, skipped, nil
}

// errUnread is media no model reads: a type none takes, an image that is not what it claims, a voice note too long.
var errUnread = errors.New("ingest: media no model reads")

// mediaText is one attachment's text, quoted and labelled: an image's printed text, or a voice note's words.
func mediaText(ctx context.Context, models *llm.Gateway, c llm.Call, media Media) (sensitive.Text, error) {
	switch {
	case llm.ImageType(media.Bytes) == media.Type && media.Bytes.Len() <= llm.ImageBytesMax:
		text, err := models.Describe(ctx, c, llm.Image{Type: media.Type, Bytes: media.Bytes})
		if err != nil {
			return sensitive.Text{}, err
		}
		return quoted(imageLabel, text)
	case llm.AudioType(media.Type) && media.Bytes.Len() <= llm.AudioBytesMax && media.Seconds >= 0 &&
		media.Seconds <= llm.AudioSecondsMax:
		text, err := models.Transcribe(ctx, c, llm.Audio{Type: media.Type, Bytes: media.Bytes, Seconds: media.Seconds})
		if err != nil {
			return sensitive.Text{}, err
		}
		return quoted(audioLabel, text)
	}
	return sensitive.Text{}, errUnread
}

// transient says err may pass if the window is sent again: a timeout, a rate or spend limit, or a provider failure
// that may pass.
func transient(err error) bool {
	var f *llm.Failure
	if !errors.As(err, &f) {
		return false
	}
	switch f.Kind {
	case llm.Timeout, llm.RateLimited, llm.SpendLimited:
		return true
	case llm.ProviderError:
		return f.Retryable
	case llm.OK, llm.Refused, llm.InvalidOutput:
	}
	return false
}

// firstFailure is the failure a window reports among several: a spend limit decides how the window is held, whatever
// else failed beside it (C143); otherwise the first.
func firstFailure(failed []error) error {
	for _, err := range failed {
		if llm.KindOf(err) == llm.SpendLimited {
			return err
		}
	}
	return failed[0]
}
