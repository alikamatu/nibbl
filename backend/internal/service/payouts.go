package service

import (
	"context"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/pay"
	"github.com/nibbl-menu/nibbl/internal/rbac"
	"go.mongodb.org/mongo-driver/bson"
)

// PayoutAccountView is the staff-facing payout summary (with account number masked).
type PayoutAccountView struct {
	Country             string     `json:"country"`
	Type                string     `json:"type"` // "bank" | "mobile_money"
	BankCode            string     `json:"bankCode"`
	BankName            string     `json:"bankName"`
	AccountNumberMasked string     `json:"accountNumberMasked"`
	AccountNumberLast4  string     `json:"accountNumberLast4"`
	AccountName         string     `json:"accountName"`
	SubaccountCode      string     `json:"subaccountCode"`
	Live                bool       `json:"live"`
	UpdatedAt           *time.Time `json:"updatedAt,omitempty"`
}

// PayoutStatusView summarizes the restaurant's live payment & payout readiness.
type PayoutStatusView struct {
	PaystackMode   string             `json:"paystackMode"` // "live" | "mock"
	Currency       string             `json:"currency"`
	DefaultCountry string             `json:"defaultCountry"`
	OnlineFeeBps   int                `json:"onlineFeeBps"`
	Configured     bool               `json:"configured"`
	WebhookURL     string             `json:"webhookUrl"`
	Payout         *PayoutAccountView `json:"payout"`
}

// PayoutInput connects or updates a restaurant's bank or mobile money payout account.
type PayoutInput struct {
	Country       string `json:"country"`
	Type          string `json:"type"` // "bank" | "mobile_money"
	BankCode      string `json:"bankCode"`
	BankName      string `json:"bankName"`
	AccountNumber string `json:"accountNumber"`
	AccountName   string `json:"accountName"`
}

func defaultCountryForCurrency(currency string) string {
	switch strings.ToUpper(strings.TrimSpace(currency)) {
	case "NGN":
		return "nigeria"
	case "KES":
		return "kenya"
	case "ZAR":
		return "south africa"
	case "XOF":
		return "cote d'ivoire"
	default:
		return "ghana"
	}
}

func maskAccount(raw string) (masked, last4 string) {
	digits := strings.TrimSpace(raw)
	if digits == "" {
		return "", ""
	}
	if len(digits) <= 4 {
		return digits, digits
	}
	last4 = digits[len(digits)-4:]
	return strings.Repeat("•", len(digits)-4) + last4, last4
}

func (s *Service) payoutStatusFrom(rest model.Restaurant) PayoutStatusView {
	mode := "mock"
	if s.Pay != nil {
		mode = s.Pay.EffectiveMode()
	}
	view := PayoutStatusView{
		PaystackMode:   mode,
		Currency:       rest.Currency,
		DefaultCountry: defaultCountryForCurrency(rest.Currency),
		OnlineFeeBps:   rest.OnlineFeeBps,
		Configured:     rest.PaystackSubaccountCode != "",
		WebhookURL:     strings.TrimRight(s.Cfg.APIPublicURL, "/") + "/api/webhooks/paystack",
	}
	if rest.PaystackSubaccountCode != "" || rest.PayoutAccountNumber != "" {
		masked, last4 := maskAccount(rest.PayoutAccountNumber)
		view.Payout = &PayoutAccountView{
			Country:             rest.PayoutCountry,
			Type:                rest.PayoutType,
			BankCode:            rest.PayoutBankCode,
			BankName:            rest.PayoutBankName,
			AccountNumberMasked: masked,
			AccountNumberLast4:  last4,
			AccountName:         rest.PayoutAccountName,
			SubaccountCode:      rest.PaystackSubaccountCode,
			Live:                rest.PaystackSubaccountLive,
			UpdatedAt:           rest.PayoutUpdatedAt,
		}
	}
	return view
}

// PayoutStatus returns the restaurant's Paystack mode and payout destination.
func (s *Service) PayoutStatus(ctx context.Context, actor Actor) (PayoutStatusView, error) {
	if err := actor.Need(rbac.SettingsView); err != nil {
		return PayoutStatusView{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return PayoutStatusView{}, err
	}
	return s.payoutStatusFrom(rest), nil
}

// ListPayoutBanks fetches supported banks or mobile money networks for payouts.
func (s *Service) ListPayoutBanks(ctx context.Context, actor Actor, country, kind string) ([]pay.Bank, error) {
	if err := actor.Need(rbac.SettingsView); err != nil {
		return nil, err
	}
	if strings.TrimSpace(country) == "" {
		if rest, err := s.restaurant(ctx, actor.RestaurantID); err == nil {
			country = defaultCountryForCurrency(rest.Currency)
		}
	}
	banks, err := s.Pay.ListBanks(ctx, country, kind)
	if err != nil {
		return nil, E(502, err.Error())
	}
	return banks, nil
}

// ResolvePayoutAccount verifies the account holder name via Paystack before saving.
func (s *Service) ResolvePayoutAccount(ctx context.Context, actor Actor, bankCode, accountNumber string) (pay.ResolvedAccount, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return pay.ResolvedAccount{}, err
	}
	resolved, err := s.Pay.ResolveAccount(ctx, accountNumber, bankCode)
	if err != nil {
		return pay.ResolvedAccount{}, E(400, err.Error())
	}
	return resolved, nil
}

