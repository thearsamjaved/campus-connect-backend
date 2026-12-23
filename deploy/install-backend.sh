#!/usr/bin/env bash
# Sets up the CampusConnect backend on a new Ubuntu 24.04 VM. Run as root by the
# scale set's Custom Script extension; safe to run again to install newer code.
#
#   bash install-backend.sh <key-vault-url> <managed-identity-client-id>
#
# Neither argument is a secret. The backend reads its secrets from Key Vault itself.
# Log: /var/log/campusconnect-install.log
set -euo pipefail

KEY_VAULT_URL="${1:?Usage: install-backend.sh <key-vault-url> <managed-identity-client-id>}"
IDENTITY_CLIENT_ID="${2:?Usage: install-backend.sh <key-vault-url> <managed-identity-client-id>}"

REPO_URL="https://github.com/thearsamjaved/campus-connect-backend.git"
BRANCH="main"
PORT=80
TIMEZONE="UTC"
APP_DIR="/opt/campusconnect"
APP_USER="campusconnect"

exec > >(tee -a /var/log/campusconnect-install.log) 2>&1
trap 'echo "FAILED at line $LINENO"' ERR
echo "=== Install started $(date -u) ==="

export DEBIAN_FRONTEND=noninteractive
# A new VM may still be running its own updates, so wait for the apt lock.
apt_get() { apt-get -o DPkg::Lock::Timeout=600 -o Acquire::Retries=5 "$@"; }
# One dropped connection must not leave a new VM broken.
retry() { local n; for n in 1 2 3 4; do "$@" && return 0; echo "Attempt $n failed, trying again"; sleep $((n * 5)); done; "$@"; }
download() { curl -fsSL --retry 5 --retry-all-errors --connect-timeout 15 "$@"; }

echo "--- Installing Node.js 22 and git"
apt_get update
apt_get install -y ca-certificates curl git gnupg
download https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
apt_get update
apt_get install -y nodejs

echo "--- Downloading the backend"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
get_code() { rm -rf "$APP_DIR.new"; git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR.new"; }
retry get_code
# Never start from a database or activity file that was committed by mistake.
rm -rf "$APP_DIR.new/data"
chown -R "$APP_USER:$APP_USER" "$APP_DIR.new"
# --ignore-scripts skips compiling better-sqlite3, which only local development uses.
cd "$APP_DIR.new"
retry runuser -u "$APP_USER" -- env HOME="/home/$APP_USER" npm ci --omit=dev --ignore-scripts --no-audit --no-fund
cd /
chown -R root:root "$APP_DIR.new"

echo "--- Creating the service"
cat > /etc/campusconnect.env <<ENV
NODE_ENV=production
HOST=0.0.0.0
PORT=$PORT
CAMPUS_TIMEZONE=$TIMEZONE
KEY_VAULT_URL=$KEY_VAULT_URL
AZURE_CLIENT_ID=$IDENTITY_CLIENT_ID
DB_TYPE=mssql
DB_NAME=campusconnect
ACTIVITY_STORE=cosmos
ENV

cat > /etc/systemd/system/campusconnect.service <<UNIT
[Unit]
Description=CampusConnect backend
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=/etc/campusconnect.env
ExecStart=/usr/bin/node src/server.js
Restart=always
RestartSec=5
# Lets a non-root user listen on port 80.
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

systemctl stop campusconnect 2>/dev/null || true
rm -rf "$APP_DIR"
mv "$APP_DIR.new" "$APP_DIR"
systemctl daemon-reload
systemctl enable campusconnect
systemctl restart campusconnect

echo "--- Waiting for the backend to become healthy (up to 3 minutes)"
for _ in $(seq 1 36); do
  if curl -fsS -m 5 "http://127.0.0.1:$PORT/api/health" 2>/dev/null; then
    echo
    echo "=== Install finished $(date -u) ==="
    exit 0
  fi
  sleep 5
done
echo "The backend is installed but not healthy. Its last log lines:"
journalctl -u campusconnect -n 30 --no-pager
exit 1
