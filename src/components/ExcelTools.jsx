import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, AlertCircle, RefreshCw, Users, Clock3, Save, Link2 } from 'lucide-react';

const clean = (v) => String(v ?? '').trim();
const norm = (v) => clean(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
const num = (v) => {
  if (v === null || v === undefined || clean(v) === '') return 0;
  const n = Number(String(v).replace(/,/g, '').replace(/%/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
};
const isoDate = (v) => {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return [v.getFullYear(), String(v.getMonth()+1).padStart(2,'0'), String(v.getDate()).padStart(2,'0')].join('-');
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return [d.y, String(d.m).padStart(2,'0'), String(d.d).padStart(2,'0')].join('-');
  }
  const s = clean(v);
  if (!s) return '';
  let m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return m[3] + '-' + m[2].padStart(2,'0') + '-' + m[1].padStart(2,'0');
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
};
const fmtDate = (s) => s ? s.split('-').reverse().join('-') : '—';

function parseOT(raw) {
  const source = clean(raw).toUpperCase();
  if (!source) return { entries: [], malformed: [], bracketed: false };
  const re = /([A-Z]+)\s*[-:]?\s*(\(\s*\d+(?:\.\d+)?\s*\)|\d+(?:\.\d+)?)/g;
  const entries = [];
  let residual = source;
  let match;
  while ((match = re.exec(source)) !== null) {
    const valueText = match[2].replace(/[()\s]/g, '');
    entries.push({ code: match[1], hours: Number(valueText), bracketed: match[2].includes('(') });
    residual = residual.replace(match[0], ' ');
  }
  const malformed = residual.split(/[^A-Z]+/).filter(Boolean);
  return { entries, malformed, bracketed: entries.some(x => x.bracketed) };
}

function readWorkbook(rows) {
  const headerIndex = rows.findIndex(r => r.some(c => norm(c) === 'DATE') && r.some(c => norm(c).includes('NAMESANDOTHOURS')));
  if (headerIndex < 0) throw new Error('DATE and Names and OT Hours headings were not found in the same header row.');
  const headerRaw = rows[headerIndex].map(clean);
  const header = headerRaw.map(norm);
  const col = (name) => header.findIndex(x => x === name);
  const ix = {
    date: col('DATE'), orders: col('ORDERQTY'), idc: col('IDC'), rejection: col('REJECTIONQTY'),
    total: col('TOTALORDERS'), percentage: headerRaw.findIndex(x => x === '%' || norm(x) === 'PERCENTAGE'), till: col('TILLDATE'), perHr: col('PERHR'),
    working: col('WORKINGHRS'), overtime: col('OVERTIME'), names: header.findIndex(x => x.includes('NAMESANDOTHOURS'))
  };
  const required = [['DATE',ix.date],['ORDER QTY',ix.orders],['IDC',ix.idc],['REJECTION QTY',ix.rejection],['TOTAL ORDERS',ix.total],['%',ix.percentage],['TILL DATE',ix.till],['PER HR',ix.perHr],['WORKING HRS',ix.working],['OVER TIME',ix.overtime],['Names and OT Hours',ix.names]];
  const missing = required.filter(([,index]) => index < 0).map(([name]) => name);
  if (missing.length) throw new Error('Required columns missing: ' + missing.join(', '));
  const production = [], otRows = [], warnings = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const date = isoDate(r[ix.date]);
    if (!date) continue;
    const orderCell = num(r[ix.orders]);
    if (Number.isNaN(orderCell) && /SUNDAY LEAVE/i.test(r.map(clean).join(' '))) continue;
    const orders = orderCell, idc = num(r[ix.idc]), rejection = num(r[ix.rejection]);
    const total = num(r[ix.total]), percentage = num(r[ix.percentage]), till = num(r[ix.till]), perHr = num(r[ix.perHr]);
    const working = num(r[ix.working]), overtime = num(r[ix.overtime]);
    const issues = [];
    if ([orders,idc,rejection,total,percentage,till,perHr,working,overtime].some(x => Number.isNaN(x))) issues.push('One or more numeric cells are invalid.');
    if (orders + idc + rejection !== total) issues.push('TOTAL ORDERS does not equal ORDER QTY + IDC + REJECTION QTY.');
    const calculatedPct = total ? ((orders + idc) / total) * 100 : 0;
    if (Number.isFinite(percentage) && Math.abs(calculatedPct - percentage) > 0.16) issues.push('Percentage does not match the calculated value.');
    const calculatedPerHr = working > 0 ? total / working : 0;
    if (Number.isFinite(perHr) && Math.abs(calculatedPerHr - perHr) > 0.2 && !(perHr === 0 && working <= 8.5)) issues.push('PER HR does not match TOTAL ORDERS / WORKING HRS.');
    const rawNames = clean(r[ix.names]);
    const extraCells = r.slice(ix.names + 1).map(clean).filter(Boolean);
    const parsed = parseOT(rawNames);
    const otSum = parsed.entries.reduce((s,x)=>s+x.hours,0);
    const otIssues = [];
    if (parsed.malformed.length) otIssues.push('Unparsed name text: ' + parsed.malformed.join(', '));
    if (extraCells.length) otIssues.push('Unexpected values outside Names and OT Hours: ' + extraCells.join(', '));
    if (parsed.bracketed) otIssues.push('Bracketed hours need review.');
    if (!rawNames && overtime > 0) otIssues.push('OVER TIME exists but employee names are blank.');
    if (rawNames && Math.abs(otSum - overtime) > 0.01) otIssues.push('Employee OT sum (' + otSum + ') does not match OVER TIME (' + overtime + ').');
    if (new Set(parsed.entries.map(x=>x.code)).size !== parsed.entries.length) otIssues.push('Duplicate employee code in this row.');
    production.push({
      work_date: date, orders_quantity: orders, idc_quantity: idc, rejection_quantity: rejection,
      total_quantity: total, percentage, till_date: till, per_hr: perHr, working_hours: working,
      issues, sourceRow: i + 1
    });
    otRows.push({ work_date: date, overtime, rawNames, entries: parsed.entries, issues: otIssues, extraCells, sourceRow: i + 1 });
    if (issues.length) warnings.push('Row ' + (i+1) + ' (' + fmtDate(date) + '): ' + issues.join(' '));
  }
  const seen = new Set();
  for (const p of production) {
    if (seen.has(p.work_date)) p.issues.push('Duplicate date in Excel file.');
    seen.add(p.work_date);
  }
  return { production, otRows, warnings, headerIndex, rowCount: production.length };
}

export function ExcelImportPage({ supabase, userId, employees, onComplete, setNotice }) {
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aliases, setAliases] = useState([]);
  const [mapping, setMapping] = useState({});
  const [savedAliases, setSavedAliases] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState('production');
  const [productionImported, setProductionImported] = useState(false);
  const [otImported, setOtImported] = useState(false);
  const clearPreview = () => { setParsed(null); setFileName(''); setMapping({}); setError(''); setProductionImported(false); setOtImported(false); };
  const updateProductionRow = (sourceRow, field, value) => {
    setParsed(current => {
      if (!current) return current;
      const production = current.production.map(p => {
        if (p.sourceRow !== sourceRow) return p;
        const next = { ...p, [field]: field === 'work_date' ? value : (value === '' ? 0 : Number(value)) };
        next.total_quantity = Number(next.orders_quantity || 0) + Number(next.idc_quantity || 0) + Number(next.rejection_quantity || 0);
        next.percentage = next.total_quantity ? ((Number(next.orders_quantity || 0) + Number(next.idc_quantity || 0)) / next.total_quantity) * 100 : 0;
        const issues = [];
        if (![next.orders_quantity,next.idc_quantity,next.rejection_quantity,next.till_date,next.per_hr].every(x => Number.isFinite(Number(x)))) issues.push('One or more numeric cells are invalid.');
        if ([next.orders_quantity,next.idc_quantity,next.rejection_quantity,next.total_quantity].some(x => Number(x) < 0)) issues.push('Quantities cannot be negative.');
        const calculatedPerHr = next.working_hours > 0 ? next.total_quantity / next.working_hours : 0;
        if (Number.isFinite(Number(next.per_hr)) && Math.abs(calculatedPerHr - Number(next.per_hr)) > 0.2 && !(Number(next.per_hr) === 0 && next.working_hours <= 8.5)) issues.push('PER HR does not match TOTAL ORDERS / WORKING HRS.');
        next.issues = issues;
        return next;
      });
      const seen = new Set();
      production.forEach(p => {
        if (seen.has(p.work_date)) p.issues = [...p.issues, 'Duplicate date in Excel file. Change this date to a unique date.'];
        seen.add(p.work_date);
      });
      return { ...current, production };
    });
  };

  useEffect(() => {
    let live = true;
    const loadAliases = async () => {
      const { data, error: e } = await supabase.from('employee_aliases').select('*').eq('department_id', userId);
      if (!live) return;
      if (e) setError('Alias table setup is required before import: ' + e.message);
      else {
        setSavedAliases(data || []);
        const next = {};
        (data || []).forEach(a => { next[a.normalized_alias] = a.employee_id; });
        setMapping(next);
      }
      setLoaded(true);
    };
    if (supabase && userId) loadAliases();
    return () => { live = false; };
  }, [supabase, userId]);

  const aliasCodes = useMemo(() => {
    if (!parsed) return [];
    const codes = new Set();
    parsed.otRows.forEach(row => row.entries.forEach(e => codes.add(e.code)));
    return [...codes].sort();
  }, [parsed]);

  const resolved = (code) => {
    const key = norm(code);
    const existing = savedAliases.find(a => a.normalized_alias === key);
    const exact = employees.find(e => norm(e.name) === key);
    return mapping[key] || existing?.employee_id || exact?.id || '';
  };

  const mappedCount = aliasCodes.filter(c => resolved(c)).length;
  const unresolvedCodes = aliasCodes.filter(c => !resolved(c));
  const otReadyRows = useMemo(() => {
    if (!parsed) return [];
    return parsed.otRows.map(row => {
      const entries = row.entries.map(e => ({ ...e, employee_id: resolved(e.code) }));
      const problems = [...row.issues];
      if (entries.some(e => !e.employee_id)) problems.push('One or more employee codes are not mapped.');
      const mappedIds = entries.filter(e => e.employee_id).map(e => e.employee_id);
      if (new Set(mappedIds).size !== mappedIds.length) problems.push('Multiple Excel codes map to the same employee on this date.');
      return { ...row, mappedEntries: entries, problems };
    });
  }, [parsed, mapping, savedAliases, employees]);

  const onFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(''); setParsed(null); setFileName(file.name); setProductionImported(false); setOtImported(false); setBusy(true);
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array', cellDates: true });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
      const result = readWorkbook(rows);
      setParsed(result);
      setActiveTab('production');
    } catch (e) {
      setError(e.message || 'Could not read this Excel file.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const saveMappings = async () => {
    if (!unresolvedCodes.length) return;
    setBusy(true); setError('');
    const payload = aliasCodes.filter(code => mapping[norm(code)] && savedAliases.find(a => a.normalized_alias === norm(code))?.employee_id !== mapping[norm(code)]).map(code => ({
      department_id: userId, employee_id: mapping[norm(code)], alias: code, normalized_alias: norm(code)
    }));
    if (payload.length) {
      const { error: e } = await supabase.from('employee_aliases').upsert(payload, { onConflict: 'department_id,normalized_alias' });
      if (e) setError(e.message);
      else {
        const { data } = await supabase.from('employee_aliases').select('*').eq('department_id', userId);
        setSavedAliases(data || []);
        setNotice('Employee aliases saved. They will be recognized in future uploads.');
      }
    }
    setBusy(false);
  };

  const saveProduction = async () => {
    if (!parsed || parsed.production.some(p => p.issues.length)) return;
    if (!supabase || !userId) {
      setError('Database session is missing. Please sign in again and retry the import.');
      return;
    }
    if (!parsed.production.length) {
      setError('No valid production dates were found in this Excel file.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const payload = parsed.production.map(p => ({
        department_id: userId, work_date: p.work_date, orders_quantity: p.orders_quantity,
        idc_quantity: p.idc_quantity, rejection_quantity: p.rejection_quantity,
        total_quantity: p.total_quantity, percentage: p.percentage, till_date: p.till_date, per_hr: p.per_hr
      }));

      const { data, error: saveError } = await supabase
        .from('production_entries')
        .upsert(payload, { onConflict: 'department_id,work_date' })
        .select('id, work_date');

      if (saveError) throw saveError;

      setProductionImported(true);
      setNotice((data?.length ?? payload.length) + ' production dates imported successfully. Production and Overview are refreshing now.');
      if (onComplete) await onComplete();
      if (otImported) clearPreview();
    } catch (e) {
      console.error('Production Excel import failed:', e);
      setError(e?.message || e?.details || 'Production import failed. Please refresh and try again.');
    } finally {
      setBusy(false);
    }
  };

  const saveEmployeeOT = async () => {
    const eligibleRows = otReadyRows.filter(r => r.problems.length === 0);
    if (!parsed || !eligibleRows.length || unresolvedCodes.length) return;
    setBusy(true); setError('');
    const mapPayload = aliasCodes.map(code => ({
      department_id: userId, employee_id: resolved(code), alias: code, normalized_alias: norm(code)
    }));
    if (mapPayload.length) {
      const { error: mapError } = await supabase.from('employee_aliases').upsert(mapPayload, { onConflict: 'department_id,normalized_alias' });
      if (mapError) { setError(mapError.message); setBusy(false); return; }
    }
    const payload = eligibleRows.flatMap(row => row.mappedEntries.map(entry => ({
      department_id: userId, employee_id: entry.employee_id, work_date: row.work_date,
      overtime_hours: entry.hours, source_text: row.rawNames
    })));
    const { error: e } = await supabase.from('employee_overtime_entries').upsert(payload, { onConflict: 'department_id,employee_id,work_date' });
    if (e) setError(e.message);
    else { setNotice(payload.length + ' employee OT records imported successfully.'); setOtImported(true); onComplete?.(); if (productionImported) clearPreview(); }
    setBusy(false);
  };

  const productionIssues = parsed?.production.filter(p => p.issues.length) || [];
  const otIssues = otReadyRows.filter(r => r.problems.length);
  const extraWarnings = parsed?.otRows.filter(r => r.issues.length) || [];

  return <section className="panel glass excel-panel">
    <div className="panel-head"><div><h3>Excel upload & validation</h3><p>Production and employee OT are checked and saved separately.</p></div><FileSpreadsheet size={20} className="panel-icon"/></div>
    <div className="excel-upload"><label className="excel-drop"><Upload size={22}/><b>{fileName || 'Choose an Excel file'}</b><small>.xlsx, .xls or .csv · Read locally in this browser</small><input type="file" accept=".xlsx,.xls,.csv" onChange={onFile}/></label>{busy&&<span className="live"><i/> PROCESSING</span>}</div>
    {error && <div className="excel-alert"><AlertCircle size={16}/>{error}</div>}
    {parsed && <>
      <div className="excel-preview-actions"><span>{productionImported ? 'Production imported' : 'Production pending'} · {otImported ? 'Employee OT imported' : 'Employee OT pending'}</span><button className="outline" onClick={clearPreview}>Clear file preview</button></div>
      <div className="excel-summary">
        <div><small>DAILY ROWS</small><b>{parsed.rowCount}</b></div>
        <div><small>PRODUCTION ISSUES</small><b>{productionIssues.length}</b></div>
        <div><small>OT ROWS NEED REVIEW</small><b>{otIssues.length}</b></div>
        <div><small>EMPLOYEE CODES MAPPED</small><b>{mappedCount}/{aliasCodes.length}</b></div>
      </div>
      <div className="excel-tabs"><button className={activeTab==='production'?'selected':''} onClick={()=>setActiveTab('production')}>Production preview</button><button className={activeTab==='ot'?'selected':''} onClick={()=>setActiveTab('ot')}>Employee OT preview</button><button className={activeTab==='mapping'?'selected':''} onClick={()=>setActiveTab('mapping')}>Name mapping</button></div>
      {activeTab==='production' && <>
        <div className="excel-note"><CheckCircle2 size={15}/> Import includes DATE, ORDER QTY, IDC, REJECTION QTY, TOTAL ORDERS, %, TILL DATE and PER HR. Working hours, team members and absent are not imported.</div>
        {productionIssues.length>0&&<div className="excel-alert"><AlertTriangle size={16}/>{productionIssues.length} production rows have validation errors. Fix the source Excel before importing these rows.</div>}
        <div className="table-wrap"><table><thead><tr><th>DATE (EDIT)</th><th>ORDERS</th><th>IDC</th><th>REJECTION</th><th>TOTAL</th><th>%</th><th>TILL DATE</th><th>PER HR</th><th>VALIDATION / EDIT</th></tr></thead><tbody>{parsed.production.map(p=><tr key={p.sourceRow}><td><input aria-label="Work date" type="date" value={p.work_date} onChange={e=>updateProductionRow(p.sourceRow,'work_date',e.target.value)}/></td><td><input aria-label="Orders quantity" type="number" min="0" value={p.orders_quantity} onChange={e=>updateProductionRow(p.sourceRow,'orders_quantity',e.target.value)}/></td><td><input aria-label="IDC quantity" type="number" min="0" value={p.idc_quantity} onChange={e=>updateProductionRow(p.sourceRow,'idc_quantity',e.target.value)}/></td><td><input aria-label="Rejection quantity" type="number" min="0" value={p.rejection_quantity} onChange={e=>updateProductionRow(p.sourceRow,'rejection_quantity',e.target.value)}/></td><td>{p.total_quantity}</td><td>{Number(p.percentage).toFixed(2)}%</td><td><input aria-label="Till date" type="number" min="0" step="0.01" value={p.till_date} onChange={e=>updateProductionRow(p.sourceRow,'till_date',e.target.value)}/></td><td><input aria-label="Per hour" type="number" min="0" step="0.01" value={p.per_hr} onChange={e=>updateProductionRow(p.sourceRow,'per_hr',e.target.value)}/></td><td>{p.issues.length?<span className="excel-bad">{p.issues.join(' ')}</span>:<span className="excel-good">Valid · Editable</span>}</td></tr>)}</tbody></table></div>
        <button className="primary" disabled={busy||productionIssues.length>0||!parsed.production.length} onClick={saveProduction}><Save size={15}/> Confirm production import ({parsed.rowCount} days)</button>
      </>}
      {activeTab==='mapping' && <>
        <div className="excel-note"><Link2 size={15}/> Map each Excel short code to the correct employee once. The mapping is saved for future uploads.</div>
        {!employees.length?<div className="excel-alert">Add employees in the Employees page before mapping names.</div>:<div className="table-wrap"><table><thead><tr><th>EXCEL CODE</th><th>MAP TO EMPLOYEE</th><th>STATUS</th></tr></thead><tbody>{aliasCodes.map(code=>{const key=norm(code);const id=resolved(code);return <tr key={code}><td><b>{code}</b></td><td><select className="status-select" value={id} onChange={e=>setMapping(old=>({...old,[key]:e.target.value}))}><option value="">Choose employee</option>{employees.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}</select></td><td>{id?<span className="excel-good">Mapped</span>:<span className="excel-bad">Needs mapping</span>}</td></tr>})}</tbody></table></div>}
        <button className="primary" disabled={busy||!aliasCodes.some(code=>mapping[norm(code)] && savedAliases.find(a=>a.normalized_alias===norm(code))?.employee_id !== mapping[norm(code)])} onClick={saveMappings}><Save size={15}/> Save name mappings</button>
      </>}
      {activeTab==='ot' && <>
        <div className="excel-note"><Users size={15}/> Employee OT is saved to the separate Employee OT page. Each row must match the Excel OVER TIME total before import.</div>
        {otIssues.length>0&&<div className="excel-alert"><AlertTriangle size={16}/>{otIssues.length} dates need review. Only valid dates will be imported; flagged dates will be skipped until corrected and uploaded again.</div>}
        <div className="table-wrap"><table><thead><tr><th>DATE</th><th>RAW NAMES & OT</th><th>PARSED EMPLOYEES</th><th>EXCEL OT</th><th>PARSED OT</th><th>VALIDATION</th></tr></thead><tbody>{otReadyRows.map(r=><tr key={r.work_date}><td>{fmtDate(r.work_date)}</td><td className="raw-ot">{r.rawNames || '—'}</td><td>{r.mappedEntries.map(e=>(employees.find(p=>p.id===e.employee_id)?.name || e.code)+' '+e.hours+'h').join(', ') || '—'}</td><td>{r.overtime}</td><td>{r.entries.reduce((s,e)=>s+e.hours,0)}</td><td>{r.problems.length?<span className="excel-bad">{r.problems.join(' ')}</span>:<span className="excel-good">Valid</span>}</td></tr>)}</tbody></table></div>
        <button className="primary" disabled={busy||unresolvedCodes.length>0||otReadyRows.every(r=>r.problems.length>0)} onClick={saveEmployeeOT}><Save size={15}/> Import valid employee OT rows ({otReadyRows.filter(r=>r.problems.length===0).length})</button>
        {extraWarnings.length>0&&<p className="compare-note">Special formats such as bracketed hours or incomplete hyphenated names require manual correction in Excel before OT import.</p>}
      </>}
    </>}
    <p className="compare-note">The original file on your computer is not deleted. The app reads it locally and clears its temporary in-memory copy after you choose another file or leave this page.</p>
  </section>;
}

