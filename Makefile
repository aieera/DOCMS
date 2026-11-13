# SeDoc — root Makefile
# All targets are idempotent and safe to re-run.

SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

# ---- Config ----------------------------------------------------------------

GO              ?= go
# Go tooling is version-pinned and run through `go run pkg@version` so the
# binaries are built with the workspace toolchain (go1.26 — older prebuilt
# golangci-lint/gosec cannot load go1.26 modules) and nothing is installed
# system-wide. CI calls the same targets, so the pins live only here (R-11).
GOLANGCI_LINT_VERSION ?= v2.13.2
GOSEC_VERSION         ?= v2.29.0
GOVULNCHECK_VERSION   ?= v1.9.0
GOLANGCI_LINT   ?= $(GO) run github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$(GOLANGCI_LINT_VERSION)
GOSEC           ?= $(GO) run github.com/securego/gosec/v2/cmd/gosec@$(GOSEC_VERSION)
GOVULNCHECK     ?= $(GO) run golang.org/x/vuln/cmd/govulncheck@$(GOVULNCHECK_VERSION)
# Extra flags: CI passes e.g. LINT_ARGS=--new-from-merge-base=origin/main to
# gate only issues introduced by the change while the backlog is burned down.
LINT_ARGS       ?=
GOSEC_ARGS      ?= -severity high -confidence high
BUF             ?= buf
MIGRATE         ?= migrate
DOCKER          ?= docker
COMPOSE         ?= docker compose

REGISTRY        ?= ghcr.io/aieera/sedoc
VERSION         ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo "dev")
COMMIT          ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo "none")
LDFLAGS         := -w -s -X main.version=$(VERSION) -X main.commit=$(COMMIT)

DATABASE_URL    ?= postgres://sedoc:devpassword@localhost:15432/sedoc?sslmode=disable

# The 14 Go modules in go.work that ship a server binary (H-21: graphql-gateway
# and mcp-server were missing, so nothing built or pushed them).
SERVICES := document storage search auth policy workflow notification audit signature billing connector task graphql-gateway mcp-server

# Non-Go images and their build contexts (<image>=<context>:<dockerfile>).
# Every image is published as $(REGISTRY)/<image> — the one namespace Helm,
# docker-compose.prebuilt.yml, the airgap bundle and install.sh pull from.
OTHER_IMAGES := \
	collaboration=services/collaboration:services/collaboration/Dockerfile \
	intelligence=services/intelligence:services/intelligence/Dockerfile \
	preview=services/preview:services/preview/Dockerfile \
	signature-signer=services/signature-signer:services/signature-signer/Dockerfile \
	web=.:web/Dockerfile

# ---- Help ------------------------------------------------------------------

