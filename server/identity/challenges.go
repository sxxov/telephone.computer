package identity

import (
	"context"
	"crypto/subtle"
	"sync"
	"time"

	"telephone.computer/server/push"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// How challenges are paced and kept: a token is sent one at most each challengeEvery, and its echo is taken for
// challengeFor after it was sent. A challenge is made as a session token is (newToken), 43 characters, which fits
// SetPushRegistrationRequest.challenge's 64.
const (
	challengeEvery = 10 * time.Second
	challengeFor   = time.Minute
)

// collapseChallenge is the collapse key of a challenge doorbell. No other doorbell's is: push's are "server" and
// "login:" with a login's reference.
const collapseChallenge = "challenge"

// sentTo is a gateway token a challenge was sent to.
type sentTo struct {
	gateway apiv1.PushGateway
	token   string
}

// challenge is one sent: the device that asked for it, what it holds, and when it was sent.
type challenge struct {
	device, value string
	at            time.Time
}

// challenges are the challenge doorbells sent to tokens whose devices have not proven they hold them (RFC §7.7). They
// live in memory only, as SetPushRegistration's contract says: a restart forgets them, and a device whose echo is
// refused calls again without one. Each lives challengeFor at most, so they hold at most the tokens challenged in the
// last minute.
type challenges struct {
	gateways push.Gateways

	mu   sync.Mutex
	sent map[sentTo]challenge
}

func newChallenges(gateways push.Gateways) *challenges {
	return &challenges{gateways: gateways, sent: map[sentTo]challenge{}}
}

// send sends token a challenge for device, unless one was sent to it within challengeEvery, which serves instead, for
// whichever device asked for it. It returns push.ErrNoGateway for a gateway the server rings nothing through, and
// push.ErrGone for a token the gateway refuses. The challenge is kept before it is sent, so two calls at once send one,
// and dropped when the send fails, so the device may ask again at once.
func (c *challenges) send(ctx context.Context, device string, gateway apiv1.PushGateway, token string) error {
	value, err := newToken()
	if err != nil {
		return err
	}
	key, now := sentTo{gateway, token}, time.Now()
	ours := challenge{device: device, value: value, at: now}
	c.mu.Lock()
	c.forget(now)
	if last, ok := c.sent[key]; ok && now.Sub(last.at) < challengeEvery {
		c.mu.Unlock()
		return nil
	}
	c.sent[key] = ours
	c.mu.Unlock()
	err = c.gateways.Send(ctx, gateway, token, collapseChallenge, &apiv1.Doorbell{Challenge: ours.value})
	if err != nil {
		c.mu.Lock()
		if c.sent[key] == ours {
			delete(c.sent, key)
		}
		c.mu.Unlock()
	}
	return err
}

// take reports whether echoed is the challenge sent to token for device within challengeFor, and spends it, so an echo
// proves the token once.
func (c *challenges) take(device string, gateway apiv1.PushGateway, token string, echoed sensitive.Secret) bool {
	key := sentTo{gateway, token}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.forget(time.Now())
	sent, ok := c.sent[key]
	if !ok || sent.device != device || !echoes(echoed, sent.value) {
		return false
	}
	delete(c.sent, key)
	return true
}

// echoes reports whether echoed is the challenge sent, in constant time: an echo's one consumer (scope.Encoders).
func echoes(echoed sensitive.Secret, sent string) bool {
	return subtle.ConstantTimeCompare([]byte(sensitive.RevealSecret(echoed)), []byte(sent)) == 1
}

// forget drops every challenge sent challengeFor ago or more. c.mu is held.
func (c *challenges) forget(now time.Time) {
	for key, sent := range c.sent {
		if now.Sub(sent.at) >= challengeFor {
			delete(c.sent, key)
		}
	}
}
