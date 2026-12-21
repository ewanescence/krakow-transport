package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/ewanescence/krakow-transport/internal/config"
	"github.com/ewanescence/krakow-transport/internal/db"
	"github.com/ewanescence/krakow-transport/internal/gtfs"
	"github.com/ewanescence/krakow-transport/internal/handler"
	"github.com/ewanescence/krakow-transport/internal/realtime"
	"github.com/ewanescence/krakow-transport/web"
)

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	cfg := config.Load()

	if dir := filepath.Dir(cfg.DBPath); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			logger.Error("failed to create database directory", "dir", dir, "err", err)
			os.Exit(1)
		}
	}

	store, err := db.OpenSQLite(cfg.DBPath)
	if err != nil {
		logger.Error("failed to open sqlite database", "path", cfg.DBPath, "err", err)
		os.Exit(1)
	}
	defer func() { _ = store.Close() }()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	hub := realtime.NewHub()
	rtSvc := realtime.NewService(store, cfg.ZTPBaseURL, cfg.VehicleTTL, hub, logger)
	syncer := gtfs.NewSyncer(store, cfg.ZTPBaseURL, func() {
		if err := rtSvc.ReloadLookup(ctx); err != nil {
			logger.Warn("failed to reload realtime lookup after sync", "err", err)
		}
	}, logger)
	syncer.SetTempDir(filepath.Dir(cfg.DBPath))

	go syncer.RunLoop(ctx, cfg.GTFSSyncInterval)
	go rtSvc.RunLoop(ctx, cfg.RTPollInterval)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler.NewServer(store, rtSvc, web.StaticFS(), logger),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		logger.Info("krakow-transport listening", "addr", srv.Addr, "db", cfg.DBPath, "ztp", cfg.ZTPBaseURL)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("http server error", "err", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	logger.Info("shutting down gracefully")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("http shutdown error", "err", err)
	}
}
