package identity

import (
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/random"
	"telephone.computer/shared/sensitive"
)

// A Space's invite link (SP-5) carries a credential, as a session does: a token whoever holds it may ask to join with.
// Like every credential the server issues, it is minted and checked here, and control.db keeps only its digest.

// CreateInviteLink mints an invite link that works until expires: CreateLink's answer, which holds the token and so is
// the only place the token goes, and the digest control.db keeps of it.
func CreateInviteLink(expires time.Time) (*apiv1.CreateLinkResponse, string, error) {
	token, err := random.MakeToken()
	if err != nil {
		return nil, "", err
	}
	res := &apiv1.CreateLinkResponse{Token: token, ExpiresAt: timestamppb.New(expires)}
	return res, digest.Sum(digest.InviteLink, token), nil
}

// HashLinkToken returns the digest control.db keeps of an invite link's token, which a request to join finds the link
// by.
func HashLinkToken(token sensitive.Secret) string {
	return digest.Sum(digest.InviteLink, sensitive.RevealSecret(token))
}
