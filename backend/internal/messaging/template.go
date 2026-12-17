package messaging

import (
	"fmt"
	"html"
	"math"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// DefaultEmailAssetURL is the public HTTPS host used for Nibbl email logo
// assets when AppURL points to localhost during local development.
const DefaultEmailAssetURL = "https://nibbl-indol.vercel.app"

// Brand is what every email needs to link back to Nibbl and load its logo.
type Brand struct {
	AppURL       string // the web app, e.g. https://nibbl.menu; action links point here
	AssetURL     string // public HTTPS origin for email logos (falls back to AppURL or DefaultEmailAssetURL)
	LogoURL      string // optional override for the light-mode Nibbl logo (PNG/JPG; SVGs auto-map to PNG)
	LogoDarkURL  string // optional override for the dark-mode Nibbl logo (PNG/JPG; SVGs auto-map to PNG)
	SupportEmail string
	Now          func() time.Time
}

// Venue carries a restaurant's own brand colours, surface style and logo so
// emails sent on its behalf reflect the restaurant's identity.
type Venue struct {
	Name    string
	LogoURL string // absolute URL or app-relative path like /api/files/...
	Primary string // #RRGGBB (defaults to Nibbl Scan Blue)
	Accent  string // #RRGGBB (defaults to Nibbl Midnight)
	Surface string // "light", "warm", or "dark"
}

// Link turns an app path into an absolute URL.
func (b Brand) Link(path string) string {
	return strings.TrimRight(b.AppURL, "/") + path
}

func (b Brand) year() int {
	if b.Now != nil {
		return b.Now().Year()
	}
	return time.Now().Year()
}

func isLocalURL(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return true
	}
	host := strings.ToLower(u.Hostname())
	return host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "0.0.0.0"
}

// assetBase returns a publicly reachable origin for email image assets.
func (b Brand) assetBase() string {
	if v := strings.TrimRight(strings.TrimSpace(b.AssetURL), "/"); v != "" {
		return v
	}
	if v := strings.TrimRight(strings.TrimSpace(b.AppURL), "/"); v != "" && !isLocalURL(v) {
		return v
	}
	return DefaultEmailAssetURL
}

// emailSafeNibblLogo converts Nibbl SVG logo URLs (which Gmail, Outlook and
// Yahoo block in <img> tags) to their matching email-safe PNG on the same host.
func emailSafeNibblLogo(raw, base string, dark bool) string {
	raw = strings.TrimSpace(raw)
	pngPath := "/brand/email/nibbl-logo.png"
	if dark {
		pngPath = "/brand/email/nibbl-logo-on-dark.png"
	}
	if raw == "" {
		return strings.TrimRight(base, "/") + pngPath
	}
	if strings.HasPrefix(raw, "/") {
		raw = strings.TrimRight(base, "/") + raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return strings.TrimRight(base, "/") + pngPath
	}
	if strings.HasSuffix(strings.ToLower(u.Path), ".svg") {
		return u.Scheme + "://" + u.Host + pngPath
	}
	return raw
}

// nibblLogos returns the light-surface and dark-surface raster PNG URLs for
// the Nibbl wordmark.
func (b Brand) nibblLogos() (lightURL, darkURL string) {
	base := b.assetBase()
	lightSrc := strings.TrimSpace(b.LogoURL)
	darkSrc := strings.TrimSpace(b.LogoDarkURL)
	if darkSrc == "" && lightSrc != "" && strings.HasSuffix(strings.ToLower(lightSrc), ".svg") {
		// If a single SVG link (e.g. nibbl-logo-horizontal-on-dark.svg) was
		// supplied, derive both light and dark PNGs from that same host.
		darkSrc = lightSrc
	}
	return emailSafeNibblLogo(lightSrc, base, false), emailSafeNibblLogo(darkSrc, base, true)
}

// Tone sets the accent style of the kicker above the heading.
type Tone string

const (
	ToneAccount  Tone = "account"
	ToneSuccess  Tone = "success"
	ToneSecurity Tone = "security"
	ToneSupport  Tone = "support"
)

