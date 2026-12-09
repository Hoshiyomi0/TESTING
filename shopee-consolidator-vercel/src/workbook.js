import * as XLSX from 'xlsx-js-style';
import {
  ITEM_RE_SOURCE,
  parseOrders,
  buildSkuMap,
  buildInventoryDbIndex,
  buildLearnedRules,
  buildConsolidated,
  groupByCategory,
  sortBySkuKeepingOrdersTogether,
  sortByProductNameKeepingOrdersTogether,
  CATEGORY_ORDER
} from './engine.js';

const EMPTY = '';

function normalizeHeader(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[ _-]+/g, ' ');
}

function sheetRows(sheet) {
  return XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    raw: false,
    defval: EMPTY,
    blankrows: false
  });
}

function findHeaderRow(rows, predicate, limit = 12) {
  for (let i = 0; i < Math.min(rows.length, limit); i++) {
    if (predicate((rows[i] || []).map(normalizeHeader))) return i;
  }
  return -1;
}

function looksLikeRaw(rows) {
  if (!rows?.length) return false;
  const headerAt = findHeaderRow(rows, (h) =>
    h.some(x => x === 'tracking number' || x === 'tracking no' || x === 'tracking_number') &&
    h.some(x => x === 'order id' || x === 'order sn' || x === 'order_sn') &&
    h.some(x => x === 'item data' || x === 'item text' || x === 'product info' || x === 'product_info' || x === 'item details')
  );
  if (headerAt >= 0) return true;
  return rows.some(row => (row || []).some(cell =>
    typeof cell === 'string' && /\[\d+\]\s*Product Name:/i.test(cell)
  ));
}

function locateRawItemColumn(rows) {
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const headers = (rows[i] || []).map(normalizeHeader);
    const track = headers.findIndex(value => value === 'tracking number' || value === 'tracking no' || value === 'tracking_number');
    const order = headers.findIndex(value => value === 'order id' || value === 'order sn' || value === 'order_sn');
    const item = headers.findIndex(value => value === 'item data' || value === 'item text' || value === 'product info' || value === 'product_info' || value === 'item details' || value === 'product details');
    if (track >= 0 && order >= 0 && item >= 0) return { headerRow: i, itemCol: item };
  }
  return { headerRow: -1, itemCol: 2 };
}

function looksLikeProductDb(rows) {
  const at = findHeaderRow(rows, (h) =>
    h.some(x => /sku|item code/.test(x)) &&
    h.some(x => x === 'product name' || x === 'product') &&
    h.some(x => x.startsWith('category'))
  );
  return at >= 0;
}

function looksLikeSkuMaster(rows) {
  const at = findHeaderRow(rows, (h) =>
    h.length >= 2 &&
    h.some(x => x === 'sku' || x.includes('sku reference')) &&
    h.some(x => x === 'product name' || x === 'product' || x.includes('full name')) &&
    !h.some(x => x.startsWith('category'))
  );
  return at >= 0;
}

function looksLikeLearnedRules(rows) {
  const at = findHeaderRow(rows, (h) =>
    h.some(x => x.includes('keyword') || x.includes('phrase')) &&
    h.some(x => x === 'category')
  );
  return at >= 0;
}

function roleFromName(name) {
  const n = String(name || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (n.includes('learned_rules')) return 'learnedRules';
  if (n.includes('product_db') || n.includes('inventory_db')) return 'productDb';
  if (n.includes('sku_master')) return 'skuMaster';
  if (n === 'raw' || n.startsWith('raw_') || n.includes('shopee_raw')) return 'raw';
  return '';
}

export async function inspectUploads(files) {
  const result = {
    rawRows: [],
    skuRows: [],
    productDbRows: [],
    learnedRows: [],
    sources: [],
    warnings: []
  };

  for (const file of files) {
    let workbook;
    try {
      const buffer = await file.arrayBuffer();
      workbook = XLSX.read(buffer, {
        type: 'array',
        cellDates: false,
        dense: false,
        WTF: false
      });
    } catch (error) {
      result.warnings.push(`${file.name}: could not read file (${error.message || 'unsupported format'}).`);
      continue;
    }

    const filenameRole = roleFromName(file.name.replace(/\.[^.]+$/, ''));
    let assignedRoles = new Set();

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = sheetRows(sheet);
      if (!rows.length) continue;

      const namedRole = roleFromName(sheetName);
      let role = namedRole || '';
      if (!role) {
        if (looksLikeProductDb(rows)) role = 'productDb';
        else if (looksLikeLearnedRules(rows)) role = 'learnedRules';
        else if (looksLikeSkuMaster(rows)) role = 'skuMaster';
        else if (looksLikeRaw(rows) || parseOrders(rows).length > 0) role = 'raw';
        else if (filenameRole) role = filenameRole;
      }

      if (!role && filenameRole && !assignedRoles.has(filenameRole)) role = filenameRole;
      if (!role) continue;
      assignedRoles.add(role);

      const entry = {
        file: file.name,
        sheet: sheetName,
        role,
        rows: rows.length
      };
      result.sources.push(entry);

      if (role === 'raw') result.rawRows.push(...rows);
      if (role === 'skuMaster') result.skuRows.push(...rows);
      if (role === 'productDb') result.productDbRows.push(...rows);
      if (role === 'learnedRules') result.learnedRows.push(...rows);
    }
  }

  if (!result.rawRows.length) {
    result.warnings.push('No Raw order sheet was detected. Use a sheet named Raw, or provide columns Tracking Number, Order ID, Item Data (or tracking_number, order_sn, product_info).');
  }
  if (!result.skuRows.length) result.warnings.push('SKU_MASTER was not detected. SKU Reference No. name lookups will be skipped.');
  if (!result.productDbRows.length) result.warnings.push('PRODUCT_DB was not detected. The existing name rules and category rules will still run, but inventory matching is unavailable.');
  if (!result.learnedRows.length) result.warnings.push('No Learned_Rules table was found. No saved manual category corrections will be applied.');

  return result;
}

