package pay

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/config"
)

// Client talks to Paystack. In mock mode remote API calls are skipped so
// development and tests work offline while still supporting webhook signature checks.
type Client struct {
	Secret   string
	Mode     string
	Currency string
	BaseURL  string
	HTTP     *http.Client
}

func New(cfg config.Config) *Client {
	return &Client{
		Secret:   cfg.PaystackSecret,
		Mode:     cfg.PaystackMode,
		Currency: cfg.PaystackCurrency,
		BaseURL:  "https://api.paystack.co",
		HTTP:     &http.Client{Timeout: 20 * time.Second},
	}
}

func (c *Client) Mock() bool {
	if c == nil || strings.TrimSpace(c.Secret) == "" {
		return true
	}
	m := strings.ToLower(strings.TrimSpace(c.Mode))
	return m != "live" && m != "test"
}

// EffectiveMode returns "live", "test", or "mock".
func (c *Client) EffectiveMode() string {
	if c.Mock() {
		return "mock"
	}
	if strings.HasPrefix(strings.TrimSpace(c.Secret), "sk_live_") || strings.ToLower(strings.TrimSpace(c.Mode)) == "live" {
		if strings.HasPrefix(strings.TrimSpace(c.Secret), "sk_test_") {
			return "test"
		}
		return "live"
	}
	return "test"
}

// InitInput configures a Paystack hosted checkout transaction.
type InitInput struct {
	Email             string
	Amount            int64 // minor units, including any platform fee
	Currency          string
	Reference         string
	CallbackURL       string
	Channels          []string       // e.g. ["card", "mobile_money"]
	Subaccount        string         // optional ACCT_... code for split settlement
	TransactionCharge int64          // optional flat platform fee in minor units kept by main account
	Metadata          map[string]any // optional metadata shown in Paystack dashboard
}

type initResponse struct {
	Status  bool   `json:"status"`
	Message string `json:"message"`
	Data    struct {
		AuthorizationURL string `json:"authorization_url"`
		Reference        string `json:"reference"`
	} `json:"data"`
}

// Initialize starts a Paystack transaction for cards and mobile money.
func (c *Client) Initialize(ctx context.Context, in InitInput) (string, error) {
	if c.Mock() {
		return "", fmt.Errorf("paystack is in mock mode")
	}
	channels := in.Channels
	if len(channels) == 0 {
		channels = []string{"card", "mobile_money"}
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = strings.ToUpper(strings.TrimSpace(c.Currency))
	}
	body := map[string]any{
		"email":        in.Email,
		"amount":       in.Amount,
		"reference":    in.Reference,
		"callback_url": in.CallbackURL,
		"channels":     channels,
	}
	if currency != "" {
		body["currency"] = currency
	}
	if sub := strings.TrimSpace(in.Subaccount); sub != "" {
		body["subaccount"] = sub
		// Subaccount receives settlement minus Paystack's gateway fee and Nibbl's
		// flat transaction_charge (computed strictly on non-tip order value).
		// Always include transaction_charge (even 0) so it overrides subaccount percentage_charge.
		body["bearer"] = "subaccount"
		txCharge := in.TransactionCharge
		if txCharge < 0 {
			txCharge = 0
		}
		body["transaction_charge"] = txCharge
	}
	if len(in.Metadata) > 0 {
		body["metadata"] = in.Metadata
	}
	var parsed initResponse
	if err := c.do(ctx, http.MethodPost, "/transaction/initialize", body, &parsed); err != nil {
		return "", err
	}
	if !parsed.Status || parsed.Data.AuthorizationURL == "" {
		return "", fmt.Errorf("%s", firstNonEmpty(parsed.Message, "Paystack did not start the payment."))
	}
	return parsed.Data.AuthorizationURL, nil
}

// VerifiedTransaction is the authoritative transaction status returned by Paystack.
type VerifiedTransaction struct {
	Status          string `json:"status"` // "success", "failed", "abandoned", "ongoing", "pending"
	Reference       string `json:"reference"`
	Amount          int64  `json:"amount"`
	Currency        string `json:"currency"`
	Channel         string `json:"channel"`
	GatewayResponse string `json:"gateway_response"`
	PaidAt          string `json:"paid_at"`
	Customer        struct {
		CustomerCode string `json:"customer_code"`
		Email        string `json:"email"`
	} `json:"customer"`
	Authorization struct {
		AuthorizationCode string `json:"authorization_code"`
		CardType          string `json:"card_type"`
		Brand             string `json:"brand"`
		Last4             string `json:"last4"`
		Reusable          bool   `json:"reusable"`
	} `json:"authorization"`
}

