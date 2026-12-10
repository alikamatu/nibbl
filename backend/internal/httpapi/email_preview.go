package httpapi

import (
	"fmt"
	"html"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/nibbl-menu/nibbl/internal/messaging"
)

// Email previews, for development only: every template filled with sample data.
// GET /dev/emails lists them; /dev/emails/{kind} shows one, ?format=text for plain text.

func (s *Server) previewBrand() messaging.Brand {
	assetURL := s.Cfg.EmailAssetURL
	if assetURL == "" {
		// In browser previews (/dev/emails), prefer local AppBaseURL so uncommitted
		// public/brand/email PNGs render immediately during local development.
		assetURL = s.Cfg.AppBaseURL
	}
	return messaging.Brand{
		AppURL:       s.Cfg.AppBaseURL,
		AssetURL:     assetURL,
		LogoURL:      s.Cfg.EmailLogoURL,
		LogoDarkURL:  s.Cfg.EmailLogoDarkURL,
		SupportEmail: s.Cfg.SupportEmail,
	}
}

func (s *Server) emailPreviews(w http.ResponseWriter, _ *http.Request) {
	var b strings.Builder
	b.WriteString(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nibbl emails</title>` +
		`<style>body{margin:0;background:#F6F8FB;font:15px/1.5 -apple-system,'Segoe UI',sans-serif;color:#0B1F33}main{max-width:760px;margin:0 auto;padding:40px 20px}` +
		`h1{font-size:28px;letter-spacing:-.5px;margin:0 0 6px}p.lead{color:#5B6B7F;margin:0 0 28px}ul{list-style:none;margin:0;padding:0;background:#fff;border:1px solid #DCE4EE;border-radius:20px}` +
		`li+li{border-top:1px solid #DCE4EE}li{display:flex;gap:16px;align-items:center;justify-content:space-between;padding:16px 20px}` +
		`b{display:block}small{color:#5B6B7F}code{font:12px ui-monospace,Menlo,monospace;color:#2E5BFF}a{color:#2E5BFF;font-weight:600;text-decoration:none;white-space:nowrap}</style>` +
		`<main><h1>Nibbl emails</h1><p class="lead">Every email the app sends, with sample data. Development only.</p><ul>`)
	for _, m := range messaging.Samples(s.previewBrand()) {
		fmt.Fprintf(&b, `<li><div><code>%s</code><b>%s</b><small>%s</small></div><div><a href="/dev/emails/%s">HTML</a> · <a href="/dev/emails/%s?format=text">Text</a></div></li>`,
			html.EscapeString(m.Kind), html.EscapeString(m.Subject), html.EscapeString(m.Preheader), m.Kind, m.Kind)
	}
	b.WriteString(`</ul></main>`)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write([]byte(b.String()))
}

func (s *Server) emailPreview(w http.ResponseWriter, r *http.Request) {
	kind := chi.URLParam(r, "kind")
	brand := s.previewBrand()
	for _, m := range messaging.Samples(brand) {
		if m.Kind != kind {
			continue
		}
		h, t := m.Render(brand)
		if r.URL.Query().Get("format") == "text" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = w.Write([]byte("Subject: " + m.Subject + "\n\n" + t))
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(h))
		return
	}
	http.NotFound(w, r)
}
