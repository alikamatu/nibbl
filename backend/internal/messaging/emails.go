package messaging

import (
	"fmt"
	"net/url"
	"strings"
	"time"
)

// Person is who an email is for.
type Person struct{ Name, Email string }

// First is the name to greet them by.
func (p Person) First() string {
	if f := strings.Fields(p.Name); len(f) > 0 {
		return f[0]
	}
	return "there"
}

// Origin is where an account change came from, shown in security emails.
type Origin struct {
	At        time.Time
	IP        string
	UserAgent string
}

func (o Origin) rows() []Row {
	rows := []Row{{"When", When(o.At)}}
	if d := Device(o.UserAgent); d != "" {
		rows = append(rows, Row{"Device", d})
	}
	if o.IP != "" {
		rows = append(rows, Row{"IP address", o.IP})
	}
	return rows
}

// When formats a time the way security emails show it: "Wed 9 Dec 2026, 22:58 UTC".
func When(t time.Time) string {
	if t.IsZero() {
		t = time.Now()
	}
	return t.UTC().Format("Mon 2 Jan 2006, 15:04 UTC")
}

// Device turns a User-Agent into words like "Chrome on macOS".
func Device(ua string) string {
	if ua == "" {
		return ""
	}
	l := strings.ToLower(ua)
	browser := ""
	switch {
	case strings.Contains(l, "edg/"):
		browser = "Edge"
	case strings.Contains(l, "opr/") || strings.Contains(l, "opera"):
		browser = "Opera"
	case strings.Contains(l, "samsungbrowser"):
		browser = "Samsung Internet"
	case strings.Contains(l, "firefox/") || strings.Contains(l, "fxios"):
		browser = "Firefox"
	case strings.Contains(l, "crios") || strings.Contains(l, "chrome/"):
		browser = "Chrome"
	case strings.Contains(l, "safari/"):
		browser = "Safari"
	case strings.Contains(l, "curl") || strings.Contains(l, "go-http") || strings.Contains(l, "python"):
		browser = "A script"
	}
	osName := ""
	switch {
	case strings.Contains(l, "iphone"):
		osName = "iPhone"
	case strings.Contains(l, "ipad"):
		osName = "iPad"
	case strings.Contains(l, "android"):
		osName = "Android"
	case strings.Contains(l, "windows"):
		osName = "Windows"
	case strings.Contains(l, "mac os x") || strings.Contains(l, "macintosh"):
		osName = "macOS"
	case strings.Contains(l, "cros"):
		osName = "ChromeOS"
	case strings.Contains(l, "linux"):
		osName = "Linux"
	}
	switch {
	case browser != "" && osName != "":
		return browser + " on " + osName
	case browser != "":
		return browser
	case osName != "":
		return osName
	}
	return "Unknown device"
}

var roleBlurbs = map[string]string{
	"owner":   "You can change everything: menu, tables, team, plans and payouts.",
	"manager": "You'll run the floor: orders, tables, menu, coupons and guest feedback.",
	"waiter":  "You'll see new orders and table calls as they come in, and settle bills.",
	"kitchen": "You'll see orders the moment guests place them and mark them ready.",
	"rider":   "You'll see the deliveries assigned to you, with the address and the customer's number.",
}

// VerifyEmail asks someone to confirm their address after signing up or changing it.
func (b Brand) VerifyEmail(to Person, restaurant, link string, changed bool) Message {
	intro := fmt.Sprintf("Hi %s, thanks for creating a Nibbl account for **%s**. Confirm that **%s** is your email and we'll take you straight to setup.", to.First(), restaurant, to.Email)
	if changed {
		intro = fmt.Sprintf("Hi %s, you asked to use **%s** for your Nibbl account. Confirm it's yours to finish the change.", to.First(), to.Email)
	}
	return Message{
		Kind:      "verify_email",
		Subject:   "Confirm your email for Nibbl",
		Preheader: fmt.Sprintf("Confirm %s to finish setting up %s. The link works for 24 hours.", to.Email, restaurant),
		Category:  "Account",
		Tone:      ToneAccount,
		Eyebrow:   "One last step",
		Heading:   "Confirm your email address",
		Blocks: []Block{
			P{Text: intro},
			Button{Label: "Confirm email address", URL: link},
			P{Text: "This link expires in **24 hours** and works once.", Small: true},
			Fallback{URL: link},
		},
		Reason: fmt.Sprintf("You received this because %s was used to sign up for Nibbl. If that wasn't you, ignore this email and the account won't be activated.", to.Email),
	}
}

