package media

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func makePNG(t *testing.T, w, h int, alpha uint8) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: 46, G: 91, B: 255, A: alpha})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestOptimizeResizesOversizedImages(t *testing.T) {
	// Oversized opaque PNG logo (1024x1024) should downscale to 512x512 JPEG.
	res, err := Optimize(makePNG(t, 1024, 1024, 255), Logo)
	if err != nil {
		t.Fatal(err)
	}
	if res.Width != 512 || res.Height != 512 {
		t.Fatalf("expected 512x512, got %dx%d", res.Width, res.Height)
	}
	if res.ContentType != "image/jpeg" || res.Ext != ".jpg" {
		t.Fatalf("expected opaque image to re-encode as jpeg, got %s (%s)", res.ContentType, res.Ext)
	}

	// Transparent PNG logo keeps PNG format while downscaling.
	trans, err := Optimize(makePNG(t, 800, 800, 128), Logo)
	if err != nil {
		t.Fatal(err)
	}
	if trans.Width != 512 || trans.Height != 512 || trans.ContentType != "image/png" {
		t.Fatalf("expected transparent 512x512 png, got %dx%d %s", trans.Width, trans.Height, trans.ContentType)
	}

	// Oversized cover (2400x1200) scales down to fit 1600x900.
	cov, err := Optimize(makePNG(t, 2400, 1200, 255), Cover)
	if err != nil {
		t.Fatal(err)
	}
	if cov.Width != 1600 || cov.Height != 800 {
		t.Fatalf("expected 1600x800 cover, got %dx%d", cov.Width, cov.Height)
	}
}

func TestOptimizeRejectsInvalid(t *testing.T) {
	if _, err := Optimize([]byte("GIF89a not allowed"), Logo); err == nil {
		t.Fatal("GIF should be rejected")
	}
	if _, err := Optimize(makePNG(t, 32, 32, 255), Logo); err == nil {
		t.Fatal("tiny logo should be rejected")
	}
	if _, err := Optimize(makePNG(t, 200, 120, 255), Cover); err == nil {
		t.Fatal("narrow cover should be rejected")
	}
}

func TestForPDF(t *testing.T) {
	pngBytes := makePNG(t, 64, 64, 255)
	out, kind, ok := ForPDF(pngBytes)
	if !ok || kind != "PNG" || len(out) == 0 {
		t.Fatalf("PNG should pass through: ok=%v kind=%s", ok, kind)
	}
	if _, _, ok := ForPDF([]byte("garbage")); ok {
		t.Fatal("garbage should fail")
	}
}
