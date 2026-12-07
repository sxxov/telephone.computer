// Package apns is the server's one client of the Apple Push Notification service (RFC §7.7): it rings an iOS device's
// token with a doorbell over HTTP/2, with a provider token the APNs key signs (ES256). It is a boundary (RFC §8.3),
// since a send's answer enters here: a 410, or a 400 whose reason is BadDeviceToken, says no install takes the token
// (ErrGone); a 400 whose reason is DeviceTokenNotForTopic says the token is another app's (ErrForeign). Work backs off
// and retries refusals other than ErrGone. A refusal names its status and a reason Apple documents, and quotes nothing
// else of an answer.
package apns

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/shared/chime"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// APNs' hosts: production's, which TestFlight's and the App Store's builds' tokens belong to, and the sandbox, which a
// development build's do. A send goes to <host><DevicePath><token>.
const (
	Production  = "https://api.push.apple.com"
	Development = "https://api.sandbox.push.apple.com"
	DevicePath  = "/3/device/"
)

// AlertKey is the loc-key of the line an alert doorbell shows when the app's Notification Service Extension writes
// none, as when it runs out of time: the app's strings give its text, the generic line.
const AlertKey = "DOORBELL_NEW_MESSAGE"

// How the sender talks to APNs: a send waits requestTimeout at most, and reads answerBytesMax of an answer at most.
const (
	requestTimeout = 10 * time.Second
	answerBytesMax = 64 << 10
)

// tokenLife is how long a provider token is used before a new one is signed. APNs refuses a token issued over an hour
// ago, and one renewed more often than every 20 minutes on a connection (Apple's "Establishing a token-based connection
// to APNs"), so it is renewed halfway between, with room for either clock's skew.
const tokenLife = 40 * time.Minute

// alertLife is how long APNs keeps an alert doorbell for an offline device: four weeks, as FCM keeps a message by
// default, so an iOS device offline as long as an Android one hears of its linked accounts too; APNs keeps one for 30
// days at most.
const alertLife = 28 * 24 * time.Hour

// ErrGone says no install takes the token: the app was uninstalled, or the token was never one APNs issued in this
// environment. The registration holding it is dropped.
var ErrGone = errors.New("no install takes this APNs token")

// ErrForeign says the APNs token belongs to another app than the topic the server sends to.
var ErrForeign = errors.New("this APNs token belongs to another app")

// errKey is the refusal of a key that does not parse, whatever the parser said, so none of x509's text reaches a log.
var errKey = errors.New("the APNs key is not a P-256 key")

// reasons are the reasons Apple documents for a refusal ("Handling notification responses from APNs"): a refusal names
// one of these, and no other text of an answer.
var reasons = []string{
	"BadCollapseId", "BadDeviceToken", "BadExpirationDate", "BadMessageId", "BadPriority", "BadTopic",
	"DeviceTokenNotForTopic", "DuplicateHeaders", "IdleTimeout", "InvalidPushType", "MissingDeviceToken", "MissingTopic",
	"PayloadEmpty", "TopicDisallowed", "BadCertificate", "BadCertificateEnvironment", "ExpiredProviderToken", "Forbidden",
	"InvalidProviderToken", "MissingProviderToken", "UnrelatedKeyIdInToken", "BadEnvironmentKeyIdInToken", "BadPath",
	"MethodNotAllowed", "ExpiredToken", "Unregistered", "PayloadTooLarge", "TooManyProviderTokenUpdates",
	"TooManyRequests", "InternalServerError", "ServiceUnavailable", "Shutdown",
}

// Sender rings APNs tokens for one app, with provider tokens one APNs key signs.
type Sender struct {
	host, topic, keyID, teamID string
	key                        sensitive.Secret
	client                     *http.Client

	tokenMu sync.Mutex
	// token is the provider token in use, signed at signedAt; empty before the first send and after APNs calls it
	// expired.
	token    sensitive.Secret
	signedAt time.Time
}

// New returns a Sender for the app and key apns configures, which reaches APNs through client. APNs takes only HTTP/2,
// so client's transport must speak it.
func New(apns config.APNs, client *http.Client) *Sender {
	host := Production
	if apns.Development {
		host = Development
	}
	return &Sender{
		host: host, topic: apns.Topic, keyID: apns.KeyID, teamID: apns.TeamID, key: apns.Key, client: client,
	}
}

