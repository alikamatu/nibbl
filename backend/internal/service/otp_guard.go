package service

import (
	"context"
	"crypto/rand"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/nibbl-menu/nibbl/internal/messaging"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// Limits on one-time codes. Table QR codes are public, so without these a
// script could make Nibbl text any number, as often as it liked, at Nibbl's
// cost ("SMS pumping"). Counts come from otp_codes, so they hold across API
// instances. Every request counts, whether or not delivery succeeded.
const (
	otpResendGap      = time.Minute // one code per number per minute
	otpPerNumberHour  = 5           // per number, across every restaurant
	otpPerNumberDay   = 10
	otpPerTableHour   = 12 // one QR code can't be used to text many numbers
	otpPerRestaurantH = 120
)

// otpTarget is where a code goes. dest is the key codes are stored and
// checked under: E.164 digits for phones, so "024…" and "+233 24…" are one number.
type otpTarget struct {
	dest    string
	channel string // "sms" or "email"
}

// otpTargetFor checks a guest's phone or email and picks the channel.
func (s *Service) otpTargetFor(phone, email string) (otpTarget, error) {
	if strings.TrimSpace(phone) != "" {
		digits := messaging.NormalizePhone(phone, s.Cfg.ArkeselDefaultCountry)
		if len(digits) < 8 || len(digits) > 15 {
			return otpTarget{}, E(400, "That phone number doesn't look right. Check it and try again.")
		}
		if !s.smsCountryAllowed(digits) {
			return otpTarget{}, E(400, "We can only text codes to local numbers here. Use your email instead.")
		}
		return otpTarget{dest: digits, channel: "sms"}, nil
	}
	email = NormEmail(email)
	if email == "" {
		return otpTarget{}, E(400, "Add your phone number or email to claim your coupon.")
	}
	if !validEmail(email) {
		return otpTarget{}, E(400, "That email doesn't look right. Check it and try again.")
	}
	return otpTarget{dest: email, channel: "email"}, nil
}

// smsCountryAllowed limits texts to the countries the platform serves.
// Premium-rate and far-away numbers are where pumping fraud makes its money.
func (s *Service) smsCountryAllowed(digits string) bool {
	allowed := s.Cfg.OTPSMSCountries
	if len(allowed) == 0 {
		// Same fallback as messaging.NormalizePhone, so the two always agree.
		def := strings.TrimSpace(s.Cfg.ArkeselDefaultCountry)
		if def == "" {
			def = "233"
		}
		allowed = []string{def}
	}
	for _, cc := range allowed {
		if cc = strings.TrimSpace(strings.TrimPrefix(cc, "+")); cc != "" && strings.HasPrefix(digits, cc) {
			return true
		}
	}
	return false
}

// checkOTPLimits refuses a code request that is too soon or too many.
func (s *Service) checkOTPLimits(ctx context.Context, restaurantID, tableID primitive.ObjectID, t otpTarget) error {
	now := s.now()
	coll := s.c("otp_codes")
	count := func(filter bson.M, since time.Duration) (int64, error) {
		filter["createdAt"] = bson.M{"$gt": now.Add(-since)}
		return coll.CountDocuments(ctx, filter)
	}
	if n, err := count(bson.M{"destination": t.dest}, otpResendGap); err != nil {
		return err
	} else if n > 0 {
		return E(429, "We just sent you a code. Wait a minute before asking for another.")
	}
	if n, err := count(bson.M{"destination": t.dest}, time.Hour); err != nil {
		return err
	} else if n >= otpPerNumberHour {
		return E(429, "You've asked for a lot of codes. Try again in an hour.")
	}
	if n, err := count(bson.M{"destination": t.dest}, 24*time.Hour); err != nil {
		return err
	} else if n >= otpPerNumberDay {
		return E(429, "You've asked for a lot of codes today. Try again tomorrow.")
	}
	if !tableID.IsZero() {
		if n, err := count(bson.M{"tableId": tableID}, time.Hour); err != nil {
			return err
		} else if n >= otpPerTableHour {
			return E(429, "This table has asked for a lot of codes. Ask a member of staff for help.")
		}
	}
	if n, err := count(bson.M{"restaurantId": restaurantID}, time.Hour); err != nil {
		return err
	} else if n >= otpPerRestaurantH {
		return E(429, "Codes are busy here right now. Try again in a few minutes.")
	}
	return nil
}

// newOTPCode is a uniformly random six-digit code.
func newOTPCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}