function formatOutputRows(grouped) {
  const orderCodeCounts = {};
  grouped.forEach(([, rows]) => rows.forEach((item) => {
    const code = String(item.orderCode || '').toUpperCase();
    orderCodeCounts[code] = (orderCodeCounts[code] || 0) + 1;
  }));

  const rowsOut = [];
  const sameOrderRowIndexes = [];

  grouped.forEach(([category, groupRows]) => {
    const sorted = category === 'Retail'
      ? sortBySkuKeepingOrdersTogether(groupRows)
      : sortByProductNameKeepingOrdersTogether(groupRows);

    sorted.forEach((item) => {
      let notes;
      if (item.dbMatchStatus === 'matched') {
        notes = String(item.dbMatchNote || '').indexOf('REVIEW:') === 0 ? [item.dbMatchNote] : [];
      } else {
        notes = [item.dbMatchNote, item.dbCategoryBasis, item.inferredBasis, item.dbMatchBasis]
          .filter((value, index, array) => value && array.indexOf(value) === index);
      }

      rowsOut.push([
        item.orderCode || '',
        item.finalProduct || '',
        item.qty || 0,
        item.tracking || '',
        item.variation || '',
        item.sku || '',
        '',
        notes.join(' | '),
        item.dbMatchedSku || ''
      ]);

      if (orderCodeCounts[String(item.orderCode || '').toUpperCase()] > 1) {
        sameOrderRowIndexes.push(rowsOut.length - 1);
      }
    });

    rowsOut.push(['', '', '', '', '', '', '', '', '']);
  });

  return { rowsOut, sameOrderRowIndexes };
}

function makeConsolidatedSheet(grouped) {
  const { rowsOut, sameOrderRowIndexes } = formatOutputRows(grouped);
  const ws = XLSX.utils.aoa_to_sheet(rowsOut.length ? rowsOut : [['No line items were produced.']]);
  ws['!cols'] = [
    { wch: 12 }, { wch: 58 }, { wch: 8 }, { wch: 24 }, { wch: 30 },
    { wch: 28 }, { wch: 4 }, { wch: 64 }, { wch: 28 }
  ];

  // Same-order blue highlight is part of the original v13 output behaviour.
  sameOrderRowIndexes.forEach((rowIndex) => {
    for (let col = 0; col < 9; col++) {
      const ref = XLSX.utils.encode_cell({ r: rowIndex, c: col });
      if (!ws[ref]) ws[ref] = { t: 's', v: '' };
      ws[ref].s = {
        fill: { patternType: 'solid', fgColor: { rgb: 'CFE2F3' } },
        font: { name: 'Arial', sz: 10, color: { rgb: '1F2937' } },
        alignment: { vertical: 'center' }
      };
    }
  });

  Object.keys(ws).filter(key => !key.startsWith('!')).forEach((ref) => {
    const cell = ws[ref];
    if (!cell.s) cell.s = { font: { name: 'Arial', sz: 10 }, alignment: { vertical: 'center' } };
    if (ref.match(/^[A-Z]+\d+$/) && XLSX.utils.decode_cell(ref).c === 2 && cell.t === 'n') {
      cell.z = '0';
    }
  });
  return ws;
}

function makeSummarySheet(grouped) {
  const rows = [['Category', 'Line Items', 'Total Qty']];
  let totalLines = 0;
  let totalQty = 0;
  const allOrderCodes = new Set();

  grouped.forEach(([category, items]) => {
    const qty = items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
    rows.push([category, items.length, qty]);
    totalLines += items.length;
    totalQty += qty;
    items.forEach(item => allOrderCodes.add(item.orderCode));
  });

  rows.push(['TOTAL', totalLines, totalQty]);
  rows.push(['Total Orders (unique)', allOrderCodes.size, '']);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 38 }, { wch: 16 }, { wch: 16 }];
  for (let c = 0; c < 3; c++) {
    const ref = XLSX.utils.encode_cell({ r: 0, c });
    ws[ref].s = {
      font: { bold: true, color: { rgb: 'FFFFFF' } },
      fill: { patternType: 'solid', fgColor: { rgb: '4472C4' } },
      alignment: { vertical: 'center' }
    };
  }
  const totalRow = rows.length - 2;
  const ordersRow = rows.length - 1;
  for (const rowIndex of [totalRow, ordersRow]) {
    for (let c = 0; c < 3; c++) {
      const ref = XLSX.utils.encode_cell({ r: rowIndex, c });
      if (ws[ref]) ws[ref].s = { font: { bold: true } };
    }
  }
  return ws;
}

