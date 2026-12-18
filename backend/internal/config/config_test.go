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
	goodDeploy(t)
	t.Setenv("PAYSTACK_MODE", "test")
	t.Setenv("PAYSTACK_SECRET_KEY", "sk_test_x")
	t.Setenv("STORAGE_DRIVER", "local")
	err = Load().Validate()
	for _, want := range []string{"sk_live_", "STORAGE_DRIVER"} {
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("production must need %s: %v", want, err)
		}
	}
	t.Setenv("PAYSTACK_MODE", "live")
	t.Setenv("PAYSTACK_SECRET_KEY", "sk_live_x")
	t.Setenv("STORAGE_DRIVER", "s3")
	if err := Load().Validate(); err != nil {
		t.Errorf("good production config refused: %v", err)
	}
}

// goodDeploy sets every setting a deployed API needs (except Paystack and storage).
func goodDeploy(t *testing.T) {
	t.Helper()
	t.Setenv("JWT_SECRET", strings.Repeat("k", 48))
	t.Setenv("RESEND_API_KEY", "re_test")
	t.Setenv("APP_BASE_URL", "https://nibbl.menu")
	t.Setenv("API_PUBLIC_URL", "https://api.nibbl.menu")
	t.Setenv("CORS_ORIGIN", "https://nibbl.menu")
	t.Setenv("MONGO_URI", "mongodb+srv://user:pass@cluster.example.net")
}

func TestStagingAllowsTestKeysAndWarns(t *testing.T) {
	t.Setenv("APP_ENV", "staging")
	t.Setenv("DEV_RETURN_OTP", "true")
	goodDeploy(t)
	t.Setenv("PAYSTACK_MODE", "test")
	t.Setenv("PAYSTACK_SECRET_KEY", "sk_test_x")
	t.Setenv("STORAGE_DRIVER", "local")
	t.Setenv("SENTRY_DSN", "")
	t.Setenv("CORS_ORIGIN", "https://staging.nibbl.menu")
	c := Load()
	if c.DevReturnOTP {
		t.Error("staging must not return codes or links either")
	}
	if err := c.Validate(); err != nil {
		t.Fatalf("staging with test keys refused: %v", err)
	}
	warn := strings.Join(c.Warnings(), " | ")
	for _, want := range []string{"SENTRY_DSN", "STORAGE_DRIVER"} {
		if !strings.Contains(warn, want) {
			t.Errorf("staging should warn about %s: %s", want, warn)
		}
	}
	t.Setenv("CORS_ORIGIN", "*")
	if err := Load().Validate(); err == nil || !strings.Contains(err.Error(), "CORS_ORIGIN") {
		t.Errorf("a wildcard CORS origin must be refused: %v", err)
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