// Welcome greets a new owner once their email is confirmed.
func (b Brand) Welcome(to Person, restaurant string) Message {
	setup := b.Link("/onboarding")
	return Message{
		Kind:      "welcome",
		Subject:   fmt.Sprintf("Welcome to Nibbl, %s", to.First()),
		Preheader: fmt.Sprintf("Four short steps and %s is ready for its first QR order.", restaurant),
		Category:  "Welcome",
		Tone:      ToneSuccess,
		Eyebrow:   "Email confirmed",
		Heading:   fmt.Sprintf("Welcome to Nibbl, %s.", to.First()),
		Blocks: []Block{
			P{Text: fmt.Sprintf("**%s** is on Nibbl. Guests will scan, order and pay from their own phone, with no app to download. Here's the quickest way to your first order:", restaurant)},
			Steps{
				{"Add your brand", "Upload your logo and pick your colours so the menu looks like yours."},
				{"Build your menu", "Add dishes, prices and photos. Changes reach guests instantly."},
				{"Print your table QR codes", "Each table gets its own code, so every order arrives with its table number."},
				{"Invite your team", "Waiters and the kitchen get their own logins and the same live board."},
			},
			Button{Label: "Finish setting up", URL: setup},
			Details{Title: "Your account", Rows: []Row{
				{"Restaurant", restaurant},
				{"Sign-in email", to.Email},
				{"Sign in at", strings.TrimPrefix(strings.TrimPrefix(b.Link("/login"), "https://"), "http://")},
			}},
			P{Text: "Questions, or want a hand setting up? Just reply to this email. A real person on our team will answer."},
		},
		SignOff: true,
		Reason:  fmt.Sprintf("You received this because you created a Nibbl account with %s.", to.Email),
		ReplyTo: b.SupportEmail,
	}
}

// PasswordReset sends a one-hour link to choose a new password.
func (b Brand) PasswordReset(to Person, link string, from Origin) Message {
	return Message{
		Kind:      "password_reset",
		Subject:   "Reset your Nibbl password",
		Preheader: "This link expires in 1 hour. If you didn't ask for it, you can ignore this email.",
		Category:  "Security",
		Tone:      ToneSecurity,
		Eyebrow:   "Password reset",
		Heading:   "Reset your password",
		Blocks: []Block{
			P{Text: fmt.Sprintf("Hi %s, we got a request to reset the password for **%s**. Choose a new one with the button below.", to.First(), to.Email)},
			Button{Label: "Choose a new password", URL: link},
			P{Text: "For your security, this link expires in **1 hour** and works once. Saving a new password signs you out on every other device.", Small: true},
			Details{Title: "Request details", Rows: from.rows()},
			Callout{Warn: true, Text: "**Didn't ask for this?** You can safely ignore this email. Your password stays the same unless someone uses this link to choose a new one."},
			Fallback{URL: link},
		},
		Reason: fmt.Sprintf("You received this because someone asked to reset the password for %s on Nibbl.", to.Email),
	}
}

// PasswordChanged is the security notice after any password change.
func (b Brand) PasswordChanged(to Person, from Origin, viaReset bool) Message {
	how := "Changed in Account & security"
	if viaReset {
		how = "Reset with an email link"
	}
	rows := append(from.rows(), Row{"How", how})
	return Message{
		Kind:      "password_changed",
		Subject:   "Your Nibbl password was changed",
		Preheader: "If this was you, there's nothing to do. If not, secure your account now.",
		Category:  "Security",
		Tone:      ToneSecurity,
		Eyebrow:   "Security alert",
		Heading:   "Your password was changed",
		Blocks: []Block{
			P{Text: fmt.Sprintf("Hi %s, the password for **%s** was just changed. To keep your account safe, we signed you out on every other device.", to.First(), to.Email)},
			Details{Title: "What happened", Rows: rows},
			P{Text: "**Was this you?** Then you're all set. There's nothing else to do."},
			Callout{Warn: true, Text: "**Not you?** Reset your password right away, then reply to this email so we can help secure your restaurant's account."},
			Button{Label: "Secure my account", URL: b.Link("/forgot-password")},
		},
		Reason:  fmt.Sprintf("This security notice is sent to %s whenever its password changes. You can't turn it off.", to.Email),
		ReplyTo: b.SupportEmail,
	}
}