.PHONY: help
help: ## Show this help
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage: make \033[36m<target>\033[0m\n\nTargets:\n"} /^[a-zA-Z_-]+:.*?##/ { printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# ---- Build / Test / Lint ---------------------------------------------------

.PHONY: build
build: ## Build all service binaries into ./bin
	@mkdir -p bin
	@for svc in $(SERVICES); do \
		if [ -d "services/$$svc" ]; then \
			echo ">> building $$svc"; \
			(cd services/$$svc && $(GO) build -ldflags="$(LDFLAGS)" -o ../../bin/$$svc ./cmd/server) || exit 1; \
		fi; \
	done

# The dms-sync agent is its own stdlib-only module (not in go.work), so the
# service targets above and `make test` never touch it.
.PHONY: build-sync
build-sync: ## Build the dms-sync agent for this machine into ./bin
	@mkdir -p bin
	cd cmd/dms-sync && GOWORK=off $(GO) build -ldflags="$(LDFLAGS)" -o ../../bin/dms-sync .

.PHONY: test-sync
test-sync: ## Test the dms-sync agent and its Linux/macOS/Windows installers
	cd cmd/dms-sync && GOWORK=off $(GO) test -race -count=1 ./...

.PHONY: release-sync
release-sync: ## Cross-build dms-sync archives (Linux, macOS, Windows) + SHA256SUMS into dist/dms-sync/
	@scripts/release-dms-sync.sh $(VERSION)

# The repo root is not a Go module (go.work workspace), so a bare `./...`
# fails under go1.26+. Targets below iterate the workspace modules instead.
WORKSPACE_MODULE_DIRS = $$($(GO) list -m -f '{{.Dir}}')

.PHONY: test
test: ## Run all tests with race detector
	@for dir in $(WORKSPACE_MODULE_DIRS); do \
		echo ">> test $${dir#$(CURDIR)/}"; \
		(cd $$dir && $(GO) test -race -timeout 5m ./...) || exit 1; \
	done

.PHONY: test-audit test-billing test-connector test-notification test-signature test-storage test-task test-workflow test-services
test-audit:        ; $(GO) test -race -cover ./services/audit/... ## Run audit tests
test-billing:      ; $(GO) test -race -cover ./services/billing/... ## Run billing tests
test-connector:    ; $(GO) test -race -cover ./services/connector/... ## Run connector tests
test-notification: ; $(GO) test -race -cover ./services/notification/... ## Run notification tests
test-signature:    ; $(GO) test -race -cover ./services/signature/... ## Run signature tests
test-storage:      ; $(GO) test -race -cover ./services/storage/... ## Run storage tests
test-task:         ; $(GO) test -race -cover ./services/task/... ## Run task tests
test-workflow:     ; $(GO) test -race -cover ./services/workflow/... ## Run workflow tests
test-services: test-audit test-billing test-connector test-notification test-signature test-storage test-task test-workflow ## Run every Go service's unit tests

.PHONY: test-cover
test-cover: ## Run tests with coverage report
	@echo "mode: atomic" > coverage.txt
	@for dir in $(WORKSPACE_MODULE_DIRS); do \
		echo ">> cover $${dir#$(CURDIR)/}"; \
		(cd $$dir && $(GO) test -race -covermode=atomic -coverprofile=coverage.part ./...) || exit 1; \
		tail -n +2 $$dir/coverage.part >> coverage.txt 2>/dev/null; \
		rm -f $$dir/coverage.part; \
	done
	$(GO) tool cover -html=coverage.txt -o coverage.html

.PHONY: lint
# integration/ is its own module outside go.work (integration/go.work), so
# `go list -m` does not list it; LINT_DIRS adds it. Override LINT_DIRS to lint
# a subset, e.g. `make lint LINT_DIRS=integration`.
LINT_DIRS ?= $(WORKSPACE_MODULE_DIRS) $(CURDIR)/integration

lint: ## Run golangci-lint in every workspace module + integration/ (LINT_ARGS/LINT_DIRS)
	@rc=0; for dir in $(LINT_DIRS); do \
		echo ">> lint $${dir#$(CURDIR)/}"; \
		(cd $$dir && $(GOLANGCI_LINT) run $(LINT_ARGS) ./...) || rc=1; \
	done; exit $$rc

.PHONY: fmt
fmt: ## Format Go code
	@for dir in $(WORKSPACE_MODULE_DIRS); do \
		(cd $$dir && $(GO) fmt ./...) || exit 1; \
	done
	@command -v goimports >/dev/null && goimports -w -local github.com/aieera/sedoc . || true

.PHONY: tidy
tidy: ## Run go mod tidy in every service module
	@for svc in $(SERVICES); do \
		if [ -d "services/$$svc" ]; then \
			echo ">> tidy $$svc"; \
			(cd services/$$svc && $(GO) mod tidy) || exit 1; \
		fi; \
	done
	@if [ -d "pkg" ] && [ -f "pkg/go.mod" ]; then (cd pkg && $(GO) mod tidy); fi

# ---- Proto -----------------------------------------------------------------

.PHONY: proto-gen
proto-gen: ## Generate Go stubs, gateway, and OpenAPI from .proto files
	cd proto && $(BUF) dep update && $(BUF) generate
	python3 scripts/merge-openapi.py  # fold hand-wired routes into the generated swagger (survives regen)
	@echo "stubs in proto/gen/go/ — run 'cd proto/gen/go && go mod tidy' if deps changed"

.PHONY: proto-lint
proto-lint: ## Lint .proto files
	cd proto && $(BUF) lint

.PHONY: proto-breaking
proto-breaking: ## Detect breaking proto changes against main
	cd proto && $(BUF) breaking --against '.git#branch=main,subdir=proto'

# ---- Migrations ------------------------------------------------------------

MIGRATIONS_DIR ?= services/$(SERVICE)/migrations

# R-14: the bookkeeping table must match every other migration path
# (scripts/migrate-all.sh, install.sh, the Helm migrate Job): document uses
# golang-migrate's default `schema_migrations`; every other service uses
# `<svc>_schema_migrations`. Pointing document at a different table makes
# migrate re-apply its whole chain from 000001.
MIGRATIONS_URL = $(if $(filter document,$(SERVICE)),$(DATABASE_URL),$(DATABASE_URL)&x-migrations-table=$(SERVICE)_schema_migrations)

.PHONY: migrate-up
migrate-up: ## Run all up migrations for SERVICE=<name> (fresh DB: use `make migrate`, the order is interleaved)
	@if [ -z "$(SERVICE)" ]; then echo "SERVICE=<name> required"; exit 1; fi
	$(MIGRATE) -database "$(MIGRATIONS_URL)" -path $(MIGRATIONS_DIR) up

.PHONY: migrate-down
migrate-down: ## Roll back last migration for SERVICE=<name>
	@if [ -z "$(SERVICE)" ]; then echo "SERVICE=<name> required"; exit 1; fi
	$(MIGRATE) -database "$(MIGRATIONS_URL)" -path $(MIGRATIONS_DIR) down 1

.PHONY: migrate-create
migrate-create: ## Create new migration: make migrate-create SERVICE=<svc> NAME=<name>
	@if [ -z "$(SERVICE)" ] || [ -z "$(NAME)" ]; then echo "SERVICE and NAME required"; exit 1; fi
	$(MIGRATE) create -ext sql -dir $(MIGRATIONS_DIR) -seq $(NAME)

# VERSION doubles as the image tag (git describe) above, so it is never
# empty here — require an explicit numeric value instead.
.PHONY: migrate-force
migrate-force: ## Force migration version (recovery): SERVICE=<svc> VERSION=<n>
	@if [ -z "$(SERVICE)" ]; then echo "SERVICE and VERSION required"; exit 1; fi
	@case "$(VERSION)" in ''|*[!0-9]*) echo "VERSION=<n> (numeric) required, got '$(VERSION)'"; exit 1;; esac
	$(MIGRATE) -database "$(MIGRATIONS_URL)" -path $(MIGRATIONS_DIR) force $(VERSION)

# ---- Docker ----------------------------------------------------------------

.PHONY: docker-up
docker-up: ## Start local dev infrastructure
	$(COMPOSE) up -d

.PHONY: docker-up-prebuilt
docker-up-prebuilt: ## Start the full stack using pre-built images from ghcr.io (set SEDOC_IMAGE_TAG to pin a version)
	$(COMPOSE) -f docker-compose.yml -f docker-compose.prebuilt.yml pull
	$(COMPOSE) -f docker-compose.yml -f docker-compose.prebuilt.yml up -d
	./scripts/wait-for-health.sh

.PHONY: docker-down
docker-down: ## Stop local dev infrastructure
	$(COMPOSE) down

.PHONY: docker-logs
docker-logs: ## Tail compose logs
	$(COMPOSE) logs -f

.PHONY: docker-build
docker-build: ## Build every image as $(REGISTRY)/<svc>:$(VERSION)
	@for svc in $(SERVICES); do \
		echo ">> building image $$svc"; \
		$(DOCKER) build -f build/Dockerfile.go-service --build-arg SERVICE=$$svc --build-arg VERSION=$(VERSION) \
			-t $(REGISTRY)/$$svc:$(VERSION) . || exit 1; \
	done
	@for spec in $(OTHER_IMAGES); do \
		img=$${spec%%=*}; rest=$${spec#*=}; ctx=$${rest%%:*}; file=$${rest#*:}; \
		echo ">> building image $$img"; \
		$(DOCKER) build -f $$file -t $(REGISTRY)/$$img:$(VERSION) $$ctx || exit 1; \
	done

.PHONY: docker-push
docker-push: ## Push every image built by docker-build
	@for img in $(SERVICES) $(foreach spec,$(OTHER_IMAGES),$(firstword $(subst =, ,$(spec)))); do \
		$(DOCKER) push $(REGISTRY)/$$img:$(VERSION) || exit 1; \
	done

# ---- Local setup (one-command onboarding) ---------------------------------

.PHONY: setup
setup: gen-env up migrate seed ## Full local setup: env, docker, migrate, seed
	@echo ""
	@echo "Setup complete. Start the web UI with 'make run-web'."
	@echo "Then open http://localhost:3000 and log in with the credentials above."

.PHONY: wake
wake: ## Recover from a Docker/WSL restart: up + verify + restart dead-port containers
	bash scripts/wake.sh $(ARGS)

.PHONY: wake-rebuild
wake-rebuild: ## Like 'wake' but rebuilds all images first (~5-10 min)
	bash scripts/wake.sh --rebuild

.PHONY: gen-env
gen-env: ## Generate .env from .env.example with random secrets
	./scripts/gen-dev-env.sh

.PHONY: up
up: ## Start all infra services via docker compose + wait for health
	$(COMPOSE) up -d
	./scripts/wait-for-health.sh

.PHONY: migrate
migrate: ## Run all DB migrations (ordered across services)
	MIGRATE="$(MIGRATE)" DATABASE_URL="$(DATABASE_URL)" ./scripts/migrate-all.sh

.PHONY: seed
seed: ## Insert default organization and admin user (idempotent)
	./scripts/seed.sh

.PHONY: run-all
run-all: ## Run all Go services locally in the background (requires 'up')
	./scripts/run-all-services.sh

.PHONY: stop-all
stop-all: ## Stop all locally-running Go services started by run-all
	@if [ -f .run/services.pids ]; then \
		cat .run/services.pids | cut -d: -f1 | xargs -r kill 2>/dev/null || true; \
		rm -f .run/services.pids; \
		echo "Stopped."; \
	else \
		echo "No services.pids file — nothing to stop."; \
	fi

.PHONY: run-web
run-web: ## Run the web dev server (Vite)
	cd web && npm run dev

.PHONY: reset
reset: ## DANGER: destroy all local data and start fresh
	$(COMPOSE) down -v
	rm -rf .run
	$(MAKE) setup

# ---- Security --------------------------------------------------------------

.PHONY: security-check
security-check: ## Run gosec + govulncheck in every workspace module
	@rc=0; for dir in $(WORKSPACE_MODULE_DIRS); do \
		echo ">> gosec $${dir#$(CURDIR)/}"; \
		(cd $$dir && $(GOSEC) $(GOSEC_ARGS) -quiet ./...) || rc=1; \
		echo ">> govulncheck $${dir#$(CURDIR)/}"; \
		(cd $$dir && $(GOVULNCHECK) ./...) || rc=1; \
	done; exit $$rc

# ---- Load Testing ----------------------------------------------------------

.PHONY: load-test load-doc-crud load-search load-upload load-mixed load-isolation load-chaos load-readiness

load-test: ## Run all standard load tests
	$(MAKE) -C tests/load all

load-doc-crud: ## Load test: document CRUD (1K users, 30 min)
	$(MAKE) -C tests/load doc-crud

load-search: ## Load test: search (200 req/s, 15 min)
	$(MAKE) -C tests/load search

load-upload: ## Load test: upload (100 concurrent, SHA-256 verify)
	$(MAKE) -C tests/load upload

load-mixed: ## Load test: mixed realistic (10K users, 1 hour)
	$(MAKE) -C tests/load mixed

load-isolation: ## Load test: cross-tenant isolation (10 tenants, zero violations)
	$(MAKE) -C tests/load isolation

load-chaos: ## Chaos tests (requires kubectl access)
	$(MAKE) -C tests/load chaos

load-readiness: ## Full production readiness check
	$(MAKE) -C tests/load readiness

.PHONY: clean
clean: ## Remove build artifacts
	rm -rf bin dist coverage.txt coverage.html
