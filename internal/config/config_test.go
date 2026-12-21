package config

import (
	"testing"
	"time"
)

func TestLoadDefaults(t *testing.T) {
	t.Setenv("PORT", "")
	t.Setenv("DB_PATH", "")
	t.Setenv("ZTP_BASE_URL", "")
	t.Setenv("RT_POLL_INTERVAL", "")
	t.Setenv("GTFS_SYNC_INTERVAL", "")
	t.Setenv("VEHICLE_TTL", "")

	cfg := Load()
	if cfg.Port != "8080" {
		t.Fatalf("expected port 8080, got %q", cfg.Port)
	}
	if cfg.DBPath != "./data/krakow.db" {
		t.Fatalf("unexpected DBPath: %q", cfg.DBPath)
	}
	if cfg.ZTPBaseURL != "https://gtfs.ztp.krakow.pl" {
		t.Fatalf("unexpected ZTPBaseURL: %q", cfg.ZTPBaseURL)
	}
	if cfg.RTPollInterval != 15*time.Second {
		t.Fatalf("unexpected RTPollInterval: %v", cfg.RTPollInterval)
	}
	if cfg.GTFSSyncInterval != 6*time.Hour {
		t.Fatalf("unexpected GTFSSyncInterval: %v", cfg.GTFSSyncInterval)
	}
	if cfg.VehicleTTL != 90*time.Second {
		t.Fatalf("unexpected VehicleTTL: %v", cfg.VehicleTTL)
	}
}

func TestLoadOverridesAndInvalidDuration(t *testing.T) {
	t.Setenv("PORT", "9090")
	t.Setenv("DB_PATH", "/data/test.db")
	t.Setenv("ZTP_BASE_URL", "https://example.test/")
	t.Setenv("RT_POLL_INTERVAL", "20s")
	t.Setenv("GTFS_SYNC_INTERVAL", "bad")
	t.Setenv("VEHICLE_TTL", "-5s")

	cfg := Load()
	if cfg.Port != "9090" {
		t.Fatalf("expected port 9090, got %q", cfg.Port)
	}
	if cfg.DBPath != "/data/test.db" {
		t.Fatalf("unexpected DBPath: %q", cfg.DBPath)
	}
	if cfg.ZTPBaseURL != "https://example.test" {
		t.Fatalf("expected trimmed trailing slash, got %q", cfg.ZTPBaseURL)
	}
	if cfg.RTPollInterval != 20*time.Second {
		t.Fatalf("unexpected RTPollInterval: %v", cfg.RTPollInterval)
	}
	if cfg.GTFSSyncInterval != 6*time.Hour {
		t.Fatalf("expected fallback for invalid duration, got %v", cfg.GTFSSyncInterval)
	}
	if cfg.VehicleTTL != 90*time.Second {
		t.Fatalf("expected fallback for negative duration, got %v", cfg.VehicleTTL)
	}
}