// AccountLocked tells someone sign-in was paused after too many wrong passwords.
func (b Brand) AccountLocked(to Person, attempts int, pause time.Duration, from Origin) Message {
	mins := int(pause.Minutes())
	return Message{
		Kind:      "account_locked",
		Subject:   fmt.Sprintf("Sign-in to Nibbl paused for %d minutes", mins),
		Preheader: fmt.Sprintf("%d wrong passwords in a row. If this wasn't you, reset your password.", attempts),
		Category:  "Security",
		Tone:      ToneSecurity,
		Eyebrow:   "Security alert",
		Heading:   "We paused sign-in to protect your account",
		Blocks: []Block{
			P{Text: fmt.Sprintf("Hi %s, someone entered the wrong password for **%s** %d times in a row, so we've paused sign-in for **%d minutes**.", to.First(), to.Email, attempts, mins)},
			Details{Title: "Last attempt", Rows: from.rows()},
			P{Text: "If that was you, wait and try again, or reset your password to get back in straight away."},
			Button{Label: "Reset my password", URL: b.Link("/forgot-password")},
			Callout{Text: "**Not you?** Your account is safe. Nobody got in. Resetting your password now makes sure it stays that way."},
		},
		Reason:  fmt.Sprintf("This security notice is sent to %s when sign-in is paused.", to.Email),
		ReplyTo: b.SupportEmail,
	}
}

// StaffInvite invites someone to join a restaurant's team. They open the
// link, choose their own password and are signed in. roleKey picks the short
// description for built-in roles; custom roles show just their name.
func (b Brand) StaffInvite(to Person, restaurant, roleName, roleKey string, by Person, link string, expires time.Time) Message {
	blocks := []Block{
		P{Text: fmt.Sprintf("Hi %s, %s has invited you to join **%s** on Nibbl, where the team sees orders, table calls and receipts as they happen.", to.First(), by.Name, restaurant)},
		Details{Title: "Your invitation", Rows: []Row{
			{"Restaurant", restaurant},
			{"Role", roleName},
			{"Sign-in email", to.Email},
			{"Invited by", by.Name},
		}},
	}
	if blurb := roleBlurbs[roleKey]; blurb != "" {
		blocks = append(blocks, P{Text: blurb})
	}
	blocks = append(blocks,
		Button{Label: "Accept invitation", URL: link},
		Fallback{URL: link},
		Callout{Text: fmt.Sprintf("This link works once and expires on %s. If it runs out, ask %s to send a new one.", When(expires), by.First())},
	)
	return Message{
		Kind:      "staff_invite",
		Subject:   fmt.Sprintf("%s invited you to join %s on Nibbl", by.First(), restaurant),
		Preheader: fmt.Sprintf("Join as %s. Choose your password and you're in.", roleName),
		Category:  "Team",
		Tone:      ToneAccount,
		Eyebrow:   "Team invitation",
		Heading:   fmt.Sprintf("Join %s on Nibbl", restaurant),
		Blocks:    blocks,
		SignOff:   true,
		SignOffAs: fmt.Sprintf("The %s team", restaurant),
		Reason:    fmt.Sprintf("You received this because %s invited %s to %s on Nibbl. If you weren't expecting it, you can ignore this email: nothing happens unless you accept.", by.Name, to.Email, restaurant),
		ReplyTo:   b.SupportEmail,
	}
}

