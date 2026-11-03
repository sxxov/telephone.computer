package config

import (
	"fmt"
	"maps"
	"strings"
	"testing"

	"telephone.computer/shared/logtest"
)

// bucket is a full environment whose replica is in a bucket.
var bucket = map[string]string{
	"DATA_DIR": "/data", "ADDR": ":8080", "REPLICA": "s3://backups/data/",
	"AWS_ENDPOINT_URL_S3": "https://fly.storage.tigris.dev", "AWS_REGION": "auto",
	"AWS_ACCESS_KEY_ID": "tid_example", "AWS_SECRET_ACCESS_KEY": "tsec_example",
}

func TestLoadReadsEveryVariable(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name string
		env  map[string]string
		want Config
	}{
		{"a bucket", bucket, Config{DataDir: "/data", Addr: ":8080", Replica: Replica{
			Bucket: "backups", Prefix: "data", Endpoint: "https://fly.storage.tigris.dev", Region: "auto",
			AccessKeyID: "tid_example", SecretAccessKey: "tsec_example",
		}}},
		{
			"a directory, which needs no bucket's credentials",
			map[string]string{"DATA_DIR": "/data", "ADDR": ":8080", "REPLICA": "file:///srv/replica/"},
			Config{DataDir: "/data", Addr: ":8080", Replica: Replica{Dir: "/srv/replica"}},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			c, err := Load(func(name string) string { return tc.env[name] })
			if err != nil {
				t.Fatal(err)
			}
			if c != tc.want {
				t.Fatalf("Load = %+v, want %+v", c, tc.want)
			}
		})
	}
}

func TestLoadNamesEveryMissingVariableAtOnce(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		env       map[string]string
		want, not []string
	}{
		{
			"an empty environment", nil,
			[]string{"DATA_DIR is not set", "ADDR is not set", "REPLICA is not set"}, []string{"AWS_"},
		},
		{
			"a bucket without its credentials", map[string]string{"REPLICA": "s3://backups/data"},
			[]string{
				"AWS_ENDPOINT_URL_S3 is not set", "AWS_REGION is not set", "AWS_ACCESS_KEY_ID is not set",
				"AWS_SECRET_ACCESS_KEY is not set",
			},
			nil,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			_, err := Load(func(name string) string { return tc.env[name] })
			if err == nil {
				t.Fatal("Load succeeded")
			}
			for _, name := range tc.want {
				if !strings.Contains(err.Error(), name) {
					t.Errorf("error %q does not say %q", err, name)
				}
			}
			for _, name := range tc.not {
				if strings.Contains(err.Error(), name) {
					t.Errorf("error %q names %q, which is not needed", err, name)
				}
			}
		})
	}
}

// A value that does not parse is reported by its variable's name. The parse error, which quotes the value, is not: a
// variable may be a secret.
func TestLoadNamesAValueThatDoesNotParseWithoutTheValue(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ why, name, value string }{
		{"not host:port", "ADDR", logtest.Sentinel},
		{"another store", "REPLICA", "gs://" + logtest.Sentinel},
		{"a bucket without a prefix", "REPLICA", "s3://" + logtest.Sentinel + "/"},
		{"a relative directory", "REPLICA", "file://relative/" + logtest.Sentinel},
		{"plain HTTP", "AWS_ENDPOINT_URL_S3", "http://" + logtest.Sentinel},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()
			env := maps.Clone(bucket)
			env[tc.name] = tc.value
			_, err := Load(func(name string) string { return env[name] })
			if err == nil || !strings.Contains(err.Error(), tc.name+" does not parse") {
				t.Fatalf("Load = %v, want %s named as not parsing", err, tc.name)
			}
			if form, holds := logtest.Holds(err.Error()); holds {
				t.Errorf("the error quotes the value, %s: %v", form, err)
			}
		})
	}
}

// A replica's location reads back as itself, and printing a configuration never shows the bucket's secret key.
func TestAReplicaPrintsItsLocationAlone(t *testing.T) {
	t.Parallel()
	c, err := Load(func(name string) string { return bucket[name] })
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range []Replica{c.Replica, {Dir: "/srv/replica"}} {
		back, err := ParseReplica(r.String())
		if err != nil || back.Bucket != r.Bucket || back.Prefix != r.Prefix || back.Dir != r.Dir {
			t.Errorf("ParseReplica(%q) = %v, %v; want the same location", r.String(), back, err)
		}
	}
	if printed := fmt.Sprintf("%v %+v", c, c); strings.Contains(printed, bucket["AWS_SECRET_ACCESS_KEY"]) {
		t.Errorf("printing the configuration shows the secret key: %s", printed)
	}
}
