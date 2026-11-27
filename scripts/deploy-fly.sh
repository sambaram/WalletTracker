#!/usr/bin/env bash
# =======================================================
# Deploy Cadelyt Telegram Bot Daemon to Fly.io
# =======================================================

set -e

echo "🚀 Preparing Cadelyt Telegram Bot deployment to Fly.io..."

# 1. Check if flyctl or fly is installed
FLY_BIN=""
if command -v fly &> /dev/null; then
  FLY_BIN="fly"
elif command -v flyctl &> /dev/null; then
  FLY_BIN="flyctl"
else
  echo "❌ Error: Fly CLI is not installed."
  echo "👉 Install it via: curl -L https://fly.io/install.sh | sh"
  echo "   Or on Windows: iwr https://fly.io/install.ps1 -useb | iex"
  exit 1
fi

echo "✅ Found Fly CLI: $($FLY_BIN version)"

# 2. Check fly authentication
echo "🔍 Checking Fly.io authentication..."
$FLY_BIN auth whoami || {
  echo "⚠️ You need to log in to Fly.io first:"
  $FLY_BIN auth login
}

# 3. Create app if not already existing
APP_NAME="cadelyt-telegram-bot"
echo "📦 Verifying Fly.io app '${APP_NAME}'..."
if ! $FLY_BIN apps list | grep -q "$APP_NAME"; then
  echo "Creating new Fly.io app '${APP_NAME}'..."
  $FLY_BIN apps create "$APP_NAME" || true
fi

# 4. Prompt or set secrets from .env / .env.production.local if available
echo "🔑 Checking secrets..."
if [ -f .env.production.local ]; then
  echo "Reading secrets from .env.production.local..."
  TOKEN=$(grep '^TELEGRAM_BOT_TOKEN=' .env.production.local | cut -d '=' -f2- | tr -d '"'\''')
  SUPA_URL=$(grep '^SUPABASE_URL=' .env.production.local | cut -d '=' -f2- | tr -d '"'\''')
  SUPA_KEY=$(grep '^SUPABASE_SERVICE_ROLE_KEY=' .env.production.local | cut -d '=' -f2- | tr -d '"'\''')

  if [ -n "$TOKEN" ] && [ -n "$SUPA_URL" ] && [ -n "$SUPA_KEY" ]; then
    echo "Setting secrets on Fly.io..."
    $FLY_BIN secrets set \
      TELEGRAM_BOT_TOKEN="$TOKEN" \
      SUPABASE_URL="$SUPA_URL" \
      SUPABASE_SERVICE_ROLE_KEY="$SUPA_KEY" \
      --app "$APP_NAME"
  fi
fi

# 5. Deploy with Dockerfile.telegram-bot
echo "🚀 Building and deploying container to Fly.io..."
$FLY_BIN deploy \
  --config fly.toml \
  --dockerfile Dockerfile.telegram-bot \
  --app "$APP_NAME"

echo ""
echo "🎉 Deployment initiated successfully!"
echo "👉 Check live logs: $FLY_BIN logs -a $APP_NAME"
echo "👉 Check status:   $FLY_BIN status -a $APP_NAME"