// VerifyTransaction queries Paystack's verify endpoint for a reference.
func (c *Client) VerifyTransaction(ctx context.Context, reference string) (VerifiedTransaction, error) {
	if c.Mock() {
		return VerifiedTransaction{}, fmt.Errorf("paystack is in mock mode")
	}
	var parsed struct {
		Status  bool                `json:"status"`
		Message string              `json:"message"`
		Data    VerifiedTransaction `json:"data"`
	}
	if err := c.do(ctx, http.MethodGet, "/transaction/verify/"+url.PathEscape(reference), nil, &parsed); err != nil {
		return VerifiedTransaction{}, err
	}
	if !parsed.Status {
		return VerifiedTransaction{}, fmt.Errorf("%s", firstNonEmpty(parsed.Message, "Could not verify payment with Paystack."))
	}
	return parsed.Data, nil
}

// MoMoChargeInput starts a direct Paystack Mobile Money USSD prompt on the buyer's phone.
type MoMoChargeInput struct {
	Email             string
	Amount            int64 // minor units
	Currency          string
	Reference         string
	Phone             string // Ghana local 10-digit or +233...
	Provider          string // "mtn" | "vod" | "atl"
	Subaccount        string
	TransactionCharge int64
	Metadata          map[string]any
}

// MoMoChargeResult is Paystack's response to POST /charge or POST /charge/submit_otp.
type MoMoChargeResult struct {
	Status          string `json:"status"` // "pay_offline" | "send_otp" | "success" | "pending" | "failed"
	Reference       string `json:"reference"`
	DisplayText     string `json:"displayText"`
	GatewayResponse string `json:"gatewayResponse,omitempty"`
	Message         string `json:"message,omitempty"`
	Mock            bool   `json:"mock,omitempty"`
}

// NormalizeGhanaMoMoPhone converts 0551234567, +233551234567, or 233551234567
// into Paystack's 10-digit local format (0551234567).
func NormalizeGhanaMoMoPhone(raw string) (string, error) {
	d := digitsOnly(raw)
	if strings.HasPrefix(d, "233") && len(d) == 12 {
		d = "0" + d[3:]
	} else if len(d) == 9 && !strings.HasPrefix(d, "0") {
		d = "0" + d
	}
	if len(d) != 10 || !strings.HasPrefix(d, "0") {
		return "", fmt.Errorf("Enter a valid 10-digit Ghana Mobile Money number (e.g. 0551234567).")
	}
	return d, nil
}

// DetectGhanaMoMoProvider infers the default Paystack Ghana mobile money provider code
// ("mtn", "vod", or "atl") from a normalized 10-digit phone prefix.
func DetectGhanaMoMoProvider(local10 string) string {
	if len(local10) < 3 {
		return ""
	}
	switch local10[:3] {
	case "024", "025", "053", "054", "055", "059":
		return "mtn"
	case "020", "050":
		return "vod"
	case "026", "027", "056", "057":
		return "atl"
	default:
		return ""
	}
}

// NormalizeMoMoProvider maps user/UI names to Paystack Charge API provider codes.
func NormalizeMoMoProvider(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "mtn", "mtn_momo", "mtn momo":
		return "mtn"
	case "vod", "vodafone", "telecel", "telecel_cash":
		return "vod"
	case "atl", "tgo", "airteltigo", "at", "atmoney":
		return "atl"
	default:
		return ""
	}
}

type chargeAPIResponse struct {
	Status  bool   `json:"status"`
	Message string `json:"message"`
	Data    struct {
		Status          string `json:"status"`
		Reference       string `json:"reference"`
		DisplayText     string `json:"display_text"`
		GatewayResponse string `json:"gateway_response"`
	} `json:"data"`
}

