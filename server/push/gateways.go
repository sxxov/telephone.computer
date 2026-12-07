package push

import (
	"context"
	"errors"

	"telephone.computer/server/push/apns"
	"telephone.computer/server/push/fcm"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Gateways are the senders the server rings devices through: FCM's, unless FCM_SERVICE_ACCOUNT is unset, and APNs',
// unless APNS_KEY is.
type Gateways struct {
	FCM  *fcm.Sender
	APNs *apns.Sender
}

// Send rings token at gateway with bell, under collapse: a doorbell FCM still holds for an offline device is replaced
// by a later one under the same key, while APNs, which keeps one notification per app for an offline device whatever
// its key, is given none. It returns ErrGone for a token no install takes, ErrForeign for a token from a different
// sender, and ErrNoGateway for a gateway the server rings nothing through.
func (g Gateways) Send(ctx context.Context, gateway apiv1.PushGateway, token, collapse string,
	bell *apiv1.Doorbell,
) error {
	switch {
	case gateway == apiv1.PushGateway_PUSH_GATEWAY_FCM && g.FCM != nil:
		return convertRefusal(g.FCM.Send(ctx, token, collapse, bell))
	case (gateway == apiv1.PushGateway_PUSH_GATEWAY_APNS || gateway == apiv1.PushGateway_PUSH_GATEWAY_APNS_SANDBOX) &&
		g.APNs != nil:
		return convertRefusal(g.APNs.Send(ctx, gateway, token, bell))
	}
	return ErrNoGateway
}

// convertRefusal returns a sender's err as push's own refusal when it is one, and as it is otherwise.
func convertRefusal(err error) error {
	switch {
	case errors.Is(err, fcm.ErrGone), errors.Is(err, apns.ErrGone):
		return ErrGone
	case errors.Is(err, fcm.ErrForeign), errors.Is(err, apns.ErrForeign):
		return ErrForeign
	}
	return err
}
