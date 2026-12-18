package config

import (
	"errors"
	"os"
	"strings"
	"time"
)

// Config is loaded from the environment. A local .env file fills any key that is not already set.
type Config struct {
	AppEnv                string
	MongoURI              string
	MongoDB               string
	RedisURL              string
	RedisPrefix           string
	Addr                  string
	JWTSecret             string
	PaystackSecret        string
	PaystackPublic        string
	PaystackMode          string
	PaystackCurrency      string
	AppBaseURL            string
	APIPublicURL          string
	StorageDriver         string
	StoragePath           string
	S3Endpoint            string
	S3Region              string
	S3Bucket              string
	S3AccessKey           string
	S3SecretKey           string
	S3PublicBase          string
	S3ForcePathStyle      string
	S3ACL                 string
	MessagingDriver       string
	ArkeselAPIKey         string
	ArkeselSenderID       string
	ArkeselSandbox        bool
	ArkeselWebhookSecret  string
	ArkeselDefaultCountry string
	// OTPSMSCountries are the country codes one-time codes may be texted to.
	// Empty means only ArkeselDefaultCountry.
	OTPSMSCountries       []string
	WhatsAppAccessToken   string
	WhatsAppPhoneNumberID string
	WhatsAppAPIVersion    string
	WhatsAppVerifyToken   string
	WhatsAppAppSecret     string
	WhatsAppTemplateLang  string
	// GeocoderURL is a Photon server for address search ("off" disables it).
	GeocoderURL string
	// GeoCountry limits address search to one country (ISO 3166 alpha-2).
	GeoCountry string
	// SentryDSN turns on error reporting; Release tags reports with the build.
	SentryDSN             string
	Release               string
	WhatsAppTplOTP        string
	WhatsAppTplOrderReady string
	WhatsAppTplWinback    string
	WhatsAppTplCampaign   string
	WhatsAppTplReceipt    string
	DevReturnOTP          bool
	EnableChangeStreams   bool
	WinbackDay1           time.Duration
	WinbackDay7           time.Duration
	WinbackDay21          time.Duration
	FontDir               string
	BrandDir              string
	CORSOrigin            string
	ResendAPIKey          string
	EmailFrom             string
	ResendAudienceID      string
	ResendWebhookSecret   string
	SupportEmail          string
	EmailAssetURL         string
	EmailLogoURL          string
	EmailLogoDarkURL      string
}

