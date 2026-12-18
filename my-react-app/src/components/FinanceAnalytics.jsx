// src/components/FinanceAnalytics.jsx
//
// Finance view of the Dashboard, laid out like the Members List page: white
// header band (title + count, Reset Filters, search with Filters / Group By /
// Favorites), then a full-width table. Analytics over the `financemaster`
// collection: one document per person per requirement (TCS / Project /
// Recruitment) with a per-month client / ground payout map, loaded by the
// Finance Upload page. Client payout = what the client pays us; ground payout =
// what we pay the person; margin = the difference. Rows are matched to members by the last
// 10 digits of the mobile number, which unlocks the category filter and lets a
// row open the member's profile.
import { useEffect, useMemo, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import 'chart.js/auto';
import { FaRupeeSign, FaChartLine, FaTrophy, FaArrowDown } from 'react-icons/fa';
import * as ReactWindow from 'react-window';
import OdooSearchBar from './OdooSearchBar';
import OdooViewToolbar from './OdooViewToolbar';
import FavoritesMenu from './FavoritesMenu';
import FilterAccordionList from './FilterAccordionList';
import useDebouncedValue from '../hooks/useDebouncedValue';
import { multiGroupLabels, groupByLabel } from '../utils/multiGroup';
import { collection, db, getDocs } from '../firestoreClient';
import TableLoadingSpinner from './TableLoadingSpinner';

const TableList = ReactWindow.FixedSizeList;
const ROW_HEIGHT = 49;
const FAVORITES_KEY = 'financeFavorites';
const LAST_10 = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (key) => {
  const [year, month] = key.split('-');
  return `${MONTH_NAMES[Number(month) - 1] || month} ${String(year).slice(2)}`;
};

const GROUP_BY_OPTIONS = [
  { key: 'Requirement', label: 'Requirement' },
  { key: 'Type', label: 'Requirement Type' },
  { key: 'Zone', label: 'Zone' },
  { key: 'State', label: 'State' },
  { key: 'City', label: 'City' },
  { key: 'Category', label: 'Category' },
];
const groupField = (row, key) => {
  if (key === 'Category') return row.member?.category;
  if (key === 'Requirement') return row.sourceName;
  if (key === 'Type') return row.sourceType;
  return row[key.toLowerCase()];
};

const median = (sorted) => {
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const loadFavorites = () => {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const MONTH_BAR_OPTIONS = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: true, position: 'bottom' },
    tooltip: { callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${inr(ctx.raw)}` } },
  },
  scales: {
    y: { beginAtZero: true, ticks: { callback: (v) => `₹${Number(v).toLocaleString('en-IN')}` } },
    x: { ticks: { autoSkip: false } },
  },
};

function TableRow({ index, style, data }) {
  const { items, onRowClick, gridTemplate } = data;
  const item = items[index];

  if (item.__group) {
    return (
      <div className="fin-row fin-group-row" style={{ ...style, gridTemplateColumns: '1fr auto' }}>
        <div className="fin-group-label">
          {item.label} <span className="fin-group-count">({item.count.toLocaleString('en-IN')})</span>
        </div>
        <div className="fin-group-total">{inr(item.client)} client · {inr(item.ground)} ground · {inr(item.client - item.ground)} margin</div>
      </div>
    );
  }

  const row = item;
  const place = [row.city, row.state].filter(Boolean).join(', ');
  return (
    <div
      className={`fin-row${row.member ? ' clickable' : ''}${row.stripe ? ' alt' : ''}`}
      style={{ ...style, gridTemplateColumns: gridTemplate }}
      onClick={row.member ? () => onRowClick(row.member) : undefined}
      title={row.member ? 'Open member profile' : 'Not matched to a member'}
    >
      <div className="fin-name" title={row.name}>{row.name}</div>
      <div title={`${row.sourceName} (${row.sourceType})`}>{row.sourceName || '—'}</div>
      <div>{row.mobile || '—'}</div>
      <div title={place}>{place || '—'}</div>
      <div className="fin-muted" title={row.zone}>{row.zone || '—'}</div>
      <div className="fin-num">{row.days.toLocaleString('en-IN')}</div>
      <div className="fin-num">{row.client.toLocaleString('en-IN')}</div>
      <div className="fin-num fin-total">{row.ground.toLocaleString('en-IN')}</div>
      <div className={`fin-num${row.margin < 0 ? ' fin-neg' : ''}`}>{row.margin.toLocaleString('en-IN')}</div>
    </div>
  );
}

export default function FinanceAnalytics({ memberRecords = [], onMemberClick, viewToggle }) {
  const [raw, setRaw] = useState(null);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [monthSel, setMonthSel] = useState([]); // empty = every month
  const [stateFilter, setStateFilter] = useState([]);
  const [typeFilter, setTypeFilter] = useState([]);
  const [sourceFilter, setSourceFilter] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState([]);
  const [groupBy, setGroupBy] = useState(null);
  const [sort, setSort] = useState({ key: 'amount', dir: 'desc' });
  const [favorites, setFavorites] = useState(loadFavorites);

  useEffect(() => {
    let cancelled = false;
    getDocs(collection(db, 'financemaster'))
      .then((snapshot) => {
        if (cancelled) return;
        setRaw(
          snapshot.docs.map((d) => {
            const data = d.data() || {};
            return {
              id: d.id,
              name: String(data.resource_name || 'Unnamed'),
              mobile: String(data.mobile || ''),
              email: String(data.email || ''),
              state: String(data.state || ''),
              city: String(data.city || ''),
              zone: String(data.zone || ''),
              sourceType: String(data.source_type || 'TCS'),
              sourceName: String(data.source_name || 'TCS'),
              months: data.months || {},
            };
          })
        );
      })
      .catch((err) => {
        console.error('Error loading financemaster:', err);
        if (!cancelled) setError('Could not load finance data.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Finance rows are matched to `users` by mobile (last 10 digits), else email.
  const { memberByPhone, memberByEmail } = useMemo(() => {
    const byPhone = new Map();
    const byEmail = new Map();
    for (const member of memberRecords) {
      const key = LAST_10(member.phone_number || member.phone);
      if (key.length === 10 && !byPhone.has(key)) byPhone.set(key, member);
      const email = String(member.email || '').trim().toLowerCase();
      if (email && !byEmail.has(email)) byEmail.set(email, member);
    }
    return { memberByPhone: byPhone, memberByEmail: byEmail };
  }, [memberRecords]);

  const months = useMemo(() => {
    const set = new Set();
    (raw || []).forEach((row) => Object.keys(row.months).forEach((m) => set.add(m)));
    return Array.from(set).sort();
  }, [raw]);

  const selectedMonths = monthSel.length ? months.filter((m) => monthSel.includes(m)) : months;
  const selectedSet = useMemo(() => new Set(selectedMonths), [selectedMonths]);

  // Rows with the matched member and the amount for the selected months.
  // When a member is matched, name / email / state / city come from `users`
  // (the member's profile); the uploaded sheet's values are only the fallback.
  const rows = useMemo(
    () =>
      (raw || []).map((sheetRow) => {
        const key = LAST_10(sheetRow.mobile);
        const member =
          (key.length === 10 ? memberByPhone.get(key) : null) ||
          (sheetRow.email ? memberByEmail.get(sheetRow.email.toLowerCase()) : null) ||
          null;
        const fromMember = (field) => String(member?.[field] || '').trim();
        const row = member
          ? {
              ...sheetRow,
              name: fromMember('name') || sheetRow.name,
              email: fromMember('email') || sheetRow.email,
              state: fromMember('state') || sheetRow.state,
              city: fromMember('city') || sheetRow.city,
              mobile: sheetRow.mobile || LAST_10(member.phone_number || member.phone),
            }
          : sheetRow;
        let client = 0;
        let ground = 0;
        let days = 0;
        for (const m of selectedMonths) {
          const b = row.months[m];
          if (!b) continue;
          client += Number(b.client ?? b.tcs) || 0;
          ground += Number(b.ground) || 0;
          days += Number(b.days) || 0;
        }
        return { ...row, member, client, ground, days, margin: client - ground, amount: ground };
      }),
    [raw, memberByPhone, memberByEmail, selectedMonths]
  );

  const stateOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.state).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows]
  );
  const typeOptions = useMemo(() => Array.from(new Set(rows.map((r) => r.sourceType).filter(Boolean))).sort(), [rows]);
  const sourceOptions = useMemo(
    () => Array.from(new Set(rows.filter((r) => !typeFilter.length || typeFilter.includes(r.sourceType)).map((r) => r.sourceName).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows, typeFilter]
  );
  const categoryOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.member?.category).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows]
  );

  const filtered = useMemo(() => {
    const term = debouncedSearch.trim().toLowerCase();
    const list = rows.filter((row) => {
      if (term && !row.name.toLowerCase().includes(term) && !row.mobile.includes(term) && !row.city.toLowerCase().includes(term)) return false;
      if (row.days === 0) return false;
      if (stateFilter.length && !stateFilter.includes(row.state)) return false;
      if (typeFilter.length && !typeFilter.includes(row.sourceType)) return false;
      if (sourceFilter.length && !sourceFilter.includes(row.sourceName)) return false;
      if (categoryFilter.length && !categoryFilter.includes(row.member?.category)) return false;
      return true;
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      let diff;
      if (sort.key === 'name') diff = a.name.localeCompare(b.name);
      else if (sort.key === 'mobile') diff = a.mobile.localeCompare(b.mobile);
      else if (sort.key === 'sourceName') diff = a.sourceName.localeCompare(b.sourceName);
      else diff = (a[sort.key] || 0) - (b[sort.key] || 0);
      return diff * dir || a.name.localeCompare(b.name);
    });
    return list;
  }, [rows, debouncedSearch, stateFilter, typeFilter, sourceFilter, categoryFilter, sort]);

  const stats = useMemo(() => {
    const paid = filtered.filter((r) => r.amount > 0);
    const total = paid.reduce((a, r) => a + r.amount, 0);
    const client = filtered.reduce((a, r) => a + r.client, 0);
    const sortedAmounts = paid.map((r) => r.amount).sort((a, b) => a - b);
    const top = paid.reduce((best, r) => (!best || r.amount > best.amount ? r : best), null);
    const low = paid.reduce((best, r) => (!best || r.amount < best.amount ? r : best), null);
    return {
      total,
      client,
      margin: client - total,
      resources: filtered.length,
      average: paid.length ? total / paid.length : 0,
      median: median(sortedAmounts),
      top,
      low,
    };
  }, [filtered]);

  // Month-wise payout across the filtered resources (all months, selected ones highlighted).
  const monthly = useMemo(
    () =>
      months.map((m) => ({
        month: m,
        client: filtered.reduce((a, row) => a + (Number(row.months[m]?.client ?? row.months[m]?.tcs) || 0), 0),
        ground: filtered.reduce((a, row) => a + (Number(row.months[m]?.ground) || 0), 0),
      })),
    [months, filtered]
  );

  // Table items: plain rows, or group header + rows when grouped.
  const items = useMemo(() => {
    if (!groupBy) return filtered.map((row, i) => ({ ...row, stripe: i % 2 === 0 }));
    const groups = new Map();
    for (const row of filtered) {
      for (const label of multiGroupLabels(row, groupBy, groupField)) {
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(row);
      }
    }
    const flat = [];
    Array.from(groups.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([label, groupRows]) => {
        flat.push({ __group: true, label, count: groupRows.length, ground: groupRows.reduce((a, r) => a + r.ground, 0), client: groupRows.reduce((a, r) => a + r.client, 0), id: `g:${label}` });
        groupRows.forEach((row, i) => flat.push({ ...row, stripe: i % 2 === 0 }));
      });
    return flat;
  }, [filtered, groupBy]);

  const resetFilters = () => {
    setSearch('');
    setMonthSel([]);
    setStateFilter([]);
    setTypeFilter([]);
    setSourceFilter([]);
    setCategoryFilter([]);
    setGroupBy(null);
  };

  const setSortKey = (key) =>
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'name' || key === 'mobile' || key === 'sourceName' ? 'asc' : 'desc' }
    );

  // Filters dropdown: the same accordion the Members List uses.
  const advancedFiltersPanel = (
    <FilterAccordionList
      sections={[
        {
          key: 'Months',
          label: 'Months',
          options: months.map(monthLabel),
          selected: monthSel.map(monthLabel),
          onChange: (labels) => {
            const keys = months.filter((m) => labels.includes(monthLabel(m)));
            setMonthSel(keys.length === months.length ? [] : keys);
          },
        },
        { key: 'Type', label: 'Requirement Type', options: typeOptions, selected: typeFilter, onChange: setTypeFilter },
        { key: 'Requirement', label: 'Requirement', options: sourceOptions, selected: sourceFilter, onChange: setSourceFilter },
        { key: 'State', label: 'State', options: stateOptions, selected: stateFilter, onChange: setStateFilter },
        { key: 'Category', label: 'Category', options: categoryOptions, selected: categoryFilter, onChange: setCategoryFilter },
      ]}
    />
  );

  // Every active filter / group shows as a removable chip in the search bar.
  const filterChips = [
    ...monthSel.map((m) => ({ key: `m:${m}`, label: monthLabel(m), onRemove: () => setMonthSel((prev) => prev.filter((x) => x !== m)) })),
    ...typeFilter.map((v) => ({ key: `t:${v}`, label: v, onRemove: () => setTypeFilter((prev) => prev.filter((x) => x !== v)) })),
    ...sourceFilter.map((v) => ({ key: `r:${v}`, label: v, onRemove: () => setSourceFilter((prev) => prev.filter((x) => x !== v)) })),
    ...stateFilter.map((v) => ({ key: `s:${v}`, label: v, onRemove: () => setStateFilter((prev) => prev.filter((x) => x !== v)) })),
    ...categoryFilter.map((v) => ({ key: `c:${v}`, label: v, onRemove: () => setCategoryFilter((prev) => prev.filter((x) => x !== v)) })),
  ];
  if (groupBy) {
    filterChips.push({ key: 'groupby', label: `Group: ${groupByLabel(GROUP_BY_OPTIONS, groupBy)}`, onRemove: () => setGroupBy(null) });
  }

  const persistFavorites = (next) => {
    setFavorites(next);
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    } catch (err) {
      console.error('Error saving favorites:', err);
    }
  };
  const saveFavorite = (name) =>
    persistFavorites([...favorites, { id: Date.now().toString(36), name, search, monthSel, stateFilter, typeFilter, sourceFilter, categoryFilter, groupBy }]);
  const applyFavorite = (fav) => {
    setSearch(fav.search || '');
    setMonthSel(fav.monthSel || []);
    setStateFilter(fav.stateFilter || []);
    setTypeFilter(fav.typeFilter || []);
    setSourceFilter(fav.sourceFilter || []);
    setCategoryFilter(fav.categoryFilter || []);
    setGroupBy(fav.groupBy || null);
  };
  const deleteFavorite = (id) => persistFavorites(favorites.filter((f) => f.id !== id));

  const exportCsv = () => {
    const head = ['Requirement', 'Requirement Type', 'Resource Name', 'Mobile', 'Email', 'Zone', 'State', 'City', 'Days', 'Client Payout', 'Ground Payout', 'Margin', ...months.map((m) => `${monthLabel(m)} Ground`)];
    const lines = [head.map(csvCell).join(',')];
    filtered.forEach((row) => {
      lines.push(
        [row.sourceName, row.sourceType, row.name, row.mobile, row.email, row.zone, row.state, row.city, row.days, row.client, row.ground, row.margin,
          ...months.map((m) => Number(row.months[m]?.ground) || 0)].map(csvCell).join(',')
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `finance_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const gridTemplate = `minmax(180px,1.6fr) minmax(110px,0.9fr) 124px minmax(150px,1.2fr) 100px 64px 120px 120px 110px`;
  const sortHead = (k, label, align) => (
    <button type="button" className={`fin-head-btn${align === 'right' ? ' right' : ''}`} onClick={() => setSortKey(k)}>
      {label}{sort.key === k ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
    </button>
  );


  return (
    <div className="fin-page">
      <style>{`
        .fin-page { display: flex; flex-direction: column; min-height: calc(100vh - 56px); background: #f5f7fa; }
        .fin-header { background: #fff; padding: 32px 32px 16px; }
        .fin-title-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
        .fin-title { display: flex; align-items: baseline; gap: 12px; }
        .fin-title h1 { margin: 0; font-size: 28px; font-weight: 600; color: #111827; letter-spacing: -0.01em; }
        .fin-title span { font-size: 14px; color: #64748b; }
        .fin-title-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .fin-title-actions .dashboard-view-toggle { margin-bottom: 0; }
        .fin-title-actions .dashboard-view-toggle button { height: 32px; padding: 0 18px; font-size: 13px; }
        .fin-outline-btn:disabled { color: #94a3b8; cursor: not-allowed; }
        .fin-outline-btn { display: flex; align-items: center; gap: 7px; height: 34px; padding: 0 11px; background: #fff; border: 1px solid #dde1e7; border-radius: 6px; color: #334155; font-size: 13px; cursor: pointer; white-space: nowrap; }
        .fin-controls-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 16px; }
        .member-toolbar-group { border: 1px solid #dde1e7; border-left: none; border-radius: 6px; background: #fff; display: flex; align-items: stretch; margin-left: auto; }
        .member-toolbar-group > div:first-child { gap: 0 !important; }
        .member-toolbar-group button { border: none !important; border-left: 1px solid #dde1e7 !important; border-radius: 0 !important; height: 32px !important; }
        .member-toolbar-group > div:first-child > div:first-child button { border-radius: 6px 0 0 6px !important; }
        .member-toolbar-group > div:last-child button { border-radius: 0 6px 6px 0 !important; }
        .fin-insights { padding: 24px 32px; }
        .fin-insights .stats-grid { margin-bottom: 24px; }
        .fin-card-name { margin: 6px 0 0; font-size: 0.85rem; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .fin-chart-card { background: #fff; border-radius: 10px; border: 1px solid #f1f5f9; box-shadow: 0 1px 4px rgba(0,0,0,0.07), 0 4px 12px rgba(0,0,0,0.05); padding: 18px 20px; display: flex; flex-direction: column; }
        .fin-chart-card h3 { margin: 0 0 14px; font-size: 1rem; font-weight: 700; text-align: center; color: #1a2332; padding-bottom: 12px; border-bottom: 2px solid #f1f6d6; }
        .fin-chart-box { position: relative; height: 300px; }

        .fin-table-wrap { overflow-x: auto; background: #fff; border-top: 1px solid #dde1e7; }
        .fin-table { min-width: 1240px; }
        .fin-head, .fin-row { display: grid; align-items: center; padding: 0 12px; box-sizing: border-box; }
        .fin-head { height: 45px; background: #c2d45e; color: #243014; font-size: 13px; font-weight: 600; }
        .fin-head > div { padding: 0 10px; }
        .fin-head-btn { background: none; border: none; color: inherit; font: inherit; cursor: pointer; text-align: left; padding: 0; }
        .fin-head-btn.right { text-align: left; width: 100%; }
        .fin-row { font-size: 13px; color: #64748b; border-bottom: 1px solid #dde1e7; background: #fff; }
        .fin-row.alt { background: #f8fafc; }
        .fin-row.clickable { cursor: pointer; }
        .fin-row.clickable:hover { background: #f1f6d6; }
        .fin-row > div { padding: 0 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .fin-name { font-weight: 500; color: #111827; }
        .fin-num { text-align: left; font-variant-numeric: tabular-nums; }
        .fin-num.dim { color: #cbd5e1; }
        .fin-total { font-weight: 700; color: #111827; }
        .fin-muted { color: #94a3b8; }
        .fin-neg { color: #b91c1c; }
        .fin-group-row { background: #f1f6d6; color: #0f172a; font-weight: 700; border-bottom: 1px solid #d9e49a; }
        .fin-group-count { font-weight: 500; color: #64748b; }
        .fin-group-total { color: #5f6f14; }
        .fin-footer { display: flex; align-items: center; justify-content: space-between; height: 42px; padding: 0 16px; background: #f8fafc; border-top: 1px solid #dde1e7; font-size: 11px; color: #64748b; }
        .fin-empty { padding: 48px 20px; text-align: center; color: #94a3b8; font-size: 14px; background: #fff; }

      `}</style>

      <div className="fin-header">
        <div className="fin-title-row">
          <div className="fin-title">
            <h1>Finance</h1>
          </div>
          <div className="fin-title-actions">
            {viewToggle}
            <button type="button" className="fin-outline-btn" onClick={exportCsv} disabled={!raw}>Export CSV</button>
            <button type="button" className="fin-outline-btn" onClick={resetFilters}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
              Reset Filters
            </button>
          </div>
        </div>

        <div className="fin-controls-row">
          <OdooSearchBar
            variant="boxed"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search resource name, mobile or city..."
            chips={filterChips}
          />
          <div className="member-toolbar-group">
            <OdooViewToolbar
              variant="boxed"
              advancedContent={advancedFiltersPanel}
              groupByOptions={GROUP_BY_OPTIONS}
              groupBy={groupBy}
              onGroupByChange={setGroupBy}
              showViewToggle={false}
            />
            <FavoritesMenu favorites={favorites} onApply={applyFavorite} onDelete={deleteFavorite} onSave={saveFavorite} />
          </div>
        </div>

      </div>

      {error ? (
        <div style={{ padding: 32, color: '#b91c1c', background: '#fff', flex: 1 }}>{error}</div>
      ) : !raw ? (
        <div style={{ height: "220px", display: "flex" }}>
          <TableLoadingSpinner label="Loading finance data…" />
        </div>
      ) : (
      <>
      <div className="fin-insights">
        <div className="stats-grid">
          <div className="stat-card">
            <div className="card-icon blue"><FaRupeeSign size={28} /></div>
            <div className="card-label">Client Payout (We Earn)</div>
            <div className="card-value">{inr(stats.client)}</div>
          </div>
          <div className="stat-card">
            <div className="card-icon applied"><FaChartLine size={28} /></div>
            <div className="card-label">Ground Payout (People Earn From Us)</div>
            <div className="card-value">{inr(stats.total)}</div>
            <div className="card-label fin-card-name">Avg {inr(stats.average)} per resource</div>
          </div>
          <div className="stat-card">
            <div className="card-icon quarter"><FaArrowDown size={28} /></div>
            <div className="card-label">Our Margin (Client − Ground)</div>
            <div className="card-value">{inr(stats.margin)}</div>
            <div className="card-label fin-card-name">{stats.client ? ((stats.margin / stats.client) * 100).toFixed(1) : '0.0'}% of client payout</div>
          </div>
          <div className="stat-card">
            <div className="card-icon new"><FaTrophy size={28} /></div>
            <div className="card-label">Highest Ground Earner</div>
            <div className="card-value">{stats.top ? inr(stats.top.amount) : '–'}</div>
            {stats.top && <div className="card-label fin-card-name" title={stats.top.name}>{stats.top.name}</div>}
          </div>
        </div>

        <div className="fin-chart-card">
          <h3>Month-wise Client Payout vs Ground Payout</h3>
          <div className="fin-chart-box">
            <Bar
              data={{
                labels: monthly.map((m) => monthLabel(m.month)),
                datasets: [
                  { label: 'Client Payout', data: monthly.map((m) => m.client), backgroundColor: monthly.map((m) => (selectedSet.has(m.month) ? '#1976d2' : '#bcd6f2')), borderRadius: 4 },
                  { label: 'Ground Payout', data: monthly.map((m) => m.ground), backgroundColor: monthly.map((m) => (selectedSet.has(m.month) ? '#c2d45e' : '#e6eeb0')), borderRadius: 4 },
                ],
              }}
              options={MONTH_BAR_OPTIONS}
            />
          </div>
        </div>
      </div>

      <div className="fin-table-wrap">
        <div className="fin-table">
          <div className="fin-head" style={{ gridTemplateColumns: gridTemplate }}>
            <div>{sortHead('name', 'Resource')}</div>
            <div>{sortHead('sourceName', 'Requirement')}</div>
            <div>{sortHead('mobile', 'Mobile')}</div>
            <div>Location</div>
            <div>Zone</div>
            <div>{sortHead('days', 'Days')}</div>
            <div>{sortHead('client', 'Client Payout')}</div>
            <div>{sortHead('ground', 'Ground Payout')}</div>
            <div>{sortHead('margin', 'Margin')}</div>
          </div>
          {items.length === 0 ? (
            <div className="fin-empty">No resources match your filters</div>
          ) : (
            <TableList
              height={Math.min(items.length * ROW_HEIGHT, 560)}
              width="100%"
              itemCount={items.length}
              itemSize={ROW_HEIGHT}
              itemKey={(index, data) => data.items[index].id}
              itemData={{ items, onRowClick: (member) => onMemberClick?.(member, items.filter((row) => !row.__group && row.member).map((row) => row.member)), gridTemplate }}
            >
              {TableRow}
            </TableList>
          )}
          <div className="fin-footer">
            <span>{stats.resources.toLocaleString('en-IN')} resources · click a row to open the member</span>
            <span>Client {inr(stats.client)} · Ground {inr(stats.total)} · Margin {inr(stats.margin)}</span>
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
}
