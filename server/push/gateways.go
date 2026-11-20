// Package push tells devices about changes (RFC §7.7, §7.8) through the push gateways the server rings them by.
package push

import (
	"context"
	"errors"

	"telephone.computer/server/push/fcm"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Gateways are the senders the server rings devices through: FCM's, unless FCM_SERVICE_ACCOUNT is unset. APNs has no
// sender yet.
type Gateways struct {
	FCM *fcm.Sender
}

// ErrNoGateway refuses a token of a gateway the server rings no device through.
var ErrNoGateway = errors.New("the server rings no device through this push gateway")

// ErrGone says the gateway takes no install with the token: the app was uninstalled, or the token never was one.
var ErrGone = fcm.ErrGone

// ErrForeign says the token belongs to a different sender's project.
var ErrForeign = fcm.ErrForeign

// Send rings token at gateway with bell, under collapse: a doorbell the gateway still holds for an offline device is
// replaced by a later one under the same key. It returns ErrGone for a token no install takes, ErrForeign for a
// token from a different project, and ErrNoGateway for a gateway the server rings nothing through.
func (g Gateways) Send(ctx context.Context, gateway apiv1.PushGateway, token, collapse string,
	bell *apiv1.Doorbell,
) error {
	if gateway == apiv1.PushGateway_PUSH_GATEWAY_FCM && g.FCM != nil {
		return g.FCM.Send(ctx, token, collapse, bell)
	}
	return ErrNoGateway
}
