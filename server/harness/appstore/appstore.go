// Package appstore stands in for the App Store Server API in tests that verify and recheck subscriptions.
package appstore

import (
	"encoding/json"
	"net/http"
	"time"

	"telephone.computer/shared/harness/stub"
)

func AnswerStatus(host, original string, status int, body stub.Body) stub.Exchange {
	return stub.Exchange{
		Request:  stub.Request{Method: http.MethodGet, URL: host + "/inApps/v1/subscriptions/" + original},
		Response: stub.Response{Status: status, Body: body},
	}
}

func AnswerSignedStatus(host, bundle, original string, status int, transaction, renewal string) stub.Exchange {
	return AnswerStatus(host, original, http.StatusOK, encodeStatus(bundle, original, status, transaction, renewal, 0))
}

// AnswerPlaceholderStatus lets transport tests inspect the returned records before any signature verification.
func AnswerPlaceholderStatus(host, bundle, requested, original string, status int) stub.Exchange {
	return AnswerStatus(host, requested, http.StatusOK,
		encodeStatus(bundle, original, status, "transaction.of."+original, "renewal.of."+original, 1234567890))
}

// AnswerStatusAt lets cases sign their fixture on the fake clock.
func AnswerStatusAt(host, bundle, original string, status int, sign func(time.Time) string) func(time.Time) []stub.Exchange {
	return func(now time.Time) []stub.Exchange {
		return []stub.Exchange{AnswerSignedStatus(host, bundle, original, status, sign(now), "")}
	}
}

func encodeStatus(bundle, original string, status int, transaction, renewal string, appID int64) stub.Body {
	last := map[string]any{"originalTransactionId": original, "status": status, "signedTransactionInfo": transaction}
	if renewal != "" {
		last["signedRenewalInfo"] = renewal
	}
	response := map[string]any{
		"environment": "Production", "bundleId": bundle,
		"data": []any{map[string]any{"subscriptionGroupIdentifier": "21000001", "lastTransactions": []any{last}}},
	}
	if appID != 0 {
		response["appAppleId"] = appID
	}
	body, err := json.Marshal(response)
	if err != nil {
		panic(err)
	}
	return body
}