func Load() Config {
	loadDotEnv(".env", "../.env")
	mode := strings.ToLower(strings.TrimSpace(env("PAYSTACK_MODE", "mock")))
	if mode != "live" && mode != "test" && mode != "mock" {
		mode = "mock"
	}
	if env("PAYSTACK_SECRET_KEY", "") == "" && mode != "mock" {
		mode = "mock"
	}
	appEnv := strings.ToLower(env("APP_ENV", "development"))
	devLinks := env("DEV_RETURN_OTP", map[bool]string{true: "true", false: "false"}[appEnv == "development"]) == "true"
	if appEnv == "production" || appEnv == "staging" {
		devLinks = false // never hand out codes or reset links in API responses
	}
	return Config{
		AppEnv:                appEnv,
		MongoURI:              env("MONGO_URI", "mongodb://127.0.0.1:27017/?replicaSet=rs0"),
		MongoDB:               env("MONGO_DB", "nibbl"),
		RedisURL:              env("REDIS_URL", ""),
		RedisPrefix:           env("REDIS_PREFIX", "nibbl"),
		Addr:                  env("API_ADDR", ":8080"),
		JWTSecret:             env("JWT_SECRET", "dev-only-change-me"),
		PaystackSecret:        env("PAYSTACK_SECRET_KEY", ""),
		PaystackPublic:        env("PAYSTACK_PUBLIC_KEY", ""),
		PaystackMode:          mode,
		PaystackCurrency:      env("PAYSTACK_CURRENCY", "GHS"),
		AppBaseURL:            strings.TrimRight(env("APP_BASE_URL", "http://localhost:3000"), "/"),
		APIPublicURL:          strings.TrimRight(env("API_PUBLIC_URL", "http://localhost:8080"), "/"),
		StorageDriver:         env("STORAGE_DRIVER", "local"),
		StoragePath:           env("STORAGE_PATH", "./data"),
		S3Endpoint:            env("S3_ENDPOINT", ""),
		S3Region:              env("S3_REGION", "us-east-1"),
		S3Bucket:              env("S3_BUCKET", ""),
		S3AccessKey:           env("S3_ACCESS_KEY", ""),
		S3SecretKey:           env("S3_SECRET_KEY", ""),
		S3PublicBase:          strings.TrimRight(env("S3_PUBLIC_BASE", ""), "/"),
		S3ForcePathStyle:      env("S3_FORCE_PATH_STYLE", ""),
		S3ACL:                 env("S3_ACL", ""),
		MessagingDriver:       env("MESSAGING_DRIVER", "log"),
		ArkeselAPIKey:         strings.TrimSpace(env("ARKESEL_API_KEY", "")),
		ArkeselSenderID:       strings.TrimSpace(env("ARKESEL_SENDER_ID", "Nibbl")),
		ArkeselSandbox:        strings.EqualFold(strings.TrimSpace(env("ARKESEL_SANDBOX", "false")), "true"),
		ArkeselWebhookSecret:  strings.TrimSpace(env("ARKESEL_WEBHOOK_SECRET", "")),
		ArkeselDefaultCountry: strings.TrimSpace(env("ARKESEL_DEFAULT_COUNTRY", "233")),
		OTPSMSCountries:       splitList(env("OTP_SMS_COUNTRIES", "")),
		WhatsAppAccessToken:   strings.TrimSpace(env("WHATSAPP_ACCESS_TOKEN", "")),
		WhatsAppPhoneNumberID: strings.TrimSpace(env("WHATSAPP_PHONE_NUMBER_ID", "")),
		WhatsAppAPIVersion:    strings.TrimSpace(env("WHATSAPP_API_VERSION", "v21.0")),
		WhatsAppVerifyToken:   strings.TrimSpace(env("WHATSAPP_VERIFY_TOKEN", "")),
		WhatsAppAppSecret:     strings.TrimSpace(env("WHATSAPP_APP_SECRET", "")),
		WhatsAppTemplateLang:  strings.TrimSpace(env("WHATSAPP_TEMPLATE_LANG", "en")),
		GeocoderURL:           strings.TrimSpace(env("GEOCODER_URL", "https://photon.komoot.io")),
		GeoCountry:            strings.ToUpper(strings.TrimSpace(env("GEO_COUNTRY", "GH"))),
		SentryDSN:             strings.TrimSpace(env("SENTRY_DSN", "")),
		Release:               strings.TrimSpace(env("RELEASE", env("GIT_SHA", "dev"))),
		WhatsAppTplOTP:        strings.TrimSpace(env("WHATSAPP_TPL_OTP", "nibbl_login_code")),
		WhatsAppTplOrderReady: strings.TrimSpace(env("WHATSAPP_TPL_ORDER_READY", "nibbl_order_ready")),
		WhatsAppTplWinback:    strings.TrimSpace(env("WHATSAPP_TPL_WINBACK", "nibbl_winback")),
		WhatsAppTplCampaign:   strings.TrimSpace(env("WHATSAPP_TPL_CAMPAIGN", "nibbl_campaign")),
		WhatsAppTplReceipt:    strings.TrimSpace(env("WHATSAPP_TPL_RECEIPT", "nibbl_receipt")),
		DevReturnOTP:          devLinks,
		EnableChangeStreams:   env("ENABLE_CHANGE_STREAMS", "false") == "true",
		WinbackDay1:           dur("WINBACK_DAY1", 24*time.Hour),
		WinbackDay7:           dur("WINBACK_DAY7", 7*24*time.Hour),
		WinbackDay21:          dur("WINBACK_DAY21", 21*24*time.Hour),
		FontDir:               env("FONT_DIR", "assets/fonts"),
		BrandDir:              env("BRAND_DIR", "assets/brand"),
		CORSOrigin:            env("CORS_ORIGIN", "http://localhost:3000"),
		ResendAPIKey:          env("RESEND_API_KEY", ""),
		EmailFrom:             env("EMAIL_FROM", "Nibbl <hello@nibbl.menu>"),
		ResendAudienceID:      env("RESEND_AUDIENCE_ID", ""),
		ResendWebhookSecret:   env("RESEND_WEBHOOK_SECRET", ""),
		SupportEmail:          env("SUPPORT_EMAIL", "support@nibbl.menu"),
		EmailAssetURL:         strings.TrimRight(env("EMAIL_ASSET_URL", ""), "/"),
		EmailLogoURL:          strings.TrimSpace(env("EMAIL_LOGO_URL", "")),
		EmailLogoDarkURL:      strings.TrimSpace(env("EMAIL_LOGO_DARK_URL", "")),
	}
}

