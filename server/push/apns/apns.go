// Package apns is the server's one client of the Apple Push Notification service (RFC §7.7): it rings an iOS device's
// token with a doorbell over HTTP/2, with a provider token the APNs key signs (ES256). It is a boundary (RFC §8.3),
// since a send's answer enters here: a 410, or a 400 whose reason is BadDeviceToken, says no install takes the token
// (ErrGone); a 400 whose reason is DeviceTokenNotForTopic says the token is another app's (ErrForeign). Work backs off
// and retries refusals other than ErrGone. A refusal quotes nothing of an answer.
package apns
