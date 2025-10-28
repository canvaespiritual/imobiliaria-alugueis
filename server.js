// server.js
const express = require('express');
const bodyParser = require('body-parser');
const multer = require('multer');
const { nanoid } = require('nanoid');
const dayjs = require('dayjs');
const { parse } = require('csv-parse/sync');
const fs = require('fs');
const path = require('path');
const db = require('./db');

const app = express();
const upload = multer({ dest: 'uploads/' });

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static('public'));

db.init();

// helpers
const insertProperty = (p) =>
  db.run(
    `INSERT INTO properties (id, address, owner_name) VALUES (?, ?, ?)`,
    [p.id, p.address, p.owner_name]
  );

const insertContract = (c) =>
  db.run(
    `INSERT INTO contracts 
     (id, property_id, tenant_name, rent_value, commission, start_date, due_day, penalty_percent, contract_file, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      c.id, c.property_id, c.tenant_name, c.rent_value, c.commission,
      c.start_date, c.due_day, c.penalty_percent, c.contract_file, c.active
    ]
  );

const insertPayment = (p) =>
  db.run(
    `INSERT INTO payments (id, contract_id, amount, date, receipt_file, note, kind, month, year)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      p.id, p.contract_id, p.amount, p.date, p.receipt_file, p.note,
      p.kind, p.month, p.year
    ]
  );

// CSV
app.post('/api/upload-csv', upload.single('csv'), async (req, res) => {
  try {
    const content = fs.readFileSync(req.file.path);
    const records = parse(content, { columns: true, skip_empty_lines: true, trim: true });

    for (const row of records) {
      const propertyId = nanoid(8);
      await insertProperty({
        id: propertyId,
        address: row.address || 'Sem endereço',
        owner_name: row.owner || ''
      });
      await insertContract({
        id: nanoid(8),
        property_id: propertyId,
        tenant_name: row.tenant || '',
        rent_value: parseFloat(row.rent || 0),
        commission: parseFloat(row.commission || 0),
        start_date: row.start_date || dayjs().format('YYYY-MM-DD'),
        due_day: parseInt(row.due_day || 1, 10),
        penalty_percent: parseFloat(row.penalty_percent || 0),
        contract_file: '',
        active: 1
      });
    }

    fs.unlinkSync(req.file.path);
    res.json({ ok: true, imported: records.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao importar CSV', details: err.message });
  }
});

// criar contrato
app.post('/api/contracts', upload.single('contract_file'), async (req, res) => {
  try {
    const body = req.body;
    let propertyId = body.property_id;

    if (!propertyId) {
      propertyId = nanoid(8);
      await insertProperty({
        id: propertyId,
        address: body.address || '',
        owner_name: body.owner_name || ''
      });
    }

    const contract = {
      id: nanoid(8),
      property_id: propertyId,
      tenant_name: body.tenant_name,
      rent_value: parseFloat(body.rent_value || 0),
      commission: parseFloat(body.commission || 0),
      start_date: body.start_date || dayjs().format('YYYY-MM-DD'),
      due_day: parseInt(body.due_day || 1, 10),
      penalty_percent: parseFloat(body.penalty_percent || 0),
      contract_file: req.file ? `/uploads/${req.file.filename}` : '',
      active: 1
    };
    await insertContract(contract);
    res.json({ ok: true, contract });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao salvar contrato', details: err.message });
  }
});

// listar contratos
app.get('/api/contracts', async (req, res) => {
  try {
    const rows = await db.all(`
      SELECT c.*, p.address, p.owner_name FROM contracts c
      LEFT JOIN properties p ON p.id = c.property_id
      ORDER BY c.start_date DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao listar contratos' });
  }
});

// pagamentos do contrato
app.get('/api/payments/:contractId', async (req, res) => {
  try {
    const rows = await db.all(
      `SELECT * FROM payments WHERE contract_id = ? ORDER BY year DESC, month DESC, date DESC`,
      [req.params.contractId]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao listar pagamentos' });
  }
});

// registrar (pagamento do inquilino OU repasse ao proprietário)
app.post('/api/payments', upload.single('receipt'), async (req, res) => {
  try {
    const body = req.body;
    const payment = {
      id: nanoid(8),
      contract_id: body.contract_id,
      amount: parseFloat(body.amount || 0),
      date: body.date || dayjs().format('YYYY-MM-DD'),
      receipt_file: req.file ? `/uploads/${req.file.filename}` : '',
      note: body.note || '',
      kind: body.kind || 'rent',       // 'rent' | 'transfer'
      month: parseInt(body.month || dayjs().month()+1, 10), // 1..12
      year: parseInt(body.year || dayjs().year(), 10)
    };
    await insertPayment(payment);
    res.json({ ok: true, payment });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao salvar pagamento', details: err.message });
  }
});

// resumo por meses do contrato (últimos 3 e próximos 9, por exemplo)
app.get('/api/contracts/:id/months', async (req, res) => {
  try {
    const contract = await db.get(`SELECT * FROM contracts WHERE id = ?`, [req.params.id]);
    if (!contract) return res.status(404).json({ error: 'Contrato não encontrado' });

    const months = [];
    const start = dayjs().subtract(3, 'month');
    for (let i=0;i<12;i++){
      const d = start.add(i, 'month');
      const year = d.year();
      const month = d.month()+1;
      const due = d.date(contract.due_day);

      const rentPayment = await db.get(
        `SELECT * FROM payments WHERE contract_id=? AND kind='rent' AND month=? AND year=?`,
        [contract.id, month, year]
      );
      const transferPayment = await db.get(
        `SELECT * FROM payments WHERE contract_id=? AND kind='transfer' AND month=? AND year=?`,
        [contract.id, month, year]
      );

      let status = 'pendente';
      if (rentPayment) status = 'pago';
      if (!rentPayment && due.isBefore(dayjs(), 'day')) status = 'atrasado';

      months.push({
        year, month,
        due_date: due.format('YYYY-MM-DD'),
        status,
        rent_payment: rentPayment || null,
        transfer_payment: transferPayment || null
      });
    }

    res.json({ ok:true, contract_id: contract.id, months });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao montar meses' });
  }
});

// alerts baseados em mês/ano
app.get('/api/alerts', async (req, res) => {
  try {
    const daysAhead = parseInt(req.query.days || '7', 10);
    const today = dayjs();
    const end = today.add(daysAhead, 'day');

    const contracts = await db.all(`SELECT * FROM contracts WHERE active = 1`);
    const alerts = [];

    for (const c of contracts) {
      // olhar mês atual e próximo
      for (let i=0;i<2;i++){
        const ref = today.add(i, 'month');
        const year = ref.year();
        const month = ref.month()+1;
        const due = ref.date(c.due_day);
        const paid = await db.get(
          `SELECT 1 FROM payments WHERE contract_id=? AND kind='rent' AND month=? AND year=?`,
          [c.id, month, year]
        );
        if (!paid) {
          const diff = due.diff(today, 'day');
          if (diff < 0) {
            alerts.push({ contract_id: c.id, tenant: c.tenant_name, due_date: due.format('YYYY-MM-DD'), status: 'vencido', year, month });
          } else if (diff >=0 && diff <= daysAhead) {
            alerts.push({ contract_id: c.id, tenant: c.tenant_name, due_date: due.format('YYYY-MM-DD'), status: 'a_vencer', year, month });
          }
        }
      }
    }

    res.json({ ok: true, daysAhead, alerts });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao gerar alerts' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server listening on ${PORT}`));
