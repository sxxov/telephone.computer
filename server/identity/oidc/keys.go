package oidc

import (
	"context"
	"crypto/rsa"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
)

// How a provider's published keys are cached. A set is fresh for keysFresh after it was fetched. It is fetched again
// when it is stale or a token names a key it lacks, but at most once each refetchAfter, so tokens naming made-up keys
// cost the provider one fetch each refetchAfter. A fetch waits fetchTimeout at most and reads keysBytesMax at most.
const (
	keysFresh    = time.Hour
	refetchAfter = 30 * time.Second
	fetchTimeout = 5 * time.Second
	keysBytesMax = 1 << 20
)

// keySet is one provider's RSA signing keys, by key id.
type keySet struct {
	provider apiv1.Provider
	url      string
	client   *http.Client
	logger   *slog.Logger

	// mu is held through a fetch: a check that needs the keys meanwhile waits for it, and never fetches beside it.
	mu      sync.Mutex
	keys    map[string]*rsa.PublicKey
	fetched time.Time // when keys were fetched; zero before the first fetch that succeeded
	tried   time.Time // when a fetch last started
}

func newKeySet(p apiv1.Provider, url string, client *http.Client, logger *slog.Logger) *keySet {
	return &keySet{provider: p, url: url, client: client, logger: logger}
}

// findKey returns the key kid names. With no fresh set, which a fetch that fails leaves, it returns ErrUnavailable; a
// fresh set without kid returns ErrUnknownKey, which refuses the token.
func (s *keySet) findKey(ctx context.Context, kid string) (any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	if key, ok := s.keys[kid]; ok && now.Before(s.fetched.Add(keysFresh)) {
		return key, nil
	}
	if !now.Before(s.tried.Add(refetchAfter)) {
		s.tried = now
		keys, err := s.fetch(ctx)
		if err != nil {
			s.logger.WarnContext(ctx, "provider keys out of reach", logging.Attr.LogProvider(s.provider),
				logging.Attr.LogErr(err))
		} else {
			s.keys, s.fetched = keys, now
		}
	}
	if !now.Before(s.fetched.Add(keysFresh)) {
		return nil, ErrUnavailable
	}
	if key, ok := s.keys[kid]; ok {
		return key, nil
	}
	return nil, ErrUnknownKey
}

// fetch reads the provider's JWKS, keeping its RSA keys for signing RS256. It runs to its own deadline whatever
// becomes of the call that started it, since the calls waiting on it share its outcome.
func (s *keySet) fetch(ctx context.Context) (map[string]*rsa.PublicKey, error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), fetchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.url, nil)
	if err != nil {
		return nil, err
	}
	res, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, keysBytesMax+1))
	if err := errors.Join(err, res.Body.Close()); err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the key set answered %d", res.StatusCode)
	}
	if len(body) > keysBytesMax {
		return nil, fmt.Errorf("the key set is over %d bytes", keysBytesMax)
	}
	var set jose.JSONWebKeySet
	if json.Unmarshal(body, &set) != nil {
		return nil, errors.New("the key set is not a JWKS")
	}
	keys := map[string]*rsa.PublicKey{}
	for _, k := range set.Keys {
		key, ok := k.Key.(*rsa.PublicKey)
		if ok && k.KeyID != "" && (k.Use == "" || k.Use == "sig") && (k.Algorithm == "" || k.Algorithm == "RS256") {
			keys[k.KeyID] = key
		}
	}
	if len(keys) == 0 {
		return nil, errors.New("the key set holds no RS256 signing key")
	}
	return keys, nil
}
