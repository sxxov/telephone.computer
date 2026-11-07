package billing

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// ErrPending is no refusal: Play has not completed the purchase's payment, so it entitles nothing yet.
var ErrPending = errors.New("the store has not completed the purchase's payment")

// play reads what Google Play says for one app.
type play struct {
	// packageName is the app's: a notification for another app changes nothing here.
	packageName string
}

// pushEnvelope is the body of a Pub/Sub push: the message, whose data is a developer notification's JSON in base64.
type pushEnvelope struct {
	Message struct {
		Data      string `json:"data"`
		MessageID string `json:"messageId"`
	} `json:"message"`
}

// playNotification is what billing reads of a Real-time Developer Notification.
type playNotification struct {
	PackageName              string `json:"packageName"`
	SubscriptionNotification *struct {
		NotificationType int    `json:"notificationType"`
		PurchaseToken    string `json:"purchaseToken"`
	} `json:"subscriptionNotification"`
	VoidedPurchaseNotification *struct {
		PurchaseToken string `json:"purchaseToken"`
		ProductType   int    `json:"productType"`
	} `json:"voidedPurchaseNotification"`
}

const (
	// playRevoked is SUBSCRIPTION_REVOKED, the one notification type whose meaning the purchase's state does not
	// give: the purchase was revoked before its period ended.
	playRevoked = 12
	// playSubscriptionProduct is a voided purchase's productType for a subscription; 2 is a one-time product's.
	playSubscriptionProduct = 1
)

// change is what a developer notification says: its Pub/Sub message id, which a redelivery repeats, and the purchase
// token whose subscription changed, with the state Play's notification imposes on it, a refund or a revocation, or
// none (ok false) for one that changes no subscription of this app's: a test, a one-time product's, or another app's.
type change struct {
	id       string
	token    string
	override apiv1.SubscriptionStatus
	ok       bool
}

// notification decodes a Pub/Sub push body, once its OIDC token has passed, as a developer notification. Play says
// only that a token changed: the token is then read again from the Play Developer API.
func (p play) notification(body []byte) (change, error) {
	var env pushEnvelope
	if json.Unmarshal(body, &env) != nil || env.Message.MessageID == "" {
		return change{}, ErrMalformed
	}
	data, err := base64.StdEncoding.DecodeString(env.Message.Data)
	var n playNotification
	if err != nil || json.Unmarshal(data, &n) != nil || n.PackageName == "" {
		return change{}, ErrMalformed
	}
	c := change{id: env.Message.MessageID}
	switch sub, void := n.SubscriptionNotification, n.VoidedPurchaseNotification; {
	case n.PackageName != p.packageName:
	case sub != nil && sub.PurchaseToken != "":
		c.token, c.ok = sub.PurchaseToken, true
		if sub.NotificationType == playRevoked {
			c.override = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REVOKED
		}
	case void != nil && void.PurchaseToken != "" && void.ProductType == playSubscriptionProduct:
		c.token, c.ok = void.PurchaseToken, true
		c.override = apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_REFUNDED
	}
	return c, nil
}

// playPurchase is what billing reads of a SubscriptionPurchaseV2, purchases.subscriptionsv2.get's answer.
type playPurchase struct {
	SubscriptionState string `json:"subscriptionState"`
	LineItems         []struct {
		ProductID    string `json:"productId"`
		ExpiryTime   string `json:"expiryTime"`
		OfferDetails struct {
			BasePlanID string `json:"basePlanId"`
		} `json:"offerDetails"`
	} `json:"lineItems"`
	LinkedPurchaseToken        string `json:"linkedPurchaseToken"`
	ExternalAccountIdentifiers struct {
		ObfuscatedExternalAccountID string `json:"obfuscatedExternalAccountId"`
	} `json:"externalAccountIdentifiers"`
}

// purchase reads the subscription purchase token names from Play's answer, as of now, when Play gave it: in a state
// override imposes unless that is unspecified, else in the state Play reports. A purchase whose payment Play has not
// completed is ErrPending. Play's test purchases, by the licence testers the owner lists in the Play Console, are
// accepted as Apple's sandbox is.
func (p play) purchase(token string, body []byte, override apiv1.SubscriptionStatus, now time.Time) (fact, error) {
	var pp playPurchase
	if json.Unmarshal(body, &pp) != nil || len(pp.LineItems) == 0 {
		return fact{}, ErrMalformed
	}
	item := pp.LineItems[0]
	expires, err := time.Parse(time.RFC3339Nano, item.ExpiryTime)
	if err != nil || item.ProductID == "" || item.OfferDetails.BasePlanID == "" {
		return fact{}, ErrMalformed
	}
	state, until := playState(pp.SubscriptionState, expires, now)
	if state == apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNSPECIFIED {
		return fact{}, ErrPending
	}
	if override != apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNSPECIFIED {
		state, until = override, earlier(expires, now)
	}
	return settle(fact{
		store: apiv1.Store_STORE_GOOGLE_PLAY, ref: token,
		user:    strings.ToLower(pp.ExternalAccountIdentifiers.ObfuscatedExternalAccountID),
		product: item.ProductID + "/" + item.OfferDetails.BasePlanID, state: state, accessUntil: until,
		periodStart: monthBefore(expires), at: now, replaces: pp.LinkedPurchaseToken,
	}, now), nil
}

// playState is the state Play reports, and when access ends or ended; unspecified while the payment is pending, or
// for a pending purchase cancelled before it was paid, which never gave access.
func playState(state string, expires, now time.Time) (apiv1.SubscriptionStatus, time.Time) {
	switch state {
	// A cancelled subscription keeps its access until its paid period ends.
	case "SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_CANCELED":
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE, expires
	// In a grace period Play keeps access, and its expiry is the grace period's end.
	case "SUBSCRIPTION_STATE_IN_GRACE_PERIOD":
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_GRACE, expires
	// On hold, paused or expired: no access now, whatever expiry Play still names.
	case "SUBSCRIPTION_STATE_ON_HOLD", "SUBSCRIPTION_STATE_PAUSED", "SUBSCRIPTION_STATE_EXPIRED":
		return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_LAPSED, earlier(expires, now)
	}
	return apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNSPECIFIED, time.Time{}
}