function makeDiagnosticsSheet(meta, stats, warnings) {
  const rows = [
    ['Check', 'Result'],
    ['Input files', meta.fileCount],
    ['Detected raw source rows', stats.rawRows],
    ['Parsed order line items', stats.parsedItems],
    ['Output line items', stats.outputItems],
    ['Skipped by name rules (e.g. packaging add-ons)', stats.ignoredItems],
    ['Raw rows with item text but no recognised product block', stats.unparsedBlocks],
    ['Inventory DB records', stats.dbRecords],
    ['SKU_MASTER entries', stats.skuEntries],
    ['Learned category rules', stats.learnedRules],
    ['', ''],
    ['Detected source', 'File | Sheet | Role | Rows']
  ];
  (meta.sources || []).forEach((source) => rows.push([
    '', `${source.file} | ${source.sheet} | ${source.role} | ${source.rows}`
  ]));
  if (warnings?.length) {
    rows.push(['', '']);
    rows.push(['Warnings', '']);
    warnings.forEach(w => rows.push(['', w]));
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 54 }, { wch: 110 }];
  for (let c = 0; c < 2; c++) {
    ws[XLSX.utils.encode_cell({ r: 0, c })].s = {
      font: { bold: true, color: { rgb: 'FFFFFF' } },
      fill: { patternType: 'solid', fgColor: { rgb: '26364D' } }
    };
  }
  return ws;
}

export function runConsolidation(source) {
  const rawRows = source.rawRows || [];
  const skuMap = buildSkuMap(source.skuRows || []);
  const inventoryDb = buildInventoryDbIndex(source.productDbRows || []);
  const learnedRules = buildLearnedRules(source.learnedRows || []);
  const parsedItems = parseOrders(rawRows);
  if (!parsedItems.length) {
    throw new Error('No Shopee order line items could be parsed. Check the Raw sheet columns and Product Name / Variation Name / Quantity / SKU Reference No. text.');
  }

  const items = buildConsolidated(rawRows, skuMap, learnedRules, inventoryDb);
  if (!items.length) {
    throw new Error('The Raw data was parsed, but every line was removed by the product rules (for example packaging add-ons), so there is no consolidated output.');
  }
  const grouped = groupByCategory(items);
  const ignoredItems = parsedItems.filter(item => !item.name || /^EXTRA PROTECTION PACKAGING|BUBBLE WRAP|EXTRA THICKNESS BOX/i.test(item.name)).length;
  const rawLocation = locateRawItemColumn(rawRows);
  const dataStart = rawLocation.headerRow >= 0 ? rawLocation.headerRow + 1 : 0;
  let rowsWithUnparsedItemText = 0;
  for (let i = dataStart; i < rawRows.length; i++) {
    const row = rawRows[i] || [];
    const text = String(row[rawLocation.itemCol] || '');
    if (text.trim() && !new RegExp(ITEM_RE_SOURCE, 's').test(text)) rowsWithUnparsedItemText++;
  }
  const stats = {
    rawRows: rawRows.length,
    parsedItems: parsedItems.length,
    outputItems: items.length,
    ignoredItems: Math.max(ignoredItems, parsedItems.length - items.length),
    unparsedBlocks: rowsWithUnparsedItemText,
    dbRecords: inventoryDb ? inventoryDb.records.length : 0,
    skuEntries: Object.keys(skuMap).length,
    learnedRules: learnedRules.length
  };

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, makeConsolidatedSheet(grouped), 'Consolidated');
  XLSX.utils.book_append_sheet(workbook, makeSummarySheet(grouped), 'Summary');
  XLSX.utils.book_append_sheet(workbook, makeDiagnosticsSheet({ fileCount: source.fileCount || 0, sources: source.sources || [] }, stats, source.warnings || []), 'Diagnostics');

  const preview = grouped.flatMap(([category, categoryItems]) => {
    const sorted = category === 'Retail'
      ? sortBySkuKeepingOrdersTogether(categoryItems)
      : sortByProductNameKeepingOrdersTogether(categoryItems);
    return sorted.map(item => ({ ...item, category }));
  });

  return { workbook, items, grouped, preview, stats, warnings: source.warnings || [] };
}

export function writeWorkbookFile(workbook, filename = 'Shopee_Consolidated.xlsx') {
  const bytes = XLSX.write(workbook, {
    bookType: 'xlsx',
    type: 'array',
    compression: true,
    cellStyles: true
  });
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function writeCsvFile(rows, filename = 'Shopee_Consolidated.csv') {
  const csv = rows.map(row => row.map(value => {
    const valueText = String(value ?? '');
    return `"${valueText.replace(/"/g, '""')}"`;
  }).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export { CATEGORY_ORDER };
