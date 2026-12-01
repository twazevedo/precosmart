import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('backend db.js: initDB() é não-destrutivo mesmo quando Shopee foi removida manualmente', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'precosmart-db-test-'));
  const dbFile = path.join(tmpDir, 'test.sqlite');
  process.env.SQLITE_DB_PATH = dbFile;

  const { db, initDB } = await import(`../src/db.js?t=${Date.now()}`);
  initDB();

  // Adiciona produto customizado do usuário
  const res = db.prepare(
    'INSERT INTO products (name, category, brand) VALUES (?, ?, ?)'
  ).run('Produto Customizado do Usuário', 'Testes', 'PreçoSmart');
  const customId = Number(res.lastInsertRowid);

  // Remove a loja Shopee para simular cenário que antes disparava DELETE FROM products/stores/price_quotes
  db.prepare("DELETE FROM stores WHERE name = 'Shopee'").run();

  // Re-executa initDB() (como ocorre a cada reinício do servidor)
  initDB();

  // Produto customizado e produtos existentes DEVEM continuar intactos!
  const preserved = db.prepare('SELECT * FROM products WHERE id = ?').get(customId);
  assert.ok(preserved, 'Produto customizado não pode ser apagado pelo seed');
  assert.equal(preserved.name, 'Produto Customizado do Usuário');

  // Loja Shopee deve ser restaurada via INSERT OR IGNORE sem apagar outras lojas/produtos
  const shopee = db.prepare("SELECT * FROM stores WHERE name = 'Shopee'").get();
  assert.ok(shopee, 'Loja padrão Shopee deve ser reinserida de forma idempotente');

  try { db.close(); } catch (_) {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
});
