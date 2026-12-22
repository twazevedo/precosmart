#!/usr/bin/env bash
# ==============================================================================
# PreçoSmart — Setup Google Cloud Always Free (e2-micro Ubuntu 24.04/22.04)
# 24/7 em disco SSD permanente (30 GB Standard), sem MongoDB e sem UptimeRobot.
# Otimizado para 1 GB RAM + 2 GB Swap com PM2, Nginx e Firewall UFW.
# ==============================================================================
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/twazevedo/precosmart.git}"
APP_DIR="${APP_DIR:-/opt/precosmart}"
SITE_PORT=3001
BOT_PORT=10000
NODE_MAJOR=22

echo "================================================================="
echo "  PREÇOSMART — INSTALAÇÃO GOOGLE CLOUD ALWAYS FREE (24/7)"
echo "================================================================="

if [ "$(id -u)" -ne 0 ]; then
  SUDO="sudo"
else
  SUDO=""
fi

# 1. Swap de 2 GB (essencial na VM e2-micro de 1 GB RAM)
if ! swapon --show | grep -q '/swapfile'; then
  echo "[1/7] Criando arquivo de swap de 2 GB..."
  $SUDO fallocate -l 2G /swapfile || $SUDO dd if=/dev/zero of=/swapfile bs=1M count=2048
  $SUDO chmod 600 /swapfile
  $SUDO mkswap /swapfile
  $SUDO swapon /swapfile
  echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
  $SUDO sysctl vm.swappiness=20 >/dev/null 2>&1 || true
else
  echo "[1/7] Swap já configurado."
fi

# 2. Pacotes do sistema + Node.js 22 LTS + PM2
echo "[2/7] Instalando dependências do sistema, Nginx, UFW e Node.js ${NODE_MAJOR} LTS..."
$SUDO apt-get update -y
$SUDO apt-get install -y curl git nginx ufw ca-certificates build-essential

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt "$NODE_MAJOR" ]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | $SUDO -E bash -
  $SUDO apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  $SUDO npm install -g pm2
fi

# 3. Código do PreçoSmart
echo "[3/7] Baixando repositório oficial em ${APP_DIR}..."
$SUDO mkdir -p "$APP_DIR"
$SUDO chown -R "$(whoami)":"$(whoami)" "$APP_DIR"

if [ -d "${APP_DIR}/.git" ]; then
  cd "$APP_DIR"
  git fetch origin main
  git reset --hard origin/main
else
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
  cd "$APP_DIR"
fi

# 4. Dependências e build de produção (com teto de RAM seguro para e2-micro)
echo "[4/7] Instalando pacotes e gerando build do frontend..."
cd "${APP_DIR}/backend"
npm ci --omit=dev

cd "${APP_DIR}/frontend"
npm ci
NODE_OPTIONS="--max-old-space-size=768" npm run build

cd "${APP_DIR}/whatsapp-bot"
npm ci --omit=dev

mkdir -p "${APP_DIR}/backend/data" "${APP_DIR}/whatsapp-bot/session" "${APP_DIR}/whatsapp-bot/logs"

# 5. Template seguro do .env (sem MONGO_URI — sessão e bancos ficam no disco permanente!)
ENV_FILE="${APP_DIR}/whatsapp-bot/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "[5/7] Criando template inicial ${ENV_FILE}..."
  GEN_API_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  GEN_ENC_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  cat > "$ENV_FILE" <<EOF
PORT=${BOT_PORT}
HOST=127.0.0.1
NODE_ENV=production
TZ=America/Sao_Paulo

# Grupo VIP Principal
WA_GROUP_NAME=PreçoSmart | Ofertas & Achadinhos 🔥
WA_GROUP_INVITE_CODE=Lo3ONNfAXVh5cEe2Pg6gM7
WA_GROUP_JID=120363428098199018@g.us

# Agentes por categoria da Comunidade + Segurança por país
ENABLE_COMMUNITY_CATEGORY_AGENTS=true
ADMIN_ALLOWED_COUNTRIES=BR
ENABLE_NIGHT_MODE=true
NIGHT_MODE_START=23:30
NIGHT_MODE_END=07:30
ENABLE_AUTO_GIT_SYNC=false
GUARDIAN_MAX_RSS_MB=420

# Cadência segura anti-ban do WhatsApp
ANTI_FLOOD_MIN_SECONDS=75
ANTI_FLOOD_MAX_SECONDS=140
MAX_MESSAGES_PER_HOUR=24
MAX_QUEUE_DAY=24
DEDUP_TTL_HOURS=24
PECHINCHOU_INTERVAL_MINUTES=7
AWIN_INTERVAL_MINUTES=3
ROTATION_INTERVAL_MINUTES=3

# URL pública do site (preencha com http://SEU_IP ou https://seudominio.com.br)
PUBLIC_SITE_URL=

# Tags oficiais de afiliado
AFFILIATE_AMAZON=precosmartapp-20
AFFILIATE_ML=azs5603820
AFFILIATE_ML_TOOL=12773754
AFFILIATE_SHOPEE=18361251220
AFFILIATE_MAGALU=precosmartvip
AFFILIATE_AWIN=3077915
AFFILIATE_BOTICARIO=27065696
AFFILIATE_TERABYTE=2043261
AFFILIATE_TERABYTE_TAG=precosterabyte