export function EmployeeOTPage({ supabase, userId, employees }) {
  const [rows, setRows] = useState([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    let q = supabase.from('employee_overtime_entries').select('*').eq('department_id', userId).order('work_date', { ascending: false });
    if (from) q = q.gte('work_date', from);
    if (to) q = q.lte('work_date', to);
    const { data, error: e } = await q;
    if (e) setError(e.message); else { setRows(data || []); setError(''); }
    setBusy(false);
  };
  useEffect(() => { if (supabase && userId) load(); }, [supabase, userId, from, to]);
  const nameOf = (id) => employees.find(e=>e.id===id)?.name || 'Unknown employee';
  const total = rows.reduce((s,r)=>s+Number(r.overtime_hours||0),0);
  return <section className="panel glass excel-panel">
    <div className="panel-head"><div><h3>Employee OT history</h3><p>Individual overtime imported from Excel and grouped by employee.</p></div><Clock3 size={20} className="panel-icon"/></div>
    <div className="ot-filter"><label>From<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To<input type="date" value={to} onChange={e=>setTo(e.target.value)}/><button className="outline" onClick={()=>{setFrom('');setTo('');}}>Clear</button></label><button className="outline" onClick={load}><RefreshCw size={14}/> Refresh</button></div>
    {error&&<div className="excel-alert"><AlertCircle size={16}/>{error}</div>}
    <div className="excel-summary"><div><small>OT RECORDS</small><b>{rows.length}</b></div><div><small>EMPLOYEES</small><b>{new Set(rows.map(r=>r.employee_id)).size}</b></div><div><small>TOTAL OT HOURS</small><b>{total.toFixed(2)}</b></div></div>
    {busy?<div className="empty-state">Loading employee OT…</div>:rows.length===0?<div className="empty-state"><Clock3 size={22}/><p>No employee OT records found for this date range.</p></div>:<div className="table-wrap"><table><thead><tr><th>DATE</th><th>EMPLOYEE</th><th>OT HOURS</th><th>SOURCE TEXT</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{fmtDate(r.work_date)}</td><td><b className="employee-cell">{nameOf(r.employee_id)}</b></td><td><b className="ot-value">{Number(r.overtime_hours).toFixed(2)} h</b></td><td>{r.source_text || 'Excel import'}</td></tr>)}</tbody></table></div>}
  </section>;
}
