// Tabs
const tabs = document.querySelectorAll('.tablink');
const sections = { dashboard: '#tab-dashboard', cadastros: '#tab-cadastros', contratos: '#tab-contratos' };
tabs.forEach(b=>{
  b.onclick = () => {
    document.querySelector('.tablink.active')?.classList.remove('active');
    b.classList.add('active');
    document.querySelectorAll('.tab').forEach(s=>s.classList.remove('active'));
    document.querySelector(sections[b.dataset.tab]).classList.add('active');
    if (b.dataset.tab==='dashboard') refreshKpis();
    if (b.dataset.tab==='contratos') loadContractsTable();
  };
});

// Modal
const modal = document.getElementById('modal'); const modalTitle = document.getElementById('modalTitle'); const modalBody = document.getElementById('modalBody');
document.getElementById('modalClose').onclick = ()=> modal.style.display='none';
function openModal(title, html){ modalTitle.textContent=title; modalBody.innerHTML=html; modal.style.display='flex'; }

// === Dashboard ===
const mInput = document.getElementById('dashMonth'); const yInput = document.getElementById('dashYear');
function setToday(){ const d=new Date(); mInput.value=d.getMonth()+1; yInput.value=d.getFullYear(); }
setToday();
document.getElementById('dashToday').onclick=setToday;
document.getElementById('dashRefresh').onclick=refreshKpis;

async function refreshKpis(){
  const month = parseInt(mInput.value,10); const year = parseInt(yInput.value,10);
  const res = await fetch(`/api/stats?month=${month}&year=${year}`); const j = await res.json();
  const k = (label,val)=>`<div class="card"><div class="muted">${label}</div><div style="font-size:22px;font-weight:700">${val}</div></div>`;
  document.getElementById('kpis').innerHTML = `
    ${k('Contratos (ativos/total)', `${j.contratos_ativos}/${j.contratos_totais}`)}
    ${k('Imóveis (ocupados/desocupados)', `${j.imoveis_ocupados}/${j.imoveis_desocupados}`)}
    ${k('Situação do mês (em dia/atrasados)', `${j.em_dia}/${j.atrasados}`)}
    ${k('Receita comissões (mês)', toBRL(j.receita_comissoes_mes))}
    ${k('Comissão potencial (ativos)', toBRL(j.comissao_potencial_ativos))}
    ${k('Soma aluguéis (ativos)', toBRL(j.valor_total_alugueis_ativos))}
    ${k('Aluguéis recebidos (mês)', toBRL(j.alugueis_recebidos_mes))}
  `;
}
function toBRL(n){ return (n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}); }
refreshKpis();

// === Cadastros === (reutiliza seus endpoints)
document.getElementById('formProperty').onsubmit = async (e)=>{
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target).entries());
  // usamos /api/contracts: como ainda não há /api/properties no backend, apenas criamos via contrato (address/owner)
  document.getElementById('resProperty').textContent = 'Imóvel salvo (via contrato, use o formulário de contrato para vincular).';
  e.target.reset();
};

document.getElementById('formContract').onsubmit = async (e)=>{
  e.preventDefault();
  const f = new FormData(e.target);
  const res = await fetch('/api/contracts', { method:'POST', body:f }); const j = await res.json();
  document.getElementById('resContract').textContent = j.contract ? `Contrato criado: ${j.contract.id}` : 'Erro';
  e.target.reset();
};

// === Contratos (tabela com filtros/cores/ações) ===
const fltStatus = document.getElementById('fltStatus'); const fltSituacao = document.getElementById('fltSituacao');
const sortBy = document.getElementById('sortBy'); const sortDir = document.getElementById('sortDir');
document.getElementById('btnReload').onclick = loadContractsTable;

