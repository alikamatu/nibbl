package pay

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func jsonResp(status int, payload any) *http.Response {
	b, _ := json.Marshal(payload)
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(bytes.NewReader(b)),
	}
}

func TestVerifySignature(t *testing.T) {
	secret := "sk_test_secret"
	body := []byte(`{"event":"charge.success"}`)
	mac := hmac.New(sha512.New, []byte(secret))
	mac.Write(body)
	sig := hex.EncodeToString(mac.Sum(nil))
	if !VerifySignature(secret, body, sig) {
		t.Fatal("valid signature rejected")
	}
	if VerifySignature(secret, body, "bad") {
		t.Fatal("invalid signature accepted")
	}
	if VerifySignature("", body, sig) {
		t.Fatal("empty secret accepted")
	}
}

func TestMockBanksResolveAndSubaccount(t *testing.T) {
	testClient := &Client{Mode: "test", Secret: "sk_test_abc", Currency: "GHS"}
	if testClient.Mock() || testClient.EffectiveMode() != "test" {
		t.Fatalf("PAYSTACK_MODE=test with secret must use real Paystack API, got mock=%v mode=%s", testClient.Mock(), testClient.EffectiveMode())
	}
	c := &Client{Mode: "mock", Currency: "GHS"}
	banks, err := c.ListBanks(context.Background(), "ghana", "mobile_money")
	if err != nil || len(banks) < 3 {
		t.Fatalf("expected mock ghana mobile money providers, got %v %v", banks, err)
	}
	resolved, err := c.ResolveAccount(context.Background(), "024 555 1234", "MTN")
	if err != nil || resolved.AccountNumber != "0245551234" || resolved.AccountName == "" {
		t.Fatalf("resolve failed: %+v %v", resolved, err)
	}
	sub, err := c.UpsertSubaccount(context.Background(), "", SubaccountInput{
		BusinessName: "Olive & Oak", SettlementBank: "MTN", AccountNumber: "0245551234",
	})
	if err != nil || sub.Live || sub.SubaccountCode == "" {
		t.Fatalf("mock subaccount failed: %+v %v", sub, err)
	}
}

func TestLiveInitializeVerifyAndSubaccount(t *testing.T) {
	var seenPath, seenMethod string
	var seenBody map[string]any
	c := &Client{
		Secret:   "sk_live_123",
		Mode:     "live",
		Currency: "GHS",
		BaseURL:  "https://api.paystack.co",
		HTTP: &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			seenPath = r.URL.Path
			seenMethod = r.Method
			if r.Header.Get("Authorization") != "Bearer sk_live_123" {
				t.Errorf("missing bearer auth header")
			}
			if r.Body != nil {
				_ = json.NewDecoder(r.Body).Decode(&seenBody)
			}
			switch r.URL.Path {
			case "/transaction/initialize":
				return jsonResp(200, map[string]any{
					"status": true,
					"data": map[string]any{
						"authorization_url": "https://checkout.paystack.com/abc",
						"reference":         "nibbl_1",
					},
				}), nil
			case "/transaction/verify/nibbl_1":
				return jsonResp(200, map[string]any{
					"status": true,
					"data": map[string]any{
						"status":           "success",
						"reference":        "nibbl_1",
						"amount":           5100,
						"currency":         "GHS",
						"channel":          "mobile_money",
						"gateway_response": "Approved",
					},
				}), nil
			case "/subaccount":
				return jsonResp(200, map[string]any{
					"status": true,
					"data": map[string]any{
						"subaccount_code": "ACCT_live_999",
						"business_name":   "Olive & Oak",
						"settlement_bank": "MTN",
						"account_number":  "0245551234",
					},
				}), nil
			case "/subaccount/ACCT_live_999":
				return jsonResp(200, map[string]any{
					"status": true,
					"data": map[string]any{
						"subaccount_code": "ACCT_live_999",
						"business_name":   "Olive & Oak",
						"settlement_bank": "GH040100",
						"account_number":  "1000012345",
					},
				}), nil
			default:
				return jsonResp(404, map[string]any{"status": false, "message": "not found"}), nil
			}
		})},
	}

	url, err := c.Initialize(context.Background(), InitInput{
		Email:             "ama@example.com",
		Amount:            5100,
		Currency:          "GHS",
		Reference:         "nibbl_1",
		CallbackURL:       "https://nibbl.test/pay/return?reference=nibbl_1",
		Channels:          []string{"mobile_money"},
		Subaccount:        "ACCT_live_999",
		TransactionCharge: 100,
	})
	if err != nil || url != "https://checkout.paystack.com/abc" {
		t.Fatalf("init failed: %q %v", url, err)
	}
	if seenPath != "/transaction/initialize" || seenBody["subaccount"] != "ACCT_live_999" || seenBody["bearer"] != "subaccount" || seenBody["transaction_charge"] != float64(100) {
		t.Fatalf("unexpected init payload: %+v", seenBody)
	}

	// Verify transaction_charge=0 is explicitly sent so tip-exempt orders never fall back to subaccount percentage.
	seenBody = nil
	if _, err := c.Initialize(context.Background(), InitInput{
		Email:             "ama@example.com",
		Amount:            1500,
		Currency:          "GHS",
		Reference:         "nibbl_tip_zero",
		CallbackURL:       "https://nibbl.test/pay/return?reference=nibbl_tip_zero",
		Subaccount:        "ACCT_live_999",
		TransactionCharge: 0,
	}); err != nil {
		t.Fatalf("zero-fee init failed: %v", err)
	}
	if v, ok := seenBody["transaction_charge"]; !ok || v != float64(0) {
		t.Fatalf("expected explicit transaction_charge=0 on subaccount split, got %+v", seenBody)
	}

	tx, err := c.VerifyTransaction(context.Background(), "nibbl_1")
	if err != nil || tx.Status != "success" || tx.Channel != "mobile_money" || tx.Amount != 5100 {
		t.Fatalf("verify failed: %+v %v", tx, err)
	}

	sub, err := c.UpsertSubaccount(context.Background(), "", SubaccountInput{
		BusinessName: "Olive & Oak", SettlementBank: "MTN", AccountNumber: "0245551234", PercentageCharge: 2,
	})
	if err != nil || !sub.Live || sub.SubaccountCode != "ACCT_live_999" || seenMethod != http.MethodPost {
		t.Fatalf("create subaccount failed: %+v %s %v", sub, seenMethod, err)
	}

	updated, err := c.UpsertSubaccount(context.Background(), "ACCT_live_999", SubaccountInput{
		BusinessName: "Olive & Oak", SettlementBank: "GH040100", AccountNumber: "1000012345", PercentageCharge: 2,
	})
	if err != nil || !updated.Live || seenMethod != http.MethodPut || seenPath != "/subaccount/ACCT_live_999" {
		t.Fatalf("update subaccount failed: %+v %s %s %v", updated, seenMethod, seenPath, err)
	}
}