// Production reports whether APP_ENV is production.
func (c Config) Production() bool { return c.AppEnv == "production" }

// Deployed reports whether this is a shared environment (staging or
// production), where development shortcuts must be off.
func (c Config) Deployed() bool { return c.AppEnv == "production" || c.AppEnv == "staging" }

// Validate refuses settings that are unsafe once deployed. Staging may use
// Paystack test keys; production needs live ones.
func (c Config) Validate() error {
	if !c.Deployed() {
		return nil
	}
	var problems []string
	need := func(ok bool, msg string) {
		if !ok {
			problems = append(problems, msg)
		}
	}
	need(len(c.JWTSecret) >= 32 && c.JWTSecret != "dev-only-change-me" && !strings.Contains(c.JWTSecret, "replace-with"),
		"JWT_SECRET must be a random string of at least 32 characters")
	need(c.ResendAPIKey != "", "RESEND_API_KEY is required so verification and reset emails are delivered")
	need(strings.HasPrefix(c.AppBaseURL, "https://"), "APP_BASE_URL must use https")
	need(strings.HasPrefix(c.APIPublicURL, "https://"), "API_PUBLIC_URL must use https (it's in receipt, file and webhook links)")
	need(c.CORSOrigin != "" && !strings.Contains(c.CORSOrigin, "*") && !strings.Contains(c.CORSOrigin, "http://"),
		"CORS_ORIGIN must list the web app's https origin, with no wildcard")
	need(!strings.Contains(c.MongoURI, "127.0.0.1") && !strings.Contains(c.MongoURI, "localhost"),
		"MONGO_URI points at this machine; use the managed database")
	if c.AppEnv == "production" {
		need(c.PaystackMode == "live" && strings.HasPrefix(c.PaystackSecret, "sk_live_"),
			"PAYSTACK_MODE must be live with a sk_live_ key in production")
		need(c.StorageDriver == "s3", "STORAGE_DRIVER must be s3 in production: containers lose local files")
	} else {
		need(!c.PaystackMock(), "PAYSTACK_MODE and PAYSTACK_SECRET_KEY must be set (test keys are fine on staging)")
	}
	if len(problems) > 0 {
		return errors.New("unsafe " + c.AppEnv + " config: " + strings.Join(problems, "; "))
	}
	return nil
}

// Warnings are settings that work but should be fixed before real traffic.
func (c Config) Warnings() []string {
	if !c.Deployed() {
		return nil
	}
	var w []string
	if c.SentryDSN == "" {
		w = append(w, "SENTRY_DSN is empty: errors are only logged, not reported")
	}
	if c.RedisURL == "" {
		w = append(w, "REDIS_URL is empty: rate limits and caches are per instance, which is fine for one instance only")
	}
	if c.ResendWebhookSecret == "" {
		w = append(w, "RESEND_WEBHOOK_SECRET is empty: email bounces and complaints aren't recorded")
	}
	if strings.Contains(c.GeocoderURL, "photon.komoot.io") {
		w = append(w, "GEOCODER_URL is the public Photon service: self-host Photon or use a keyed provider for real traffic")
	}
	if c.StorageDriver != "s3" {
		w = append(w, "STORAGE_DRIVER is local: mount a persistent volume at STORAGE_PATH or files are lost on redeploy")
	}
	return w
}

func (c Config) PaystackMock() bool {
	return (c.PaystackMode != "live" && c.PaystackMode != "test") || c.PaystackSecret == ""
}

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

func dur(key string, fallback time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return fallback
	}
	return d
}

func loadDotEnv(paths ...string) {
	for _, p := range paths {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(b), "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			k = strings.TrimSpace(k)
			v = strings.Trim(strings.TrimSpace(v), `"'`)
			if _, exists := os.LookupEnv(k); !exists {
				_ = os.Setenv(k, v)
			}
		}
	}
}

// splitList reads a comma-separated setting, dropping blanks.
func splitList(raw string) []string {
	var out []string
	for _, p := range strings.Split(raw, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
