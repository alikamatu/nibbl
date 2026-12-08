package storage

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/nibbl-menu/nibbl/internal/config"
)

// Store saves receipts, QR cards and menu photos. Local disk is the default;
// S3-compatible storage is used when STORAGE_DRIVER=s3.
type Store interface {
	Put(ctx context.Context, key string, r io.Reader, contentType string) (string, error)
	Open(ctx context.Context, key string) (io.ReadCloser, string, error)
	PublicURL(key string) string
}

func New(cfg config.Config) (Store, error) {
	if cfg.StorageDriver == "s3" {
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

type Local struct {
	root   string
	public string
}

func NewLocal(root, public string) *Local {
	return &Local{root: root, public: strings.TrimRight(public, "/")}
}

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
	}
	return f, ct, nil
}

func (l *Local) PublicURL(key string) string {
	key, _ = cleanKey(key)
	return l.public + "/api/files/" + key
}

type s3Store struct {
	client *s3.Client
	bucket string
	public string
}

func newS3(cfg config.Config) (*s3Store, error) {
	opts := s3.Options{
		Region:       cfg.S3Region,
		Credentials:  credentials.NewStaticCredentialsProvider(cfg.S3AccessKey, cfg.S3SecretKey, ""),
		UsePathStyle: cfg.S3Endpoint != "",
	}
	if cfg.S3Endpoint != "" {
		opts.BaseEndpoint = aws.String(cfg.S3Endpoint)
	}
	return &s3Store{
		client: s3.New(opts),
		bucket: cfg.S3Bucket,
		public: cfg.S3PublicBase,
	}, nil
}

func (s *s3Store) Put(ctx context.Context, key string, r io.Reader, contentType string) (string, error) {
	key, err := cleanKey(key)
	if err != nil {
		return "", err
	}
	_, err = s.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(s.bucket),
		Key:         aws.String(key),
		Body:        r,
		ContentType: aws.String(contentType),
	})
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
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(s.bucket), Key: aws.String(key)})
	if err != nil {
		return nil, "", err
	}
	ct := "application/octet-stream"
	if out.ContentType != nil {
		ct = *out.ContentType
	}
	return out.Body, ct, nil
}

func (s *s3Store) PublicURL(key string) string {
	key, _ = cleanKey(key)
	if s.public != "" {
		return s.public + "/" + key
	}
	return key
}
