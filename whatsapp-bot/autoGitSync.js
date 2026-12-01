/**
 * @file autoGitSync.js — Sincronizador Opcional com GitHub (Opt-In Seguro)
 * @description Desativado por padrão em produção para evitar commits automáticos de dados de
 * runtime no histórico Git e impedir vazamento acidental via `git add -A`.
 * Só executa se ENABLE_AUTO_GIT_SYNC=true estiver explicitamente configurado no ambiente,
 * e adiciona APENAS arquivos explicitamente permitidos (nunca session/, backups/ ou .env).
 */
'use strict';

const { execFile } = require('child_process');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');

// Apenas arquivos de catálogo explicitamente permitidos (jamais usa `git add -A`)
const ALLOWED_SYNC_PATHS = [
  'whatsapp-bot/awinDealsData.json',
];

function execGit(args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: repoRoot, timeout: 30000 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error?.code || 0,
        stdout: (stdout || '').trim(),
        stderr: (stderr || '').trim()
      });
    });
  });
}

let syncInFlight = false;

async function runGitSync(options = {}) {
  const force = Boolean(options.force);
  if (!force && process.env.ENABLE_AUTO_GIT_SYNC !== 'true') {
    return { ok: true, committed: false, disabled: true, message: 'Auto-sync Git desativado por padrão (ENABLE_AUTO_GIT_SYNC !== true).' };
  }
  if (syncInFlight) {
    return { ok: false, error: 'Sincronização Git já em andamento.' };
  }
  syncInFlight = true;
  const timestamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

  try {
    // Só sincroniza quando estiver na branch main para nunca misturar branches de trabalho
    const branchRes = await execGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (!branchRes.ok || branchRes.stdout !== 'main') {
      return { ok: false, error: `Sync bloqueado fora da branch main (branch atual: ${branchRes.stdout || 'desconhecida'})` };
    }

    const statusRes = await execGit(['status', '--porcelain', '--', ...ALLOWED_SYNC_PATHS]);
    if (!statusRes.ok) {
      return { ok: false, error: statusRes.stderr };
    }
    if (!statusRes.stdout) {
      return { ok: true, committed: false, message: 'Nenhuma alteração pendente nos arquivos permitidos.' };
    }

    const addRes = await execGit(['add', '--', ...ALLOWED_SYNC_PATHS]);
    if (!addRes.ok) {
      return { ok: false, error: addRes.stderr };
    }

    const commitMsg = `chore(catalog-sync): atualização de catálogo [${timestamp}]`;
    const commitRes = await execGit(['commit', '-m', commitMsg]);
    if (!commitRes.ok && !commitRes.stdout.includes('nothing to commit')) {
      return { ok: false, error: commitRes.stderr || commitRes.stdout };
    }

    const pushRes = await execGit(['push', 'origin', 'main']);
    if (!pushRes.ok) {
      return { ok: false, error: pushRes.stderr };
    }

    console.log(`[GitSync ${timestamp}] ✅ Catálogo sincronizado com segurança no GitHub.`);
    return { ok: true, committed: true, message: 'Catálogo sincronizado com sucesso.' };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    syncInFlight = false;
  }
}

function startHourlyGitSync() {
  if (process.env.ENABLE_AUTO_GIT_SYNC !== 'true' || process.env.DISABLE_GIT_SYNC === 'true') {
    console.log('[GitSync] Desativado por padrão (defina ENABLE_AUTO_GIT_SYNC=true apenas se desejar commits automáticos de catálogo).');
    return;
  }
  const ONE_HOUR_MS = 60 * 60 * 1000;
  console.log('🕒 [GitSync] Agendador opt-in ativado (allowlist segura, 1h).');

  const scheduleNext = () => {
    const t = setTimeout(async () => {
      try {
        await runGitSync();
      } catch (err) {
        console.error('[GitSync] Erro no timer:', err.message);
      } finally {
        scheduleNext();
      }
    }, ONE_HOUR_MS);
    t.unref();
  };
  scheduleNext();
}

module.exports = {
  runGitSync,
  startHourlyGitSync,
  ALLOWED_SYNC_PATHS
};

if (require.main === module) {
  runGitSync({ force: true }).then((res) => {
    console.log('Resultado:', res);
    process.exit(res.ok ? 0 : 1);
  });
}