// Message is one branded email, built from blocks so the HTML and the plain
// text always say the same thing.
type Message struct {
	Kind           string // for logs and Resend tags, e.g. verify_email
	Subject        string
	Preheader      string // the preview line inbox lists show after the subject
	Category       string // small label at the top right, e.g. Security
	Tone           Tone
	Eyebrow        string
	Heading        string
	Venue          *Venue // optional restaurant branding (logo, colours, surface style)
	Blocks         []Block
	SignOff        bool
	SignOffAs      string // defaults to "The Nibbl team" when SignOff is true
	Reason         string // why the person got this email
	UnsubscribeURL string // optional one-click unsubscribe link for newsletters/campaigns
	ReplyTo        string
	// Attachments travel with the email, e.g. a monthly report PDF.
	Attachments []Attachment
}

// Attachment is a file sent with an email.
type Attachment struct {
	Filename string
	Content  []byte
}

// Block is one piece of an email body.
type Block interface {
	htmlWith(p emailPalette) string
	text() string
}

// Brand colours, from web/public/brand/design-tokens.json.
const (
	cMidnight = "#0B1F33"
	cBlue     = "#2E5BFF"
	cInk      = "#334155"
	cMuted    = "#64748B"
	cRule     = "#E6EAF0"

	// Zero-latency system font stacks render crisply across Apple Mail, Gmail,
	// Outlook and iOS/Android without waiting on blocked or heavy webfont files.
	fHead = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`
	fBody = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`
	fMono = `ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`
)

var (
	esc      = html.EscapeString
	boldRe   = regexp.MustCompile(`\*\*(.+?)\*\*`)
	emailHex = regexp.MustCompile(`^#?[0-9A-Fa-f]{6}$`)
)

type emailPalette struct {
	customBrand bool
	darkSurface bool
	primary     string
	primaryFg   string
	primaryText string
	accent      string
	accentFg    string
	surfaceBg   string
	rule        string
	t1          string
	t2          string
	t3          string
	warnRule    string
	warnText    string
}

func cleanEmailHex(raw, fallback string) string {
	v := strings.TrimSpace(raw)
	if !emailHex.MatchString(v) {
		return fallback
	}
	return "#" + strings.ToUpper(strings.TrimPrefix(v, "#"))
}

func parseHexRGB(hex string) (float64, float64, float64) {
	c := strings.TrimPrefix(cleanEmailHex(hex, cBlue), "#")
	r, _ := strconv.ParseUint(c[0:2], 16, 8)
	g, _ := strconv.ParseUint(c[2:4], 16, 8)
	b, _ := strconv.ParseUint(c[4:6], 16, 8)
	return float64(r), float64(g), float64(b)
}

func rgbToHex(r, g, b float64) string {
	clamp := func(v float64) int {
		n := int(math.Round(v))
		if n < 0 {
			return 0
		}
		if n > 255 {
			return 255
		}
		return n
	}
	return fmt.Sprintf("#%02X%02X%02X", clamp(r), clamp(g), clamp(b))
}

func mixHex(a, b string, t float64) string {
	r1, g1, b1 := parseHexRGB(a)
	r2, g2, b2 := parseHexRGB(b)
	return rgbToHex(r1+(r2-r1)*t, g1+(g2-g1)*t, b1+(b2-b1)*t)
}

func relLuminance(hex string) float64 {
	r, g, b := parseHexRGB(hex)
	lin := func(c float64) float64 {
		s := c / 255.0
		if s <= 0.03928 {
			return s / 12.92
		}
		return math.Pow((s+0.055)/1.055, 2.4)
	}
	return 0.2126*lin(r) + 0.7152*lin(g) + 0.0722*lin(b)
}

func contrastRatio(a, b string) float64 {
	l1, l2 := relLuminance(a), relLuminance(b)
	if l1 < l2 {
		l1, l2 = l2, l1
	}
	return (l1 + 0.05) / (l2 + 0.05)
}

func readableOn(bg string) string {
	if contrastRatio(bg, "#FFFFFF") >= contrastRatio(bg, cMidnight) {
		return "#FFFFFF"
	}
	return cMidnight
}

func ensureTextContrast(hex, bg string, dark bool) string {
	if contrastRatio(hex, bg) >= 4.5 {
		return hex
	}
	target := cMidnight
	if dark {
		target = "#FFFFFF"
	}
	for i := 1; i <= 14; i++ {
		cand := mixHex(hex, target, float64(i)/16.0)
		if contrastRatio(cand, bg) >= 4.5 {
			return cand
		}
	}
	return target
}

