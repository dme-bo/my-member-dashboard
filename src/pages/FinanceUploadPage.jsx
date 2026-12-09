// src/pages/FinanceUploadPage.jsx
//
// Upload a requirement's payout sheet (xlsx / csv) to the Finance section.
//   1. Pick the requirement: type (TCS / Project / Recruitment) + name.
//   2. Pick the file; its columns are matched to the fixed Finance fields
//      (Month, Zone, State, City, Resource Name, Mobile, Email, Client Payout,
//      Ground Payout) and any mismatch can be fixed with the dropdowns.
//   3. Save: months in the file replace the same months of that requirement;
//      other months and other requirements are untouched.
// Bank / PAN / Aadhar columns are never read or saved.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FaFileUpload, FaCheckCircle } from 'react-icons/fa';
import { collection, db, doc, getDocs, query, where, writeBatch, serverTimestamp } from '../firestoreClient';
import { FINANCE_FIELDS, SOURCE_TYPES, autoMapColumns, parseFinanceRows, sourceKeyFor, summarize } from '../utils/financeParser';
import { ENTRIES_COLLECTION, SOURCES_COLLECTION, saveFinanceSource } from '../utils/financeSave';

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (key) => {
  const [year, month] = key.split('-');
  return `${MONTH_NAMES[Number(month) - 1] || month} ${year}`;
};

// firestoreClient (admin proxy) adapter for saveFinanceSource.
const browserAdapter = {
  async loadSourceEntries(sourceKey) {
    const snapshot = await getDocs(query(collection(db, ENTRIES_COLLECTION), where('source_key', '==', sourceKey)));
    return snapshot.docs.map((d) => ({ id: d.id, entries: d.data()?.entries || [] }));
  },
  async commit(ops) {
    const batch = writeBatch();
    ops.forEach((o) => (o.op === 'delete' ? batch.delete(doc(db, o.col, o.id)) : batch.set(doc(db, o.col, o.id), o.data)));
    await batch.commit();
  },
  timestamp: () => serverTimestamp(),
};

// CSV is read as plain text so values like "Apr-26" or "1,275" are not
// re-interpreted as dates/numbers; Excel files keep their real cell types.
async function readSheetRows(file) {
  const XLSX = await import('xlsx');
  const isCsv = /\.csv$/i.test(file.name);
  const workbook = isCsv
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: true });
  const headers = (XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false })[0] || []).map((h) => String(h ?? '').trim()).filter(Boolean);
  return { rows, headers };
}

