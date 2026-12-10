package config

import (
	"strings"
	"testing"
)

func TestProductionConfigIsChecked(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("DEV_RETURN_OTP", "true")
	t.Setenv("JWT_SECRET", "dev-only-change-me")
	t.Setenv("RESEND_API_KEY", "")
	t.Setenv("APP_BASE_URL", "http://nibbl.test")
	c := Load()
	if c.DevReturnOTP {
		t.Error("production must never return codes or links in API responses")
	}
	err := c.Validate()
	if err == nil {
		t.Fatal("weak production config should be refused")
	}
	for _, want := range []string{"JWT_SECRET", "RESEND_API_KEY", "https"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error should mention %s: %v", want, err)
		}
	}
	t.Setenv("JWT_SECRET", strings.Repeat("k", 48))
	t.Setenv("RESEND_API_KEY", "re_test")
	t.Setenv("APP_BASE_URL", "https://nibbl.menu")
	if err := Load().Validate(); err != nil {
		t.Errorf("good production config refused: %v", err)
	}
}

func TestDevelopmentDefaults(t *testing.T) {
	t.Setenv("APP_ENV", "")
	t.Setenv("DEV_RETURN_OTP", "")
	c := Load()
	if c.Production() || !c.DevReturnOTP || c.Validate() != nil {
		t.Errorf("development defaults: production=%v devLinks=%v", c.Production(), c.DevReturnOTP)
	}
}
