package sync

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/window"
)

// answer is the server answering an upload of req with res, as the generated types encode both.
func answer(req *apiv1.UploadWindowRequest, res *apiv1.UploadWindowResponse) (httpstub.Exchange, error) {
	body, err := proto.Marshal(req)
	if err != nil {
		return httpstub.Exchange{}, err
	}
	answer, err := proto.Marshal(res)
	return httpstub.Exchange{
		Request: httpstub.Request{Method: http.MethodPost, URL: server + apiv1connect.ChatServiceUploadWindowProcedure,
			Body: body},
		Response: httpstub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"}},
			Body: answer},
	}, err
}

// server is the server's base URL in every test, which the strict stub matches.
const server = "https://api.telephone.test"

// chatKey is the chat the tests' windows come from.
const chatKey = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

var (
	// errLocked is a keychain the app cannot read, as before the device's first unlock.
	errLocked = errors.New("the keychain is locked")
	// errDeadline is how a call that ran out of time ends.
	errDeadline = context.DeadlineExceeded
)

// host answers the platform host's calls as the app does, through the generated client: the session token, or none,
// or a keychain it cannot read; and the device's time zone, UTC unless it names one.
type host struct {
	token  string // "" for none
	locked bool
	zone   string
}

func (h host) client() corev1.PlatformHostService {
	return corev1.NewPlatformHostServiceClient(func(procedure string, _ []byte) ([]byte, error) {
		switch procedure {
		case corev1.PlatformHostServiceReadSecretProcedure:
			switch {
			case h.locked:
				return nil, errLocked
			case h.token == "":
				return proto.Marshal(&corev1.ReadSecretResponse{
					Outcome: &corev1.ReadSecretResponse_Missing_{Missing: &corev1.ReadSecretResponse_Missing{}},
				})
			}
			return proto.Marshal(&corev1.ReadSecretResponse{
				Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: h.token}},
			})
		case corev1.PlatformHostServiceTimeZoneProcedure:
			zone := h.zone
			if zone == "" {
				zone = "UTC"
			}
			return proto.Marshal(&corev1.TimeZoneResponse{Name: zone})
		}
		return nil, fmt.Errorf("the tests' host does not answer %s", procedure)
	})
}

// upload is a live window of one message each by id, sent a minute apart from 2000-01-01, the bubble's start.
func upload(ids ...string) *apiv1.UploadWindowRequest {
	req := &apiv1.UploadWindowRequest{ChatKey: chatKey, Kind: apiv1.WindowKind_WINDOW_KIND_LIVE}
	var sources []window.Source
	for i, id := range ids {
		req.Messages = append(req.Messages, &apiv1.WindowMessage{
			Id: id, Sender: "60123456789@s.whatsapp.net",
			SentAt: timestamppb.New(time.Date(2000, 1, 1, 0, i, 0, 0, time.UTC)),
			Parts:  []*apiv1.WindowPart{{Text: "message " + id}},
		})
		sources = append(sources, window.Source{MessageID: id})
	}
	req.WindowKey = window.Key(chatKey, req.Kind, sources)
	return req
}