export default function FinanceUploadPage() {
  const inputRef = useRef(null);
  const [sources, setSources] = useState([]);
  const [sourceType, setSourceType] = useState(SOURCE_TYPES[0]);
  const [sourceName, setSourceName] = useState('');
  const [fileName, setFileName] = useState('');
  const [sheet, setSheet] = useState(null); // { rows, headers }
  const [mapping, setMapping] = useState({});
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null); // { done, total, label }
  const [done, setDone] = useState(null);

  const loadSources = () =>
    getDocs(collection(db, SOURCES_COLLECTION))
      .then((snap) => setSources(snap.docs.map((d) => d.data()).sort((a, b) => String(a.name).localeCompare(String(b.name)))))
      .catch((err) => console.error('Error loading finance sources:', err));
  useEffect(() => {
    loadSources();
  }, []);

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFileName(file.name);
    setSheet(null);
    setDone(null);
    setError('');
    setParsing(true);
    try {
      const parsed = await readSheetRows(file);
      if (!parsed.rows.length) throw new Error('The sheet has no rows.');
      setSheet(parsed);
      setMapping(autoMapColumns(parsed.headers));
    } catch (err) {
      console.error('Finance sheet read failed:', err);
      setError(err.message || 'Could not read this file.');
    } finally {
      setParsing(false);
    }
  };

  const result = useMemo(() => (sheet ? parseFinanceRows(sheet.rows, mapping) : null), [sheet, mapping]);
  const totals = useMemo(() => (result?.entries ? summarize(result.entries) : null), [result]);
  const people = useMemo(() => {
    if (!result?.entries) return 0;
    return new Set(result.entries.map((e) => e.r || e.mo || e.e || e.n)).size;
  }, [result]);

  const name = sourceName.trim();
  const sourceKey = name ? sourceKeyFor(sourceType, name) : '';
  const existing = sources.find((s) => s.key === sourceKey);
  const months = totals ? Object.keys(totals.months).sort() : [];
  const overlapping = existing ? months.filter((m) => existing.months?.[m]) : [];

  const save = async () => {
    if (!result?.entries?.length || !name) return;
    const msg = overlapping.length
      ? `Save ${result.entries.length.toLocaleString('en-IN')} rows to "${name}" (${sourceType})?\n\nThis REPLACES existing data for: ${overlapping.map(monthLabel).join(', ')}.\nOther months and other requirements are not changed.`
      : `Save ${result.entries.length.toLocaleString('en-IN')} rows to "${name}" (${sourceType})?`;
    if (!window.confirm(msg)) return;
    setError('');
    setDone(null);
    try {
      const summary = await saveFinanceSource(browserAdapter, { key: sourceKey, type: sourceType, name, fileName }, result.entries, setProgress);
      setDone({ ...summary, name });
      setSheet(null);
      loadSources();
    } catch (err) {
      console.error('Finance upload failed:', err);
      setError(`Upload failed: ${err.message || err}. Nothing was deleted; you can retry.`);
    } finally {
      setProgress(null);
    }
  };

  const busy = parsing || !!progress;
  const mainFields = FINANCE_FIELDS.filter((f) => !f.helper);
  const helperFields = FINANCE_FIELDS.filter((f) => f.helper);

  const mappingSelect = (field) => (
    <tr key={field.key}>
      <td>
        {field.label}
        {field.required && <span className="fup-req"> *</span>}
      </td>
      <td>
        <select value={mapping[field.key] || ''} onChange={(e) => setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))} disabled={busy}>
          <option value="">— not in file —</option>
          {sheet.headers.map((h) => (
            <option key={h} value={h}>{h}</option>
          ))}
        </select>
      </td>
    </tr>
  );

  return (
    <div className="fup-page">
      <style>{`
        .fup-page { min-height: calc(100vh - 56px); background: #f5f7fa; }
        .fup-header { background: #fff; padding: 32px 32px 20px; border-bottom: 1px solid #dde1e7; }
        .fup-header h1 { margin: 0 0 6px; font-size: 28px; font-weight: 600; color: #111827; letter-spacing: -0.01em; }
        .fup-header p { margin: 0; color: #64748b; font-size: 14px; }
        .fup-body { padding: 24px 32px; display: flex; flex-direction: column; gap: 20px; max-width: 1000px; }
        .fup-card { background: #fff; border: 1px solid #dde1e7; border-radius: 10px; padding: 20px; }
        .fup-card h3 { margin: 0 0 12px; font-size: 15px; color: #111827; }
        .fup-card p.hint { margin: -6px 0 12px; color: #64748b; font-size: 13px; }
        .fup-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
        .fup-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #334155; }
        .fup-field select, .fup-field input, .fup-map select { height: 36px; border: 1px solid #cfd6df; border-radius: 6px; padding: 0 10px; font-size: 14px; background: #fff; min-width: 200px; }
        .fup-req { color: #c62828; }
        .fup-btn { display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 16px; border-radius: 6px; border: 1px solid #1976d2; background: #1976d2; color: #fff; font-size: 14px; cursor: pointer; }
        .fup-btn.secondary { background: #fff; color: #1976d2; }
        .fup-btn:disabled { opacity: 0.55; cursor: not-allowed; }
        .fup-map { border-collapse: collapse; font-size: 13px; }
        .fup-map td { padding: 5px 16px 5px 0; }
        .fup-map td:first-child { color: #334155; white-space: nowrap; }
        .fup-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 16px; }
        .fup-stat { border: 1px solid #e5e9f0; border-radius: 8px; padding: 12px 14px; }
        .fup-stat b { display: block; font-size: 20px; color: #111827; margin-top: 2px; }
        .fup-stat small { color: #64748b; font-size: 12px; }
        .fup-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        .fup-table th { text-align: left; background: #c2d45e; color: #243014; padding: 8px 10px; font-weight: 600; }
        .fup-table td { padding: 8px 10px; border-bottom: 1px solid #e5e9f0; font-variant-numeric: tabular-nums; }
        .fup-tag { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: 999px; background: #fff4e5; color: #9a5b00; margin-left: 6px; }
        .fup-bar { height: 8px; background: #e5e9f0; border-radius: 4px; overflow: hidden; margin-top: 10px; }
        .fup-bar > div { height: 100%; background: #1976d2; transition: width 0.2s; }
        .fup-error { color: #b91c1c; font-size: 14px; }
        .fup-warn { color: #9a5b00; font-size: 13px; margin: 0 0 12px; }
        .fup-ok { color: #166534; display: flex; align-items: center; gap: 8px; font-size: 14px; }
        @media (max-width: 640px) { .fup-header, .fup-body { padding-left: 16px; padding-right: 16px; } }
      `}</style>
      <div className="fup-header">
        <h1>Finance Upload</h1>
        <p>Upload a requirement's payout sheet to the Finance tab on the Dashboard: what the client pays us, and what we pay each person.</p>
      </div>
      <div className="fup-body">
        <div className="fup-card">
          <h3>1. Requirement</h3>
          <div className="fup-row">
            <label className="fup-field">
              Type
              <select value={sourceType} onChange={(e) => setSourceType(e.target.value)} disabled={busy}>
                {SOURCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="fup-field">
              Name
              <input list="fup-source-names" value={sourceName} onChange={(e) => setSourceName(e.target.value)} placeholder="e.g. TCS" disabled={busy} />
              <datalist id="fup-source-names">
                {sources.filter((s) => s.type === sourceType).map((s) => <option key={s.key} value={s.name} />)}
              </datalist>
            </label>
          </div>
          {existing && (
            <p className="hint" style={{ margin: '12px 0 0' }}>
              Existing data for {existing.name}: {Object.keys(existing.months || {}).sort().map(monthLabel).join(', ') || 'none'} · {inr(existing.client_total)} client payout
            </p>
          )}
        </div>

        <div className="fup-card">
          <h3>2. Payout sheet</h3>
          <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={handleFile} />
          <button type="button" className="fup-btn secondary" onClick={() => inputRef.current?.click()} disabled={busy}>
            <FaFileUpload /> {parsing ? 'Reading…' : fileName ? 'Choose another file' : 'Choose file'}
          </button>
          {fileName && <span style={{ marginLeft: 12, color: '#475569', fontSize: 14 }}>{fileName}</span>}
          {error && <p className="fup-error">{error}</p>}
        </div>

        {sheet && (
          <div className="fup-card">
            <h3>3. Columns</h3>
            <p className="hint">Each Finance field is matched to a column of your file. Fix any wrong match; * is required.</p>
            <table className="fup-map">
              <tbody>
                {mainFields.map(mappingSelect)}
                {helperFields.map(mappingSelect)}
              </tbody>
            </table>
          </div>
        )}

        {sheet && result?.error && <div className="fup-card fup-error">{result.error}</div>}

        {sheet && result?.entries && totals && (
          <div className="fup-card">
            <h3>4. Preview</h3>
            <div className="fup-stats">
              <div className="fup-stat"><small>Rows</small><b>{result.entries.length.toLocaleString('en-IN')}</b></div>
              <div className="fup-stat"><small>People</small><b>{people.toLocaleString('en-IN')}</b></div>
              <div className="fup-stat"><small>Client payout (we earn)</small><b>{inr(totals.client_total)}</b></div>
              <div className="fup-stat"><small>Ground payout (they earn)</small><b>{inr(totals.ground_total)}</b></div>
              <div className="fup-stat"><small>Margin</small><b>{inr(totals.client_total - totals.ground_total)}</b></div>
            </div>
            {(result.skipped.noMonth > 0 || result.skipped.noName > 0) && (
              <p className="fup-warn">
                Skipped {result.skipped.noMonth.toLocaleString("en-IN")} rows without a month and {result.skipped.noName.toLocaleString("en-IN")} with no name, ID, mobile or email.
              </p>
            )}
            <table className="fup-table">
              <thead>
                <tr><th>Month</th><th>Rows</th><th>Client payout</th><th>Ground payout</th><th>Margin</th></tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m}>
                    <td>{monthLabel(m)}{overlapping.includes(m) && <span className="fup-tag">replaces existing</span>}</td>
                    <td>{totals.months[m].rows.toLocaleString('en-IN')}</td>
                    <td>{inr(totals.months[m].client)}</td>
                    <td>{inr(totals.months[m].ground)}</td>
                    <td>{inr(totals.months[m].client - totals.months[m].ground)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 18 }}>
              <button type="button" className="fup-btn" onClick={save} disabled={busy || !name || !result.entries.length}>
                {name ? `Save to ${name} (${sourceType})` : 'Enter a requirement name first'}
              </button>
            </div>
            {progress && (
              <>
                <div className="fup-bar"><div style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} /></div>
                <small style={{ color: '#64748b' }}>{progress.label}… {progress.done.toLocaleString('en-IN')} / {progress.total.toLocaleString('en-IN')}</small>
              </>
            )}
          </div>
        )}

        {done && (
          <div className="fup-card fup-ok">
            <FaCheckCircle /> Saved {done.name}: {done.people.toLocaleString('en-IN')} people, months {done.replacedMonths.map(monthLabel).join(', ')}
            {done.removed ? ` (${done.removed.toLocaleString('en-IN')} old records removed)` : ''}. Open Dashboard → Finance to see it.
          </div>
        )}
      </div>
    </div>
  );
}
