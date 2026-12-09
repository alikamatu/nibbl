package config

import (
	"os"
	"strings"
	"time"
)

// Config is loaded from the environment. A local .env file fills any key that is not already set.
type Config struct {
	MongoURI            string
	MongoDB             string
	Addr                string
	JWTSecret           string
	PaystackSecret      string
	PaystackPublic      string
	PaystackMode        string
	PaystackCurrency    string
	AppBaseURL          string
	APIPublicURL        string
	StorageDriver       string
	StoragePath         string
	S3Endpoint          string
	S3Region            string
	S3Bucket            string
	S3AccessKey         string
	S3SecretKey         string
	S3PublicBase        string
	S3ForcePathStyle    string
	S3ACL               string
	MessagingDriver     string
	DevReturnOTP        bool
	EnableChangeStreams bool
	WinbackDay1         time.Duration
	WinbackDay7         time.Duration
	WinbackDay21        time.Duration
	FontDir             string
	BrandDir            string
	CORSOrigin          string
}

func Load() Config {
	loadDotEnv(".env", "../.env")
	mode := env("PAYSTACK_MODE", "mock")
	if env("PAYSTACK_SECRET_KEY", "") == "" && mode == "live" {
		mode = "mock"
	}
	return Config{
		MongoURI:            env("MONGO_URI", "mongodb://127.0.0.1:27017/?replicaSet=rs0"),
		MongoDB:             env("MONGO_DB", "nibbl"),
		Addr:                env("API_ADDR", ":8080"),
		JWTSecret:           env("JWT_SECRET", "dev-only-change-me"),
		PaystackSecret:      env("PAYSTACK_SECRET_KEY", ""),
		PaystackPublic:      env("PAYSTACK_PUBLIC_KEY", ""),
		PaystackMode:        mode,
		PaystackCurrency:    env("PAYSTACK_CURRENCY", "GHS"),
		AppBaseURL:          strings.TrimRight(env("APP_BASE_URL", "http://localhost:3000"), "/"),
		APIPublicURL:        strings.TrimRight(env("API_PUBLIC_URL", "http://localhost:8080"), "/"),
		StorageDriver:       env("STORAGE_DRIVER", "local"),
		StoragePath:         env("STORAGE_PATH", "./data"),
		S3Endpoint:          env("S3_ENDPOINT", ""),
		S3Region:            env("S3_REGION", "us-east-1"),
		S3Bucket:            env("S3_BUCKET", ""),
		S3AccessKey:         env("S3_ACCESS_KEY", ""),
		S3SecretKey:         env("S3_SECRET_KEY", ""),
		S3PublicBase:        strings.TrimRight(env("S3_PUBLIC_BASE", ""), "/"),
		S3ForcePathStyle:    env("S3_FORCE_PATH_STYLE", ""),
		S3ACL:               env("S3_ACL", ""),
		MessagingDriver:     env("MESSAGING_DRIVER", "log"),
		DevReturnOTP:        env("DEV_RETURN_OTP", "true") == "true",
		EnableChangeStreams: env("ENABLE_CHANGE_STREAMS", "false") == "true",
		WinbackDay1:         dur("WINBACK_DAY1", 24*time.Hour),
		WinbackDay7:         dur("WINBACK_DAY7", 7*24*time.Hour),
		WinbackDay21:        dur("WINBACK_DAY21", 21*24*time.Hour),
		FontDir:             env("FONT_DIR", "assets/fonts"),
		BrandDir:            env("BRAND_DIR", "assets/brand"),
		CORSOrigin:          env("CORS_ORIGIN", "http://localhost:3000"),
	}
}

func (c Config) PaystackMock() bool {
	return c.PaystackMode != "live" || c.PaystackSecret == ""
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
