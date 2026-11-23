package billing

import (
	"errors"
)

// ErrPending is no refusal: Play has not completed the purchase's payment, so it entitles nothing yet.
var ErrPending = errors.New("the store has not completed the purchase's payment")

// Why a purchase does not pay for a Space, besides a decoder's refusal and authz's. Each text says what would change
// the answer.
var (
	errStoreOff   = errors.New("this server sells no Space through that store")
	errProduct    = errors.New("the purchase is of no product this server sells")
	errNotYours   = errors.New("the purchase was made for another person: buy it signed in as yourself")
	errUnknown    = errors.New("the store knows no such purchase")
	errOtherSpace = errors.New("the purchase pays for another Space already: buy another for this one")
	errSpacePaid  = errors.New("another live purchase pays for this Space: it needs no other while that one lasts")
)
