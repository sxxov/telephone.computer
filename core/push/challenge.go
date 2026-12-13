package push

import (
	"context"

	coresync "telephone.computer/core/sync"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// echoChallenge asks our server to ring token, with no linked account, echoing challenge when one is set, and reports
// whether our server holds the token proven. It is the challenge's one consumer (scope.Encoders), the one place push
// reveals a secret.
func echoChallenge(ctx context.Context, client *coresync.Client, token *gatewayToken, challenge sensitive.Secret) (
	bool, error,
) {
	proven, _, err := client.SetPushRegistration(ctx, &apiv1.SetPushRegistrationRequest{Gateway: token.gateway,
		Token: token.token, Challenge: sensitive.RevealSecret(challenge)})
	return proven, err
}