// SavePayoutAccount creates or updates the restaurant's Paystack subaccount so
// live Card and Mobile Money payments settle directly to its bank/MoMo account.
func (s *Service) SavePayoutAccount(ctx context.Context, actor Actor, in PayoutInput) (PayoutStatusView, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return PayoutStatusView{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return PayoutStatusView{}, err
	}
	kind := strings.ToLower(strings.TrimSpace(in.Type))
	if kind != "mobile_money" {
		kind = "bank"
	}
	country := strings.ToLower(strings.TrimSpace(in.Country))
	if country == "" {
		country = defaultCountryForCurrency(rest.Currency)
	}
	bankCode := strings.TrimSpace(in.BankCode)
	bankName := strings.TrimSpace(in.BankName)
	acctNum := strings.TrimSpace(in.AccountNumber)
	acctName := strings.TrimSpace(in.AccountName)
	if bankCode == "" {
		return PayoutStatusView{}, E(400, "Select a bank or mobile money network.")
	}
	if len(acctNum) < 8 {
		return PayoutStatusView{}, E(400, "Enter a valid account or mobile money number.")
	}
	if acctName == "" {
		if resolved, err := s.Pay.ResolveAccount(ctx, acctNum, bankCode); err == nil && resolved.AccountName != "" {
			acctName = resolved.AccountName
			acctNum = resolved.AccountNumber
		}
	}
	if bankName == "" {
		bankName = bankCode
	}
	pctCharge := float64(rest.OnlineFeeBps) / 100.0
	sub, err := s.Pay.UpsertSubaccount(ctx, rest.PaystackSubaccountCode, pay.SubaccountInput{
		BusinessName:     rest.Name,
		SettlementBank:   bankCode,
		AccountNumber:    acctNum,
		PercentageCharge: pctCharge,
		PrimaryEmail:     rest.ContactEmail,
		PrimaryPhone:     rest.Phone,
		Description:      "Nibbl QR ordering payouts for " + rest.Name,
	})
	if err != nil {
		return PayoutStatusView{}, E(502, err.Error())
	}
	now := s.now()
	set := bson.M{
		"payoutCountry":          country,
		"payoutType":             kind,
		"payoutBankCode":         bankCode,
		"payoutBankName":         bankName,
		"payoutAccountNumber":    sub.AccountNumber,
		"payoutAccountName":      acctName,
		"paystackSubaccountCode": sub.SubaccountCode,
		"paystackSubaccountLive": sub.Live,
		"payoutUpdatedAt":        now,
	}
	if _, err := s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$set": set}); err != nil {
		return PayoutStatusView{}, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	rest.PayoutCountry = country
	rest.PayoutType = kind
	rest.PayoutBankCode = bankCode
	rest.PayoutBankName = bankName
	rest.PayoutAccountNumber = sub.AccountNumber
	rest.PayoutAccountName = acctName
	rest.PaystackSubaccountCode = sub.SubaccountCode
	rest.PaystackSubaccountLive = sub.Live
	rest.PayoutUpdatedAt = &now
	return s.payoutStatusFrom(rest), nil
}

// RemovePayoutAccount disconnects the restaurant's payout destination.
func (s *Service) RemovePayoutAccount(ctx context.Context, actor Actor) (PayoutStatusView, error) {
	if err := actor.Need(rbac.SettingsUpdate); err != nil {
		return PayoutStatusView{}, err
	}
	rest, err := s.restaurant(ctx, actor.RestaurantID)
	if err != nil {
		return PayoutStatusView{}, err
	}
	_, err = s.c("restaurants").UpdateByID(ctx, rest.ID, bson.M{"$unset": bson.M{
		"payoutCountry":          "",
		"payoutType":             "",
		"payoutBankCode":         "",
		"payoutBankName":         "",
		"payoutAccountNumber":    "",
		"payoutAccountName":      "",
		"paystackSubaccountCode": "",
		"paystackSubaccountLive": "",
		"payoutUpdatedAt":        "",
	}})
	if err != nil {
		return PayoutStatusView{}, err
	}
	s.invalidateRestaurant(ctx, rest.ID)
	rest.PayoutCountry = ""
	rest.PayoutType = ""
	rest.PayoutBankCode = ""
	rest.PayoutBankName = ""
	rest.PayoutAccountNumber = ""
	rest.PayoutAccountName = ""
	rest.PaystackSubaccountCode = ""
	rest.PaystackSubaccountLive = false
	rest.PayoutUpdatedAt = nil
	return s.payoutStatusFrom(rest), nil
}