func paletteFor(v *Venue) emailPalette {
	p := emailPalette{
		primary:   cBlue,
		accent:    cMidnight,
		surfaceBg: "#FFFFFF",
		rule:      cRule,
		t1:        cMidnight,
		t2:        cInk,
		t3:        cMuted,
		warnRule:  "#D97706",
		warnText:  "#92400E",
	}
	if v != nil {
		if c := cleanEmailHex(v.Primary, ""); c != "" {
			p.primary = c
			p.customBrand = true
		}
		if a := cleanEmailHex(v.Accent, ""); a != "" {
			p.accent = a
			p.customBrand = true
		}
		switch strings.ToLower(strings.TrimSpace(v.Surface)) {
		case "warm":
			p.surfaceBg = "#FBF8F3"
			p.rule = "#E8DFD1"
			p.t1 = "#1A1512"
			p.t2 = "#433932"
			p.t3 = "#73665B"
		case "dark":
			p.darkSurface = true
			p.surfaceBg = "#0B0F17"
			p.rule = "#1E293B"
			p.t1 = "#F8FAFC"
			p.t2 = "#CBD5E1"
			p.t3 = "#94A3B8"
			p.warnRule = "#F59E0B"
			p.warnText = "#FCD34D"
		}
	}
	p.primaryFg = readableOn(p.primary)
	p.accentFg = readableOn(p.accent)
	p.primaryText = ensureTextContrast(p.primary, p.surfaceBg, p.darkSurface)
	return p
}

func resolveVenueLogoURL(appURL, assetBase, raw string, dark bool) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "/") {
		if strings.HasPrefix(raw, "/brand/") {
			raw = strings.TrimRight(assetBase, "/") + raw
		} else {
			raw = strings.TrimRight(appURL, "/") + raw
		}
	}
	if !strings.HasPrefix(raw, "https://") && !strings.HasPrefix(raw, "http://") {
		return ""
	}
	// Email clients strip SVG images; map Nibbl SVGs to PNG and skip unknown SVGs
	// so the clean monogram fallback renders instead of a broken image icon.
	if strings.HasSuffix(strings.ToLower(raw), ".svg") {
		if strings.Contains(strings.ToLower(raw), "nibbl-") {
			return emailSafeNibblLogo(raw, assetBase, dark)
		}
		return ""
	}
	return raw
}

// rich escapes s, then turns **text** into bold.
func rich(s, strongColor string) string {
	out := boldRe.ReplaceAllString(esc(s), `<strong class="t1" style="font-weight:600;color:`+strongColor+`;">$1</strong>`)
	return strings.ReplaceAll(out, "\n", "<br>")
}

func plain(s string) string { return boldRe.ReplaceAllString(s, "$1") }

// P is a paragraph. **text** is bold.
type P struct {
	Text  string
	Small bool
}

func (p P) htmlWith(pal emailPalette) string {
	size, line, color, class := "15px", "25px", pal.t2, "t2"
	if p.Small {
		size, line, color, class = "13.5px", "21px", pal.t3, "t3"
	}
	return fmt.Sprintf(`<p class="%s" style="margin:0 0 16px;font-family:%s;font-size:%s;line-height:%s;color:%s;">%s</p>`,
		class, fBody, size, line, color, rich(p.Text, pal.t1))
}
func (p P) text() string { return plain(p.Text) }

// Button is a call to action. It renders as a real rounded button in Outlook too.
type Button struct {
	Label     string
	URL       string
	Secondary bool
}

func (b Button) htmlWith(pal emailPalette) string {
	bg, fg, border := pal.primary, pal.primaryFg, pal.primary
	if b.Secondary {
		bg, fg, border = pal.surfaceBg, pal.t1, pal.rule
	}
	u, l := esc(b.URL), esc(b.Label)
	width := 44 + 9*len([]rune(b.Label))
	return fmt.Sprintf(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn" style="margin:12px 0 24px;"><tr>`+
		`<td align="center" bgcolor="%[1]s" style="border-radius:10px;background:%[1]s;border:1px solid %[3]s;">`+
		`<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="%[4]s" style="height:46px;v-text-anchor:middle;width:%[6]dpx;" arcsize="22%%" strokecolor="%[3]s" fillcolor="%[1]s"><w:anchorlock/><center style="color:%[2]s;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">%[5]s</center></v:roundrect><![endif]-->`+
		`<!--[if !mso]><!--><a href="%[4]s" target="_blank" style="display:inline-block;padding:13px 24px;font-family:%[7]s;font-size:15px;line-height:20px;font-weight:600;letter-spacing:-0.01em;color:%[2]s;text-decoration:none;border-radius:10px;">%[5]s</a><!--<![endif]-->`+
		`</td></tr></table>`, bg, fg, border, u, l, width, fBody)
}
func (b Button) text() string { return b.Label + ":\n" + b.URL }