// GuestOTP sends a 6-digit verification code when a guest claims a coupon or links their email at a table.
func (b Brand) GuestOTP(restaurant, code string) Message {
	if strings.TrimSpace(restaurant) == "" {
		restaurant = "Nibbl"
	}
	return Message{
		Kind:      "guest_otp",
		Subject:   fmt.Sprintf("Your %s verification code: %s", restaurant, code),
		Preheader: fmt.Sprintf("Enter %s at your table to continue. Expires in 10 minutes.", code),
		Category:  "Verification",
		Tone:      ToneAccount,
		Eyebrow:   "One-time code",
		Heading:   "Your verification code",
		Blocks: []Block{
			P{Text: fmt.Sprintf("Enter this code on your phone to continue at **%s**:", restaurant)},
			Code{Label: "Verification code", Value: code},
			P{Text: "This code expires in **10 minutes** and works once.", Small: true},
			Callout{Text: "Didn't request a code? You can safely ignore this email."},
		},
		Reason: fmt.Sprintf("You received this because someone entered this email at %s to claim a coupon or receipt.", restaurant),
	}
}

// GuestReceipt sends a restaurant-branded digital receipt link to a guest.
func (b Brand) GuestReceipt(to Person, restaurant, receiptNumber, tableLabel, totalFormatted, link, unsubURL string) Message {
	rows := []Row{
		{"Restaurant", restaurant},
		{"Receipt", receiptNumber},
	}
	if tableLabel != "" {
		rows = append(rows, Row{"Table", tableLabel})
	}
	if totalFormatted != "" {
		rows = append(rows, Row{"Total paid", totalFormatted})
	}
	return Message{
		Kind:      "guest_receipt",
		Subject:   fmt.Sprintf("Your receipt from %s (%s)", restaurant, receiptNumber),
		Preheader: fmt.Sprintf("Thanks for dining at %s. View or download your receipt %s.", restaurant, receiptNumber),
		Category:  "Receipt",
		Tone:      ToneSuccess,
		Eyebrow:   "Digital receipt",
		Heading:   fmt.Sprintf("Thanks for dining at %s", restaurant),
		Blocks: []Block{
			P{Text: fmt.Sprintf("Hi %s, here's your digital receipt from **%s**. You can view it anytime or download a PDF copy.", to.First(), restaurant)},
			Details{Title: "Receipt summary", Rows: rows},
			Button{Label: "View receipt", URL: link},
			Fallback{URL: link},
		},
		SignOff:        true,
		SignOffAs:      fmt.Sprintf("The %s team", restaurant),
		Reason:         fmt.Sprintf("You received this receipt because you dined at %s.", restaurant),
		UnsubscribeURL: unsubURL,
	}
}

// CampaignNewsletter renders a restaurant's newsletter, offer, or guest campaign
// email with its logo, brand colors, and one-click unsubscribe.
func (b Brand) CampaignNewsletter(to Person, restaurant, title, bodyText, ctaLabel, ctaURL, unsubURL string) Message {
	subject := strings.TrimSpace(title)
	if subject == "" {
		subject = fmt.Sprintf("News from %s", restaurant)
	}
	blocks := []Block{}
	for _, para := range strings.Split(strings.TrimSpace(bodyText), "\n\n") {
		para = strings.TrimSpace(para)
		if para != "" {
			blocks = append(blocks, P{Text: para})
		}
	}
	if ctaURL != "" {
		if ctaLabel == "" {
			ctaLabel = "Visit " + restaurant
		}
		blocks = append(blocks, Button{Label: ctaLabel, URL: ctaURL}, Fallback{URL: ctaURL})
	}
	return Message{
		Kind:           "campaign",
		Subject:        subject,
		Preheader:      firstLine(bodyText),
		Category:       "Newsletter",
		Tone:           ToneAccount,
		Eyebrow:        restaurant,
		Heading:        subject,
		Blocks:         blocks,
		SignOff:        true,
		SignOffAs:      fmt.Sprintf("The %s team", restaurant),
		Reason:         fmt.Sprintf("You received this because you opted in to offers and updates from %s.", restaurant),
		UnsubscribeURL: unsubURL,
	}
}