// ChargeMobileMoney sends a direct Paystack Mobile Money prompt to the buyer's handset.
func (c *Client) ChargeMobileMoney(ctx context.Context, in MoMoChargeInput) (MoMoChargeResult, error) {
	phone, err := NormalizeGhanaMoMoPhone(in.Phone)
	if err != nil {
		return MoMoChargeResult{}, err
	}
	provider := NormalizeMoMoProvider(in.Provider)
	if provider == "" {
		provider = DetectGhanaMoMoProvider(phone)
	}
	if provider == "" {
		return MoMoChargeResult{}, fmt.Errorf("Select the guest's Mobile Money network (MTN, Telecel, or ATMoney).")
	}
	if c.Mock() {
		return MoMoChargeResult{
			Status:      "pay_offline",
			Reference:   in.Reference,
			DisplayText: fmt.Sprintf("Test MoMo prompt sent to %s (%s). Tap Simulate Approval to complete.", phone, strings.ToUpper(provider)),
			Message:     "Charge attempted (mock)",
			Mock:        true,
		}, nil
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = strings.ToUpper(strings.TrimSpace(c.Currency))
	}
	if currency == "" {
		currency = "GHS"
	}
	body := map[string]any{
		"email":     in.Email,
		"amount":    in.Amount,
		"currency":  currency,
		"reference": in.Reference,
		"mobile_money": map[string]string{
			"phone":    phone,
			"provider": provider,
		},
	}
	if sub := strings.TrimSpace(in.Subaccount); sub != "" {
		body["subaccount"] = sub
		body["bearer"] = "subaccount"
		txCharge := in.TransactionCharge
		if txCharge < 0 {
			txCharge = 0
		}
		body["transaction_charge"] = txCharge
	}
	if len(in.Metadata) > 0 {
		body["metadata"] = in.Metadata
	}
	var parsed chargeAPIResponse
	if err := c.do(ctx, http.MethodPost, "/charge", body, &parsed); err != nil {
		return MoMoChargeResult{}, err
	}
	if !parsed.Status {
		return MoMoChargeResult{}, fmt.Errorf("%s", firstNonEmpty(parsed.Data.GatewayResponse, firstNonEmpty(parsed.Message, "Paystack could not send the Mobile Money prompt.")))
	}
	status := strings.ToLower(strings.TrimSpace(parsed.Data.Status))
	if status == "" {
		status = "pending"
	}
	return MoMoChargeResult{
		Status:          status,
		Reference:       firstNonEmpty(parsed.Data.Reference, in.Reference),
		DisplayText:     firstNonEmpty(parsed.Data.DisplayText, parsed.Message),
		GatewayResponse: parsed.Data.GatewayResponse,
		Message:         parsed.Message,
	}, nil
}

// SubmitChargeOTP submits a Mobile Money voucher or SMS OTP (e.g. Telecel Cash) to Paystack.
func (c *Client) SubmitChargeOTP(ctx context.Context, reference, otp string) (MoMoChargeResult, error) {
	otp = strings.TrimSpace(otp)
	if otp == "" {
		return MoMoChargeResult{}, fmt.Errorf("Enter the OTP or voucher code from the guest.")
	}
	if c.Mock() {
		return MoMoChargeResult{
			Status:      "success",
			Reference:   reference,
			DisplayText: "Test OTP verified.",
			Mock:        true,
		}, nil
	}
	var parsed chargeAPIResponse
	err := c.do(ctx, http.MethodPost, "/charge/submit_otp", map[string]string{
		"otp":       otp,
		"reference": reference,
	}, &parsed)
	if err != nil {
		return MoMoChargeResult{}, err
	}
	if !parsed.Status {
		return MoMoChargeResult{}, fmt.Errorf("%s", firstNonEmpty(parsed.Data.GatewayResponse, firstNonEmpty(parsed.Message, "That OTP or voucher code was rejected.")))
	}
	status := strings.ToLower(strings.TrimSpace(parsed.Data.Status))
	if status == "" {
		status = "pending"
	}
	return MoMoChargeResult{
		Status:          status,
		Reference:       firstNonEmpty(parsed.Data.Reference, reference),
		DisplayText:     firstNonEmpty(parsed.Data.DisplayText, parsed.Message),
		GatewayResponse: parsed.Data.GatewayResponse,
		Message:         parsed.Message,
	}, nil
}

// Bank is a settlement bank or mobile money provider supported by Paystack.
type Bank struct {
	Name     string `json:"name"`
	Code     string `json:"code"`
	Currency string `json:"currency"`
	Type     string `json:"type"`
	Country  string `json:"country"`
}

