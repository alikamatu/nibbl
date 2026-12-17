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
	GeoCountry            string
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
	if appEnv == "production" {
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

// Validate refuses settings that are unsafe in production.
func (c Config) Validate() error {
	if !c.Production() {
		return nil
	}
	var problems []string
	if len(c.JWTSecret) < 32 || c.JWTSecret == "dev-only-change-me" || strings.Contains(c.JWTSecret, "replace-with") {
		problems = append(problems, "JWT_SECRET must be a random string of at least 32 characters")
	}
	if c.ResendAPIKey == "" {
		problems = append(problems, "RESEND_API_KEY is required so verification and reset emails are delivered")
	}
	if !strings.HasPrefix(c.AppBaseURL, "https://") {
		problems = append(problems, "APP_BASE_URL must use https")
	}
	if len(problems) > 0 {
		return errors.New("unsafe production config: " + strings.Join(problems, "; "))
	}
	return nil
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
