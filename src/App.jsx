import { useMemo, useRef, useState } from 'react';
import {
  inspectUploads,
  runConsolidation,
  writeWorkbookFile,
  writeCsvFile,
  CATEGORY_ORDER
} from './workbook.js';

function Icon({ name, size = 20 }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  const paths = {
    upload: <><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h8"/></>,
    check: <><path d="m5 12 4 4L19 6"/></>,
    download: <><path d="M12 4v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/></>,
    close: <><path d="m6 6 12 12M18 6 6 18"/></>,
    refresh: <><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.5 9a7 7 0 0 1 12-2L20 12M4 12l2.5 5a7 7 0 0 0 12-2"/></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/></>,
    alert: <><path d="M10.3 3.9 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></>,
    box: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="M3 8v9l9 5 9-5V8M12 13v9"/></>,
    list: <><path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/></>
  };
  return <svg {...common}>{paths[name] || paths.file}</svg>;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function formatTime() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export default function App() {
  const inputRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Upload your Shopee order workbook to begin.');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [sourceInfo, setSourceInfo] = useState(null);
  const [activeCategory, setActiveCategory] = useState('All categories');
  const [showAll, setShowAll] = useState(false);

  const addFiles = (incoming) => {
    const valid = Array.from(incoming || []).filter(file => /\.(xlsx|xlsm|xls|csv)$/i.test(file.name));
    if (valid.length !== Array.from(incoming || []).length) {
      setError('Only .xlsx, .xlsm, .xls and .csv files are supported.');
    } else {
      setError('');
    }
    setFiles(current => {
      const map = new Map(current.map(file => [`${file.name}|${file.size}|${file.lastModified}`, file]));
      valid.forEach(file => map.set(`${file.name}|${file.size}|${file.lastModified}`, file));
      return Array.from(map.values());
    });
    setResult(null);
    setSourceInfo(null);
  };

  const removeFile = (key) => {
    setFiles(current => current.filter(file => `${file.name}|${file.size}|${file.lastModified}` !== key));
    setResult(null);
    setSourceInfo(null);
  };

  const processFiles = async () => {
    if (!files.length || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    setStatus('Reading uploaded workbooks…');
    try {
      const inspected = await inspectUploads(files);
      setSourceInfo(inspected);
      if (!inspected.rawRows.length) {
        throw new Error('No Raw order data was detected. Check the workbook sheet names and column headings.');
      }
      setStatus('Applying v13 product rules, SKU matching and category logic…');
      await new Promise(resolve => setTimeout(resolve, 20));
      const output = runConsolidation({ ...inspected, fileCount: files.length });
      setResult(output);
      setStatus(`Finished: ${output.stats.outputItems} order lines consolidated.`);
      setActiveCategory('All categories');
      setShowAll(false);
    } catch (e) {
      setError(e?.message || String(e));
      setStatus('Processing stopped. No output workbook was created.');
    } finally {
      setBusy(false);
    }
  };

  const categories = useMemo(() => result ? result.grouped.map(([name]) => name) : [], [result]);
  const visibleRows = useMemo(() => {
    if (!result) return [];
    const all = result.preview || [];
    return activeCategory === 'All categories' ? all : all.filter(item => item.category === activeCategory);
  }, [result, activeCategory]);
  const tableRows = showAll ? visibleRows : visibleRows.slice(0, 100);

  const downloadXlsx = () => {
    if (!result) return;
    writeWorkbookFile(result.workbook, `Shopee_Consolidated_${formatTime()}.xlsx`);
  };

  const downloadCsv = () => {
    if (!result) return;
    const rows = [
      ['Order Code', 'Final Product', 'Qty', 'Tracking', 'Variation', 'SKU Reference No.', '', 'Notes', 'DB Matched SKU'],
      ...visibleRows.map(item => [item.orderCode, item.finalProduct, item.qty, item.tracking, item.variation, item.sku, '', item.dbMatchNote || item.inferredBasis || '', item.dbMatchedSku || ''])
    ];
    writeCsvFile(rows, `Shopee_Consolidated_${formatTime()}.csv`);
  };

  const reset = () => {
    setFiles([]); setResult(null); setSourceInfo(null); setError(''); setStatus('Upload your Shopee order workbook to begin.');
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark"><Icon name="box" size={21} /></div>
          <div>
            <div className="brand-name">IMPULSE <span>TOOLS</span></div>
            <div className="brand-subtitle">OPERATIONS WORKSPACE</div>
          </div>
        </div>
        <div className="topbar-right"><span className="status-dot" /> LOCAL PROCESSING <span className="version-tag">V13 RULESET</span></div>
      </header>

      <main className="main-content">
        <section className="hero">
          <div className="eyebrow">SHOPEE ORDER MANAGEMENT</div>
          <h1>Order Consolidator</h1>
          <p>Normalize product names, match inventory SKUs, classify each line item, and sort orders without splitting same-order blocks.</p>
          <div className="hero-meta"><span><Icon name="shield" size={15} /> Files stay in this browser</span><span className="dot-separator">·</span><span>No Google Sheets connection required</span></div>
        </section>

        <section className="workspace-grid">
          <div className="panel upload-panel">
            <div className="panel-heading">
              <div><div className="step-label">STEP 01</div><h2>Upload source files</h2></div>
              <span className="panel-hint">Excel / CSV</span>
            </div>
            <div
              className={`dropzone ${dragOver ? 'drag-over' : ''} ${files.length ? 'has-files' : ''}`}
              onDragOver={event => { event.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={event => { event.preventDefault(); setDragOver(false); addFiles(event.dataTransfer.files); }}
              onClick={() => inputRef.current?.click()}
              role="button" tabIndex={0}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click(); }}
            >
              <input ref={inputRef} type="file" multiple accept=".xlsx,.xlsm,.xls,.csv" onChange={event => addFiles(event.target.files)} hidden />
              <div className="upload-icon"><Icon name="upload" size={25} /></div>
              <div className="drop-title">Drop files here or <span>browse</span></div>
              <div className="drop-help">Upload one workbook with named tabs, or separate Raw / SKU_MASTER / PRODUCT_DB files.</div>
              <div className="format-pills"><span>.XLSX</span><span>.XLSM</span><span>.XLS</span><span>.CSV</span></div>
            </div>

            {files.length > 0 && (
              <div className="file-list">
                <div className="file-list-header"><span>SELECTED FILES</span><span>{files.length} file{files.length === 1 ? '' : 's'}</span></div>
                {files.map(file => {
                  const key = `${file.name}|${file.size}|${file.lastModified}`;
                  return <div className="file-row" key={key}>
                    <div className="file-type"><Icon name="file" size={17} /></div>
                    <div className="file-details"><div className="file-name" title={file.name}>{file.name}</div><div className="file-size">{formatBytes(file.size)}</div></div>
                    <button className="icon-button" onClick={() => removeFile(key)} aria-label={`Remove ${file.name}`}><Icon name="close" size={16} /></button>
                  </div>;
                })}
                <button className="text-button" onClick={reset}>Clear selection</button>
              </div>
            )}

            <div className="input-guide">
              <div className="guide-title">RECOGNISED WORKSHEETS</div>
              <div className="guide-grid">
                <span><b>Raw</b><small>Tracking · Order ID · Item data</small></span>
                <span><b>SKU_MASTER</b><small>SKU · Full product name</small></span>
                <span><b>PRODUCT_DB</b><small>SKU · Name · Category · Tags</small></span>
                <span><b>Learned_Rules</b><small>Keyword · Category</small></span>
              </div>
            </div>

            <button className="primary-button" onClick={processFiles} disabled={!files.length || busy}>
              {busy ? <span className="spinner" /> : <Icon name="list" size={18} />}
              {busy ? 'Processing order data…' : 'Consolidate orders'}
            </button>
            <div className="status-line"><span className={busy ? 'pulse-dot' : 'status-dot'} />{status}</div>
            {error && <div className="error-box"><Icon name="alert" size={18} /><span>{error}</span></div>}
          </div>

          <div className="panel logic-panel">
            <div className="panel-heading"><div><div className="step-label">PROCESSING FLOW</div><h2>v13 sorting logic</h2></div><span className="logic-badge">SOURCE RULES</span></div>
            <div className="logic-steps">
              <div className="logic-step"><div className="logic-number">01</div><div><h3>Parse order line items</h3><p>Reads the Raw table structure or the Packing List tracking_number / order_sn / product_info columns.</p></div></div>
              <div className="logic-connector" />
              <div className="logic-step"><div className="logic-number">02</div><div><h3>Resolve product names</h3><p>Runs the ordered PRODUCT_RULES table, SKU_MASTER lookup and generic option resolver.</p></div></div>
              <div className="logic-connector" />
              <div className="logic-step"><div className="logic-number">03</div><div><h3>Match inventory & categorise</h3><p>Uses explicit SKU / model-code checks, game platform and edition compatibility, then category mapping and review inference.</p></div></div>
              <div className="logic-connector" />
              <div className="logic-step"><div className="logic-number">04</div><div><h3>Sort while keeping orders together</h3><p>Retail sorts by SKU; other categories by product name. A second pass keeps each order's rows adjacent.</p></div></div>
            </div>
            <div className="logic-note"><Icon name="alert" size={17} /><span>Ambiguous inventory matches and uncategorised products remain visible in the Notes column for review.</span></div>
          </div>
        </section>

        {sourceInfo && (
          <section className="panel detected-panel">
            <div className="panel-heading"><div><div className="step-label">INPUT CHECK</div><h2>Detected sources</h2></div><span className="panel-hint">{sourceInfo.sources.length} worksheet(s)</span></div>
            {sourceInfo.sources.length ? <div className="source-table-wrap"><table className="source-table"><thead><tr><th>FILE</th><th>WORKSHEET</th><th>ROLE</th><th>ROWS</th></tr></thead><tbody>
              {sourceInfo.sources.map((source, index) => <tr key={`${source.file}-${source.sheet}-${index}`}><td>{source.file}</td><td>{source.sheet}</td><td><span className={`role-chip role-${source.role}`}>{source.role}</span></td><td>{source.rows}</td></tr>)}
            </tbody></table></div> : <div className="muted-empty">No worksheet roles could be identified.</div>}
          </section>
        )}

        {result && (
          <section className="results-section">
            <div className="results-heading">
              <div><div className="step-label">STEP 02</div><h2>Consolidation result</h2><p>Review the grouped items before downloading the workbook.</p></div>
              <div className="download-actions">
                <button className="secondary-button" onClick={downloadCsv}><Icon name="download" size={17} /> Download CSV</button>
                <button className="primary-button compact" onClick={downloadXlsx}><Icon name="download" size={17} /> Download XLSX</button>
              </div>
            </div>

            <div className="stat-grid">
              <div className="stat-card"><span>ORDER LINES</span><strong>{result.stats.outputItems.toLocaleString()}</strong><small>parsed and retained</small></div>
              <div className="stat-card"><span>UNIQUE ORDERS</span><strong>{new Set(result.items.map(item => item.orderCode)).size.toLocaleString()}</strong><small>5-character order code</small></div>
              <div className="stat-card"><span>INVENTORY DB</span><strong>{result.stats.dbRecords.toLocaleString()}</strong><small>{result.stats.dbRecords ? 'records indexed' : 'not provided'}</small></div>
              <div className="stat-card"><span>REVIEW NEEDED</span><strong>{result.items.filter(item => item.category === '⚠ New / Uncategorized — add a rule above' || item.dbMatchStatus === 'ambiguous' || String(item.dbMatchNote || '').startsWith('REVIEW:') || String(item.dbCategoryBasis || '').startsWith('REVIEW:') || !!item.inferredBasis || item.needsCjkReview).length.toLocaleString()}</strong><small>ambiguous / inferred / unclassified</small></div>
            </div>

            {result.warnings.length > 0 && <div className="warning-list">{result.warnings.map((warning, index) => <div key={index}><Icon name="alert" size={16} />{warning}</div>)}</div>}

            <div className="panel table-panel">
              <div className="table-toolbar">
                <div><h3>Consolidated line items</h3><p>{visibleRows.length.toLocaleString()} displayed rows · same-order blocks preserved</p></div>
                <div className="table-controls">
                  <select value={activeCategory} onChange={event => { setActiveCategory(event.target.value); setShowAll(false); }}>
                    <option>All categories</option>
                    {categories.map(category => <option key={category}>{category}</option>)}
                  </select>
                  {visibleRows.length > 100 && <button className="small-button" onClick={() => setShowAll(value => !value)}>{showAll ? 'Show first 100' : 'Show all'}</button>}
                </div>
              </div>
              <div className="data-table-wrap"><table className="data-table"><thead><tr><th>ORDER</th><th>CATEGORY</th><th>PRODUCT</th><th>QTY</th><th>SKU REFERENCE</th><th>NOTES</th></tr></thead><tbody>
                {tableRows.map((item, index) => {
                  const review = item.dbMatchStatus === 'ambiguous' || item.category === '⚠ New / Uncategorized — add a rule above' || String(item.dbMatchNote || '').startsWith('REVIEW:') || item.needsCjkReview;
                  return <tr className={review ? 'review-row' : ''} key={`${item.orderId}-${item.sku}-${index}`}>
                    <td className="order-cell">{item.orderCode}</td>
                    <td><span className="category-chip">{item.category}</span></td>
                    <td className="product-cell">{item.finalProduct}</td>
                    <td className="qty-cell">{item.qty}</td>
                    <td className="sku-cell">{item.sku || '—'}</td>
                    <td className="notes-cell">{[item.dbMatchNote, item.inferredBasis, item.dbCategoryBasis].filter(Boolean).join(' · ') || '—'}</td>
                  </tr>;
                })}
                {!tableRows.length && <tr><td colSpan="6" className="empty-row">No items in this category.</td></tr>}
              </tbody></table></div>
              {!showAll && visibleRows.length > 100 && <div className="table-footnote">Showing the first 100 of {visibleRows.length.toLocaleString()} rows. The downloaded workbook contains all results.</div>}
            </div>

            <div className="panel category-panel">
              <div className="panel-heading"><div><div className="step-label">CATEGORY TOTALS</div><h2>Output distribution</h2></div></div>
              <div className="category-grid">
                {result.grouped.map(([category, rows]) => <div className="category-summary" key={category}><div className="category-summary-title">{category}</div><strong>{rows.length}</strong><small>line items · {rows.reduce((sum, row) => sum + row.qty, 0)} units</small></div>)}
              </div>
            </div>
          </section>
        )}

        <footer className="footer"><span>SHOPEE ORDER CONSOLIDATOR · V13 RULESET PORT</span><span>CLIENT-SIDE WORKBOOK PROCESSING</span></footer>
      </main>
    </div>
  );
}
