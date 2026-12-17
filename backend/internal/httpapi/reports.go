package httpapi

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

// Monthly reports. Routes are declared in access.go.

func (s *Server) reportMonths(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.ReportMonths(r.Context(), s.actor(r), parseBranchParam(r))
	s.ok(w, out, err)
}

func (s *Server) report(w http.ResponseWriter, r *http.Request) {
	out, err := s.Svc.Report(r.Context(), s.actor(r), chi.URLParam(r, "month"), parseBranchParam(r))
	s.ok(w, out, err)
}

func (s *Server) reportPDF(w http.ResponseWriter, r *http.Request) {
	b, name, err := s.Svc.ReportPDF(r.Context(), s.actor(r), chi.URLParam(r, "month"), parseBranchParam(r))
	if err != nil {
		s.fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	w.Header().Set("Cache-Control", "private, no-store")
	_, _ = w.Write(b)
}

func (s *Server) emailReport(w http.ResponseWriter, r *http.Request) {
	to, err := s.Svc.EmailReport(r.Context(), s.actor(r), chi.URLParam(r, "month"), parseBranchParam(r))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"message": "Sent to " + to + "."})
}
