.PHONY: phone phone-preview phone-live-data tester deploy-stached deploy-27 stached-backup stached-backup-install

# Play the site on your phone: local API + dev server behind Tailscale Serve,
# with a QR code to scan. See scripts/phone.sh.
phone:
	./scripts/phone.sh

# Same, but a production build, to see the link preview when you share it.
phone-preview:
	./scripts/phone.sh --preview

# Same, starting from a copy of the live database and puzzles (still throwaway).
phone-live-data:
	./scripts/phone.sh --live-data

CURRENT_BRANCH = $(shell git rev-parse --abbrev-ref HEAD)

# Deploy a branch to the tester, the Studio's always-on copy of Stached on
# your tailnet: the branch you're on, or BRANCH=…, as it is on GitHub. See
# scripts/tester.sh.
BRANCH ?= $(CURRENT_BRANCH)
tester:
	@git fetch -q origin $(BRANCH) || { echo "tester: push $(BRANCH) first; the tester deploys what's on GitHub" >&2; exit 1; }
	@[ "$(BRANCH)" != "$(CURRENT_BRANCH)" ] || [ "$$(git rev-parse HEAD)" = "$$(git rev-parse FETCH_HEAD)" ] || \
	  { echo "tester: push your last commits first; the tester deploys what's on GitHub" >&2; exit 1; }
	ssh personal-studio 'bash -s' $(BRANCH) < scripts/tester.sh

# Ship the Stached API to the Studio: the branch you're on here, as it is on
# GitHub. It backs up the database and restarts the API, which applies any new
# migrations as it starts. See stached-api/ops/deploy.sh.
deploy-stached:
	ssh personal-studio 'bash -s' $(CURRENT_BRANCH) < stached-api/ops/deploy.sh

# Ship the party game (assassin-api/) to the Studio: the branch you're on
# here, as it is on GitHub. It backs up the game, builds the game's pages and
# restarts the server. See assassin-api/ops/deploy.sh.
deploy-27:
	@git fetch -q origin $(CURRENT_BRANCH) && [ "$$(git rev-parse HEAD)" = "$$(git rev-parse FETCH_HEAD)" ] || \
	  { echo "deploy-27: push $(CURRENT_BRANCH) first; it deploys what's on GitHub" >&2; exit 1; }
	ssh personal-studio 'bash -s' $(CURRENT_BRANCH) < assassin-api/ops/deploy.sh

# Pull a fresh copy of the Stached database from the Studio to ~/Backups/stached.
stached-backup:
	./stached-api/ops/pull-backup.sh

# Pull that copy every day at 10am (or on wake, if this Mac was asleep then).
# The LaunchAgent runs the main checkout's script, even when installed from a
# worktree, so it outlives the worktree.
PULL_LABEL  = me.strelsov.stached-backup-pull
PULL_PLIST  = $(HOME)/Library/LaunchAgents/$(PULL_LABEL).plist
PULL_SCRIPT = $(dir $(shell git rev-parse --path-format=absolute --git-common-dir))stached-api/ops/pull-backup.sh
stached-backup-install:
	@test -f $(PULL_SCRIPT) || { echo "No $(PULL_SCRIPT) yet: update the main checkout first." >&2; exit 1; }
	@mkdir -p $(HOME)/Library/LaunchAgents $(HOME)/Backups/stached
	@printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>' \
	  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
	  '<plist version="1.0"><dict>' \
	  '<key>Label</key><string>$(PULL_LABEL)</string>' \
	  '<key>ProgramArguments</key><array><string>/bin/bash</string><string>$(PULL_SCRIPT)</string></array>' \
	  '<key>StartCalendarInterval</key><dict><key>Hour</key><integer>10</integer><key>Minute</key><integer>0</integer></dict>' \
	  '<key>StandardOutPath</key><string>$(HOME)/Backups/stached/pull.log</string>' \
	  '<key>StandardErrorPath</key><string>$(HOME)/Backups/stached/pull.log</string>' \
	  '</dict></plist>' > $(PULL_PLIST)
	@plutil -lint $(PULL_PLIST)
	@launchctl bootout gui/$$(id -u)/$(PULL_LABEL) 2>/dev/null || true
	@launchctl bootstrap gui/$$(id -u) $(PULL_PLIST)
	@echo "Daily Stached backup pull installed (10am). Log: ~/Backups/stached/pull.log"
