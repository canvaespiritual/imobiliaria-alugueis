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
const archiver = require('archiver'); // ZIP para backup
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'uploads');


const app = express();
// garante que a pasta de uploads exista (local ou /data/uploads no Railway)
fs.mkdirSync(DATA_DIR, { recursive: true });

const upload = multer({ dest: DATA_DIR });

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use('/uploads', express.static(DATA_DIR));
app.use(express.static('public'));

db.init();

// helpers
const insertProperty = (p) =>
  db.run(
    `INSERT INTO properties (id, address, owner_name, property_type) VALUES (?, ?, ?, ?)`,
    [p.id, p.address, p.owner_name, p.property_type]
  );


const insertContract = (c) =>
  db.run(
    `INSERT INTO contracts 
     (id, property_id, tenant_name, rent_value, commission, start_date, due_day, penalty_percent, contract_file, active, end_contract_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      c.id, c.property_id, c.tenant_name, c.rent_value, c.commission,
      c.start_date, c.due_day, c.penalty_percent, c.contract_file, c.active,
      c.end_contract_date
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

    // Tipos de imóvel aceitos
    const allowedTypes = [
      'galpao', 'comercial', 'apartamento', 'kitnet',
      'outdoor', 'casa', 'lote', 'imovel rural', 'imóvel rural', 'outros'
    ];

    for (const row of records) {
      const propertyId = nanoid(8);

      // Normaliza tipo de imóvel
      let property_type = (row.property_type || '').toString().trim().toLowerCase();
      if (!allowedTypes.includes(property_type)) property_type = 'outros';

      await insertProperty({
        id: propertyId,
        address: row.address || 'Sem endereço',
        owner_name: row.owner || '',
        property_type
      });

      // Normaliza vencimento e data fim do contrato
      const due_day = parseInt(row.due_day || 1, 10);
      const penalty = parseFloat(row.penalty_percent || 0);
      const start_date = row.start_date || dayjs().format('YYYY-MM-DD');
      const end_contract_date = row.end_contract_date || ''; // opcional no CSV

      await insertContract({
        id: nanoid(8),
        property_id: propertyId,
        tenant_name: row.tenant || '',
        rent_value: parseFloat(row.rent || 0),
        commission: parseFloat(row.commission || 0),
        start_date,
        due_day: isNaN(due_day) ? 1 : Math.min(Math.max(due_day, 1), 28),
        penalty_percent: isNaN(penalty) ? 0 : penalty,
        contract_file: '',
        active: 1,
        end_contract_date
      });
    }

    // Remove arquivo temporário após leitura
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
  const allowedTypes = ['galpao','comercial','apartamento','kitnet','outdoor','casa','lote','imovel rural','imóvel rural','outros'];
  let property_type = (req.body.property_type || '').toString().trim().toLowerCase();
  if (!allowedTypes.includes(property_type)) property_type = 'outros';
      await insertProperty({
        id: propertyId,
        address: body.address || '',
        owner_name: body.owner_name || '',
        property_type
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
      active: 1,
      end_contract_date: body.end_contract_date || ''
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
// EXPORTAR CSV de contratos
app.get('/api/contracts/export', async (req, res) => {
  try {
    const month = parseInt(req.query.month || '', 10);
    const year  = parseInt(req.query.year  || '', 10);
    const hasMonthYear = !Number.isNaN(month) && !Number.isNaN(year);

    // base: contratos + imóvel
    const contracts = await db.all(`
      SELECT c.*, p.address, p.owner_name
      FROM contracts c
      LEFT JOIN properties p ON p.id = c.property_id
      ORDER BY c.start_date DESC
    `);

    // util para CSV
    const esc = (v='') => {
      const s = String(v ?? '');
      if (s.includes('"') || s.includes(',') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    // header
    const colsBase = [
      'contract_id','address','owner_name','tenant_name',
      'rent_value','commission','start_date','due_day','penalty_percent',
      'status_contrato','active'
    ];
    const header = hasMonthYear ? [...colsBase, 'status_mes'] : colsBase;

    const lines = [header.join(',')];

    for (const c of contracts) {
      // status_contrato: ativo/encerrado derivado do campo status, end_date, active
      // status_contrato: ativo/encerrado derivado do campo status, end_contract_date, active
let statusContrato = 'ativo';
if (c.status && c.status !== 'ativo') statusContrato = c.status;
if (c.end_contract_date) statusContrato = 'encerrado';
if (c.active === 0) statusContrato = 'encerrado';


      const baseRow = [
        esc(c.id),
        esc(c.address || ''),
        esc(c.owner_name || ''),
        esc(c.tenant_name || ''),
        esc(c.rent_value || 0),
        esc(c.commission || 0),
        esc(c.start_date || ''),
        esc(c.due_day || ''),
        esc(c.penalty_percent || 0),
        esc(statusContrato),
        esc(c.active)
      ];

      if (hasMonthYear) {
        // status do mês (pago/pendente/atrasado)
        const paid = await db.get(
          `SELECT 1 FROM payments WHERE contract_id=? AND kind='rent' AND month=? AND year=?`,
          [c.id, month, year]
        );
        let statusMes = 'pendente';
        const due = dayjs().year(year).month(month - 1).date(c.due_day);
        if (paid) statusMes = 'pago';
        else if (due.isBefore(dayjs(), 'day')) statusMes = 'atrasado';

        lines.push([...baseRow, esc(statusMes)].join(','));
      } else {
        lines.push(baseRow.join(','));
      }
    }

    const csv = lines.join('\n');
    const fname = hasMonthYear
      ? `contratos_${String(year)}_${String(month).padStart(2,'0')}.csv`
      : `contratos_${dayjs().format('YYYYMMDD_HHmm')}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.send(csv);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erro ao exportar CSV', details: err.message });
  }
});
// BACKUP .zip (data.db + uploads/)
app.get('/admin/backup', async (req, res) => {
  try {
    const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.db');
    const UPLOADS_DIR = DATA_DIR; // já definido no topo

    // checagens
    const dbExists = fs.existsSync(DB_PATH);
    const uploadsExists = fs.existsSync(UPLOADS_DIR);

    if (!dbExists && !uploadsExists) {
      return res.status(404).json({ error: 'Nada para backup (sem banco e sem uploads)' });
    }

    const fname = `backup_${dayjs().format('YYYYMMDD_HHmm')}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);

    const archive = archiver('zip', { zlib: { level: 9 }});
    archive.on('error', (err) => { throw err; });
    archive.pipe(res);

    if (dbExists) {
      archive.file(DB_PATH, { name: path.basename(DB_PATH) });
    }
    if (uploadsExists) {
      archive.directory(UPLOADS_DIR, 'uploads');
    }

    archive.finalize();
  } catch (err) {
    console.error(err);
    // cuidado: se já começou a enviar zip, não dá mais para mudar header.
    try { res.status(500).json({ error: 'Erro ao gerar backup', details: err.message }); }
    catch {}
  }
});
// Encerrar/ativar contrato (PATCH)

app.patch('/api/contracts/:id', express.json(), async (req, res) => {
  try {
    const { status, end_contract_date, active } = req.body; // status: 'ativo' | 'encerrado'
    const c = await db.get(`SELECT * FROM contracts WHERE id=?`, [req.params.id]);
    if (!c) return res.status(404).json({ error: 'Contrato não encontrado' });

    const newStatus = status ?? c.status ?? (c.active ? 'ativo' : 'encerrado');
    const newActive = typeof active === 'number' ? active : (newStatus === 'encerrado' ? 0 : 1);
    const newEnd = end_contract_date ?? (newStatus === 'encerrado' ? dayjs().format('YYYY-MM-DD') : null);

    await db.run(
      `UPDATE contracts SET status=?, end_contract_date=?, active=? WHERE id=?`,
      [newStatus, newEnd, newActive, req.params.id]
    );
    res.json({ ok:true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error:'Erro ao atualizar contrato' });
  }
});

// KPIs do dashboard
app.get('/api/stats', async (req, res) => {
  try {
    const year  = parseInt(req.query.year || dayjs().year(), 10);
    const month = parseInt(req.query.month || (dayjs().month()+1), 10);
    const contracts = await db.all(`
      SELECT c.*, p.address, p.owner_name
      FROM contracts c LEFT JOIN properties p ON p.id=c.property_id
    `);

    const activeContracts = contracts.filter(c =>
      (c.status ? c.status !== 'encerrado' : c.active === 1)
    );

    const valorTotalAtivos = activeContracts.reduce((s,c)=>s+(+c.rent_value||0),0);
    const comissaoPotencial = activeContracts.reduce((s,c)=>s+(+c.commission||0),0);

    let emDia=0, atrasados=0, recebidosMes=0, receitaComissoesMes=0;
    for (const c of activeContracts) {
      const paid = await db.get(
        `SELECT SUM(amount) as sum FROM payments WHERE contract_id=? AND kind='rent' AND month=? AND year=?`,
        [c.id, month, year]
      );
      if (paid?.sum>0) {
        emDia++;
        recebidosMes += +paid.sum;
        receitaComissoesMes += (+c.commission||0);
      } else {
        const due = dayjs().year(year).month(month-1).date(c.due_day||1);
        if (due.isBefore(dayjs(), 'day')) atrasados++;
      }
    }

    // imóveis ocupados = com contrato ativo; desocupados = sem contrato ativo
    const properties = await db.all(`SELECT * FROM properties`);
    const ocupadosIds = new Set(activeContracts.map(c=>c.property_id));
    const imoveisOcupados = properties.filter(p => ocupadosIds.has(p.id)).length;
    const imoveisDesocupados = properties.length - imoveisOcupados;

    res.json({
      month, year,
      contratos_totais: contracts.length,
      contratos_ativos: activeContracts.length,
      imoveis_ocupados: imoveisOcupados,
      imoveis_desocupados: imoveisDesocupados,
      em_dia: emDia,
      atrasados,
      valor_total_alugueis_ativos: valorTotalAtivos,
      comissao_potencial_ativos: comissaoPotencial,
      alugueis_recebidos_mes: recebidosMes,
      receita_comissoes_mes: receitaComissoesMes
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error:'Erro ao calcular stats' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server listening on ${PORT}`));
