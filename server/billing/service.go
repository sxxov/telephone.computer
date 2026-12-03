package billing

import (
	"context"
	"crypto/x509"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	billingdb "telephone.computer/server/billing/gen"
	"telephone.computer/server/config"
	"telephone.computer/server/google"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/identity/session"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
)

// Service serves BillingService, the stores' webhooks, and the recheck of each subscription at the end of its paid
// period, over control.db.
type Service struct {
	control  *database.File
	products config.StoreProducts
	logger   *slog.Logger
	// apple and appStore read the App Store, nil while it is off; play, playAPI and pushes read Google
	// Play, nil while it is off.
	apple    *appleVerifier
	appStore *appStoreAPI
	play     *googlePlayParser
	playAPI  *playStoreAPI
	pushes   *oidc.PushChecker
}

// New returns the Service for the stores cfg turns on. It trusts roots as the App Store's (LoadAppleRoots, or a test's
// own), checks Play's pushes with tokens' copy of Google's keys (oidc.Checker's BuildPushChecker), calls the stores'
// APIs through client, and logs through logger.
func New(cfg config.StoreBilling, control *database.File, tokens *oidc.Checker, roots *x509.CertPool, client *http.Client,
	logger *slog.Logger,
) *Service {
	s := &Service{control: control, products: cfg.Products, logger: logger}
	if a := cfg.AppStore; a.BundleID != "" {
		s.apple = &appleVerifier{bundleID: a.BundleID, roots: roots}
		s.appStore = &appStoreAPI{client: client, bundleID: a.BundleID, keyID: a.KeyID, issuerID: a.IssuerID, key: a.Key}
	}
	if p := cfg.Play; p.PackageName != "" {
		s.play = &googlePlayParser{packageName: p.PackageName}
		s.playAPI = &playStoreAPI{client: client, packageName: p.PackageName, tokens: google.New(p.Account, playStoreScope, client)}
		s.pushes = tokens.BuildPushChecker(p)
	}
	return s
}

// VerifyPurchase checks the purchase with its store and has it pay for the Space, which only its owner may (SP-6).
func (s *Service) VerifyPurchase(ctx context.Context, req apiv1server.VerifyPurchaseRequest) (
	*apiv1.VerifyPurchaseResponse, error,
) {
	user := session.ReadCaller(ctx).User
	f, err := s.checkPurchase(ctx, req.Purchase, user)
	if err != nil {
		return nil, s.refuse(ctx, err)
	}
	var row billingdb.StoreSubscription
	err = s.control.Write(ctx, func(tx *sql.Tx) error {
		if _, err := authz.Check(ctx, tx, user, authz.ChangePlan, authz.Resource{Space: req.SpaceId}); err != nil {
			return err
		}
		now := time.Now()
		var err error
		if row, _, err = recordFact(ctx, tx, f, now); err != nil {
			return err
		}
		if row.UserID != user {
			return errNotYours // its payer is the first the store named
		}
		return recordLink(ctx, tx, &row, req.SpaceId, now)
	})
	if err != nil {
		return nil, s.refuse(ctx, err)
	}
	return &apiv1.VerifyPurchaseResponse{Subscription: buildSubscription(row)}, nil
}

// Restore checks each purchase with its store and records what it says, linking none to a Space.
func (s *Service) Restore(ctx context.Context, req apiv1server.RestoreRequest) (*apiv1.RestoreResponse, error) {
	user := session.ReadCaller(ctx).User
	res := &apiv1.RestoreResponse{}
	for _, p := range req.Purchases {
		f, err := s.checkPurchase(ctx, p, user)
		switch {
		case errors.Is(err, ErrStoreUnavailable):
			return nil, s.refuse(ctx, err)
		case err != nil:
			continue // not the caller's, or nothing to restore
		}
		var row billingdb.StoreSubscription
		if err := s.control.Write(ctx, func(tx *sql.Tx) (err error) {
			row, _, err = recordFact(ctx, tx, f, time.Now())
			return err
		}); err != nil {
			return nil, err
		}
		if row.UserID == user {
			res.Subscriptions = append(res.Subscriptions, buildSubscription(row))
		}
	}
	return res, nil
}

// checkPurchase returns what the store says now of a purchase the app sent: user's subscription to a product the server
// sells, with the plan it pays for, or why not.
func (s *Service) checkPurchase(ctx context.Context, p apiv1server.Purchase, user string) (fact, error) {
	now := time.Now()
	var f fact
	var err error
	switch {
	case p.Store == apiv1.Store_STORE_APP_STORE && s.apple != nil:
		f, err = s.checkAppleProof(ctx, p.Proof, now)
	case p.Store == apiv1.Store_STORE_GOOGLE_PLAY && s.play != nil:
		var found bool
		if f, found, err = s.fetchPlayCurrent(ctx, p.Proof, apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_UNSPECIFIED,
			now); err == nil && !found {
			err = errUnknown
		}
	default:
		err = errStoreOff
	}
	if err != nil {
		return fact{}, err
	}
	if f.user != user {
		return fact{}, errNotYours
	}
	var sold bool
	if f.plan, sold = s.findPlan(f); !sold {
		return fact{}, errProduct
	}
	return f, nil
}

