# =======================================================
# Deploy Cadelyt Telegram Bot Daemon to Fly.io (PowerShell)
# =======================================================

$ErrorActionPreference = "Stop"

Write-Host "🚀 Preparing Cadelyt Telegram Bot deployment to Fly.io..." -ForegroundColor Cyan

# 1. Check if fly CLI exists
$flyCmd = Get-Command "fly" -ErrorAction SilentlyContinue
if (-not $flyCmd) {
    $flyCmd = Get-Command "flyctl" -ErrorAction SilentlyContinue
}

if (-not $flyCmd) {
    Write-Host "❌ Error: Fly CLI is not installed." -ForegroundColor Red
    Write-Host "👉 Install it by running:" -ForegroundColor Yellow
    Write-Host "   iwr https://fly.io/install.ps1 -useb | iex" -ForegroundColor White
    exit 1
}

$fly = $flyCmd.Source
Write-Host "✅ Found Fly CLI: $fly" -ForegroundColor Green

# 2. Check login
Write-Host "🔍 Verifying Fly.io authentication..." -ForegroundColor Cyan
try {
    & $fly auth whoami
} catch {
    Write-Host "⚠️ Please log in to Fly.io:" -ForegroundColor Yellow
    & $fly auth login
}

$appName = "cadelyt-telegram-bot"

# 3. Create app if needed
Write-Host "📦 Verifying Fly.io app '$appName'..." -ForegroundColor Cyan
$appList = & $fly apps list
if ($appList -notmatch $appName) {
    Write-Host "Creating new Fly app '$appName'..." -ForegroundColor Cyan
    & $fly apps create $appName
}

# 4. Check for .env.production.local or .env to auto-seed secrets
if (Test-Path ".env.production.local") {
    Write-Host "Reading secrets from .env.production.local..." -ForegroundColor Cyan
    $envContent = Get-Content ".env.production.local"
    $token = ($envContent | Where-Object { $_ -match "^TELEGRAM_BOT_TOKEN=" } | ForEach-Object { ($_ -split "=", 2)[1] }).Trim(" `"'")
    $supaUrl = ($envContent | Where-Object { $_ -match "^SUPABASE_URL=" } | ForEach-Object { ($_ -split "=", 2)[1] }).Trim(" `"'")
    $supaKey = ($envContent | Where-Object { $_ -match "^SUPABASE_SERVICE_ROLE_KEY=" } | ForEach-Object { ($_ -split "=", 2)[1] }).Trim(" `"'")

    if ($token -and $supaUrl -and $supaKey) {
        Write-Host "Setting secrets on Fly.io..." -ForegroundColor Cyan
        & $fly secrets set TELEGRAM_BOT_TOKEN=$token SUPABASE_URL=$supaUrl SUPABASE_SERVICE_ROLE_KEY=$supaKey -a $appName
    }
}

# 5. Deploy
Write-Host "🚀 Building and deploying container to Fly.io..." -ForegroundColor Green
& $fly deploy --config fly.toml --dockerfile Dockerfile.telegram-bot -a $appName

Write-Host "`n🎉 Deployment finished!" -ForegroundColor Green
Write-Host "👉 Check live logs: fly logs -a $appName" -ForegroundColor Yellow
Write-Host "👉 Check status:   fly status -a $appName" -ForegroundColor Yellow