# Chaves criptográficas geradas automaticamente
API_SECRET_KEY=${GEN_API_KEY}
APP_MASTER_KEY=${GEN_API_KEY}
ENCRYPTION_KEY=${GEN_ENC_KEY}
EOF
  chmod 600 "$ENV_FILE"
else
  echo "[5/7] Arquivo ${ENV_FILE} já existe — preservando suas chaves."
fi

# 6. Ecosystem PM2 (2 processos leves otimizados para e2-micro)
echo "[6/7] Configurando PM2 e Nginx (bot fechado em 127.0.0.1:${BOT_PORT})..."
cat > "${APP_DIR}/ecosystem.config.cjs" <<EOF
module.exports = {
  apps: [
    {
      name: 'precosmart-site',
      cwd: '${APP_DIR}/backend',
      script: 'src/server.js',
      max_memory_restart: '350M',
      node_args: '--max-old-space-size=256',
      env: {
        NODE_ENV: 'production',
        ENABLE_HTTPS: 'false',
        PORT: '${SITE_PORT}',
        TZ: 'America/Sao_Paulo',
        SITE_ALLOWED_COUNTRIES: 'BR',
        ADMIN_ALLOWED_COUNTRIES: 'BR',
        VITRINE_LIVE_INTERVAL_MINUTES: '12',
        AFFILIATE_AMAZON: 'precosmartapp-20',
        AFFILIATE_ML: 'azs5603820',
        AFFILIATE_ML_TOOL: '12773754',
        AFFILIATE_SHOPEE: '18361251220',
        AFFILIATE_MAGALU: 'precosmartvip',
        AFFILIATE_AWIN: '3077915',
        AFFILIATE_BOTICARIO: '27065696',
        AFFILIATE_TERABYTE: '2043261',
        AFFILIATE_TERABYTE_TAG: 'precosterabyte',
        WA_GROUP_INVITE_CODE: 'Lo3ONNfAXVh5cEe2Pg6gM7'
      }
    },
    {
      name: 'precosmart-bot',
      cwd: '${APP_DIR}/whatsapp-bot',
      script: 'guardian.js',
      max_memory_restart: '420M',
      env: {
        NODE_ENV: 'production',
        TZ: 'America/Sao_Paulo',
        GUARDIAN_MAX_RSS_MB: '420'
      }
    }
  ]
};
EOF

$SUDO tee /etc/nginx/sites-available/precosmart >/dev/null <<EOF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    server_tokens off;
    client_max_body_size 2m;

    # Bloqueio imediato de sondas maliciosas
    location ~* (/\.(env|git)|wp-admin|wp-login|phpmyadmin|xmlrpc|\.php$|\.sql$) {
        return 404;
    }

    location / {
        proxy_pass http://127.0.0.1:${SITE_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header CF-IPCountry \$http_cf_ipcountry;
        proxy_read_timeout 60s;
    }
}
EOF

$SUDO rm -f /etc/nginx/sites-enabled/default
$SUDO ln -sf /etc/nginx/sites-available/precosmart /etc/nginx/sites-enabled/precosmart
$SUDO nginx -t
$SUDO systemctl enable nginx
$SUDO systemctl restart nginx

# 7. Firewall UFW (apenas SSH 22, HTTP 80, HTTPS 443 — porta 10000 do bot 100% privada!)
echo "[7/7] Configurando firewall UFW..."
$SUDO ufw allow OpenSSH >/dev/null 2>&1 || $SUDO ufw allow 22/tcp
$SUDO ufw allow 80/tcp
$SUDO ufw allow 443/tcp
$SUDO ufw --force enable

cd "$APP_DIR"
pm2 delete precosmart-site precosmart-bot >/dev/null 2>&1 || true
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup systemd -u "$(whoami)" --hp "$HOME" | tail -n 1 | grep '^sudo ' | bash || true

PUBLIC_IP="$(curl -s -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip 2>/dev/null || curl -s ifconfig.me || echo 'SEU_IP')"

echo ""
echo "================================================================="
echo "  PRONTO! PREÇOSMART ONLINE 24/7 NO GOOGLE CLOUD ALWAYS FREE"
echo "================================================================="
echo "  Site no ar em:  http://${PUBLIC_IP}"
echo ""
echo "  PRÓXIMOS 2 PASSOS:"
echo "  1. Envie seu arquivo whatsapp-bot/.env do PC pelo botão 'Fazer upload'"
echo "     no topo da janela SSH do Google Cloud, depois mova ele:"
echo "       mv ~/.env /opt/precosmart/whatsapp-bot/.env 2>/dev/null || mv ~/precosmart_local.env /opt/precosmart/whatsapp-bot/.env"
echo "       pm2 restart precosmart-bot"
echo "  2. Veja o QR Code direto aqui no terminal para conectar o WhatsApp:"
echo "       pm2 logs precosmart-bot --lines 60"
echo "================================================================="