// Buttons puts a main and a quieter button side by side (stacked on phones).
type Buttons struct{ Main, Other Button }

func (b Buttons) htmlWith(pal emailPalette) string {
	other := b.Other
	other.Secondary = true
	return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>` +
		`<td class="stack" style="padding-right:12px;vertical-align:top;">` + b.Main.htmlWith(pal) + `</td>` +
		`<td class="stack" style="vertical-align:top;">` + other.htmlWith(pal) + `</td></tr></table>`
}
func (b Buttons) text() string { return b.Main.text() + "\n\n" + b.Other.text() }

// Fallback prints the link for when a button doesn't work.
type Fallback struct{ URL string }

func (f Fallback) htmlWith(pal emailPalette) string {
	u := esc(f.URL)
	return fmt.Sprintf(`<p class="t3" style="margin:0 0 18px;font-family:%s;font-size:12.5px;line-height:20px;color:%s;">Button not working? Copy and paste this link:<br>`+
		`<a href="%s" target="_blank" style="color:%s;word-break:break-all;text-decoration:underline;">%s</a></p>`, fBody, pal.t3, u, pal.primaryText, u)
}
func (Fallback) text() string { return "" }

// Row is one line of a Details ledger.
type Row struct{ Label, Value string }

// Details is a cardless hairline ledger of label/value pairs.
type Details struct {
	Title string
	Rows  []Row
}

func (d Details) htmlWith(pal emailPalette) string {
	var b strings.Builder
	b.WriteString(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 26px;">`)
	if d.Title != "" {
		b.WriteString(`<tr><td colspan="2" class="t3" style="padding:0 0 10px;font-family:` + fMono + `;font-size:11px;line-height:16px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:` + pal.t3 + `;">` + esc(d.Title) + `</td></tr>`)
	}
	for i, r := range d.Rows {
		border := "border-top:1px solid " + pal.rule + ";"
		if i == len(d.Rows)-1 {
			border += "border-bottom:1px solid " + pal.rule + ";"
		}
		b.WriteString(`<tr>` +
			`<td class="t3 rule dl" style="` + border + `padding:11px 16px 11px 0;width:38%;vertical-align:top;font-family:` + fBody + `;font-size:14px;line-height:20px;color:` + pal.t3 + `;">` + esc(r.Label) + `</td>` +
			`<td class="t1 rule dv" align="right" style="` + border + `padding:11px 0;vertical-align:top;font-family:` + fBody + `;font-size:14px;line-height:20px;font-weight:600;font-variant-numeric:tabular-nums;color:` + pal.t1 + `;word-break:break-word;">` + esc(r.Value) + `</td>` +
			`</tr>`)
	}
	b.WriteString(`</table>`)
	return b.String()
}
func (d Details) text() string {
	var b strings.Builder
	if d.Title != "" {
		b.WriteString(strings.ToUpper(d.Title) + "\n")
	}
	for _, r := range d.Rows {
		b.WriteString(r.Label + ": " + r.Value + "\n")
	}
	return strings.TrimRight(b.String(), "\n")
}

// Step is one item in a numbered list.
type Step struct{ Title, Body string }

// Steps is a cardless editorial numbered checklist.
type Steps []Step

