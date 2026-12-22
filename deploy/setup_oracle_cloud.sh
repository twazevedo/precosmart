#!/usr/bin/env bash
# ==============================================================================
# PreçoSmart — Setup Exclusivo para Oracle Cloud Always Free (Ubuntu 22.04/24.04)
# Compatível com VM ARM Ampere A1 (Flex) e AMD Micro (E2.1.Micro)
# Sem Render, sem MongoDB Atlas e sem UptimeRobot (disco SSD permanente 24/7).
# ==============================================================================
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/twazevedo/precosmart.git}"
APP_DIR="${APP_DIR:-/opt/precosmart}"
SITE_PORT=3001
BOT_PORT=10000
NODE_MAJOR=22

echo "================================================================="
echo "  PREÇOSMART — INSTALAÇÃO ORACLE CLOUD ALWAYS FREE (24/7)"
echo "================================================================="

if [ "$(id -u)" -ne 0 ]; then
  SUDO="sudo"
else
  SUDO=""
fi

# 1. Swap de 2 GB (garante estabilidade mesmo na VM Micro de 1 GB RAM)
if ! swapon --show | grep -q '/swapfile'; then
  echo "[1/7] Criando arquivo de swap de 2 GB..."
  $SUDO fallocate -l 2G /swapfile || $SUDO dd if=/dev/zero of=/swapfile bs=1M count=2048
  $SUDO chmod 600 /swapfile
  $SUDO mkswap /swapfile
  $SUDO swapon /swapfile
  echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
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
echo "[3/7] Preparando repositório em ${APP_DIR}..."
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

# 4. Dependências e build de produção
echo "[4/7] Instalando pacotes e gerando build do frontend..."
cd "${APP_DIR}/backend"
npm ci --omit=dev

cd "${APP_DIR}/frontend"
npm ci
npm run build

cd "${APP_DIR}/whatsapp-bot"
npm ci --omit=dev

mkdir -p "${APP_DIR}/backend/data" "${APP_DIR}/whatsapp-bot/session" "${APP_DIR}/whatsapp-bot/logs"

# 5. Template seguro do .env (sem MONGO_URI — sessão e bancos ficam no SSD permanente!)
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

# Cadência segura anti-ban do WhatsApp
ANTI_FLOOD_MIN_SECONDS=75
ANTI_FLOOD_MAX_SECONDS=140
MAX_MESSAGES_PER_HOUR=24
MAX_QUEUE_DAY=24
DEDUP_TTL_HOURS=24
PECHINCHOU_INTERVAL_MINUTES=7
AWIN_INTERVAL_MINUTES=3
ROTATION_INTERVAL_MINUTES=3

# URL pública do site (troque pelo seu domínio quando configurar Cloudflare)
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

# Preencha abaixo com as mesmas chaves do seu .env local (se utilizar APIs diretas):
OWNER_NUMBER=
AWIN_API_TOKEN=
AWIN_FEED_API_KEY=
SHOPEE_APP_ID=
SHOPEE_SECRET=
ML_APP_ID=
ML_SECRET_KEY=
ML_REDIRECT_URI=
ML_NOTIFICATIONS_URL=
GEMINI_API_KEY=
ADMIN_ALERT_WEBHOOK_URL=
EOF
  chmod 600 "$ENV_FILE"
else
  echo "[5/7] Arquivo ${ENV_FILE} já existe — preservando segredos."
fi

# 6. Ecosystem PM2 (exatamente 2 apps: precosmart-site + precosmart-bot)
echo "[6/7] Configurando PM2 e Nginx (bot fechado em 127.0.0.1:${BOT_PORT})..."
cat > "${APP_DIR}/ecosystem.config.cjs" <<EOF
module.exports = {
  apps: [
    {
      name: 'precosmart-site',
      cwd: '${APP_DIR}/backend',
      script: 'src/server.js',
      env: {
        NODE_ENV: 'production',
        ENABLE_HTTPS: 'false', // Troque para 'true' quando ativar dominio + HTTPS (Cloudflare)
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
      env: {
        NODE_ENV: 'production',
        TZ: 'America/Sao_Paulo'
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

# 7. Firewall UFW + regra iptables da imagem Ubuntu Oracle Cloud (apenas SSH 22, HTTP 80, HTTPS 443)
echo "[7/7] Configurando firewall UFW e iptables da Oracle Cloud..."
$SUDO ufw allow OpenSSH >/dev/null 2>&1 || $SUDO ufw allow 22/tcp
$SUDO ufw allow 80/tcp
$SUDO ufw allow 443/tcp
$SUDO ufw --force enable
if command -v iptables >/dev/null 2>&1; then
  $SUDO iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || $SUDO iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
  $SUDO iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || $SUDO iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT
  if command -v netfilter-persistent >/dev/null 2>&1; then
    $SUDO netfilter-persistent save >/dev/null 2>&1 || true
  fi
fi

cd "$APP_DIR"
pm2 delete precosmart-site precosmart-bot >/dev/null 2>&1 || true
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup systemd -u "$(whoami)" --hp "$HOME" || true

echo ""
echo "================================================================="
echo "  INSTALAÇÃO CONCLUÍDA! PREÇOSMART ONLINE 24/7 NA ORACLE CLOUD"
echo "================================================================="
echo "1. Na VCN da Oracle Cloud (Security Lists), libere Ingress TCP 80 e 443."
echo "2. Edite suas chaves em: ${ENV_FILE}"
echo "   (e reinicie o bot com: pm2 restart precosmart-bot)"
echo "3. Para escanear o QR Code com segurança (porta do bot fechada na internet),"
echo "   abra um túnel SSH no seu PC:"
echo "     ssh -L 10000:127.0.0.1:10000 ubuntu@SEU_IP_PUBLICO"
echo "   e acesse no navegador: http://localhost:10000/qr"
echo "4. Para liberar HTTPS grátis + bloqueio de outros países (só Brasil),"
echo "   aponte seu domínio no Cloudflare (Free) para o IP público desta VM."
echo "================================================================="
