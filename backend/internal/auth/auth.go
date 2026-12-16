package auth

import (
	"crypto/rand"
	"encoding/hex"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/nibbl-menu/nibbl/internal/model"
	"golang.org/x/crypto/bcrypt"
)

type Claims struct {
	jwt.RegisteredClaims
	Kind         string `json:"kind"`
	Role         string `json:"role,omitempty"`
	RestaurantID string `json:"rid"`
	StaffID      string `json:"sid,omitempty"`
	BranchID     string `json:"bid,omitempty"`
	GuestID      string `json:"gid,omitempty"`
	Name         string `json:"name,omitempty"`
	// SessionVersion must match the staff record, or the token is revoked.
	SessionVersion int `json:"sv,omitempty"`
}

// PasswordCost is the bcrypt work factor for staff passwords.
const PasswordCost = 12

// dummyHash is compared against when an email has no account, so a missing
// account takes as long to reject as a wrong password.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("nibbl-timing-equaliser"), PasswordCost)

type Tokens struct {
	Secret []byte
}

func HashPassword(pw string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), PasswordCost)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func CheckPassword(hash, pw string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

// SpendPasswordTime does the same work as CheckPassword and always fails.
func SpendPasswordTime(pw string) {
	_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(pw))
}

// NeedsRehash reports whether a hash was made with a lower cost than today's.
func NeedsRehash(hash string) bool {
	cost, err := bcrypt.Cost([]byte(hash))
	return err != nil || cost < PasswordCost
}

func (t Tokens) SignStaff(s model.Staff, ttl time.Duration) (string, error) {
	now := time.Now().UTC()
	claims := Claims{
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   s.ID.Hex(),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
		Kind:           "staff",
		Role:           s.Role,
		RestaurantID:   s.RestaurantID.Hex(),
		StaffID:        s.ID.Hex(),
		Name:           s.Name,
		SessionVersion: s.SessionVersion,
	}
	if !s.BranchID.IsZero() {
		claims.BranchID = s.BranchID.Hex()
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.Secret)
}

func (t Tokens) SignGuest(p model.GuestProfile, ttl time.Duration) (string, error) {
	now := time.Now().UTC()
	claims := Claims{
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   p.ID.Hex(),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
		Kind:         "guest",
		RestaurantID: p.RestaurantID.Hex(),
		GuestID:      p.ID.Hex(),
		Name:         p.Name,
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.Secret)
}

// SignReceiptLookup proves someone holds phone (E.164 digits) for a short
// while, so they can list their receipts. It opens nothing else.
func (t Tokens) SignReceiptLookup(phone string, ttl time.Duration) (string, error) {
	now := time.Now().UTC()
	claims := Claims{
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   phone,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
		Kind: "receipts",
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.Secret)
}

func (t Tokens) Parse(raw string) (*Claims, error) {
	var claims Claims
	_, err := jwt.ParseWithClaims(raw, &claims, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodHS256 {
			return nil, jwt.ErrSignatureInvalid
		}
		return t.Secret, nil
	})
	if err != nil {
		return nil, err
	}
	return &claims, nil
}

func RandomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
