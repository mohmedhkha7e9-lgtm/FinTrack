# BizTrack — Small Business Income & Expense Tracker

A bilingual (English/Arabic) full-stack web application for tracking a small business's income, expenses, net profit and financial trends.

## Features
- Responsive dashboard for desktop and mobile.
- English / Arabic interface with RTL layout.
- Add, edit and delete income and expense transactions.
- Filter by type, date range, and category/description search.
- Summary cards: total income, total expenses, net profit and transaction count.
- Monthly cash-flow chart and expense category breakdown.
- CSV export.
- Persistent SQLite database stored at `data/business.db`.
- Server-side validation and parameterized SQL queries.

## Requirements
- Node.js 22.13 or newer
- npm

## Run on Windows
1. Extract the ZIP file.
2. Open the extracted `small-business-tracker` folder in VS Code.
3. Open Terminal inside VS Code.
4. Run:
   ```powershell
   npm install
   npm start
   ```
5. Open `http://localhost:3000` in your browser.

The database is created automatically on the first run in `data/business.db`. SQLite is provided by Node.js (`node:sqlite`), so no separate database server is needed.

## Run in development mode
```powershell
npm run dev
```

## Project structure
```text
small-business-tracker/
├── public/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── data/                 # SQLite database is created here
├── package.json
├── server.js
└── README.md
```

## API endpoints
| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/summary` | Dashboard totals and chart data |
| GET | `/api/transactions` | List/filter transactions |
| POST | `/api/transactions` | Create transaction |
| PUT | `/api/transactions/:id` | Update transaction |
| DELETE | `/api/transactions/:id` | Delete transaction |
| GET | `/api/export` | Export transactions as CSV |

## Important notes
- This is a local single-business project. The SQLite file persists data on the computer where the server runs.
- It does not currently include user accounts, cloud hosting, or multi-user access. Those require deployment and an authentication layer.
- Chart.js is loaded from a CDN, so an internet connection is needed for charts unless the library is downloaded and served locally.
- Back up `data/business.db` regularly.
