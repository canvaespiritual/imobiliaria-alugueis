// db.js - usando sqlite3 (puro, sem compilação nativa)
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.db');
const db = new sqlite3.Database(DB_PATH);


function init() {
  db.serialize(() => {
    db.run(`
        CREATE TABLE IF NOT EXISTS properties (
    id TEXT PRIMARY KEY,
    address TEXT,
    owner_name TEXT,
    property_type TEXT  -- novo: tipo do imóvel
  );
`);
    db.run(`
          CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      property_id TEXT,
      tenant_name TEXT,
      rent_value REAL,
      commission REAL,
      start_date TEXT,
      due_day INTEGER,
      penalty_percent REAL,
      contract_file TEXT,
      active INTEGER DEFAULT 1,
      end_contract_date TEXT,   -- novo: data de término do contrato (YYYY-MM-DD)
      FOREIGN KEY(property_id) REFERENCES properties(id)
    );

    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        contract_id TEXT,
        amount REAL,
        date TEXT,
        receipt_file TEXT,
        note TEXT,
        kind TEXT,   -- 'rent' (pagamento do inquilino) ou 'transfer' (repasse ao proprietário)
        month INTEGER, -- 1..12
        year INTEGER,  -- ex: 2025
        FOREIGN KEY(contract_id) REFERENCES contracts(id)
      );
    `);

    // garantir colunas novas caso tabela antiga exista
    const safeAlter = (col, def) => {
      db.get(`PRAGMA table_info(payments)`, [], (err) => {
        if (err) return;
        db.all(`PRAGMA table_info(payments)`, [], (e, rows) => {
          if (e) return;
          const has = rows.some(r => r.name === col);
          if (!has) db.run(`ALTER TABLE payments ADD COLUMN ${col} ${def}`);
        });
      });
    };
    safeAlter('kind', 'TEXT');
    safeAlter('month', 'INTEGER');
    safeAlter('year', 'INTEGER');
    // --- NOVO: colunas extras para propriedades/contratos ---
const safeAlterTable = (table, col, def) => {
  db.all(`PRAGMA table_info(${table})`, [], (e, rows) => {
    if (e) return;
    const has = rows.some(r => r.name === col);
    if (!has) db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  });
};
safeAlterTable('properties', 'status', 'TEXT');        // 'ocupado' | 'desocupado'
safeAlterTable('properties', 'created_at', 'TEXT');    // ISO
safeAlterTable('contracts', 'status', 'TEXT');         // 'ativo' | 'encerrado'
safeAlterTable('contracts', 'end_date', 'TEXT');       // ISO
safeAlterTable('properties', 'property_type', 'TEXT');
safeAlterTable('contracts',  'end_contract_date', 'TEXT');
  });
}

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

module.exports = { init, run, get, all };
