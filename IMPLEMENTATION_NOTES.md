# v13 rule port notes

The implementation deliberately separates the original business logic from the spreadsheet integration:

- `src/engine.js` retains the complete v13 product rule table (`PRODUCT_RULES`), TCG SKU-reference validation, `cleanProduct`, SKU master lookup, inventory token/code indexes, model/game compatibility checks, compact inventory naming, `mapInventoryCategory`, explicit `CATEGORY_RULES`, learned-rule inference, and `buildConsolidated`.
- Google Apps Script service calls were removed from the engine. `buildSkuMap`, `buildInventoryDbIndex`, and `buildLearnedRules` now receive row arrays parsed from uploaded workbooks.
- `parseOrders` supports the legacy A/B/C Raw sheet and connects the existing Packing List column detector to the actual parser.
- `src/workbook.js` handles browser-side XLSX/CSV import and creates the `Consolidated`, `Summary`, and `Diagnostics` worksheets.
- `src/App.jsx` is the drag-and-drop UI. All parsing and classification occur in the browser; there is no upload API.

## Sorting contract retained

Within each category, the first pass sorts all line items by the sort key. `Retail` uses SKU Reference No.; every other category uses final product name. The second pass walks that sorted list and, at the first appearance of an order code, emits all rows for that order in their sorted order. The implementation uses a Map to avoid repeatedly filtering the full list, while retaining this same ordering behaviour.

## Output columns retained

`Consolidated` column order follows v13: Order Code, Final Product, Qty, Tracking, Variation, SKU, blank spacer, Notes, DB Matched SKU. Blank rows separate categories. Orders with more than one line item are highlighted light blue. `Summary` retains category line counts and total quantities. `Diagnostics` is an additional web-port worksheet.
