package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/auth"
	"github.com/nibbl-menu/nibbl/internal/messaging"
	"github.com/nibbl-menu/nibbl/internal/model"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// Past receipts span every restaurant a guest has visited, so seeing them
// needs proof of the phone number: a code texted to it. Lookup codes are
// stored with no restaurant, which keeps them apart from table codes, and
// Nibbl pays for the text.
const receiptLookupTTL = 30 * time.Minute

// ReceiptLookup is a short-lived pass to list one number's receipts.
type ReceiptLookup struct {
	Token     string          `json:"token"`
	ExpiresAt time.Time       `json:"expiresAt"`
	Receipts  []model.Receipt `json:"receipts"`
}

// phoneVariants are the ways a number may have been saved on guest
// profiles, from its E.164 digits: 233241234567, +233241234567, 0241234567.
func (s *Service) phoneVariants(digits string) []string {
	out := []string{digits, "+" + digits}
	cc := strings.TrimSpace(s.Cfg.ArkeselDefaultCountry)
	if cc == "" {
		cc = "233"
	}
	if strings.HasPrefix(digits, cc) && len(digits) > len(cc) {
		out = append(out, "0"+digits[len(cc):])
	}
	return out
}

func (s *Service) receiptPhone(raw string) (otpTarget, error) {
	if strings.TrimSpace(raw) == "" {
		return otpTarget{}, E(400, "Enter the phone number you gave the restaurant.")
	}
	t, err := s.otpTargetFor(raw, "")
	if err != nil && !s.smsCountryAllowed(messaging.NormalizePhone(raw, s.Cfg.ArkeselDefaultCountry)) {
		// There's no email option here, so don't suggest one.
		return t, E(400, "We can only text codes to local numbers. Ask the restaurant to resend your receipt.")
	}
	return t, err
}

// RequestReceiptCode texts a code to a number with receipts. The answer is
// the same whether or not it has any, so the page can't reveal who's a guest,
// and numbers with nothing to show are never texted.
func (s *Service) RequestReceiptCode(ctx context.Context, phone string) (OTPResult, error) {
	target, err := s.receiptPhone(phone)
	if err != nil {
		return OTPResult{}, err
	}
	if err := s.checkOTPLimits(ctx, primitive.NilObjectID, primitive.NilObjectID, target); err != nil {
		return OTPResult{}, err
	}
	known, err := s.c("guest_profiles").CountDocuments(ctx, bson.M{"phone": bson.M{"$in": s.phoneVariants(target.dest)}},
		options.Count().SetLimit(1))
	if err != nil {
		return OTPResult{}, err
	}
	code, err := newOTPCode()
	if err != nil {
		return OTPResult{}, err
	}
	now := s.now()
	// Recorded either way, so limits and timing don't depend on the answer.
	doc := model.OTP{
		ID: primitive.NewObjectID(), Destination: target.dest, Purpose: "receipts",
		CodeHash: hashCode(s.Cfg.JWTSecret, code), ExpiresAt: now.Add(10 * time.Minute), CreatedAt: now,
	}
	if _, err := s.c("otp_codes").InsertOne(ctx, doc); err != nil {
		return OTPResult{}, err
	}
	out := OTPResult{Sent: true}
	if known == 0 {
		return out, nil
	}
	body := "Your Nibbl code is " + code + ". Use it to see your receipts. It expires in 10 minutes."
	_ = s.deliverRich(ctx, model.Message{Channel: s.preferredPhoneChannel(), To: target.dest, Body: body, Kind: "otp"},
		&messaging.Template{Name: s.Cfg.WhatsAppTplOTP, Language: s.Cfg.WhatsAppTemplateLang, Parameters: []string{code}, ButtonCode: code})
	if s.Cfg.DevReturnOTP {
		out.DevCode = code
	}
	return out, nil
}

// VerifyReceiptCode spends a lookup code and returns the receipts with a
// pass to list them again for half an hour.
func (s *Service) VerifyReceiptCode(ctx context.Context, phone, code string) (ReceiptLookup, error) {
	target, err := s.receiptPhone(phone)
	if err != nil {
		return ReceiptLookup{}, err
	}
	code = strings.TrimSpace(code)
	if code == "" {
		return ReceiptLookup{}, E(400, "Enter the code we texted you.")
	}
	now := s.now()
	var otp model.OTP
	err = s.c("otp_codes").FindOne(ctx,
		bson.M{"restaurantId": primitive.NilObjectID, "purpose": "receipts", "destination": target.dest, "usedAt": bson.M{"$exists": false}},
		options.FindOne().SetSort(bson.D{{Key: "createdAt", Value: -1}})).Decode(&otp)
	if errors.Is(err, mongo.ErrNoDocuments) || (err == nil && now.After(otp.ExpiresAt)) {
		return ReceiptLookup{}, E(400, "That code has expired. Ask for a new one.")
	}
	if err != nil {
		return ReceiptLookup{}, err
	}
	if otp.Attempts >= 5 {
		return ReceiptLookup{}, E(400, "Too many wrong tries. Ask for a new code.")
	}
	if hashCode(s.Cfg.JWTSecret, code) != otp.CodeHash {
		_, _ = s.c("otp_codes").UpdateByID(ctx, otp.ID, bson.M{"$inc": bson.M{"attempts": 1}})
		return ReceiptLookup{}, E(400, "That code doesn't match. Check it and try again.")
	}
	// Spend it atomically, so a code works once.
	res, err := s.c("otp_codes").UpdateOne(ctx, bson.M{"_id": otp.ID, "usedAt": bson.M{"$exists": false}}, bson.M{"$set": bson.M{"usedAt": now}})
	if err != nil {
		return ReceiptLookup{}, err
	}
	if res.ModifiedCount == 0 {
		return ReceiptLookup{}, E(400, "That code was already used. Ask for a new one.")
	}
	tok, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.SignReceiptLookup(target.dest, receiptLookupTTL)
	if err != nil {
		return ReceiptLookup{}, err
	}
	receipts, err := s.receiptsForPhones(ctx, s.phoneVariants(target.dest))
	if err != nil {
		return ReceiptLookup{}, err
	}
	return ReceiptLookup{Token: tok, ExpiresAt: now.Add(receiptLookupTTL), Receipts: receipts}, nil
}

// ReceiptsForLookup lists receipts again with a pass from VerifyReceiptCode.
func (s *Service) ReceiptsForLookup(ctx context.Context, token string) ([]model.Receipt, error) {
	claims, err := auth.Tokens{Secret: []byte(s.Cfg.JWTSecret)}.Parse(token)
	if err != nil || claims.Kind != "receipts" || claims.Subject == "" {
		return nil, E(401, "Your code has expired. Ask for a new one to see your receipts.")
	}
	return s.receiptsForPhones(ctx, s.phoneVariants(claims.Subject))
}