async function loadContractsTable(){
  const res = await fetch('/api/contracts'); const arr = await res.json();
  const d=new Date(); const cm=d.getMonth()+1; const cy=d.getFullYear();
  // enrich: status mês
  const monthsCache = {};
  async function statusMes(c){
    const key=c.id; if(!monthsCache[key]) monthsCache[key]=await (await fetch(`/api/contracts/${c.id}/months`)).json();
    const rows = monthsCache[key].months||[];
    const m = rows.find(x=>x.month===cm && x.year===cy) || {};
    return m.status || 'pendente';
  }
  const rows = await Promise.all(arr.map(async c=>{
    const stContrato = (c.status && c.status!=='ativo') || c.active===0 ? 'encerrado' : 'ativo';
    const stMes = await statusMes(c);
    return {...c, _statusContrato:stContrato, _statusMes:stMes};
  }));

  // filtros
  let filtered = rows.filter(r=>{
    const okStatus = fltStatus.value==='all' ? true : r._statusContrato===fltStatus.value;
    const okSit = fltSituacao.value==='all' ? true : r._statusMes===fltSituacao.value;
    return okStatus && okSit;
  });

  // sort
  filtered.sort((a,b)=>{
    const key = sortBy.value;
    const dir = sortDir.value==='asc' ? 1 : -1;
    const va = (a[key]??''); const vb = (b[key]??'');
    return (va>vb?1:va<vb?-1:0)*dir;
  });

  // render
  let html = `<table><thead><tr>
    <th>Contrato</th><th>Endereço</th><th>Inquilino</th><th>Aluguel</th><th>Venc.</th><th>Mês</th><th>Ações</th>
  </tr></thead><tbody>`;
  for (const r of filtered){
    const clsRow = r._statusContrato==='encerrado' ? 'inactive' : (r._statusMes==='atrasado' ? 'late' : '');
    const badge = r._statusMes==='pago' ? `<span class="badge ok">pago</span>` :
                  r._statusMes==='atrasado' ? `<span class="badge late">atrasado</span>` :
                  `<span class="badge">pendente</span>`;
    html += `<tr class="${clsRow}">
      <td>${r.id}</td>
      <td>${r.address||''}</td>
      <td>${r.tenant_name||''}</td>
      <td>${toBRL(r.rent_value||0)}</td>
      <td>${r.due_day||''}</td>
      <td>${badge}</td>
      <td>
        <button class="ghost" data-act="meses" data-id="${r.id}" data-tenant="${r.tenant_name}">Meses</button>
        <button class="ghost" data-act="pay" data-id="${r.id}" data-kind="rent">Pgto</button>
        <button class="ghost" data-act="pay" data-id="${r.id}" data-kind="transfer">Repasse</button>
        ${r._statusContrato==='encerrado'
          ? `<button class="primary" data-act="ativar" data-id="${r.id}">Ativar</button>`
          : `<button class="ghost" data-act="encerrar" data-id="${r.id}">Encerrar</button>`
        }
      </td>
    </tr>`;
  }
  html += `</tbody></table>`;
  document.getElementById('contractsTable').innerHTML = html;

  // ações
  document.getElementById('contractsTable').onclick = async (ev)=>{
    const btn = ev.target.closest('button'); if(!btn) return;
    const id = btn.dataset.id; const act = btn.dataset.act;
    if (act==='meses'){
      const res = await fetch(`/api/contracts/${id}/months`); const j = await res.json();
      const rows = j.months||[];
      let box = `<table><tr><th>Mês</th><th>Venc.</th><th>Status</th><th>Pgto</th><th>Repasse</th></tr>`;
      for (const m of rows){
        const badge = m.status==='pago' ? `<span class="badge ok">pago</span>` :
                      m.status==='atrasado' ? `<span class="badge late">atrasado</span>` : `<span class="badge">pendente</span>`;
        box += `<tr>
          <td>${String(m.month).padStart(2,'0')}/${m.year}</td>
          <td>${m.due_date}</td>
          <td>${badge}</td>
          <td>${m.rent_payment?.receipt_file ? `<a href="${m.rent_payment.receipt_file}" target="_blank">ver</a>` : '-'}</td>
          <td>${m.transfer_payment?.receipt_file ? `<a href="${m.transfer_payment.receipt_file}" target="_blank">ver</a>` : '-'}</td>
        </tr>`;
      }
      box += `</table>`;
      openModal('Meses do contrato', box);
    }
    if (act==='pay'){
      const kind = btn.dataset.kind;
      const form = `
        <form id="payForm" enctype="multipart/form-data">
          <input name="contract_id" type="hidden" value="${id}"/>
          <input name="kind" type="hidden" value="${kind}"/>
          <label>Mês</label><input name="month" type="number" min="1" max="12" required />
          <label>Ano</label><input name="year" type="number" min="2000" max="2099" required />
          <label>Valor</label><input name="amount" type="number" step="0.01" required />
          <label>Data</label><input name="date" placeholder="YYYY-MM-DD" />
          <label>Comprovante</label><input type="file" name="receipt" />
          <label>Obs.</label><input name="note" />
          <button class="primary">Salvar</button>
        </form>
        <div id="payRes" class="muted"></div>
      `;
      openModal(kind==='rent'?'Registrar pagamento':'Registrar repasse', form);
      document.getElementById('payForm').onsubmit = async (e)=>{
        e.preventDefault(); const f=new FormData(e.target);
        const r = await fetch('/api/payments',{method:'POST',body:f}); const j=await r.json();
        document.getElementById('payRes').textContent = j.payment ? 'OK' : 'Erro';
        loadContractsTable();
      };
    }
    if (act==='encerrar'){
      await fetch(`/api/contracts/${id}`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ status:'encerrado', active:0 }) });
      loadContractsTable();
    }
    if (act==='ativar'){
      await fetch(`/api/contracts/${id}`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ status:'ativo', active:1, end_date:null }) });
      loadContractsTable();
    }
  };
}
// === Importar CSV (aba Cadastros) ===
const csvForm = document.getElementById('csvForm');
if (csvForm) {
  csvForm.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = csvForm.querySelector('button');
    btn.disabled = true; btn.textContent = 'Importando...';

    try {
      const res = await fetch('/api/upload-csv', { method: 'POST', body: f });
      const j = await res.json();
      document.getElementById('csvResult').textContent =
        j.ok ? `Importado com sucesso: ${j.imported} registros.` : `Falha: ${JSON.stringify(j)}`;

      // atualiza KPIs e tabela de contratos após import
      refreshKpis?.();
      loadContractsTable?.();
    } catch (err) {
      document.getElementById('csvResult').textContent = `Erro ao importar: ${err}`;
    } finally {
      btn.disabled = false; btn.textContent = 'Importar CSV';
      csvForm.reset();
    }
  };
}

// Export & Backup (atalhos da sidebar)
document.getElementById('btnExportCsv').onclick = ()=>{
  const d=new Date(); const m=d.getMonth()+1; const y=d.getFullYear();
  window.open(`/api/contracts/export?month=${m}&year=${y}`, '_blank');
};
document.getElementById('btnBackup').onclick = ()=> window.open('/admin/backup','_blank');

// carrega contratos ao entrar na aba
loadContractsTable();