// ListBanks fetches supported banks or mobile money networks for a country.
// kind should be "bank" or "mobile_money".
func (c *Client) ListBanks(ctx context.Context, country, kind string) ([]Bank, error) {
	country = normalizeCountry(country)
	kind = strings.ToLower(strings.TrimSpace(kind))
	if c.Mock() {
		return mockBanks(country, kind), nil
	}
	q := url.Values{}
	q.Set("country", country)
	q.Set("perPage", "100")
	if kind == "mobile_money" {
		q.Set("type", "mobile_money")
	} else {
		switch country {
		case "ghana":
			q.Set("type", "ghipss")
		case "nigeria":
			q.Set("type", "nuban")
		case "kenya":
			q.Set("type", "kepss")
		case "south africa":
			q.Set("type", "basa")
		}
	}
	var parsed struct {
		Status  bool   `json:"status"`
		Message string `json:"message"`
		Data    []Bank `json:"data"`
	}
	if err := c.do(ctx, http.MethodGet, "/bank?"+q.Encode(), nil, &parsed); err != nil {
		return nil, err
	}
	if !parsed.Status {
		return nil, fmt.Errorf("%s", firstNonEmpty(parsed.Message, "Could not load banks from Paystack."))
	}
	out := make([]Bank, 0, len(parsed.Data))
	for _, b := range parsed.Data {
		if b.Code != "" && b.Name != "" {
			out = append(out, b)
		}
	}
	return out, nil
}

// ResolvedAccount is returned when verifying an account number against a bank code.
type ResolvedAccount struct {
	AccountNumber string `json:"accountNumber"`
	AccountName   string `json:"accountName"`
}

// ResolveAccount confirms the account holder name via Paystack.
func (c *Client) ResolveAccount(ctx context.Context, accountNumber, bankCode string) (ResolvedAccount, error) {
	accountNumber = digitsOnly(accountNumber)
	bankCode = strings.TrimSpace(bankCode)
	if len(accountNumber) < 8 || bankCode == "" {
		return ResolvedAccount{}, fmt.Errorf("Enter a valid account number and select a bank or mobile money network.")
	}
	if c.Mock() {
		tail := accountNumber
		if len(tail) > 4 {
			tail = tail[len(tail)-4:]
		}
		return ResolvedAccount{
			AccountNumber: accountNumber,
			AccountName:   "Sample Settlement Account (" + tail + ")",
		}, nil
	}
	q := url.Values{}
	q.Set("account_number", accountNumber)
	q.Set("bank_code", bankCode)
	var parsed struct {
		Status  bool   `json:"status"`
		Message string `json:"message"`
		Data    struct {
			AccountNumber string `json:"account_number"`
			AccountName   string `json:"account_name"`
		} `json:"data"`
	}
	if err := c.do(ctx, http.MethodGet, "/bank/resolve?"+q.Encode(), nil, &parsed); err != nil {
		return ResolvedAccount{}, err
	}
	if !parsed.Status || parsed.Data.AccountName == "" {
		return ResolvedAccount{}, fmt.Errorf("%s", firstNonEmpty(parsed.Message, "We couldn't verify that account number."))
	}
	return ResolvedAccount{
		AccountNumber: firstNonEmpty(parsed.Data.AccountNumber, accountNumber),
		AccountName:   strings.TrimSpace(parsed.Data.AccountName),
	}, nil
}

// SubaccountInput creates or updates a Paystack restaurant payout subaccount.
type SubaccountInput struct {
	BusinessName     string
	SettlementBank   string
	AccountNumber    string
	PercentageCharge float64
	PrimaryEmail     string
	PrimaryPhone     string
	Description      string
}

// Subaccount is the created or updated Paystack subaccount summary.
type Subaccount struct {
	SubaccountCode string `json:"subaccount_code"`
	BusinessName   string `json:"business_name"`
	SettlementBank string `json:"settlement_bank"`
	AccountNumber  string `json:"account_number"`
	Live           bool   `json:"live"`
}

