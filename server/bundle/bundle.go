// Package bundle turns the messages a call carries into what server/ingest reads: a window with its context bundle
// (ChatService's UploadWindow), and a reply target with the messages it is read with (SuggestionService's Generate and
// Ask, D5). It is the boundary's one copy of the generated messages, since the content path holds no generated code.
package bundle

import (
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/ingest"
	"telephone.computer/shared/sensitive"
)

// ConvertMessages returns in as ingest reads it, each message with its parts' text and media, in order.
func ConvertMessages(in []apiv1server.WindowMessage) []ingest.Message {
	out := make([]ingest.Message, len(in))
	for i, m := range in {
		out[i] = ConvertMessage(m)
	}
	return out
}

// ConvertMessage returns m as ingest reads it, with its parts' text and media, in order.
func ConvertMessage(m apiv1server.WindowMessage) ingest.Message {
	out := ingest.Message{ID: m.Id, Revision: m.Revision, SentAt: m.SentAt, Sender: m.Sender, ReplyTo: m.ReplyTo}
	for _, part := range m.Parts {
		out.Parts = append(out.Parts, ingest.Part{Text: part.Text, Media: ingest.Media{
			Type: part.Media.Type, Bytes: part.Media.Data, Seconds: part.Media.Seconds,
		}})
	}
	return out
}

// MapNames returns each participant's display name by sender id, as the device names them.
func MapNames(participants []apiv1server.Participant) map[string]sensitive.Text {
	names := make(map[string]sensitive.Text, len(participants))
	for _, p := range participants {
		names[p.Id] = p.Name
	}
	return names
}
