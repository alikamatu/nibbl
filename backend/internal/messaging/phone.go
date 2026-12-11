package messaging

import "strings"

// NormalizePhone converts a guest phone number into international E.164 digits
// without a leading "+" (e.g. "024 123 4567" with defaultCountry "233" ->
// "233241234567"). Both Arkesel v2 and Meta WhatsApp Cloud API accept this format.
func NormalizePhone(raw, defaultCountry string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	hasPlus := strings.HasPrefix(raw, "+")
	var digits strings.Builder
	digits.Grow(len(raw))
	for _, r := range raw {
		if r >= '0' && r <= '9' {
			digits.WriteRune(r)
		}
	}
	s := digits.String()
	if s == "" {
		return ""
	}
	if strings.HasPrefix(s, "00") && len(s) > 4 {
		return s[2:]
	}
	if hasPlus {
		return s
	}
	cc := digitsOnly(defaultCountry)
	if cc == "" {
		cc = "233"
	}
	// Local format starting with 0 (e.g. 0241234567 in Ghana, 080... in Nigeria).
	if strings.HasPrefix(s, "0") && len(s) >= 9 && len(s) <= 11 {
		return cc + s[1:]
	}
	// 9-digit local Ghana number missing the leading 0 (e.g. 241234567).
	if cc == "233" && len(s) == 9 && !strings.HasPrefix(s, "233") {
		return cc + s
	}
	return s
}

func digitsOnly(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}
