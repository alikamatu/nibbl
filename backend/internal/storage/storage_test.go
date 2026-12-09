package storage

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"testing"

	"github.com/nibbl-menu/nibbl/internal/config"
)

func TestLocalStoreLifecycle(t *testing.T) {
	dir := t.TempDir()
	st := NewLocal(dir, "http://localhost:8080")
	ctx := context.Background()

	u, err := st.Put(ctx, "brand/123/logo.webp", bytes.NewReader([]byte("RIFFdemo")), "image/webp")
	if err != nil {
		t.Fatal(err)
	}
	if u != "http://localhost:8080/api/files/brand/123/logo.webp" {
		t.Fatalf("unexpected url: %s", u)
	}
	r, ct, err := st.Open(ctx, "brand/123/logo.webp")
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if ct != "image/webp" {
		t.Fatalf("expected image/webp, got %s", ct)
	}
	b, _ := io.ReadAll(r)
	if string(b) != "RIFFdemo" {
		t.Fatalf("unexpected body: %q", b)
	}
	if err := st.Delete(ctx, "brand/123/logo.webp"); err != nil {
		t.Fatal(err)
	}
	// Deleting an already-removed key should be idempotent.
	if err := st.Delete(ctx, "brand/123/logo.webp"); err != nil {
		t.Fatalf("second delete should succeed: %v", err)
	}
	if _, _, err := st.Open(ctx, "brand/123/logo.webp"); err == nil {
		t.Fatal("expected error opening deleted key")
	}
}

func TestS3ConfigValidationAndURL(t *testing.T) {
	if _, err := New(config.Config{StorageDriver: "s3"}); err == nil {
		t.Fatal("missing S3_BUCKET should fail")
	}
	if _, err := New(config.Config{StorageDriver: "s3", S3Bucket: "nibbl"}); err == nil {
		t.Fatal("missing S3 credentials should fail")
	}

	// Private bucket (no S3_PUBLIC_BASE) falls back to API /api/files/ proxy.
	priv, err := New(config.Config{
		StorageDriver: "s3",
		S3Bucket:      "nibbl-media",
		S3Region:      "auto",
		S3Endpoint:    "https://acct.r2.cloudflarestorage.com",
		S3AccessKey:   "key",
		S3SecretKey:   "secret",
		APIPublicURL:  "https://api.nibbl.menu",
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := priv.PublicURL("brand/1/logo.webp"); got != "https://api.nibbl.menu/api/files/brand/1/logo.webp" {
		t.Fatalf("private bucket URL = %s", got)
	}

	// Public CDN bucket uses S3_PUBLIC_BASE directly.
	pub, err := New(config.Config{
		StorageDriver: "s3",
		S3Bucket:      "nibbl-media",
		S3AccessKey:   "key",
		S3SecretKey:   "secret",
		S3PublicBase:  "https://cdn.nibbl.menu/",
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := pub.PublicURL("brand/1/logo.webp"); got != "https://cdn.nibbl.menu/brand/1/logo.webp" {
		t.Fatalf("public CDN URL = %s", got)
	}
	if got := normalizeEndpoint("https://linodeobjects.com", "us-ord-10"); got != "https://us-ord-10.linodeobjects.com" {
		t.Fatalf("normalizeEndpoint = %s", got)
	}
}

func TestLiveS3RoundTrip(t *testing.T) {
	if os.Getenv("RUN_LIVE_S3_TEST") != "1" {
		t.Skip("set RUN_LIVE_S3_TEST=1 to run live S3 smoke test")
	}
	t.Chdir("../../..")
	cfg := config.Load()
	st, err := New(cfg)
	if err != nil {
		t.Fatalf("storage.New: %v", err)
	}
	if st.Driver() != "s3" {
		t.Fatalf("expected s3 driver, got %s", st.Driver())
	}
	ctx := context.Background()
	key := "brand/smoke-test/healthcheck.webp"
	payload := []byte("RIFF\x14\x00\x00\x00WEBPVP8 \x08\x00\x00\x00")
	u, err := st.Put(ctx, key, bytes.NewReader(payload), "image/webp")
	if err != nil {
		t.Fatalf("Put: %v", err)
	}
	defer func() { _ = st.Delete(ctx, key) }()

	r, ct, err := st.Open(ctx, key)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	got, _ := io.ReadAll(r)
	_ = r.Close()
	if ct != "image/webp" || !bytes.Equal(got, payload) {
		t.Fatalf("Open mismatch: ct=%s len=%d", ct, len(got))
	}

	if cfg.S3PublicBase != "" {
		resp, err := http.Get(u)
		if err != nil {
			t.Fatalf("public GET %s: %v", u, err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != 200 {
			t.Fatalf("public GET %s returned HTTP %d", u, resp.StatusCode)
		}
	}
	if err := st.Delete(ctx, key); err != nil {
		t.Fatalf("Delete: %v", err)
	}
}
