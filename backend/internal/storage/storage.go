package storage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/nibbl-menu/nibbl/internal/config"
)

// Store saves receipts, QR cards, brand assets, and menu photos.
// Local disk is the default; S3-compatible storage (AWS S3, Cloudflare R2,
// DigitalOcean Spaces, MinIO) is used when STORAGE_DRIVER=s3.
type Store interface {
	Put(ctx context.Context, key string, r io.Reader, contentType string) (string, error)
	Open(ctx context.Context, key string) (io.ReadCloser, string, error)
	Delete(ctx context.Context, key string) error
	PublicURL(key string) string
	Driver() string
}

func New(cfg config.Config) (Store, error) {
	if strings.EqualFold(strings.TrimSpace(cfg.StorageDriver), "s3") {
		return newS3(cfg)
	}
	return NewLocal(cfg.StoragePath, cfg.APIPublicURL), nil
}

func cleanKey(key string) (string, error) {
	key = strings.TrimPrefix(filepath.ToSlash(key), "/")
	if key == "" || strings.Contains(key, "..") {
		return "", fmt.Errorf("invalid storage key")
	}
	return key, nil
}

func cacheControlFor(contentType string) string {
	if strings.HasPrefix(contentType, "image/") {
		return "public, max-age=31536000, immutable"
	}
	return "public, max-age=3600"
}

type Local struct {
	root   string
	public string
}

func NewLocal(root, public string) *Local {
	return &Local{root: root, public: strings.TrimRight(public, "/")}
}

func (l *Local) Driver() string { return "local" }

func (l *Local) path(key string) (string, error) {
	key, err := cleanKey(key)
	if err != nil {
		return "", err
	}
	full := filepath.Join(l.root, filepath.FromSlash(key))
	rel, err := filepath.Rel(l.root, full)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", fmt.Errorf("invalid storage key")
	}
	return full, nil
}

func (l *Local) Put(_ context.Context, key string, r io.Reader, _ string) (string, error) {
	full, err := l.path(key)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return "", err
	}
	f, err := os.Create(full)
	if err != nil {
		return "", err
	}
	defer f.Close()
	if _, err := io.Copy(f, r); err != nil {
		return "", err
	}
	return l.PublicURL(key), nil
}

func (l *Local) Open(_ context.Context, key string) (io.ReadCloser, string, error) {
	full, err := l.path(key)
	if err != nil {
		return nil, "", err
	}
	f, err := os.Open(full)
	if err != nil {
		return nil, "", err
	}
	ct := "application/octet-stream"
	switch strings.ToLower(filepath.Ext(full)) {
	case ".pdf":
		ct = "application/pdf"
	case ".png":
		ct = "image/png"
	case ".jpg", ".jpeg":
		ct = "image/jpeg"
	case ".webp":
		ct = "image/webp"
	case ".avif":
		ct = "image/avif"
	}
	return f, ct, nil
}

