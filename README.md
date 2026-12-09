# Shopee Order Consolidator — Vercel Web Version

This is a browser-based port of the attached Google Apps Script **Shopee Order Consolidation v13**. The source product-name rules, SKU matching safeguards, category mapping/inference, output columns, and order-preserving two-pass sort were carried into `src/engine.js`.

## What it does

1. Reads one or more Excel/CSV workbooks in the browser.
2. Detects sheets named `Raw`, `SKU_MASTER`, `PRODUCT_DB`, and `Learned_Rules`, or infers those roles from column headings/content.
3. Parses classic Raw rows (Tracking Number, Order ID, Item Data) and the Packing List column names (`tracking_number`, `order_sn`, `product_info`).
4. Runs the ordered v13 `PRODUCT_RULES`, SKU master lookup, PRODUCT_DB matching, game platform/region/language/edition compatibility checks, and category mapping/inference.
5. Sorts `Retail` by SKU and all other categories by final product name, then keeps rows with the same 5-character order code together in the output block.
6. Downloads an Excel workbook with `Consolidated`, `Summary`, and `Diagnostics` tabs.

## Input workbook structure

The simplest input is one `.xlsx` workbook with these tabs:

- `Raw`: Column A = Tracking Number, B = Order ID, C = Item Data.
- `SKU_MASTER` (optional): Column A = SKU Reference No.; B = full product name.
- `PRODUCT_DB` (optional): A = SKU / Item Code, B = Product Name, C = Category (ID or Name), D = Tags.
- `Learned_Rules` (optional): A = Keyword / Brand Phrase, B = Category, C = Added.

You may also upload the source tables as separate `.xlsx` or `.csv` files. Name separate files `SKU_MASTER`, `PRODUCT_DB`, or `Learned_Rules` to help auto-detection.

The Raw item-data cell needs the serialized item text format used by the v13 code, for example:

```text
[1] Product Name: Sample Product; Variation Name: Blue; Price: RM 99.00; Quantity: 2; SKU Reference No.: ABC-123; Parent SKU Reference No.: ;
```

## Local test

Requires Node.js 20 or later.

```bash
npm install
npm run dev
```

Open the local URL shown by Vite. Upload files and run Consolidate Orders. File contents are read and processed in the browser; there is no upload API or database server.

## Deploy to Vercel

1. Put this folder in a GitHub repository.
2. In Vercel, choose **Add New → Project**, import that repository, and deploy.
3. Vercel should detect Vite automatically. The included `vercel.json` sets `npm run build` and `dist` as the output folder.
4. The deployed URL will be a `*.vercel.app` URL created under your Vercel account.

You can also test the production build locally:

```bash
npm test
npm run build
npm run preview
```

## Important behaviour notes

- The web version follows the attached v13 rules; it does not silently replace ambiguous PRODUCT_DB matches.
- If `PRODUCT_DB` is missing, the source code's existing product-name and category rules still run, and the missing database is reported in Diagnostics.
- The original Apps Script's `detectPackingListColumns()` existed but `parseOrders()` did not actually call it. This port connects that header detection to the parser and also supports common header aliases. The `product_info` field still needs to contain the v13 serialized product-item text unless the order export is adapted to a structured product object.
- Blue same-order highlighting is retained in the XLSX export.
- No data is posted to a backend; processing happens in the user's browser session.

## Validation status

The v13 engine module was loaded by Node.js and smoke-tested with a representative Raw row. Full acceptance testing still requires your actual Shopee export and your `SKU_MASTER` / `PRODUCT_DB` files. Check the Diagnostics tab and review ambiguous or inferred rows before operational use.
