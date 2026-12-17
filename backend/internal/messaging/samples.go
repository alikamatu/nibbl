package messaging

import "time"

// sampleOrigin is a realistic request, for previews and tests.
var sampleOrigin = Origin{
	At:        time.Date(2026, 12, 9, 22, 58, 0, 0, time.UTC),
	IP:        "102.176.65.10",
	UserAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
}

// Samples returns one of every email, filled with realistic data, for
// previews and test sends.
func Samples(b Brand) []Message {
	owner := Person{Name: "Akosua Mensah", Email: "akosua@jollofcorner.com"}
	guest := Person{Name: "Ama Osei", Email: "ama@example.com"}
	venue := &Venue{
		Name:    "Jollof Corner",
		LogoURL: "/brand/nibbl-mark-fullcolour-512w.png",
		Primary: "#C84B31",
		Accent:  "#2D1E17",
		Surface: "warm",
	}
	withVenue := func(m Message) Message {
		m.Venue = venue
		return m
	}
	unsub := b.Link("/unsubscribe/sample-token")
	return []Message{
		withVenue(b.VerifyEmail(owner, "Jollof Corner", b.Link("/verify-email?token=abc123"), false)),
		withVenue(b.Welcome(owner, "Jollof Corner")),
		withVenue(b.PasswordReset(owner, b.Link("/reset-password?token=def456"), sampleOrigin)),
		withVenue(b.PasswordChanged(owner, sampleOrigin, false)),
		withVenue(b.AccountLocked(owner, 5, 15*time.Minute, sampleOrigin)),
		withVenue(b.StaffInvite(Person{Name: "Kwame Boateng", Email: "kwame@jollofcorner.com"}, "Jollof Corner", "Waiter", "waiter", owner,
			b.Link("/invite?token=ghi789"), sampleOrigin.At.Add(7*24*time.Hour))),
		withVenue(b.GuestOTP("Jollof Corner", "482910")),
		withVenue(b.GuestReceipt(guest, "Jollof Corner", "RCP-000142", "Patio 3", "GH₵ 124.50", b.Link("/r/RCP-000142"), unsub)),
		withVenue(b.CampaignNewsletter(guest, "Jollof Corner", "Weekend Grill Special",
			"Hi Ama,\n\nWe're firing up the charcoal grill all weekend with smoky suya platters and chilled sobolo.\n\nBook your favourite table or drop in anytime from 12pm.",
			"Visit Jollof Corner", "https://jollofcorner.com", unsub)),
		withVenue(b.GuestWinback(guest, "Jollof Corner", "winback.day7",
			"Hi Ama, your 15% off coupon from Jollof Corner is still waiting for you. Come back and enjoy it on your next visit.",
			"AMA-7K4Q", b.Link("/c/AMA-7K4Q"), unsub)),
		b.MonthlyReport(owner, ReportSummary{
			Restaurant: "Jollof Corner", Month: "November 2026", Net: "GH₵ 48215.50", Orders: 1432,
			AverageOrder: "GH₵ 34.20", Refunds: "GH₵ 210.00", NetChange: 12.4, OrdersChange: -3.1, HadPrevious: true,
			TopDish: "Jollof with grilled chicken", BusiestDay: "Saturday", Rating: "4.6 from 212 ratings",
		}, b.Link("/dashboard/reports?month=2026-11")),
		b.SupportReceived(owner, "4F2A9C", "Signing in or my account", "I can't find the reset email.\nIt's not in spam either.", sampleOrigin.At),
		b.SupportNotice(owner, "4F2A9C", "Signing in or my account", "I can't find the reset email.", sampleOrigin.At, sampleOrigin),
	}
}