func (s Steps) htmlWith(pal emailPalette) string {
	var b strings.Builder
	b.WriteString(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 24px;">`)
	for i, st := range s {
		top := ""
		padTop := "0"
		if i > 0 {
			top = "border-top:1px solid " + pal.rule + ";"
			padTop = "14px"
		}
		padBottom := "14px"
		if i == len(s)-1 {
			padBottom = "0"
		}
		b.WriteString(fmt.Sprintf(`<tr>`+
			`<td class="rule" style="%swidth:34px;vertical-align:top;padding:%s 0 %s;font-family:%s;font-size:12px;line-height:22px;font-weight:700;letter-spacing:0.5px;color:%s;">%02d</td>`+
			`<td class="rule" style="%svertical-align:top;padding:%s 0 %s;">`+
			`<p class="t1" style="margin:0 0 2px;font-family:%s;font-size:15px;line-height:22px;font-weight:600;color:%s;">%s</p>`+
			`<p class="t3" style="margin:0;font-family:%s;font-size:14px;line-height:21px;color:%s;">%s</p></td></tr>`,
			top, padTop, padBottom, fMono, pal.primaryText, i+1,
			top, padTop, padBottom,
			fBody, pal.t1, esc(st.Title), fBody, pal.t3, rich(st.Body, pal.t1)))
	}
	b.WriteString(`</table>`)
	return b.String()
}
func (s Steps) text() string {
	var b strings.Builder
	for i, st := range s {
		b.WriteString(fmt.Sprintf("%d. %s\n   %s\n", i+1, st.Title, plain(st.Body)))
	}
	return strings.TrimRight(b.String(), "\n")
}

// Callout is a cardless editorial note with a crisp left accent rule.
type Callout struct {
	Warn bool
	Text string // **bold** allowed
}

func (c Callout) htmlWith(pal emailPalette) string {
	bar, fg, strong := pal.primary, pal.t2, pal.t1
	if c.Warn {
		bar, fg, strong = pal.warnRule, pal.warnText, pal.warnText
	}
	return fmt.Sprintf(`<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 24px;"><tr>`+
		`<td style="border-left:2px solid %s;padding:2px 0 2px 16px;font-family:%s;font-size:14px;line-height:22px;color:%s;">%s</td>`+
		`</tr></table>`, bar, fBody, fg, rich(c.Text, strong))
}
func (c Callout) text() string { return plain(c.Text) }

// Quote shows someone's own words, such as a support message.
type Quote struct{ Label, Text string }

func (q Quote) htmlWith(pal emailPalette) string {
	return fmt.Sprintf(`<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 24px;"><tr>`+
		`<td class="rule" style="border-left:2px solid %s;padding:2px 0 2px 16px;">`+
		`<p class="t3" style="margin:0 0 6px;font-family:%s;font-size:11px;line-height:16px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:%s;">%s</p>`+
		`<p class="t1" style="margin:0;font-family:%s;font-size:14.5px;line-height:23px;color:%s;">%s</p></td></tr></table>`,
		pal.rule, fMono, pal.t3, esc(q.Label), fBody, pal.t1, strings.ReplaceAll(esc(q.Text), "\n", "<br>"))
}
func (q Quote) text() string {
	lines := strings.Split(q.Text, "\n")
	for i, l := range lines {
		lines[i] = "> " + l
	}
	return strings.ToUpper(q.Label) + "\n" + strings.Join(lines, "\n")
}

// Code displays a prominent monospace verification or coupon code framed by
// clean hairlines.
type Code struct {
	Label string
	Value string
}

func (c Code) htmlWith(pal emailPalette) string {
	var b strings.Builder
	b.WriteString(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 24px;"><tr>` +
		`<td class="rule" align="left" style="border-top:1px solid ` + pal.rule + `;border-bottom:1px solid ` + pal.rule + `;padding:20px 0;">`)
	if c.Label != "" {
		b.WriteString(`<p class="t3" style="margin:0 0 6px;font-family:` + fMono + `;font-size:11px;line-height:16px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:` + pal.t3 + `;">` + esc(c.Label) + `</p>`)
	}
	b.WriteString(`<p style="margin:0;font-family:` + fMono + `;font-size:34px;line-height:40px;font-weight:700;letter-spacing:0.22em;font-variant-numeric:tabular-nums;color:` + pal.primaryText + `;">` + esc(c.Value) + `</p>`)
	b.WriteString(`</td></tr></table>`)
	return b.String()
}
func (c Code) text() string {
	if c.Label != "" {
		return strings.ToUpper(c.Label) + ": " + c.Value
	}
	return c.Value
}

// Divider is a thin hairline rule between sections.
type Divider struct{}

func (Divider) htmlWith(pal emailPalette) string {
	return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 24px;"><tr><td class="rule" style="border-top:1px solid ` + pal.rule + `;font-size:0;line-height:0;">&nbsp;</td></tr></table>`
}
func (Divider) text() string { return "—" }

func eyebrowStyle(t Tone, pal emailPalette) (dot, fg string) {
	switch t {
	case ToneSuccess:
		if pal.customBrand {
			return pal.primary, pal.primaryText
		}
		if pal.darkSurface {
			return "#34D399", "#6EE7B7"
		}
		return "#16A34A", "#15803D"
	case ToneSecurity:
		if pal.darkSurface {
			return "#F59E0B", "#FCD34D"
		}
		return "#D97706", "#B45309"
	case ToneSupport:
		return "", pal.t3
	default:
		return pal.primary, pal.primaryText
	}
}

// preheaderPad stops inbox previews from pulling in body text after the preheader.
var preheaderPad = strings.Repeat("&#847;&zwnj;&nbsp;", 28)

// Render returns the cardless, email-client-optimized HTML and plain-text bodies.
func (m Message) Render(b Brand) (htmlBody, textBody string) {
	app := strings.TrimRight(b.AppURL, "/")
	assetBase := b.assetBase()
	lightLogo, darkLogo := b.nibblLogos()
	pal := paletteFor(m.Venue)
	dot, kickerFg := eyebrowStyle(m.Tone, pal)
	hasVenue := m.Venue != nil && strings.TrimSpace(m.Venue.Name) != ""
	venueLogo := ""
	if hasVenue {
		venueLogo = resolveVenueLogoURL(app, assetBase, m.Venue.LogoURL, pal.darkSurface)
	}

	var h strings.Builder
	h.WriteString(`<!DOCTYPE html><html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head>` +
		`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
		`<meta name="x-apple-disable-message-reformatting">` +
		`<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">` +
		`<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">` +
		`<title>` + esc(m.Subject) + `</title>` +
		`<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->` +
		`<style>` +
		`body{margin:0!important;padding:0!important;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}` +
		`table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}` +
		`img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;}` +
		`a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;}` +
		`u + #body a{color:inherit;text-decoration:none;}` +
		`@media (max-width:600px){.wrap{padding:28px 20px 44px!important;}` +
		`.h1{font-size:24px!important;line-height:31px!important;}` +
		`.stack{display:block!important;width:100%!important;padding-right:0!important;}` +
		`.btn{width:100%!important;}.btn a{display:block!important;text-align:center!important;}` +
		`.dl{display:block!important;width:auto!important;padding:10px 0 0!important;border-bottom:0!important;}` +
		`.dv{display:block!important;text-align:left!important;padding:2px 0 10px!important;border-top:0!important;}}` +
		`@media (prefers-color-scheme:dark){` +
		`.surface{background:#0B0F17!important;}` +
		`.t1{color:#F8FAFC!important;}.t2{color:#CBD5E1!important;}.t3{color:#94A3B8!important;}` +
		`.rule{border-color:#1E293B!important;}` +
		`.logo-l{display:none!important;}.logo-d{display:block!important;max-height:none!important;overflow:visible!important;}}` +
		`[data-ogsb] .surface{background:#0B0F17!important;}` +
		`[data-ogsc] .t1{color:#F8FAFC!important;}[data-ogsc] .t2{color:#CBD5E1!important;}[data-ogsc] .t3{color:#94A3B8!important;}` +
		`</style></head>`)
	h.WriteString(`<body id="body" class="surface" style="margin:0;padding:0;background:` + pal.surfaceBg + `;">`)
	h.WriteString(`<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">` + esc(m.Preheader) + preheaderPad + `</div>`)

	// Full-bleed razor-thin brand accent hairline at the very top.
	h.WriteString(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="` + pal.primary + `" style="height:3px;background:` + pal.primary + `;font-size:0;line-height:0;">&nbsp;</td></tr></table>`)

	// Seamless cardless canvas + centered 560px editorial column.
	h.WriteString(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="surface" style="background:` + pal.surfaceBg + `;"><tr><td align="center" class="wrap" style="padding:36px 24px 52px;">`)
	h.WriteString(`<!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->`)
	h.WriteString(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;margin:0 auto;">`)

	// Header row separated by a single hairline.
	h.WriteString(`<tr><td class="rule" style="padding:0 0 22px;border-bottom:1px solid ` + pal.rule + `;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`)
	if hasVenue {
		vName := strings.TrimSpace(m.Venue.Name)
		initial := strings.ToUpper(string([]rune(vName)[0]))
		h.WriteString(`<td align="left" style="vertical-align:middle;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`)
		if venueLogo != "" {
			h.WriteString(`<td style="vertical-align:middle;padding-right:12px;"><img src="` + esc(venueLogo) + `" width="34" height="34" alt="` + esc(vName) + `" style="display:block;width:34px;height:34px;border-radius:9px;object-fit:cover;border:1px solid ` + pal.rule + `;background:#FFFFFF;font-family:` + fHead + `;font-size:13px;font-weight:700;color:` + pal.t1 + `;"></td>`)
		} else {
			h.WriteString(`<td align="center" bgcolor="` + pal.primary + `" style="vertical-align:middle;width:34px;height:34px;border-radius:9px;background:` + pal.primary + `;font-family:` + fHead + `;font-size:16px;line-height:34px;font-weight:700;color:` + pal.primaryFg + `;">` + esc(initial) + `</td><td style="width:12px;font-size:0;">&nbsp;</td>`)
		}
		h.WriteString(`<td style="vertical-align:middle;"><span class="t1" style="font-family:` + fHead + `;font-size:16px;line-height:20px;font-weight:700;letter-spacing:-0.02em;color:` + pal.t1 + `;">` + esc(vName) + `</span></td></tr></table></td>`)
	} else {
		h.WriteString(`<td align="left" style="vertical-align:middle;"><a href="` + esc(app) + `" target="_blank" style="text-decoration:none;">` +
			renderDualLogo(lightLogo, darkLogo, pal.darkSurface, 102, 30, pal.t1) +
			`</a></td>`)
	}
	if m.Category != "" {
		h.WriteString(`<td align="right" class="t3" style="vertical-align:middle;font-family:` + fMono + `;font-size:11px;line-height:16px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:` + pal.t3 + `;">` + esc(m.Category) + `</td>`)
	}
	h.WriteString(`</tr></table></td></tr>`)

	// Editorial heading block.
	h.WriteString(`<tr><td style="padding:32px 0 8px;">`)
	if m.Eyebrow != "" {
		dotHTML := ""
		if dot != "" {
			dotHTML = `<span style="display:inline-block;width:6px;height:6px;border-radius:999px;background:` + dot + `;margin-right:7px;vertical-align:1px;">&nbsp;</span>`
		}
		h.WriteString(`<p style="margin:0 0 10px;font-family:` + fMono + `;font-size:11px;line-height:16px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:` + kickerFg + `;">` + dotHTML + esc(m.Eyebrow) + `</p>`)
	}
	h.WriteString(`<h1 class="h1 t1" style="margin:0;font-family:` + fHead + `;font-size:28px;line-height:35px;font-weight:700;letter-spacing:-0.028em;color:` + pal.t1 + `;">` + esc(m.Heading) + `</h1>`)
	h.WriteString(`</td></tr>`)

	// Main body blocks.
	h.WriteString(`<tr><td style="padding:18px 0 16px;">`)
	for _, blk := range m.Blocks {
		h.WriteString(blk.htmlWith(pal))
	}
	signName := m.SignOffAs
	if signName == "" {
		signName = "The Nibbl team"
	}
	if m.SignOff {
		h.WriteString(`<p class="t2" style="margin:12px 0 8px;font-family:` + fBody + `;font-size:15px;line-height:24px;color:` + pal.t2 + `;">Thanks,<br><strong class="t1" style="font-weight:600;color:` + pal.t1 + `;">` + esc(signName) + `</strong></p>`)
	}
	h.WriteString(`</td></tr>`)

	// Cardless hairline footer.
	link := func(label, path string) string {
		return `<a href="` + esc(app+path) + `" target="_blank" class="t3" style="color:` + pal.t3 + `;text-decoration:underline;">` + label + `</a>`
	}
	foot := `font-family:` + fBody + `;font-size:12px;line-height:19px;color:` + pal.t3 + `;`
	h.WriteString(`<tr><td class="rule" style="padding:26px 0 0;border-top:1px solid ` + pal.rule + `;">`)
	if hasVenue {
		h.WriteString(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;"><tr>` +
			`<td style="vertical-align:middle;padding-right:8px;font-family:` + fMono + `;font-size:10px;line-height:14px;letter-spacing:1.1px;text-transform:uppercase;color:` + pal.t3 + `;">Powered by</td>` +
			`<td style="vertical-align:middle;"><a href="` + esc(app) + `" target="_blank" style="text-decoration:none;">` +
			renderDualLogo(lightLogo, darkLogo, pal.darkSurface, 66, 19, pal.t1) +
			`</a></td></tr></table>`)
	}
	footLinks := link("Help", "/support") + ` &nbsp;·&nbsp; ` + link("Privacy", "/privacy") + ` &nbsp;·&nbsp; ` + link("Terms", "/terms")
	if m.UnsubscribeURL != "" {
		footLinks += ` &nbsp;·&nbsp; <a href="` + esc(m.UnsubscribeURL) + `" target="_blank" class="t3" style="color:` + pal.t3 + `;text-decoration:underline;">Unsubscribe</a>`
	}
	h.WriteString(`<p class="t3" style="margin:0 0 10px;` + foot + `font-size:12.5px;">` + footLinks + `</p>`)
	if m.Reason != "" {
		h.WriteString(`<p class="t3" style="margin:0 0 10px;` + foot + `">` + rich(m.Reason, pal.t1) + `</p>`)
	}
	h.WriteString(`<p class="t3" style="margin:0 0 8px;` + foot + `">Nibbl will never ask for your password, card number or bank details by email.</p>`)
	h.WriteString(fmt.Sprintf(`<p class="t3" style="margin:0;%s">© %d Nibbl · QR menus and ordering for restaurants</p>`, foot, b.year()))
	h.WriteString(`</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`)

	// Plain text.
	var t strings.Builder
	t.WriteString(m.Heading + "\n" + strings.Repeat("=", len([]rune(m.Heading))) + "\n\n")
	for _, blk := range m.Blocks {
		if s := blk.text(); s != "" {
			t.WriteString(s + "\n\n")
		}
	}
	if m.SignOff {
		t.WriteString("Thanks,\n" + signName + "\n\n")
	}
	t.WriteString("--\n")
	if m.Reason != "" {
		t.WriteString(plain(m.Reason) + "\n")
	}
	t.WriteString("Nibbl will never ask for your password, card number or bank details by email.\n")
	if m.UnsubscribeURL != "" {
		t.WriteString("Unsubscribe: " + m.UnsubscribeURL + "\n")
	}
	t.WriteString(fmt.Sprintf("Help: %s/support · Privacy: %s/privacy · Terms: %s/terms\n", app, app, app))
	return h.String(), t.String()
}

// renderDualLogo outputs the Nibbl horizontal PNG with crisp alt-text styling
// and automatic dark-mode swapping.
func renderDualLogo(lightURL, darkURL string, forceDark bool, w, h int, altColor string) string {
	altStyle := fmt.Sprintf("display:block;width:%dpx;height:auto;border:0;font-family:%s;font-size:19px;font-weight:700;letter-spacing:-0.03em;color:%s;", w, fHead, altColor)
	if forceDark || lightURL == darkURL {
		src := lightURL
		if forceDark {
			src = darkURL
		}
		return fmt.Sprintf(`<img src="%s" width="%d" height="%d" alt="Nibbl" style="%s">`, esc(src), w, h, altStyle)
	}
	darkAltStyle := fmt.Sprintf("display:block;width:%dpx;height:auto;border:0;font-family:%s;font-size:19px;font-weight:700;letter-spacing:-0.03em;color:#FFFFFF;", w, fHead)
	return fmt.Sprintf(
		`<img class="logo-l" src="%s" width="%d" height="%d" alt="Nibbl" style="%s">`+
			`<div class="logo-d" style="display:none;max-height:0;overflow:hidden;mso-hide:all;"><img src="%s" width="%d" height="%d" alt="Nibbl" style="%s"></div>`,
		esc(lightURL), w, h, altStyle,
		esc(darkURL), w, h, darkAltStyle,
	)
}
