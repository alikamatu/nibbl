package media

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"

	"golang.org/x/image/draw"
	"golang.org/x/image/webp"
)

const (
	// MaxPixels guards against decompression bombs (e.g. 5000x5000 = 25MP).
	MaxPixels = 25_000_000
	// MaxPassthroughWebP is the size ceiling for storing an already-encoded WebP as-is.
	MaxPassthroughWebP = 1500 * 1024
)

type Spec struct {
	Kind     string
	MinW     int
	MinH     int
	MaxW     int
	MaxH     int
	Quality  int
	MaxBytes int
}

var (
	Logo = Spec{
		Kind:     "logo",
		MinW:     64,
		MinH:     64,
		MaxW:     512,
		MaxH:     512,
		Quality:  86,
		MaxBytes: 5 << 20,
	}
	Cover = Spec{
		Kind:     "cover",
		MinW:     320,
		MinH:     100,
		MaxW:     1600,
		MaxH:     900,
		Quality:  82,
		MaxBytes: 8 << 20,
	}
	Item = Spec{
		Kind:     "item",
		MinW:     64,
		MinH:     64,
		MaxW:     1000,
		MaxH:     1000,
		Quality:  82,
		MaxBytes: 8 << 20,
	}
)

type Result struct {
	Data        []byte
	Ext         string
	ContentType string
	Width       int
	Height      int
}

// Optimize validates image bytes (WebP, PNG, or JPEG), strips metadata, and
// downscales oversized uploads. Already-optimized WebP images within bounds are
// verified and kept as WebP for fast delivery.
func Optimize(data []byte, spec Spec) (Result, error) {
	if len(data) == 0 {
		return Result{}, errors.New("Choose a photo to upload.")
	}
	if spec.MaxBytes > 0 && len(data) > spec.MaxBytes {
		return Result{}, fmt.Errorf("That photo is over %d MB. Try a smaller one.", spec.MaxBytes>>20)
	}
	ct := http.DetectContentType(data)
	switch ct {
	case "image/webp", "image/png", "image/jpeg":
	default:
		return Result{}, errors.New("Use a WebP, PNG or JPG image.")
	}

	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return Result{}, errors.New("That image couldn't be read. Try another one.")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > MaxPixels {
		return Result{}, errors.New("That image is too large to process. Try a smaller one.")
	}
	if spec.Kind == "logo" && (cfg.Width < spec.MinW || cfg.Height < spec.MinH) {
		return Result{}, fmt.Errorf("Use a logo at least %d pixels wide and tall.", spec.MinW)
	}
	if spec.Kind == "cover" && cfg.Width < spec.MinW {
		return Result{}, fmt.Errorf("Use a cover photo at least %d pixels wide.", spec.MinW)
	}
	if spec.Kind == "item" && (cfg.Width < spec.MinW || cfg.Height < spec.MinH) {
		return Result{}, fmt.Errorf("Use a photo at least %d pixels wide and tall.", spec.MinW)
	}

	// Preserve already-optimized WebP uploads once full decode succeeds.
	if ct == "image/webp" && cfg.Width <= spec.MaxW && cfg.Height <= spec.MaxH && len(data) <= MaxPassthroughWebP {
		if _, err := webp.Decode(bytes.NewReader(data)); err != nil {
			return Result{}, errors.New("That WebP image couldn't be read. Try another one.")
		}
		return Result{
			Data:        data,
			Ext:         ".webp",
			ContentType: "image/webp",
			Width:       cfg.Width,
			Height:      cfg.Height,
		}, nil
	}

	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return Result{}, errors.New("That image couldn't be read. Try another one.")
	}

	resized := resizeToFit(img, spec.MaxW, spec.MaxH)
	b := resized.Bounds()

	var buf bytes.Buffer
	if hasAlpha(resized) {
		enc := png.Encoder{CompressionLevel: png.BestCompression}
		if err := enc.Encode(&buf, resized); err != nil {
			return Result{}, errors.New("Could not optimize that image.")
		}
		return Result{
			Data:        buf.Bytes(),
			Ext:         ".png",
			ContentType: "image/png",
			Width:       b.Dx(),
			Height:      b.Dy(),
		}, nil
	}

	q := spec.Quality
	if q <= 0 || q > 100 {
		q = 82
	}
	if err := jpeg.Encode(&buf, resized, &jpeg.Options{Quality: q}); err != nil {
		return Result{}, errors.New("Could not optimize that image.")
	}
	return Result{
		Data:        buf.Bytes(),
		Ext:         ".jpg",
		ContentType: "image/jpeg",
		Width:       b.Dx(),
		Height:      b.Dy(),
	}, nil
}

// ForPDF converts PNG, JPEG, or WebP bytes into a format fpdf can embed directly.
func ForPDF(data []byte) ([]byte, string, bool) {
	if len(data) == 0 {
		return nil, "", false
	}
	switch http.DetectContentType(data) {
	case "image/png":
		return data, "PNG", true
	case "image/jpeg":
		return data, "JPG", true
	case "image/webp":
		img, err := webp.Decode(bytes.NewReader(data))
		if err != nil {
			return nil, "", false
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			return nil, "", false
		}
		return buf.Bytes(), "PNG", true
	default:
		return nil, "", false
	}
}

func resizeToFit(src image.Image, maxW, maxH int) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if (maxW <= 0 || w <= maxW) && (maxH <= 0 || h <= maxH) {
		return src
	}
	scaleW := float64(maxW) / float64(w)
	scaleH := float64(maxH) / float64(h)
	scale := scaleW
	if scaleH < scale {
		scale = scaleH
	}
	nw := int(float64(w)*scale + 0.5)
	nh := int(float64(h)*scale + 0.5)
	if nw < 1 {
		nw = 1
	}
	if nh < 1 {
		nh = 1
	}
	dst := image.NewNRGBA(image.Rect(0, 0, nw, nh))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, b, draw.Over, nil)
	return dst
}

func hasAlpha(img image.Image) bool {
	if op, ok := img.(interface{ Opaque() bool }); ok {
		return !op.Opaque()
	}
	b := img.Bounds()
	for y := b.Min.Y; y < b.Max.Y; y += 2 {
		for x := b.Min.X; x < b.Max.X; x += 2 {
			_, _, _, a := img.At(x, y).RGBA()
			if a < 0xffff {
				return true
			}
		}
	}
	return false
}
