package replica

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	"telephone.computer/server/config"
)

// bucket holds the copy. A key is a file's path in the data directory, slash-separated, such as tenants/<user>.db.
type bucket interface {
	// put stores f, of size bytes, as key, replacing what key held.
	put(ctx context.Context, key string, f *os.File, size int64) error
	// get writes what key holds to w, returning how many bytes it wrote.
	get(ctx context.Context, key string, w io.Writer) (int64, error)
	// list returns every key.
	list(ctx context.Context) ([]string, error)
	// remove deletes key, which may not exist.
	remove(ctx context.Context, key string) error
}

func newBucket(c config.Replica) bucket {
	if c.Bucket == "" {
		return dirBucket(c.Dir)
	}
	return s3Bucket{bucket: c.Bucket, prefix: c.Prefix, client: s3.New(s3.Options{
		Region:       c.Region,
		BaseEndpoint: aws.String(c.Endpoint),
		Credentials: aws.CredentialsProviderFunc(func(context.Context) (aws.Credentials, error) {
			return aws.Credentials{AccessKeyID: c.AccessKeyID, SecretAccessKey: c.SecretAccessKey}, nil
		}),
		// Only the checksums S3 requires: Tigris, like other S3-compatible stores, need not take the SDK's default
		// CRC trailers. TLS carries each body intact, and SigV4 signs the payload's SHA-256.
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
	})}
}

// s3Bucket is a bucket in object storage, under a prefix: Tigris on Fly.
type s3Bucket struct {
	client         *s3.Client
	bucket, prefix string
}

func (b s3Bucket) object(key string) *string { return aws.String(path.Join(b.prefix, key)) }

func (b s3Bucket) put(ctx context.Context, key string, f *os.File, size int64) error {
	_, err := b.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket: aws.String(b.bucket), Key: b.object(key), Body: f, ContentLength: aws.Int64(size),
	})
	return err
}

func (b s3Bucket) get(ctx context.Context, key string, w io.Writer) (int64, error) {
	out, err := b.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(b.bucket), Key: b.object(key)})
	if err != nil {
		return 0, err
	}
	n, err := io.Copy(w, out.Body)
	return n, errors.Join(err, out.Body.Close())
}

func (b s3Bucket) list(ctx context.Context) ([]string, error) {
	in := &s3.ListObjectsV2Input{Bucket: aws.String(b.bucket)}
	if b.prefix != "" {
		in.Prefix = aws.String(b.prefix + "/")
	}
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
	_, err := b.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(b.bucket), Key: b.object(key)})
	return err
}

// dirBucket is a directory on this machine, outside the data directory: the replica of mise run dev:server and of
// the tests. A file is written beside its key and renamed into place, so a key holds a whole copy or none.
type dirBucket string

const partial = ".part"

func (d dirBucket) path(key string) string { return filepath.Join(string(d), filepath.FromSlash(key)) }

func (d dirBucket) put(_ context.Context, key string, f *os.File, _ int64) error {
	dst := d.path(key)
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	if err := writeFile(dst+partial, f); err != nil {
		return err
	}
	return os.Rename(dst+partial, dst)
}

func (d dirBucket) get(_ context.Context, key string, w io.Writer) (int64, error) {
	f, err := os.Open(d.path(key))
	if err != nil {
		return 0, err
	}
	n, err := io.Copy(w, f)
	return n, errors.Join(err, f.Close())
}

func (d dirBucket) list(context.Context) ([]string, error) {
	var keys []string
	err := filepath.WalkDir(string(d), func(p string, e fs.DirEntry, err error) error {
		if err != nil || !e.Type().IsRegular() || strings.HasSuffix(p, partial) {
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

func (d dirBucket) remove(_ context.Context, key string) error {
	if err := os.Remove(d.path(key)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// writeFile writes r's bytes to a new file at path and syncs it.
func writeFile(path string, r io.Reader) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, r)
	if err == nil {
		err = f.Sync()
	}
	return errors.Join(err, f.Close())
}
