package identity

import (
	"context"
	"crypto/subtle"
	"sync"
	"time"

	"telephone.computer/server/push"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/random"
	"telephone.computer/shared/sensitive"
)

// How challenges are paced and kept: a challenge is a doorbell under its own collapse key. It is paced by token and
// by the asking device, and its echo is taken for challengeFor after it was sent. A challenge is made as a session
// token is (generateToken), 43 characters, which fits SetPushRegistrationRequest.challenge's 64.
const challengeFor = time.Minute

// sentTo is a gateway token a challenge was sent to.
type sentTo struct {
	gateway apiv1.PushGateway
	token   string
}

// challenge is one sent: what it holds, and when it was sent.
type challenge struct {
	value string
	at    time.Time
}

// challenges are the challenge doorbells sent to tokens whose devices have not proven they hold them (RFC §7.7). They
// live in memory only, as SetPushRegistration's contract says: a restart forgets them, and a device whose echo is
// refused calls again without one. Each lives challengeFor at most, so they hold at most the tokens challenged in the
// last minute.
type challenges struct {
	gateways push.Gateways

	mu       sync.Mutex
	sent     map[sentTo]challenge
	byDevice map[string]time.Time
}

func newChallenges(gateways push.Gateways) *challenges {
	return &challenges{gateways: gateways, sent: map[sentTo]challenge{}, byDevice: map[string]time.Time{}}
}

// send sends token a challenge unless it received one within push.Pace or device asked for one that was sent within
// push.Pace. The challenge is kept before the send to pace concurrent calls, and dropped if the send fails so the
// device can ask again at once. Spending an echo leaves the asking device's pace in effect.
func (c *challenges) send(ctx context.Context, device string, gateway apiv1.PushGateway, token string) error {
	value, err := random.MakeToken()
	if err != nil {
		return err
	}
	c.mu.Lock()
	key, now := sentTo{gateway, token}, time.Now()
	ours := challenge{value: value, at: now}
	c.forgetExpired(now)
	_, paced := c.byDevice[device]
	if last, ok := c.sent[key]; paced || (ok && now.Sub(last.at) < push.Pace) {
		c.mu.Unlock()
		return nil
	}
	c.sent[key] = ours
	c.byDevice[device] = now
	c.mu.Unlock()
	err = c.gateways.Send(ctx, gateway, token, push.CollapseChallenge, &apiv1.Doorbell{Challenge: ours.value})
	if err != nil {
		c.mu.Lock()
		if c.sent[key] == ours {
			delete(c.sent, key)
		}
		if c.byDevice[device].Equal(now) {
			delete(c.byDevice, device)
		}
		c.mu.Unlock()
	}
	return err
}

// takeEcho reports whether echoed is the challenge sent to token within challengeFor, and spends it, so an echo proves
// the token once. Any device may echo it, whichever asked for it: only the token's install receives it, so an echo
// proves the caller holds the token.
func (c *challenges) takeEcho(gateway apiv1.PushGateway, token string, echoed sensitive.Secret) bool {
	key := sentTo{gateway, token}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.forgetExpired(time.Now())
	sent, ok := c.sent[key]
	if !ok || !echoes(echoed, sent.value) {
		return false
	}
	delete(c.sent, key)
	return true
}

// echoes reports whether echoed is the challenge sent, in constant time: an echo's one consumer (scope.Encoders).
func echoes(echoed sensitive.Secret, sent string) bool {
	return subtle.ConstantTimeCompare([]byte(sensitive.RevealSecret(echoed)), []byte(sent)) == 1
}

// forgetExpired drops expired echoes and device pacing entries. c.mu is held.
func (c *challenges) forgetExpired(now time.Time) {
	for key, sent := range c.sent {
		if now.Sub(sent.at) >= challengeFor {
			delete(c.sent, key)
		}
	}
	for device, at := range c.byDevice {
		if now.Sub(at) >= push.Pace {
			delete(c.byDevice, device)
		}
	}
}
