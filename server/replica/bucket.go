package replica

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	"telephone.computer/server/config"
	"telephone.computer/server/store"
	"telephone.computer/shared/direct"
	"telephone.computer/shared/sensitive"
)

// bucket holds the copy. A key is a file's path in the data directory, slash-separated, such as tenants/<user>.db.
type bucket interface {
	// put stores f, of size bytes, as key, replacing what key held.
	put(ctx context.Context, key string, f *os.File, size int64) error
	// open opens what key holds, for the caller to read and close.
	open(ctx context.Context, key string) (io.ReadCloser, error)
	// list returns every key.
	list(ctx context.Context) ([]string, error)
	// remove deletes key, which may not exist.
	remove(ctx context.Context, key string) error
	// readVersioning reads whether the bucket keeps old versions, as S3 names it: Enabled, Suspended, or empty when it
	// never has.
	readVersioning(ctx context.Context) (string, error)
}

func newBucket(c config.Replica) bucket {
	if c.Bucket == "" {
		return dirBucket(c.Dir)
	}
	// shared/direct's transport, not the SDK's default client, which takes a proxy from the environment; with an idle
	// connection kept for each file a pass copies at once.
	t := direct.NewTransport()
	t.MaxIdleConnsPerHost = copiers
	return s3Bucket{bucket: c.Bucket, prefix: c.Prefix, client: s3.New(s3.Options{
		HTTPClient:   &http.Client{Transport: t},
		Region:       c.Region,
		BaseEndpoint: aws.String(c.Endpoint),
		Credentials:  wrapCredentials(c.AccessKeyID, c.SecretAccessKey),
		// Only the checksums S3 requires: Tigris, like other S3-compatible stores, need not take the SDK's default
		// CRC trailers. TLS carries each body intact, and SigV4 signs the payload's SHA-256.
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
	})}
}

// wrapCredentials hands the SDK the bucket's keys each time it signs a request: the secret key stays a Secret until
// then. It is the secret key's one consumer (scope.Encoders), the one place the replica reveals it.
func wrapCredentials(id string, secret sensitive.Secret) aws.CredentialsProviderFunc {
	return func(context.Context) (aws.Credentials, error) {
		return aws.Credentials{AccessKeyID: id, SecretAccessKey: sensitive.RevealSecret(secret)}, nil
	}
}

// s3Bucket is a bucket in object storage, under a prefix, never empty (config.ParseReplica): Tigris on Fly.
type s3Bucket struct {
	client         *s3.Client
	bucket, prefix string
}

func (b s3Bucket) formatObjectKey(key string) *string { return aws.String(path.Join(b.prefix, key)) }

func (b s3Bucket) put(ctx context.Context, key string, f *os.File, size int64) error {
	_, err := b.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket: aws.String(b.bucket), Key: b.formatObjectKey(key), Body: f, ContentLength: aws.Int64(size),
	})
	return err
}

func (b s3Bucket) open(ctx context.Context, key string) (io.ReadCloser, error) {
	out, err := b.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(b.bucket), Key: b.formatObjectKey(key)})
	if err != nil {
		return nil, err
	}
	return out.Body, nil
}

func (b s3Bucket) list(ctx context.Context) ([]string, error) {
	in := &s3.ListObjectsV2Input{Bucket: aws.String(b.bucket), Prefix: aws.String(b.prefix + "/")}
	var keys []string
	for pages := s3.NewListObjectsV2Paginator(b.client, in); pages.HasMorePages(); {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, o := range page.Contents {
			keys = append(keys, strings.TrimPrefix(aws.ToString(o.Key), aws.ToString(in.Prefix)))
		}
	}
	return keys, nil
}

func (b s3Bucket) remove(ctx context.Context, key string) error {
	_, err := b.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(b.bucket), Key: b.formatObjectKey(key)})
	return err
}

func (b s3Bucket) readVersioning(ctx context.Context) (string, error) {
	out, err := b.client.GetBucketVersioning(ctx, &s3.GetBucketVersioningInput{Bucket: aws.String(b.bucket)})
	if err != nil {
		return "", err
	}
	return string(out.Status), nil
}

// dirBucket is a directory on this machine, outside the data directory: the replica of mise run dev:server and of
// the tests. A copy is written as store.WriteFile writes, so a key holds a whole copy or none.
type dirBucket string

func (d dirBucket) resolvePath(key string) string {
	return filepath.Join(string(d), filepath.FromSlash(key))
}

func (d dirBucket) put(_ context.Context, key string, f *os.File, _ int64) error {
	dst := d.resolvePath(key)
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	_, err := store.WriteFile(dst, f)
	return err
}

func (d dirBucket) open(_ context.Context, key string) (io.ReadCloser, error) {
	return os.Open(d.resolvePath(key))
}

func (d dirBucket) list(context.Context) ([]string, error) {
	var keys []string
	err := filepath.WalkDir(string(d), func(p string, e fs.DirEntry, err error) error {
		if err != nil || !e.Type().IsRegular() || strings.HasSuffix(p, store.PartialFile) {
			return err
		}
		rel, err := filepath.Rel(string(d), p)
		keys = append(keys, filepath.ToSlash(rel))
		return err
	})
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return keys, err
}

// readVersioning returns nothing: a directory keeps no versions.
func (dirBucket) readVersioning(context.Context) (string, error) { return "", nil }

func (d dirBucket) remove(_ context.Context, key string) error {
	if err := os.Remove(d.resolvePath(key)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
