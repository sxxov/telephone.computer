package replica_test

import (
	"testing"

	"telephone.computer/server/config"
	"telephone.computer/server/replica"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/sensitive"
)

// The bucket's requests are signed with the key the configuration holds as a Secret, which server/replica reveals only
// when the SDK asks for its credentials. A failure says whether the key matched, never what it is.
func TestTheBucketSignsWithTheConfiguredKey(t *testing.T) {
	t.Parallel()
	key := "tsec_" + sink.Sentinel
	c := config.Replica{
		Bucket: "backups", Prefix: "data", Endpoint: "https://fly.storage.tigris.dev", Region: "auto",
		AccessKeyID: "tid_example", SecretAccessKey: sensitive.NewSecret(key),
	}
	creds, err := replica.ReadCredentials(t.Context(), c)
	if err != nil {
		t.Fatal(err)
	}
	if creds.AccessKeyID != c.AccessKeyID || creds.SecretAccessKey != key {
		t.Errorf("the bucket signs as %s, with the configured secret key: %t; want %s and true", creds.AccessKeyID,
			creds.SecretAccessKey == key, c.AccessKeyID)
	}
}