// Send rings token with bell. A linked account's doorbell goes as an alert, at once and kept for an offline device,
// since without the filtering entitlement iOS shows what a push wakes the Notification Service Extension for; it
// carries a generic line, which the extension replaces with what it posts. A server change and a challenge show
// nothing, so they go in the background, when the device's power allows, and are not kept: APNs keeps one notification
// per app for an offline device, which must stay the alert, and both are hints the app asks for again in the
// foreground. No doorbell carries an apns-collapse-id: notifications that share one show as one, which would leave one
// notification per linked account. It returns ErrGone when no install takes the token, or ErrForeign when the token
// belongs to another app.
func (s *Sender) Send(ctx context.Context, token string, bell *apiv1.Doorbell) error {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	encoded, err := chime.Encode(bell)
	if err != nil {
		return err
	}
	alert := bell.Login != ""
	body, err := encodePayload(sensitive.NewIdentifier(encoded), alert)
	if err != nil {
		return err
	}
	now := time.Now()
	bearer, signedAt, err := s.fetchToken(now)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.host+DevicePath+url.PathEscape(token),
		bytes.NewReader(body))
	if err != nil {
		return err
	}
	authorize(req, bearer)
	req.Header.Set("apns-topic", s.topic)
	if alert {
		req.Header.Set("apns-push-type", "alert")
		req.Header.Set("apns-priority", "10")
		req.Header.Set("apns-expiration", strconv.FormatInt(now.Add(alertLife).Unix(), 10))
	} else {
		req.Header.Set("apns-push-type", "background")
		req.Header.Set("apns-priority", "5")
		req.Header.Set("apns-expiration", "0")
	}
	status, answer, err := s.exchange(req)
	if err != nil {
		// The URL holds the device's token, and net/http's errors quote it.
		return sensitive.WrapErr(err)
	}
	reason := readReason(answer)
	switch {
	case status == http.StatusOK:
		return nil
	case status == http.StatusGone, status == http.StatusBadRequest && reason == "BadDeviceToken":
		return ErrGone
	case status == http.StatusBadRequest && reason == "DeviceTokenNotForTopic":
		return ErrForeign
	case status == http.StatusForbidden && reason == "ExpiredProviderToken":
		s.forgetToken(signedAt)
	}
	if reason == "" {
		return fmt.Errorf("apns: a send answered %d", status)
	}
	return fmt.Errorf("apns: a send answered %d, %s", status, reason)
}

// encodePayload writes the doorbell into APNs' payload, beside aps alone: an alert's generic line and mutable-content,
// which wakes the Notification Service Extension, or a background doorbell's content-available. It is the doorbell's
// one consumer (scope.Encoders).
func encodePayload(doorbell sensitive.Identifier, alert bool) ([]byte, error) {
	aps := map[string]any{"content-available": 1}
	if alert {
		aps = map[string]any{"alert": map[string]string{"loc-key": AlertKey}, "mutable-content": 1}
	}
	return json.Marshal(map[string]any{"aps": aps, chime.Key: sensitive.RevealIdentifier(doorbell)})
}

// fetchToken returns the provider token to send with at now, and when it was signed: the one in use while it is younger
// than tokenLife, else a new one.
func (s *Sender) fetchToken(now time.Time) (sensitive.Secret, time.Time, error) {
	s.tokenMu.Lock()
	defer s.tokenMu.Unlock()
	if s.token.CountBytes() > 0 && now.Sub(s.signedAt) < tokenLife {
		return s.token, s.signedAt, nil
	}
	token, err := s.signToken(now)
	if err != nil {
		return sensitive.Secret{}, time.Time{}, err
	}
	s.token, s.signedAt = token, now
	return token, now, nil
}

// forgetToken drops the provider token signed at signedAt, which APNs called expired, so the next send signs a new
// one. A token signed since is kept: dropping it would renew within 20 minutes, which APNs refuses.
func (s *Sender) forgetToken(signedAt time.Time) {
	s.tokenMu.Lock()
	defer s.tokenMu.Unlock()
	if s.signedAt.Equal(signedAt) {
		s.token = sensitive.Secret{}
	}
}

// signToken returns a provider token issued at now: a JWT the APNs key signs (ES256), naming the key and its team.
func (s *Sender) signToken(now time.Time) (sensitive.Secret, error) {
	key, err := parseKey(s.key)
	if err != nil {
		return sensitive.Secret{}, err
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.ES256, Key: key},
		(&jose.SignerOptions{}).WithHeader("kid", s.keyID))
	if err != nil {
		return sensitive.Secret{}, err
	}
	token, err := jwt.Signed(signer).Claims(map[string]any{"iss": s.teamID, "iat": now.Unix()}).Serialize()
	if err != nil {
		return sensitive.Secret{}, err
	}
	return sensitive.NewSecret(token), nil
}

// parseKey is the key secret holds, which server/config.Load checked at boot is a P-256 key, so it parses. The key is
// parsed for each signing, so no parsed key, which prints its private numbers, outlives the call. It is the APNs key's
// one consumer (scope.Encoders).
func parseKey(secret sensitive.Secret) (*ecdsa.PrivateKey, error) {
	parsed, err := config.ParseStoreKey(sensitive.RevealSecret(secret))
	key, ok := parsed.(*ecdsa.PrivateKey)
	if err != nil || !ok {
		return nil, errKey
	}
	return key, nil
}

// authorize gives req bearer, the provider token, as its authorization header. It is the token's one consumer
// (scope.Encoders).
func authorize(req *http.Request, bearer sensitive.Secret) {
	req.Header.Set("Authorization", "bearer "+sensitive.RevealSecret(bearer))
}

// readReason returns the reason a refusal's JSON answer gives, when it is one Apple documents, or "".
func readReason(answer []byte) string {
	var refused struct {
		Reason string `json:"reason"`
	}
	if json.Unmarshal(answer, &refused) != nil || !slices.Contains(reasons, refused.Reason) {
		return ""
	}
	return refused.Reason
}

// exchange sends req and reads its answer's status and, at most answerBytesMax of it, its body.
func (s *Sender) exchange(req *http.Request) (int, []byte, error) {
	res, err := s.client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	answer, err := io.ReadAll(io.LimitReader(res.Body, answerBytesMax))
	if err := errors.Join(err, res.Body.Close()); err != nil {
		return 0, nil, err
	}
	return res.StatusCode, answer, nil
}