// UpsertSubaccount creates a new Paystack subaccount or updates an existing one.
func (c *Client) UpsertSubaccount(ctx context.Context, existingCode string, in SubaccountInput) (Subaccount, error) {
	acct := digitsOnly(in.AccountNumber)
	if strings.TrimSpace(in.BusinessName) == "" || strings.TrimSpace(in.SettlementBank) == "" || len(acct) < 8 {
		return Subaccount{}, fmt.Errorf("Business name, bank/network, and a valid account number are required.")
	}
	if c.Mock() {
		code := existingCode
		if code == "" || !strings.HasPrefix(code, "ACCT_mock_") {
			tail := acct
			if len(tail) > 4 {
				tail = tail[len(tail)-4:]
			}
			code = "ACCT_mock_" + strings.ToLower(strings.TrimSpace(in.SettlementBank)) + "_" + tail
		}
		return Subaccount{
			SubaccountCode: code,
			BusinessName:   strings.TrimSpace(in.BusinessName),
			SettlementBank: strings.TrimSpace(in.SettlementBank),
			AccountNumber:  acct,
			Live:           false,
		}, nil
	}
	body := map[string]any{
		"business_name":     strings.TrimSpace(in.BusinessName),
		"settlement_bank":   strings.TrimSpace(in.SettlementBank),
		"account_number":    acct,
		"percentage_charge": in.PercentageCharge,
	}
	if em := strings.TrimSpace(in.PrimaryEmail); em != "" {
		body["primary_contact_email"] = em
	}
	if ph := strings.TrimSpace(in.PrimaryPhone); ph != "" {
		body["primary_contact_phone"] = ph
	}
	if desc := strings.TrimSpace(in.Description); desc != "" {
		body["description"] = desc
	}

	method := http.MethodPost
	path := "/subaccount"
	if code := strings.TrimSpace(existingCode); code != "" && !strings.HasPrefix(code, "ACCT_mock_") {
		method = http.MethodPut
		path = "/subaccount/" + url.PathEscape(code)
	}
	var parsed struct {
		Status  bool   `json:"status"`
		Message string `json:"message"`
		Data    struct {
			SubaccountCode string `json:"subaccount_code"`
			BusinessName   string `json:"business_name"`
			SettlementBank string `json:"settlement_bank"`
			AccountNumber  string `json:"account_number"`
		} `json:"data"`
	}
	if err := c.do(ctx, method, path, body, &parsed); err != nil {
		return Subaccount{}, err
	}
	if !parsed.Status || parsed.Data.SubaccountCode == "" {
		return Subaccount{}, fmt.Errorf("%s", firstNonEmpty(parsed.Message, "Paystack could not save your payout account."))
	}
	return Subaccount{
		SubaccountCode: parsed.Data.SubaccountCode,
		BusinessName:   parsed.Data.BusinessName,
		SettlementBank: parsed.Data.SettlementBank,
		AccountNumber:  parsed.Data.AccountNumber,
		Live:           true,
	}, nil
}

func (c *Client) do(ctx context.Context, method, path string, body any, out any) error {
	var r io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		r = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(c.BaseURL, "/")+path, r)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.Secret)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if out != nil {
		_ = json.Unmarshal(b, out)
	}
	if res.StatusCode >= 300 {
		var e struct {
			Message string `json:"message"`
		}
		_ = json.Unmarshal(b, &e)
		return fmt.Errorf("%s", firstNonEmpty(e.Message, http.StatusText(res.StatusCode)))
	}
	return nil
}

// VerifySignature checks the X-Paystack-Signature HMAC-SHA512 of the raw body.
func VerifySignature(secret string, body []byte, header string) bool {
	if secret == "" || header == "" {
		return false
	}
	mac := hmac.New(sha512.New, []byte(secret))
	_, _ = mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(expected), []byte(header))
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return strings.TrimSpace(a)
	}
	return b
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

func normalizeCountry(c string) string {
	switch strings.ToLower(strings.TrimSpace(c)) {
	case "gh", "ghana":
		return "ghana"
	case "ng", "nigeria":
		return "nigeria"
	case "ke", "kenya":
		return "kenya"
	case "za", "south africa":
		return "south africa"
	case "ci", "cote d'ivoire", "ivory coast":
		return "cote d'ivoire"
	default:
		return "ghana"
	}
}