// GuestWinback renders a branded return-visit / coupon reminder email for a guest.
func (b Brand) GuestWinback(to Person, restaurant, stage, bodyText, couponCode, link, unsubURL string) Message {
	subject := fmt.Sprintf("A little something from %s", restaurant)
	eyebrow := "Thank you"
	heading := fmt.Sprintf("We'd love to see you again, %s", to.First())
	switch stage {
	case "winback.day1":
		subject = fmt.Sprintf("Your next-visit treat from %s", restaurant)
		eyebrow = "Saved for next time"
		heading = fmt.Sprintf("Thanks for visiting %s", restaurant)
	case "winback.day7":
		subject = fmt.Sprintf("Your %s coupon is still waiting", restaurant)
		eyebrow = "Coupon reminder"
		heading = fmt.Sprintf("Your treat at %s is waiting", restaurant)
	case "winback.day21":
		subject = fmt.Sprintf("We miss you at %s", restaurant)
		eyebrow = "Come back soon"
		heading = fmt.Sprintf("A welcome-back treat from %s", restaurant)
	}
	blocks := []Block{P{Text: bodyText}}
	if couponCode != "" {
		blocks = append(blocks, Code{Label: "Coupon code", Value: couponCode})
	}
	if link != "" {
		blocks = append(blocks, Button{Label: "View my coupon", URL: link}, Fallback{URL: link})
	}
	return Message{
		Kind:           "winback",
		Subject:        subject,
		Preheader:      firstLine(bodyText),
		Category:       "Offers",
		Tone:           ToneSuccess,
		Eyebrow:        eyebrow,
		Heading:        heading,
		Blocks:         blocks,
		SignOff:        true,
		SignOffAs:      fmt.Sprintf("The %s team", restaurant),
		Reason:         fmt.Sprintf("You received this because you opted in to offers and updates from %s.", restaurant),
		UnsubscribeURL: unsubURL,
	}
}

// SupportReceived is the automatic reply to someone who used the contact form.
func (b Brand) SupportReceived(to Person, ref, topic, message string, at time.Time) Message {
	return Message{
		Kind:      "support_received",
		Subject:   fmt.Sprintf("We got your message [#%s]", ref),
		Preheader: "Thanks for getting in touch. We usually reply within one working day.",
		Category:  "Support",
		Tone:      ToneSupport,
		Eyebrow:   "Request #" + ref,
		Heading:   "We've got your message",
		Blocks: []Block{
			P{Text: fmt.Sprintf("Hi %s, thanks for getting in touch. Someone on the Nibbl team will reply to **%s**, usually within one working day.", to.First(), to.Email)},
			Details{Rows: []Row{{"Reference", "#" + ref}, {"Topic", topic}, {"Received", When(at)}}},
			Quote{Label: "Your message", Text: message},
			P{Text: "Need to add something? Reply to this email and it joins the same conversation."},
		},
		SignOff: true,
		Reason:  fmt.Sprintf("You received this because %s sent a message through the Nibbl contact form.", to.Email),
		ReplyTo: b.SupportEmail,
	}
}

// SupportNotice tells the support inbox about a new request. Replying goes to the sender.
func (b Brand) SupportNotice(from Person, ref, topic, message string, at time.Time, origin Origin) Message {
	reply := "mailto:" + from.Email + "?subject=" + url.PathEscape(fmt.Sprintf("Re: %s [#%s]", topic, ref))
	rows := []Row{{"From", from.Name}, {"Email", from.Email}, {"Reference", "#" + ref}, {"Received", When(at)}}
	if d := Device(origin.UserAgent); d != "" {
		rows = append(rows, Row{"Device", d})
	}
	return Message{
		Kind:      "support_notice",
		Subject:   fmt.Sprintf("[Support #%s] %s — %s", ref, topic, from.Name),
		Preheader: firstLine(message),
		Category:  "Support inbox",
		Tone:      ToneSupport,
		Eyebrow:   "New request",
		Heading:   topic,
		Blocks: []Block{
			Details{Rows: rows},
			Quote{Label: "Message", Text: message},
			Button{Label: "Reply to " + from.First(), URL: reply},
		},
		Reason:  "Sent from the contact form at " + b.Link("/support") + ". Replying to this email answers " + from.Name + " directly.",
		ReplyTo: from.Email,
	}
}

func firstLine(s string) string {
	s = strings.TrimSpace(strings.SplitN(s, "\n", 2)[0])
	if r := []rune(s); len(r) > 120 {
		return string(r[:117]) + "…"
	}
	return s
}
