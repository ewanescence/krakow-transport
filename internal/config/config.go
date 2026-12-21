package config

import (
	"os"
	"strings"
	"time"
)

// Config holds runtime configuration loaded from environment variables.
type Config struct {
	Port             string
	DBPath           string
	ZTPBaseURL       string
	RTPollInterval   time.Duration
	GTFSSyncInterval time.Duration
	VehicleTTL       time.Duration
}

// Load reads configuration from the environment with sensible defaults.
func Load() Config {
	return Config{
		Port:             envString("PORT", "8080"),
		DBPath:           envString("DB_PATH", "./data/krakow.db"),
		ZTPBaseURL:       strings.TrimRight(envString("ZTP_BASE_URL", "https://gtfs.ztp.krakow.pl"), "/"),
		RTPollInterval:   envDuration("RT_POLL_INTERVAL", 10*time.Second),
		GTFSSyncInterval: envDuration("GTFS_SYNC_INTERVAL", 6*time.Hour),
		VehicleTTL:       envDuration("VEHICLE_TTL", 90*time.Second),
	}
}

func envString(key, fallback string) string {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	return v
}

func envDuration(key string, fallback time.Duration) time.Duration {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		return fallback
	}
	return d
}
