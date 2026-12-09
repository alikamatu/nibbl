.PHONY: help setup dev dev-web dev-api db-up db-down seed \
	lint lint-web lint-backend format format-check typecheck \
	test test-backend build build-web build-backend check clean

.DEFAULT_GOAL := help

help: ## Show available monorepo commands
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage:\n  make \033[36m<target>\033[0m\n\nTargets:\n"} /^[a-zA-Z0-9_-]+:.*?##/ { printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

setup: ## Install workspace dependencies, Go modules, and initialize .env
	pnpm install
	cd backend && go mod download
	@if [ ! -f .env ]; then cp .env.example .env && echo "Created .env from .env.example"; fi

db-up: ## Start local MongoDB single-node replica set via Docker Compose
	docker compose up -d

db-down: ## Stop local MongoDB container
	docker compose down

seed: ## Seed demo restaurants and fixtures into MongoDB
	cd backend && go run ./cmd/seed

dev-web: ## Run the Next.js frontend dev server
	pnpm dev:web

dev-api: ## Run the Go API server
	cd backend && go run ./cmd/api

dev: ## Run both Go API and Next.js frontend concurrently
	@trap 'kill 0' EXIT; \
	(cd backend && go run ./cmd/api) & \
	pnpm dev:web & \
	wait

lint-web: ## Run ESLint across JS/TS workspaces via Turborepo
	pnpm lint

lint-backend: ## Run golangci-lint (or go vet fallback) and gofmt check on backend
	pnpm go:fmt:check
	pnpm go:lint

lint: lint-web lint-backend ## Run all linters (web + backend)

format: ## Auto-format all JS/TS/JSON/CSS/MD and Go files
	pnpm format
	pnpm go:fmt

format-check: ## Check formatting without modifying files
	pnpm format:check
	pnpm go:fmt:check

typecheck: ## Run TypeScript typechecking across workspaces
	pnpm typecheck

test-backend: ## Run Go backend tests with race detector
	pnpm go:test

test: test-backend ## Run all test suites

build-web: ## Build Next.js frontend via Turborepo
	pnpm build

build-backend: ## Compile Go API and seed binaries
	cd backend && go build -o bin/api ./cmd/api && go build -o bin/seed ./cmd/seed

build: build-web build-backend ## Build both web and backend

check: format-check lint typecheck build ## Run full local verification (format, lint, typecheck, build)

clean: ## Remove build artifacts and caches
	pnpm turbo run clean
	rm -rf .turbo backend/bin