// checkAppleProof returns what a transaction the app sent says, or what Apple says of its subscription now, when Apple
// answers: Apple knows of a refund or a lapse since the app's copy. Apple out of reach leaves the app's copy, which
// Apple signed, to decide, as v1 did.
func (s *Service) checkAppleProof(ctx context.Context, proof string, now time.Time) (fact, error) {
	t, r, err := s.apple.verifyTransaction(proof, "", now)
	if err != nil {
		return fact{}, err
	}
	f := deriveAppleFact(t, r, 0, "", "", parseMillis(t.SignedDate), now)
	fresh, found, err := s.fetchAppleCurrent(ctx, t.OriginalTransactionID, now)
	switch {
	case err != nil:
		s.logger.WarnContext(ctx, "app store unreachable, its signed transaction decides",
			logging.Attr.LogStore(apiv1.Store_STORE_APP_STORE), logging.Attr.LogErr(err))
	case found:
		f = fresh
	}
	return f, nil
}

// fetchAppleCurrent returns what the App Store Server API says now of the subscription original names, and false when
// Apple knows none. An answer whose records do not pass Apple's checks is ErrStoreUnavailable, asked again later.
func (s *Service) fetchAppleCurrent(ctx context.Context, original string, now time.Time) (fact, bool, error) {
	answer, found, err := s.appStore.fetchStatus(ctx, original)
	if err != nil || !found {
		return fact{}, false, err
	}
	t, r, err := s.apple.verifyTransaction(answer.SignedTransactionInfo, answer.SignedRenewalInfo, now)
	if err != nil {
		return fact{}, false, fmt.Errorf("%w: its answer does not pass: %w", ErrStoreUnavailable, err)
	}
	return deriveAppleFact(t, r, answer.Status, "", "", parseMillis(t.SignedDate), now), true, nil
}

// fetchPlayCurrent returns what the Play Developer API says now of the purchase under token, with override imposed
// unless unspecified, and false when Play knows none. An answer not of its shape is ErrStoreUnavailable; one whose
// payment is pending is ErrPending.
func (s *Service) fetchPlayCurrent(ctx context.Context, token string, override apiv1.SubscriptionStatus, now time.Time) (
	fact, bool, error,
) {
	body, found, err := s.playAPI.readPurchase(ctx, token)
	if err != nil || !found {
		return fact{}, false, err
	}
	f, err := s.play.parsePurchase(token, body, override, now)
	if errors.Is(err, ErrMalformed) {
		return fact{}, false, fmt.Errorf("%w: %w", ErrStoreUnavailable, err)
	}
	return f, err == nil, err
}

// findPlan finds the plan f's product pays for, as STORE_PRODUCTS lists it.
func (s *Service) findPlan(f fact) (apiv1.Plan, bool) {
	if f.store == apiv1.Store_STORE_APP_STORE {
		plan, ok := s.products.AppStore[f.product]
		return plan, ok
	}
	product, base, _ := strings.Cut(f.product, "/")
	plan, ok := s.products.Play[product][base]
	return plan, ok
}

// buildSubscription builds a subscription as its payer sees it.
func buildSubscription(row billingdb.StoreSubscription) *apiv1.Subscription {
	return &apiv1.Subscription{
		Store: row.Store, Plan: row.Plan, Status: row.Status,
		AccessUntil: timestamppb.New(time.UnixMilli(row.AccessUntil)), SpaceId: row.SpaceID.String,
	}
}

// refuse returns err as the call answers it: the reason it is, alone, whose text the client reads, so nothing a store
// or the network said reaches it. A store out of reach is Unavailable, and logged with what failed; a purchase that
// cannot pay for the Space yet or any more FailedPrecondition; one that does not pass InvalidArgument. authz's refusals
// and the database's errors are as they are.
func (s *Service) refuse(ctx context.Context, err error) error {
	switch {
	case errors.Is(err, ErrStoreUnavailable):
		s.logger.WarnContext(ctx, "store out of reach", logging.Attr.LogErr(err))
		return connect.NewError(connect.CodeUnavailable, ErrStoreUnavailable)
	case errors.Is(err, ErrPending):
		return connect.NewError(connect.CodeFailedPrecondition, ErrPending)
	case errors.Is(err, errOtherSpace):
		return connect.NewError(connect.CodeFailedPrecondition, errOtherSpace)
	case errors.Is(err, errSpacePaid):
		return connect.NewError(connect.CodeFailedPrecondition, errSpacePaid)
	case errors.Is(err, ErrMalformed):
		return connect.NewError(connect.CodeInvalidArgument, ErrMalformed)
	case errors.Is(err, ErrChain):
		return connect.NewError(connect.CodeInvalidArgument, ErrChain)
	case errors.Is(err, ErrSignature):
		return connect.NewError(connect.CodeInvalidArgument, ErrSignature)
	case errors.Is(err, ErrFuture):
		return connect.NewError(connect.CodeInvalidArgument, ErrFuture)
	case errors.Is(err, ErrWrongApp):
		return connect.NewError(connect.CodeInvalidArgument, ErrWrongApp)
	case errors.Is(err, ErrNotRenewing):
		return connect.NewError(connect.CodeInvalidArgument, ErrNotRenewing)
	case errors.Is(err, ErrEnvironment):
		return connect.NewError(connect.CodeInvalidArgument, ErrEnvironment)
	case errors.Is(err, errStoreOff):
		return connect.NewError(connect.CodeInvalidArgument, errStoreOff)
	case errors.Is(err, errProduct):
		return connect.NewError(connect.CodeInvalidArgument, errProduct)
	case errors.Is(err, errNotYours):
		return connect.NewError(connect.CodeInvalidArgument, errNotYours)
	case errors.Is(err, errUnknown):
		return connect.NewError(connect.CodeInvalidArgument, errUnknown)
	}
	return err
}