func (l *Local) Delete(_ context.Context, key string) error {
	full, err := l.path(key)
	if err != nil {
		return err
	}
	if err := os.Remove(full); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func (l *Local) PublicURL(key string) string {
	key, _ = cleanKey(key)
	return l.public + "/api/files/" + key
}

type s3Store struct {
	client     *s3.Client
	bucket     string
	public     string
	apiPublic  string
	acl        string
	pathStyle  bool
	endpoint   string
	regionName string
}

func normalizeEndpoint(endpoint, region string) string {
	e := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	// Linode/Akamai Object Storage requires the cluster subdomain: https://<region>.linodeobjects.com
	if (e == "https://linodeobjects.com" || e == "http://linodeobjects.com") && region != "" {
		return "https://" + region + ".linodeobjects.com"
	}
	return e
}

func newS3(cfg config.Config) (*s3Store, error) {
	if strings.TrimSpace(cfg.S3Bucket) == "" {
		return nil, fmt.Errorf("STORAGE_DRIVER=s3 requires S3_BUCKET")
	}
	if strings.TrimSpace(cfg.S3AccessKey) == "" || strings.TrimSpace(cfg.S3SecretKey) == "" {
		return nil, fmt.Errorf("STORAGE_DRIVER=s3 requires S3_ACCESS_KEY and S3_SECRET_KEY")
	}
	region := strings.TrimSpace(cfg.S3Region)
	if region == "" {
		region = "us-east-1"
	}
	endpoint := normalizeEndpoint(cfg.S3Endpoint, region)
	pathStyle := endpoint != ""
	switch strings.ToLower(strings.TrimSpace(cfg.S3ForcePathStyle)) {
	case "true", "1", "yes":
		pathStyle = true
	case "false", "0", "no":
		pathStyle = false
	}
	opts := s3.Options{
		Region:                     region,
		Credentials:                credentials.NewStaticCredentialsProvider(cfg.S3AccessKey, cfg.S3SecretKey, ""),
		UsePathStyle:               pathStyle,
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
	}
	if endpoint != "" {
		opts.BaseEndpoint = aws.String(endpoint)
	}
	return &s3Store{
		client:     s3.New(opts),
		bucket:     cfg.S3Bucket,
		public:     strings.TrimRight(cfg.S3PublicBase, "/"),
		apiPublic:  strings.TrimRight(cfg.APIPublicURL, "/"),
		acl:        strings.TrimSpace(cfg.S3ACL),
		pathStyle:  pathStyle,
		endpoint:   endpoint,
		regionName: region,
	}, nil
}

func (s *s3Store) Driver() string { return "s3" }

func (s *s3Store) Put(ctx context.Context, key string, r io.Reader, contentType string) (string, error) {
	key, err := cleanKey(key)
	if err != nil {
		return "", err
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	// Ensure a seekable reader with explicit ContentLength so AWS S3, Cloudflare R2,
	// DigitalOcean Spaces, and MinIO all accept the upload reliably.
	var body io.ReadSeeker
	var size int64
	if rs, ok := r.(io.ReadSeeker); ok {
		cur, err := rs.Seek(0, io.SeekCurrent)
		if err == nil {
			end, err := rs.Seek(0, io.SeekEnd)
			if err == nil {
				_, _ = rs.Seek(cur, io.SeekStart)
				size = end - cur
				body = rs
			}
		}
	}
	if body == nil {
		data, err := io.ReadAll(r)
		if err != nil {
			return "", err
		}
		size = int64(len(data))
		body = bytes.NewReader(data)
	}
	putIn := &s3.PutObjectInput{
		Bucket:        aws.String(s.bucket),
		Key:           aws.String(key),
		Body:          body,
		ContentLength: aws.Int64(size),
		ContentType:   aws.String(contentType),
		CacheControl:  aws.String(cacheControlFor(contentType)),
	}
	if s.acl != "" {
		putIn.ACL = types.ObjectCannedACL(s.acl)
	}
	_, err = s.client.PutObject(ctx, putIn)
	if err != nil {
		return "", err
	}
	return s.PublicURL(key), nil
}

func (s *s3Store) Open(ctx context.Context, key string) (io.ReadCloser, string, error) {
	key, err := cleanKey(key)
	if err != nil {
		return nil, "", err
	}
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return nil, "", err
	}
	ct := "application/octet-stream"
	if out.ContentType != nil && *out.ContentType != "" {
		ct = *out.ContentType
	}
	return out.Body, ct, nil
}

func (s *s3Store) Delete(ctx context.Context, key string) error {
	key, err := cleanKey(key)
	if err != nil {
		return err
	}
	_, err = s.client.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(key),
	})
	return err
}

func (s *s3Store) PublicURL(key string) string {
	key, _ = cleanKey(key)
	if s.public != "" {
		return s.public + "/" + key
	}
	// Private bucket fallback: serve through /api/files/ with immutable cache headers.
	if s.apiPublic != "" {
		return s.apiPublic + "/api/files/" + key
	}
	return "/api/files/" + key
}