func mockBanks(country, kind string) []Bank {
	if kind == "mobile_money" {
		switch country {
		case "kenya":
			return []Bank{
				{Name: "M-Pesa", Code: "MPESA", Currency: "KES", Type: "mobile_money", Country: "kenya"},
				{Name: "Airtel Money Kenya", Code: "AIRTELKE", Currency: "KES", Type: "mobile_money", Country: "kenya"},
			}
		case "cote d'ivoire":
			return []Bank{
				{Name: "Orange Money CI", Code: "ORANGE", Currency: "XOF", Type: "mobile_money", Country: "cote d'ivoire"},
				{Name: "MTN Mobile Money CI", Code: "MTN", Currency: "XOF", Type: "mobile_money", Country: "cote d'ivoire"},
				{Name: "Wave CI", Code: "WAVE", Currency: "XOF", Type: "mobile_money", Country: "cote d'ivoire"},
			}
		default:
			return []Bank{
				{Name: "MTN Mobile Money", Code: "MTN", Currency: "GHS", Type: "mobile_money", Country: "ghana"},
				{Name: "Telecel Cash (Vodafone)", Code: "VOD", Currency: "GHS", Type: "mobile_money", Country: "ghana"},
				{Name: "ATMoney (AirtelTigo)", Code: "ATL", Currency: "GHS", Type: "mobile_money", Country: "ghana"},
			}
		}
	}
	switch country {
	case "nigeria":
		return []Bank{
			{Name: "Access Bank", Code: "044", Currency: "NGN", Type: "nuban", Country: "nigeria"},
			{Name: "Guaranty Trust Bank (GTBank)", Code: "058", Currency: "NGN", Type: "nuban", Country: "nigeria"},
			{Name: "Zenith Bank", Code: "057", Currency: "NGN", Type: "nuban", Country: "nigeria"},
			{Name: "First Bank of Nigeria", Code: "011", Currency: "NGN", Type: "nuban", Country: "nigeria"},
			{Name: "United Bank for Africa (UBA)", Code: "033", Currency: "NGN", Type: "nuban", Country: "nigeria"},
		}
	case "kenya":
		return []Bank{
			{Name: "Equity Bank Kenya", Code: "68", Currency: "KES", Type: "kepss", Country: "kenya"},
			{Name: "KCB Bank Kenya", Code: "01", Currency: "KES", Type: "kepss", Country: "kenya"},
			{Name: "Co-operative Bank of Kenya", Code: "11", Currency: "KES", Type: "kepss", Country: "kenya"},
		}
	case "south africa":
		return []Bank{
			{Name: "First National Bank (FNB)", Code: "250655", Currency: "ZAR", Type: "basa", Country: "south africa"},
			{Name: "Standard Bank South Africa", Code: "051001", Currency: "ZAR", Type: "basa", Country: "south africa"},
			{Name: "Capitec Bank", Code: "470010", Currency: "ZAR", Type: "basa", Country: "south africa"},
		}
	default:
		return []Bank{
			{Name: "GCB Bank", Code: "GH040100", Currency: "GHS", Type: "ghipss", Country: "ghana"},
			{Name: "Ecobank Ghana", Code: "GH130100", Currency: "GHS", Type: "ghipss", Country: "ghana"},
			{Name: "Fidelity Bank Ghana", Code: "GH240100", Currency: "GHS", Type: "ghipss", Country: "ghana"},
			{Name: "Stanbic Bank Ghana", Code: "GH190100", Currency: "GHS", Type: "ghipss", Country: "ghana"},
			{Name: "Absa Bank Ghana", Code: "GH030100", Currency: "GHS", Type: "ghipss", Country: "ghana"},
			{Name: "CalBank", Code: "GH140100", Currency: "GHS", Type: "ghipss", Country: "ghana"},
			{Name: "Zenith Bank Ghana", Code: "GH120100", Currency: "GHS", Type: "ghipss", Country: "ghana"},
		}
	}
}

// RefundInput refunds all or part of a successful transaction.
type RefundInput struct {
	Reference string // the transaction's reference
	Amount    int64  // minor units; 0 means the whole transaction
	Currency  string
	Note      string // shown to the customer
}

// RefundResult is Paystack's answer. Status is usually "pending" or
// "processing"; refund.processed / refund.failed webhooks finish it.
type RefundResult struct {
	ID     int64  `json:"id"`
	Status string `json:"status"`
}

// Refund starts a refund. In mock mode it succeeds at once.
func (c *Client) Refund(ctx context.Context, in RefundInput) (RefundResult, error) {
	if c.Mock() {
		return RefundResult{Status: "processed"}, nil
	}
	body := map[string]any{"transaction": in.Reference}
	if in.Amount > 0 {
		body["amount"] = in.Amount
	}
	if in.Currency != "" {
		body["currency"] = in.Currency
	}
	if in.Note != "" {
		body["customer_note"] = in.Note
		body["merchant_note"] = in.Note
	}
	var out struct {
		Status  bool         `json:"status"`
		Message string       `json:"message"`
		Data    RefundResult `json:"data"`
	}
	if err := c.do(ctx, http.MethodPost, "/refund", body, &out); err != nil {
		return RefundResult{}, err
	}
	if !out.Status {
		return RefundResult{}, fmt.Errorf("%s", firstNonEmpty(out.Message, "refund refused"))
	}
	if out.Data.Status == "" {
		out.Data.Status = "pending"
	}
	return out.Data, nil
}
