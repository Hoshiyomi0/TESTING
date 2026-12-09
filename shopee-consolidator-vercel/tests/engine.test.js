import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseOrders,
  buildConsolidated,
  sortKeepingOrdersTogether,
  groupByCategory,
  buildSkuMap,
  buildInventoryDbIndex
} from '../src/engine.js';

const item = (n, name, variation, qty, sku) =>
  `[${n}] Product Name: ${name}; Variation Name: ${variation}; Price: RM 50.00; Quantity: ${qty}; SKU Reference No.: ${sku}; Parent SKU Reference No.: ;`;

test('parses classic Raw A/B/C layout', () => {
  const rows = [
    ['Tracking Number', 'Order ID', 'Item Data'],
    ['TRK001', 'ORDER00001', item(1, 'Mini GT Model Car', 'Blue', 2, 'MGT001')]
  ];
  const parsed = parseOrders(rows);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].orderCode, '00001');
  assert.equal(parsed[0].qty, 2);
});

test('detects Packing List headers', () => {
  const rows = [
    ['tracking_number', 'order_sn', 'product_info'],
    ['TRK002', 'ORDER00002', item(1, 'Mini GT Model Car', 'Red', 1, 'MGT002')]
  ];
  const parsed = parseOrders(rows);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].tracking, 'TRK002');
});

test('same order lines remain adjacent after key sorting', () => {
  const rows = [
    { orderCode: '11111', finalProduct: 'Zulu' },
    { orderCode: '22222', finalProduct: 'Mike' },
    { orderCode: '11111', finalProduct: 'Alpha' }
  ];
  const sorted = sortKeepingOrdersTogether(rows, row => row.finalProduct);
  assert.deepEqual(sorted.map(row => `${row.orderCode}:${row.finalProduct}`), [
    '11111:Alpha', '11111:Zulu', '22222:Mike'
  ]);
});

test('ordered product rules and packaging exclusion are retained', () => {
  const rows = [
    ['Tracking Number', 'Order ID', 'Item Data'],
    ['TRK003', 'ORDER00003', item(1, 'Mini GT Model Car', 'Blue', 2, 'MGT003') + ' ' + item(2, 'Extra Protection Packaging', 'Standard', 1, 'PACK-01')]
  ];
  const result = buildConsolidated(rows, {}, [], null);
  assert.equal(result.length, 1);
  assert.equal(result[0].finalProduct, 'Mini GT MGT003 *2');
});

test('builds SKU and inventory indexes from upload rows', () => {
  const skuMap = buildSkuMap([
    ['SKU Reference No.', 'Product Name'],
    ['ABC-123', 'Product ABC-123 full name']
  ]);
  assert.equal(skuMap['ABC-123'], 'Product ABC-123 full name');
  const db = buildInventoryDbIndex([
    ['SKU / Item Code', 'Product Name', 'Category (ID or Name)', 'Tags'],
    ['ABC-123', 'Product ABC-123 full name', 'Retail', 'sample']
  ]);
  assert.equal(db.records.length, 1);
});

test('category grouping follows the configured category sequence', () => {
  const grouped = groupByCategory([
    { category: 'Retail' },
    { category: 'PS' }
  ]);
  assert.deepEqual(grouped.map(pair => pair[0]), ['PS', 'Retail']);
});
