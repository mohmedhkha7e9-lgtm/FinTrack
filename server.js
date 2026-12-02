const express = require("express");
const { DatabaseSync } = require("node:sqlite");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const dataDir = path.join(__dirname, "data");
require("fs").mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, "business.db"));

db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
    amount REAL NOT NULL CHECK(amount > 0),
    category TEXT NOT NULL,
    description TEXT DEFAULT '',
    transaction_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(transaction_date);
  CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
`);

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function validTransaction(data) {
  const typeOk = ["income", "expense"].includes(data.type);
  const amount = Number(data.amount);
  const category = String(data.category || "").trim();
  const date = String(data.transaction_date || "");
  return typeOk && Number.isFinite(amount) && amount > 0 &&
    category.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);
}

app.get("/api/summary", (req, res) => {
  const { from, to } = req.query;
  let where = "1=1";
  const params = [];
  if (from) { where += " AND transaction_date >= ?"; params.push(from); }
  if (to) { where += " AND transaction_date <= ?"; params.push(to); }

  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END),0) AS income,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END),0) AS expenses,
      COUNT(*) AS count
    FROM transactions WHERE ${where}
  `).get(...params);

  const monthly = db.prepare(`
    SELECT substr(transaction_date,1,7) AS month,
      SUM(CASE WHEN type='income' THEN amount ELSE 0 END) AS income,
      SUM(CASE WHEN type='expense' THEN amount ELSE 0 END) AS expenses
    FROM transactions WHERE ${where}
    GROUP BY month ORDER BY month DESC LIMIT 6
  `).all(...params).reverse();

  const categories = db.prepare(`
    SELECT category, SUM(amount) AS total
    FROM transactions WHERE type='expense' AND ${where}
    GROUP BY category ORDER BY total DESC LIMIT 6
  `).all(...params);

  res.json({ ...totals, profit: totals.income - totals.expenses, monthly, categories });
});

app.get("/api/transactions", (req, res) => {
  const { type, search, from, to } = req.query;
  let where = "1=1";
  const params = [];
  if (type && ["income", "expense"].includes(type)) {
    where += " AND type=?"; params.push(type);
  }
  if (from) { where += " AND transaction_date>=?"; params.push(from); }
  if (to) { where += " AND transaction_date<=?"; params.push(to); }
  if (search) {
    where += " AND (category LIKE ? OR description LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }
  const rows = db.prepare(`SELECT * FROM transactions WHERE ${where}
    ORDER BY transaction_date DESC, id DESC LIMIT 500`).all(...params);
  res.json(rows);
});

app.post("/api/transactions", (req, res) => {
  if (!validTransaction(req.body)) {
    return res.status(400).json({ error: "Invalid transaction data." });
  }
  const { type, amount, category, description = "", transaction_date } = req.body;
  const result = db.prepare(`
    INSERT INTO transactions(type,amount,category,description,transaction_date)
    VALUES(?,?,?,?,?)
  `).run(type, Number(amount), String(category).trim(), String(description).trim(), transaction_date);
  res.status(201).json(db.prepare("SELECT * FROM transactions WHERE id=?").get(result.lastInsertRowid));
});

app.put("/api/transactions/:id", (req, res) => {
  if (!validTransaction(req.body)) {
    return res.status(400).json({ error: "Invalid transaction data." });
  }
  const { type, amount, category, description = "", transaction_date } = req.body;
  const result = db.prepare(`
    UPDATE transactions SET type=?, amount=?, category=?, description=?, transaction_date=?
    WHERE id=?
  `).run(type, Number(amount), String(category).trim(), String(description).trim(), transaction_date, req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Transaction not found." });
  res.json(db.prepare("SELECT * FROM transactions WHERE id=?").get(req.params.id));
});

app.delete("/api/transactions/:id", (req, res) => {
  const result = db.prepare("DELETE FROM transactions WHERE id=?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Transaction not found." });
  res.status(204).end();
});

app.get("/api/export", (req, res) => {
  const rows = db.prepare(`SELECT id,type,amount,category,description,transaction_date,created_at
    FROM transactions ORDER BY transaction_date DESC, id DESC`).all();
  const headers = ["id","type","amount","category","description","transaction_date","created_at"];
  const csv = [headers.join(","), ...rows.map(row =>
    headers.map(key => `"${String(row[key] ?? "").replace(/"/g, '""')}"`).join(",")
  )].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="transactions.csv"');
  res.send("\uFEFF" + csv);
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, () => {
  console.log(`Business Tracker running at http://localhost:${PORT}`);
});
