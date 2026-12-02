const $ = (id) => document.getElementById(id);
const SETTINGS_KEY = "biztrack-settings";
const LABELS_KEY = "biztrack-labels";

let lang = localStorage.getItem("biztrack-language") || "en";
let selectedType = "income";
let cashChart, categoryChart, reportChart;
let lastData = null, lastRows = [], lastPrev = null;
let editMode = false;
let sortState = { key: "transaction_date", dir: "desc" };
let toastTimer, refreshTimer;
const txCache = new Map();

const localISO = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = localISO();

/* ============ SETTINGS (stored in the browser) ============ */
const DEFAULTS = {
  businessName: "7MOODY",
  tagline: "SMALL BUSINESS",
  brandMark: "₿",
  currency: "",
  theme: "dark",
  accent: "#5b7cfa",
  expenseColor: "#ffa726",
  widgets: { stats: true, goal: true, charts: true, insights: true, recent: true },
  chartType: { cash: "bar", report: "bar" },
  goal: 0,
  grouping: false,
  categories: {
    en: {
      income: ["Sales", "Online sales", "Wholesale", "Commissions", "Subscriptions", "Refunds", "Other income"],
      expense: ["Inventory", "Rent", "Salaries", "Services", "Marketing", "Utilities", "Transport", "Supplies", "Other expense"]
    },
    ar: {
      income: ["مبيعات", "مبيعات أونلاين", "بيع بالجملة", "عمولات", "اشتراكات", "مبالغ مستردة", "إيرادات أخرى"],
      expense: ["بضاعة", "إيجار", "رواتب", "خدمات", "تسويق", "مرافق", "مواصلات", "مستلزمات", "مصروفات أخرى"]
    }
  },
  budgets: [],
  recurring: [],
  recurringApplied: {}
};
/* Built-in categories exist in both languages, so they switch language together with the UI */
const DEFAULT_PAIRS = {
  income: [["Sales", "مبيعات", "🛒"], ["Online sales", "مبيعات أونلاين", "🌐"], ["Wholesale", "بيع بالجملة", "🏬"], ["Commissions", "عمولات", "🤝"],
           ["Subscriptions", "اشتراكات", "🔁"], ["Refunds", "مبالغ مستردة", "↩️"], ["Other income", "إيرادات أخرى", "💰"]],
  expense: [["Inventory", "بضاعة", "📦"], ["Rent", "إيجار", "🏠"], ["Salaries", "رواتب", "👥"], ["Services", "خدمات", "🛠️"], ["Marketing", "تسويق", "📣"],
            ["Utilities", "مرافق", "💡"], ["Transport", "مواصلات", "🚚"], ["Supplies", "مستلزمات", "🧾"], ["Other expense", "مصروفات أخرى", "📌"]]
};
const DEFAULT_LOOKUP = new Map();
Object.entries(DEFAULT_PAIRS).forEach(([type, list]) => list.forEach(([en, ar, icon]) => {
  const info = { type, en, ar, icon };
  DEFAULT_LOOKUP.set(en.toLowerCase(), info); DEFAULT_LOOKUP.set(ar.toLowerCase(), info);
}));
const catInfo = (name) => DEFAULT_LOOKUP.get(String(name ?? "").trim().toLowerCase());
const catLabel = (name) => { const i = catInfo(name); return i ? (lang === "ar" ? i.ar : i.en) : name; };
const catKey = (name) => { const i = catInfo(name); return (i ? i.en : String(name ?? "").trim()).toLowerCase(); };
const catIcon = (name) => catInfo(name)?.icon || "🏷️";
function categoryType(name) {
  const n = String(name ?? "").trim().toLowerCase();
  if (!n) return null;
  const i = catInfo(n);
  if (i) return i.type;
  for (const l of ["en", "ar"]) for (const type of ["income", "expense"])
    if ((settings.categories[l][type] || []).some(x => x.trim().toLowerCase() === n)) return type;
  return null;
}

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
// Lists that older versions saved as defaults get replaced by the new defaults; custom lists are kept.
const OLD_DEFAULT_CATS = {
  en: { income: ["Sales", "Services", "Other income"], expense: ["Inventory", "Rent", "Salaries", "Marketing", "Utilities", "Transport", "Supplies", "Other expense"] },
  ar: { income: ["مبيعات", "خدمات", "إيرادات أخرى"], expense: ["بضاعة", "إيجار", "رواتب", "تسويق", "مرافق", "مواصلات", "مستلزمات", "مصروفات أخرى"] }
};
function mergeCategories(base, stored) {
  const out = {};
  for (const l of ["en", "ar"]) {
    out[l] = {};
    for (const type of ["income", "expense"]) {
      const st = stored?.[l]?.[type];
      out[l][type] = Array.isArray(st) && JSON.stringify(st) !== JSON.stringify(OLD_DEFAULT_CATS[l][type]) ? st : base[l][type];
    }
  }
  return out;
}
function normalizeSettings(s = {}) {
  const base = structuredClone(DEFAULTS);
  const c = s.categories || {};
  const legacy = Array.isArray(c.income) ? { en: { income: c.income, expense: c.expense || base.categories.en.expense } } : c;
  return {
    ...base, ...s,
    categories: mergeCategories(base.categories, legacy),
    widgets: { ...base.widgets, ...(s.widgets || {}) },
    chartType: { ...base.chartType, ...(s.chartType || {}) },
    budgets: Array.isArray(s.budgets) ? s.budgets : [],
    recurring: Array.isArray(s.recurring) ? s.recurring : [],
    recurringApplied: s.recurringApplied && typeof s.recurringApplied === "object" ? s.recurringApplied : {}
  };
}
let settings = normalizeSettings(readJSON(SETTINGS_KEY, {}));
let labelOverrides = readJSON(LABELS_KEY, {});
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const saveLabels = () => localStorage.setItem(LABELS_KEY, JSON.stringify(labelOverrides));

function shade(hex, p) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * (1 + p))));
  return "#" + [n >> 16, (n >> 8) & 255, n & 255].map(v => f(v).toString(16).padStart(2, "0")).join("");
}
const palette = () => ({
  blue: settings.accent, green: "#00e676", red: "#ff5252", orange: settings.expenseColor,
  purple: "#9b8afb", cyan: "#54b6c8", pink: "#e15b64"
});
const chartTheme = () => settings.theme === "light"
  ? { grid: "#e3e6ef", tick: "#6b7185", tooltipBg: "#ffffff", tooltipBorder: "#d7dbe8", title: "#1a1d2e", body: "#4a5068" }
  : { grid: "#26263a", tick: "#7a7a92", tooltipBg: "#15151f", tooltipBorder: "#2f2f45", title: "#e8e8f0", body: "#a8b0c2" };

const translations = {
  en: {
    workspace:"WORKSPACE",dashboard:"Dashboard",transactions:"Transactions",reports:"Reports",databaseConnected:"Database connected",overview:"BUSINESS OVERVIEW",exportCsv:"↓ Export CSV",addTransaction:"Add transaction",financialSnapshot:"Financial snapshot",snapshotDesc:"Track your business performance at a glance.",period:"PERIOD",totalIncome:"Total income",totalExpenses:"Total expenses",netProfit:"Net profit",transactionsCount:"Transactions",moneyReceived:"Money received",moneySpent:"Money spent",incomeMinusExpenses:"Income minus expenses",recordedEntries:"Recorded entries",cashFlow:"Cash flow",cashFlowDesc:"Income vs. expenses over time",income:"Income",expenses:"Expenses",expenseBreakdown:"Expense breakdown",expenseBreakdownDesc:"Where your money goes",noExpenseData:"No expense data yet",recentTransactions:"Recent transactions",recentDesc:"Your latest business activity",viewAll:"View all →",date:"DATE",category:"CATEGORY",description:"DESCRIPTION",type:"TYPE",amount:"AMOUNT",actions:"ACTIONS",emptyTransactions:"No transactions yet. Add your first one.",allTransactions:"All transactions",manageTransactions:"Manage, search and filter your income and expenses.",searchPlaceholder:"Search category or description",allTypes:"All types",noMatching:"No matching transactions.",businessReports:"Business reports",reportsDesc:"Understand trends and spending patterns.",monthlyComparison:"Monthly comparison",monthlyComparisonDesc:"Income and expenses for the last six active months",topExpenseCategories:"Top expense categories",topExpenseDesc:"Categories with the highest spending",financialRecord:"FINANCIAL RECORD",cancel:"Cancel",saveTransaction:"Save transaction",editTransaction:"Edit transaction",saved:"Transaction saved successfully.",updated:"Transaction updated successfully.",deleted:"Transaction deleted.",deleteConfirm:"Delete this transaction?",error:"Something went wrong. Please try again.",invalid:"Enter a valid amount, category and date.",optionalNote:"Add a short note (optional)",noDescription:"—",currency:"EGP",incomeLabel:"Income",expenseLabel:"Expense"
  },
  ar: {
    workspace:"مساحة العمل",dashboard:"لوحة التحكم",transactions:"المعاملات",reports:"التقارير",databaseConnected:"قاعدة البيانات متصلة",overview:"نظرة عامة على النشاط",exportCsv:"↓ تصدير CSV",addTransaction:"إضافة معاملة",financialSnapshot:"الملخص المالي",snapshotDesc:"تابع أداء مشروعك في لمحة سريعة.",period:"الفترة",totalIncome:"إجمالي الإيرادات",totalExpenses:"إجمالي المصروفات",netProfit:"صافي الربح",transactionsCount:"عدد المعاملات",moneyReceived:"الأموال المستلمة",moneySpent:"الأموال المنفقة",incomeMinusExpenses:"الإيرادات ناقص المصروفات",recordedEntries:"العمليات المسجلة",cashFlow:"التدفق النقدي",cashFlowDesc:"مقارنة الإيرادات بالمصروفات عبر الزمن",income:"الإيرادات",expenses:"المصروفات",expenseBreakdown:"توزيع المصروفات",expenseBreakdownDesc:"أين تُنفق أموالك",noExpenseData:"لا توجد مصروفات حتى الآن",recentTransactions:"أحدث المعاملات",recentDesc:"آخر نشاط مالي لمشروعك",viewAll:"عرض الكل ←",date:"التاريخ",category:"الفئة",description:"الوصف",type:"النوع",amount:"المبلغ",actions:"الإجراءات",emptyTransactions:"لا توجد معاملات بعد. أضف أول معاملة.",allTransactions:"كل المعاملات",manageTransactions:"إدارة وبحث وتصفية الإيرادات والمصروفات.",searchPlaceholder:"ابحث بالفئة أو الوصف",allTypes:"كل الأنواع",noMatching:"لا توجد معاملات مطابقة.",businessReports:"تقارير المشروع",reportsDesc:"افهم الاتجاهات وأنماط الإنفاق.",monthlyComparison:"المقارنة الشهرية",monthlyComparisonDesc:"الإيرادات والمصروفات خلال آخر ستة أشهر نشطة",topExpenseCategories:"أعلى فئات المصروفات",topExpenseDesc:"الفئات ذات الإنفاق الأعلى",financialRecord:"سجل مالي",cancel:"إلغاء",saveTransaction:"حفظ المعاملة",editTransaction:"تعديل المعاملة",saved:"تم حفظ المعاملة بنجاح.",updated:"تم تحديث المعاملة بنجاح.",deleted:"تم حذف المعاملة.",deleteConfirm:"هل تريد حذف هذه المعاملة؟",error:"حدث خطأ. حاول مرة أخرى.",invalid:"أدخل مبلغًا وفئة وتاريخًا صحيحًا.",optionalNote:"أضف ملاحظة قصيرة (اختياري)",noDescription:"—",currency:"جنيه",incomeLabel:"إيراد",expenseLabel:"مصروف"
  }
};

/* ============ NEW TRANSLATIONS ============ */
Object.assign(translations.en, {
  settings:"Settings", settingsDesc:"Customize your workspace. Everything saves automatically.",
  editTexts:"✎ Edit texts", editModeHint:"Edit mode is on: click any title or label to rename it. Press Enter to save, Esc to exit.",
  identity:"Business identity", identityDesc:"Name and branding shown in the sidebar.",
  businessName:"Business name", tagline:"Tagline", logoMark:"Logo symbol", currencyLabel:"Currency label", currencyHint:"Leave empty to use the default for the current language.",
  appearance:"Appearance", appearanceDesc:"Theme and chart colors.", theme:"Theme", dark:"Dark", light:"Light", accentColor:"Accent color", expenseColor:"Expenses color",
  widgets:"Dashboard widgets", widgetsDesc:"Show or hide sections.", widgetStats:"Summary cards", widgetGoal:"Profit goal", widgetCharts:"Charts", widgetInsights:"Smart insights", widgetRecent:"Recent transactions",
  categoriesTitle:"Categories", categoriesDesc:"Suggestions shown when adding a transaction.", incomeCategories:"Income categories", expenseCategories:"Expense categories", categoriesHint:"Separate with commas.",
  budgetsTitle:"Monthly budgets", budgetsSettingsDesc:"Set a spending limit per expense category.", budgetVsActual:"Budget vs. actual", budgetsDesc:"Monthly spending limits you set in Settings", noBudgets:"No budgets yet. Add some in Settings.", addBudget:"＋ Add budget", budgetCategory:"Category", budgetAmount:"Limit",
  recurringTitle:"Recurring transactions", recurringDesc:"Rent, salaries, subscriptions: add them all to the selected month in one click.", addRecurring:"＋ Add recurring item", applyRecurring:"Add to selected month", recurringApplied:"{n} recurring entries added to {month}.", recurringNone:"Nothing new to add for this month.", dayOfMonth:"Day",
  backup:"Data & backup", backupDesc:"Your settings live in this browser. Back them up here.", exportSettings:"Export settings", importSettings:"Import settings", resetLabels:"Reset renamed texts", resetAll:"Reset everything", resetConfirm:"Reset all settings and renamed texts?", importDone:"Settings imported.", importFail:"Invalid settings file.", labelsReset:"Texts restored to default.",
  goalTitle:"Monthly profit goal", monthlyGoal:"Goal", goalNone:"Set a goal to track your progress.", goalProgress:"{profit} of {goal} {cur} ({pct}%)",
  insights:"Smart insights", insightsDesc:"Quick observations from your numbers", noInsights:"Add a few transactions to see insights here.",
  insTopCat:"{cat} is your biggest expense: {pct}% of all spending.", insMargin:"Profit margin is {pct}% of income.", insLoss:"Expenses exceed income by {amt} {cur} in this period.",
  insIncomeUp:"Income is up {pct}% compared to last month.", insIncomeDown:"Income is down {pct}% compared to last month.", insExpenseUp:"Expenses are up {pct}% compared to last month.", insExpenseDown:"Expenses are down {pct}% compared to last month.", insBudgetOver:"{cat} is over budget by {amt} {cur}.",
  vsLastMonth:"vs last month", undo:"Undo", duplicate:"Duplicate", duplicated:"Transaction duplicated.", restored:"Transaction restored.", edit:"Edit", remove:"Remove",
  chartBar:"Bars", chartLine:"Line", inlineHint:"Tip: click any cell to edit it in place. Click a type badge to switch income/expense.", clickToEdit:"Click to edit", printReport:"Print report", recurringIncome:"Income", recurringExpense:"Expense"
});
Object.assign(translations.ar, {
  settings:"الإعدادات", settingsDesc:"خصّص مساحة عملك. كل شيء يُحفظ تلقائيًا.",
  editTexts:"✎ تعديل النصوص", editModeHint:"وضع التعديل مفعّل: اضغط على أي عنوان أو نص لتغييره. Enter للحفظ و Esc للخروج.",
  identity:"هوية النشاط", identityDesc:"الاسم والشعار الظاهران في الشريط الجانبي.",
  businessName:"اسم النشاط", tagline:"الوصف المختصر", logoMark:"رمز الشعار", currencyLabel:"اسم العملة", currencyHint:"اتركه فارغًا لاستخدام الافتراضي حسب اللغة.",
  appearance:"المظهر", appearanceDesc:"السمة وألوان الرسوم البيانية.", theme:"السمة", dark:"داكنة", light:"فاتحة", accentColor:"اللون الرئيسي", expenseColor:"لون المصروفات",
  widgets:"عناصر لوحة التحكم", widgetsDesc:"أظهر أو أخفِ الأقسام.", widgetStats:"بطاقات الملخص", widgetGoal:"هدف الربح", widgetCharts:"الرسوم البيانية", widgetInsights:"الملاحظات الذكية", widgetRecent:"أحدث المعاملات",
  categoriesTitle:"الفئات", categoriesDesc:"اقتراحات تظهر عند إضافة معاملة.", incomeCategories:"فئات الإيرادات", expenseCategories:"فئات المصروفات", categoriesHint:"افصل بينها بفاصلة.",
  budgetsTitle:"الميزانيات الشهرية", budgetsSettingsDesc:"حدّد حدًا للإنفاق لكل فئة مصروفات.", budgetVsActual:"الميزانية مقابل الفعلي", budgetsDesc:"حدود الإنفاق الشهرية التي حددتها في الإعدادات", noBudgets:"لا توجد ميزانيات بعد. أضف من الإعدادات.", addBudget:"＋ إضافة ميزانية", budgetCategory:"الفئة", budgetAmount:"الحد",
  recurringTitle:"المعاملات المتكررة", recurringDesc:"إيجار، رواتب، اشتراكات: أضفها كلها للشهر المحدد بضغطة واحدة.", addRecurring:"＋ إضافة بند متكرر", applyRecurring:"أضف للشهر المحدد", recurringApplied:"تمت إضافة {n} معاملة متكررة إلى {month}.", recurringNone:"لا يوجد جديد لإضافته في هذا الشهر.", dayOfMonth:"اليوم",
  backup:"البيانات والنسخ الاحتياطي", backupDesc:"إعداداتك محفوظة في هذا المتصفح. خذ نسخة احتياطية من هنا.", exportSettings:"تصدير الإعدادات", importSettings:"استيراد الإعدادات", resetLabels:"استعادة النصوص الأصلية", resetAll:"إعادة ضبط كل شيء", resetConfirm:"إعادة ضبط كل الإعدادات والنصوص المعدّلة؟", importDone:"تم استيراد الإعدادات.", importFail:"ملف إعدادات غير صالح.", labelsReset:"تمت استعادة النصوص الأصلية.",
  goalTitle:"هدف الربح الشهري", monthlyGoal:"الهدف", goalNone:"حدد هدفًا لتتابع تقدمك.", goalProgress:"{profit} من {goal} {cur} ({pct}%)",
  insights:"ملاحظات ذكية", insightsDesc:"ملاحظات سريعة من أرقامك", noInsights:"أضف بعض المعاملات لتظهر الملاحظات هنا.",
  insTopCat:"{cat} هي أكبر مصروفاتك: {pct}% من إجمالي الإنفاق.", insMargin:"هامش الربح {pct}% من الإيرادات.", insLoss:"المصروفات أعلى من الإيرادات بمقدار {amt} {cur} في هذه الفترة.",
  insIncomeUp:"الإيرادات ارتفعت {pct}% مقارنة بالشهر الماضي.", insIncomeDown:"الإيرادات انخفضت {pct}% مقارنة بالشهر الماضي.", insExpenseUp:"المصروفات ارتفعت {pct}% مقارنة بالشهر الماضي.", insExpenseDown:"المصروفات انخفضت {pct}% مقارنة بالشهر الماضي.", insBudgetOver:"{cat} تجاوزت الميزانية بمقدار {amt} {cur}.",
  vsLastMonth:"عن الشهر الماضي", undo:"تراجع", duplicate:"تكرار", duplicated:"تم تكرار المعاملة.", restored:"تمت استعادة المعاملة.", edit:"تعديل", remove:"حذف",
  chartBar:"أعمدة", chartLine:"خطي", inlineHint:"نصيحة: اضغط على أي خلية لتعديلها مباشرة. اضغط على شارة النوع للتبديل بين إيراد/مصروف.", clickToEdit:"اضغط للتعديل", printReport:"طباعة التقرير", recurringIncome:"إيراد", recurringExpense:"مصروف"
});

Object.assign(translations.en, {
  thousandsSep:"Use thousands separator (1,000)", typeMismatch:"Heads up: the server saved this as \"{type}\". Please check the backend.",
  categoriesHint:"Separate with commas. You are editing the list for the current language.",
  insTopIncome:"{cat} brings {pct}% of your income.", insBigExpense:"Largest single expense: {amt} {cur} on {cat}.",
  insDailySpend:"You spend about {amt} {cur} per day.", insProjected:"At this pace, month-end expenses will reach about {amt} {cur}.",
  insSpendRatio:"You have spent {pct}% of your income.", insGoalLeft:"{amt} {cur} left to reach your profit goal.", insGoalDone:"Goal reached! You are {amt} {cur} above target.",
  insBudgetNear:"{cat} has used {pct}% of its budget.",
  rangeToday:"Today", rangeWeek:"This week", rangeMonth:"This month", range30:"Last 30 days", rangeAll:"All time",
  listSummary:"{n} transactions · Income {inc} · Expenses {exp} · Net {net} {cur}", frequent:"Quick pick"
});
Object.assign(translations.ar, {
  thousandsSep:"استخدام فاصل الآلاف (1,000)", typeMismatch:"تنبيه: السيرفر حفظ هذه المعاملة كـ \"{type}\". راجع الباك إند.",
  categoriesHint:"افصل بينها بفاصلة. أنت تعدّل قائمة اللغة الحالية.",
  insTopIncome:"{cat} تمثل {pct}% من إيراداتك.", insBigExpense:"أكبر مصروف منفرد: {amt} {cur} على {cat}.",
  insDailySpend:"متوسط إنفاقك حوالي {amt} {cur} في اليوم.", insProjected:"بهذا المعدل ستصل مصروفات نهاية الشهر إلى حوالي {amt} {cur}.",
  insSpendRatio:"أنفقت {pct}% من إيراداتك.", insGoalLeft:"باقي {amt} {cur} للوصول إلى هدف الربح.", insGoalDone:"تم تحقيق الهدف! أنت أعلى من المستهدف بـ {amt} {cur}.",
  insBudgetNear:"{cat} استهلكت {pct}% من ميزانيتها.",
  rangeToday:"اليوم", rangeWeek:"هذا الأسبوع", rangeMonth:"هذا الشهر", range30:"آخر 30 يوم", rangeAll:"كل الفترات",
  listSummary:"{n} معاملة · الإيرادات {inc} · المصروفات {exp} · الصافي {net} {cur}", frequent:"اختيار سريع"
});

Object.assign(translations.en, {
  dateToday:"Today", dateYesterday:"Yesterday", insToday:"Today so far: income {inc} {cur}, expenses {exp} {cur}.", budgetAlert:"Heads up: {cat} is now {amt} {cur} over budget.",
  debts:"Debts", debtsDesc:"Track money people owe you and money you owe.", debtsFormDesc:"Customers who pay later, suppliers you still owe.",
  owedToMe:"Owed to me", iOwe:"I owe", overdueCount:"Overdue", addDebt:"Add a debt", personName:"Person / company", dueDate:"Due date", debtNote:"Note",
  allDebts:"All", paid:"Paid", pending:"Pending", overdue:"Overdue", noDebts:"No debts here yet.", debtPaidMsg:"Marked as paid.", recordTx:"Record as transaction", debtsCategory:"Debts"
});
Object.assign(translations.ar, {
  dateToday:"اليوم", dateYesterday:"أمس", insToday:"اليوم حتى الآن: إيرادات {inc} {cur}، مصروفات {exp} {cur}.", budgetAlert:"تنبيه: {cat} تجاوزت الميزانية بمقدار {amt} {cur}.",
  debts:"الديون", debtsDesc:"تابع الفلوس اللي لك عند الناس والفلوس اللي عليك.", debtsFormDesc:"عملاء بيدفعوا بعدين، وموردين لسه عليك لهم.",
  owedToMe:"لي عند الناس", iOwe:"عليّ للناس", overdueCount:"متأخرة", addDebt:"إضافة دين", personName:"الاسم / الشركة", dueDate:"تاريخ الاستحقاق", debtNote:"ملاحظة",
  allDebts:"الكل", paid:"مدفوع", pending:"قيد الانتظار", overdue:"متأخر", noDebts:"لا توجد ديون هنا بعد.", debtPaidMsg:"تم التسجيل كمدفوع.", recordTx:"سجّلها كمعاملة", debtsCategory:"ديون"
});

const t = (key) => labelOverrides[lang]?.[key] ?? translations[lang][key] ?? translations.en[key] ?? key;
const fmt = (key, vars = {}) => t(key).replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
const cur = () => settings.currency.trim() || t("currency");
const locale = () => (lang === "ar" ? "ar-EG-u-nu-latn" : "en-US");
const money = (n) => new Intl.NumberFormat(locale(), { minimumFractionDigits: 0, maximumFractionDigits: 2, useGrouping: !!settings.grouping }).format(n || 0);
const dateFormat = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "2-digit", month: "short", year: "numeric" });
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

/* ============ COUNT-UP ANIMATION ============ */
function animateNumber(el, endValue, render, duration = 900) {
  if (!el) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = render(endValue); return; }
  const start = performance.now();
  function frame(now) {
    const p = Math.min((now - start) / duration, 1);
    el.textContent = render(endValue * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(frame); else el.textContent = render(endValue);
  }
  requestAnimationFrame(frame);
}
const animateValue = (el, v) => { const end = Number(v) || 0; animateNumber(el, end, (n) => money(n === end ? end : Math.round(n))); };
const animateInt = (el, v) => animateNumber(el, Number(v) || 0, (n) => new Intl.NumberFormat(locale(), { useGrouping: !!settings.grouping }).format(Math.round(n)));

/* ============ APPLY SETTINGS ============ */
function applySettings() {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty("--blue", settings.accent);
  root.style.setProperty("--blue-2", shade(settings.accent, -0.18));
  root.style.setProperty("--orange", settings.expenseColor);
  $("brandName").textContent = settings.businessName;
  $("brandTag").textContent = settings.tagline;
  $("brandMark").textContent = settings.brandMark;
  document.title = settings.businessName || "Small Business Tracker";
  $("themeToggle").textContent = settings.theme === "dark" ? "☾" : "☀";
  $("currencySuffix").textContent = cur();
  $("cashType").value = settings.chartType.cash;
  $("reportType").value = settings.chartType.report;
  document.querySelectorAll("[data-widget]").forEach(el => el.classList.toggle("hidden", !settings.widgets[el.dataset.widget]));
  const c = settings.categories[lang];
  const opts = (list) => [...new Set(list)].map(x => `<option value="${escapeHtml(x)}">`).join("");
  $("allCategories").innerHTML = opts([...c.income, ...c.expense]);
  $("incomeCategories").innerHTML = opts(c.income);
  $("expenseCategories").innerHTML = opts(c.expense);
  fillMonthOptions();
  fillModalCategories();
  renderChips();
}
const pad2 = (n) => String(n).padStart(2, "0");
function fillMonthOptions() {
  const sel = $("dateMonth"), keep = sel.value;
  const names = new Intl.DateTimeFormat(locale(), { month: "long" });
  sel.innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${pad2(i + 1)} · ${names.format(new Date(2026, i, 1))}</option>`).join("");
  if (keep) sel.value = keep;
}
function readDateParts() {
  const y = Number($("dateYear").value), m = Number($("dateMonth").value), d = Number($("dateDay").value);
  if (!y || !m || !d || y < 1900 || y > 2200) return "";
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return "";
  return `${y}-${pad2(m)}-${pad2(d)}`;
}
const syncDateHidden = () => { $("dateInput").value = readDateParts(); };
function setDateParts(iso) {
  const [y, m, d] = (iso || today).split("-").map(Number);
  $("dateDay").value = d; $("dateMonth").value = m; $("dateYear").value = y;
  syncDateHidden();
}
function fillModalCategories() {
  const c = settings.categories[lang];
  $("categoryOptions").innerHTML = [...new Set(c[selectedType] || [])].map(x => `<option value="${escapeHtml(x)}">`).join("");
}
function setType(type) {
  selectedType = type;
  document.querySelectorAll(".type-option").forEach(x => x.classList.toggle("selected", x.dataset.type === type));
  fillModalCategories();
  renderChips();
}
// Most-used categories (of the selected type) as one-tap chips; defaults fill the gaps
function renderChips() {
  const box = $("categoryChips");
  if (!box) return;
  const usage = new Map();
  [...txCache.values()].filter(r => r.type === selectedType).forEach(r => {
    const k = catKey(r.category);
    const u = usage.get(k) || { name: r.category, count: 0 };
    u.count++; usage.set(k, u);
  });
  const list = [...usage.values()].sort((a, b) => b.count - a.count).slice(0, 6);
  (settings.categories[lang][selectedType] || []).forEach(n => {
    if (list.length < 6 && !list.some(u => catKey(u.name) === catKey(n))) list.push({ name: n });
  });
  box.innerHTML = list.map(u => `<button type="button" class="chip ${selectedType}" data-chip="${escapeHtml(u.name)}" data-chip-type="${selectedType}">${catIcon(u.name)} ${escapeHtml(catLabel(u.name))}</button>`).join("");
}
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (lastData) { renderGoal(lastData); drawCharts(lastData); renderBudgets(lastRows); } renderAll(); }, 450);
}

function applyLanguage() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  document.querySelectorAll("[data-i18n]").forEach(el => el.textContent = t(el.dataset.i18n));
  document.querySelectorAll("[data-placeholder]").forEach(el => el.placeholder = t(el.dataset.placeholder));
  $("languageToggle").textContent = lang === "en" ? "عربي" : "English";
  $("editModeBtn").textContent = t("editTexts");
  $("editBanner").textContent = t("editModeHint");
  $("pageTitle").textContent = t(document.querySelector(".nav-item.active").dataset.view);
  $("descriptionInput").placeholder = t("optionalNote");
  applySettings();
  renderSettings();
  renderDebts();
  syncEditable();
  renderAll();
}

function toast(message, action) {
  const el = $("toast");
  el.textContent = message;
  el.classList.remove("has-action");
  if (action) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "toast-action"; b.textContent = action.label;
    b.onclick = () => { el.classList.remove("show"); action.fn(); };
    el.appendChild(b); el.classList.add("has-action");
  }
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), action ? 6000 : 2600);
}

async function api(url, options = {}) {
  const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  if (!response.ok) { let data = {}; try { data = await response.json(); } catch {} throw new Error(data.error || "Request failed"); }
  return response.status === 204 ? null : response.json();
}
function monthQuery(m) {
  if (!m) return "";
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
  const last = String(new Date(y, mo, 0).getDate()).padStart(2, "0");
  return `?from=${m}-01&to=${m}-${last}`;
}
function prevMonth(m) {
  const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
const loadSummary = (query = "") => api("/api/summary" + query);
const loadTransactions = (query = "") => api("/api/transactions" + query);
const txPayload = (r) => ({ type: r.type, amount: Number(r.amount), category: r.category, transaction_date: r.transaction_date, description: r.description || "" });
const updateTransaction = (r) => api(`/api/transactions/${r.id}`, { method: "PUT", body: JSON.stringify(txPayload(r)) });
const createTransaction = (r) => api("/api/transactions", { method: "POST", body: JSON.stringify(txPayload(r)) });

/* ============ DASHBOARD ============ */
const setText = (id, value) => { $(id).textContent = value; };
function setDelta(id, now, before, goodWhenUp) {
  const el = $(id);
  now = Number(now); before = Number(before);
  if (!before) { el.textContent = ""; el.className = "delta"; return; }
  const pct = (now - before) / Math.abs(before) * 100;
  if (Math.abs(pct) < 0.5) { el.textContent = `＝ ${t("vsLastMonth")}`; el.className = "delta"; return; }
  const up = pct > 0;
  const n = new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(Math.abs(pct));
  el.textContent = `${up ? "▲" : "▼"} ${n}% ${t("vsLastMonth")}`;
  el.className = "delta " + (up === goodWhenUp ? "good" : "bad");
}
function expenseByCategory(rows) {
  const out = {};
  rows.filter(r => r.type === "expense").forEach(r => {
    const k = catKey(r.category);
    out[k] ||= { name: r.category, total: 0 };
    out[k].total += Number(r.amount);
  });
  return out;
}
function budgetStatus(rows) {
  const spent = expenseByCategory(rows);
  return settings.budgets.filter(b => b.category && Number(b.amount) > 0).map(b => ({
    category: b.category, limit: Number(b.amount), spent: spent[catKey(b.category)]?.total || 0
  }));
}
function renderDashboard(data, rows, prev) {
  animateValue($("incomeTotal"), data.income);
  animateValue($("expenseTotal"), data.expenses);
  animateValue($("profitTotal"), data.profit);
  animateInt($("transactionCount"), data.count);
  setDelta("incomeDelta", data.income, prev?.income, true);
  setDelta("expenseDelta", data.expenses, prev?.expenses, false);
  setDelta("profitDelta", data.profit, prev?.profit, true);
  setText("reportIncome", money(data.income));
  setText("reportExpenses", money(data.expenses));
  setText("reportProfit", money(data.profit));
  const recent = rows.slice(0, 5);
  $("recentTable").innerHTML = recent.map(row => transactionRow(row, false)).join("");
  $("recentEmpty").style.display = recent.length ? "none" : "block";
  renderGoal(data);
  renderInsights(data, rows, prev);
  renderBudgets(rows);
  drawCharts(data);
}
function renderGoal(data) {
  const g = Number(settings.goal) || 0;
  const input = $("goalInput");
  if (document.activeElement !== input) input.value = g || "";
  const profit = Number(data.profit) || 0;
  const pct = g > 0 ? Math.max(0, Math.min(100, profit / g * 100)) : 0;
  const reached = g > 0 && profit >= g;
  $("goalFill").style.width = pct + "%";
  $("goalFill").classList.toggle("done", reached);
  $("goalFill").classList.toggle("empty", g > 0 && profit <= 0);
  const shownPct = Math.round(pct);   // always 0-100, based on the profit made from your transactions
  $("goalPct").textContent = g > 0 ? shownPct + "%" : "";
  $("goalPct").classList.toggle("outside", pct < 14);
  $("goalMax").textContent = g > 0 ? `${money(g)} ${cur()}` : "";
  $("goalText").textContent = g > 0
    ? fmt("goalProgress", { profit: money(profit), goal: money(g), cur: cur(), pct: shownPct })
    : t("goalNone");
}
function renderInsights(data, rows, prev) {
  const out = [];
  const add = (kind, icon, key, vars) => out.push({ kind, icon, text: fmt(key, vars) });
  const c = cur(), income = Number(data.income) || 0, expenses = Number(data.expenses) || 0, profit = Number(data.profit) || 0;
  const exp = Object.values(expenseByCategory(rows)).sort((a, b) => b.total - a.total);
  const month = $("dashboardMonth").value;

  if (profit < 0) add("warn", "⚠️", "insLoss", { amt: money(-profit), cur: c });
  else if (income > 0) add("good", "📈", "insMargin", { pct: Math.round(profit / income * 100) });
  if (income > 0 && expenses / income >= 0.8 && profit >= 0) add("warn", "💸", "insSpendRatio", { pct: Math.round(expenses / income * 100) });

  budgetStatus(rows).forEach(b => {
    const label = catLabel(b.category);
    if (b.spent > b.limit) add("warn", "🚨", "insBudgetOver", { cat: label, amt: money(b.spent - b.limit), cur: c });
    else if (b.spent >= b.limit * 0.8) add("warn", "⏳", "insBudgetNear", { cat: label, pct: Math.round(b.spent / b.limit * 100) });
  });

  const g = Number(settings.goal) || 0;
  if (g > 0) {
    if (profit >= g) add("good", "🎯", "insGoalDone", { amt: money(profit - g), cur: c });
    else add("info", "🎯", "insGoalLeft", { amt: money(g - Math.max(profit, 0)), cur: c });
  }
  if (exp[0] && expenses > 0) add(exp[0].total / expenses > 0.5 ? "warn" : "info", "🥧", "insTopCat", { cat: catLabel(exp[0].name), pct: Math.round(exp[0].total / expenses * 100) });

  const inc = {};
  rows.filter(r => r.type === "income").forEach(r => { const k = catKey(r.category); inc[k] ||= { name: r.category, total: 0 }; inc[k].total += Number(r.amount); });
  const topInc = Object.values(inc).sort((a, b) => b.total - a.total)[0];
  if (topInc && income > 0) add("good", "💰", "insTopIncome", { cat: catLabel(topInc.name), pct: Math.round(topInc.total / income * 100) });

  const biggest = rows.filter(r => r.type === "expense").sort((a, b) => Number(b.amount) - Number(a.amount))[0];
  if (biggest) add("info", "🔎", "insBigExpense", { amt: money(biggest.amount), cur: c, cat: catLabel(biggest.category) });

  if (month && month === today.slice(0, 7)) {
    const todayRows = rows.filter(r => String(r.transaction_date).slice(0, 10) === today);
    if (todayRows.length) {
      const sumT = (type) => todayRows.filter(r => r.type === type).reduce((a, r) => a + Number(r.amount), 0);
      add("info", "🗓️", "insToday", { inc: money(sumT("income")), exp: money(sumT("expense")), cur: c });
    }
  }
  if (month && expenses > 0) {
    const y = Number(month.slice(0, 4)), mo = Number(month.slice(5, 7));
    const daysInMonth = new Date(y, mo, 0).getDate();
    const now = new Date();
    const isCurrent = now.getFullYear() === y && now.getMonth() + 1 === mo;
    const elapsed = isCurrent ? now.getDate() : daysInMonth;
    add("info", "📅", "insDailySpend", { amt: money(expenses / elapsed), cur: c });
    if (isCurrent && elapsed < daysInMonth) add("info", "🔮", "insProjected", { amt: money(expenses / elapsed * daysInMonth), cur: c });
  }
  if (prev) {
    const change = (a, b, up, down, goodWhenUp) => {
      if (!(Number(b) > 0)) return;
      const pct = (a - b) / b * 100;
      if (Math.abs(pct) < 1) return;
      add((pct > 0) === goodWhenUp ? "good" : "warn", pct > 0 ? "⬆️" : "⬇️", pct > 0 ? up : down, { pct: Math.round(Math.abs(pct)) });
    };
    change(income, prev.income, "insIncomeUp", "insIncomeDown", true);
    change(expenses, prev.expenses, "insExpenseUp", "insExpenseDown", false);
  }
  if (!out.length) add("info", "💡", "noInsights", {});
  const rank = { warn: 0, good: 1, info: 2 };
  out.sort((a, b) => rank[a.kind] - rank[b.kind]);
  $("insightsList").innerHTML = out.slice(0, 6).map((x, i) => `<li class="${x.kind}" style="--i:${i}"><span class="ins-icon">${x.icon}</span><span>${escapeHtml(x.text)}</span></li>`).join("");
}
function renderBudgets(rows) {
  const list = budgetStatus(rows);
  $("budgetList").innerHTML = list.map(b => {
    const over = b.spent > b.limit;
    return `<div class="category-row budget-row"><span>${catIcon(b.category)} ${escapeHtml(catLabel(b.category))}</span><div class="category-track"><div class="category-fill ${over ? "over" : ""}" style="width:${Math.min(b.spent / b.limit * 100, 100)}%"></div></div><span class="category-value ${over ? "amount-expense" : ""}">${money(b.spent)} / ${money(b.limit)} ${escapeHtml(cur())}</span></div>`;
  }).join("");
  $("budgetEmpty").style.display = list.length ? "none" : "block";
}

/* ============ TRANSACTION ROWS ============ */
function transactionRow(row, actions = true) {
  const isIncome = row.type === "income";
  const typeLabel = isIncome ? t("incomeLabel") : t("expenseLabel");
  const ed = (field) => actions ? ` class="editable" data-field="${field}" title="${escapeHtml(t("clickToEdit"))}"` : "";
  const amount = `${isIncome ? "+" : "−"} ${money(row.amount)} ${escapeHtml(cur())}`;
  const pill = actions
    ? `<button type="button" class="type-pill ${row.type}" data-toggle-type>${typeLabel}</button>`
    : `<span class="type-pill ${row.type}">${typeLabel}</span>`;
  const buttons = actions
    ? `<td class="align-end nowrap"><button class="action-btn" title="${escapeHtml(t("edit"))}" data-edit="${row.id}">✎</button><button class="action-btn" title="${escapeHtml(t("duplicate"))}" data-dup="${row.id}">⧉</button><button class="action-btn" title="${escapeHtml(t("remove"))}" data-delete="${row.id}">⌫</button></td>`
    : "";
  return `<tr data-id="${row.id}"><td${ed("transaction_date")}>${dateFormat(row.transaction_date)}</td><td${ed("category")}><span class="cat-icon">${catIcon(row.category)}</span><strong>${escapeHtml(catLabel(row.category))}</strong></td><td${ed("description")}>${escapeHtml(row.description || t("noDescription"))}</td><td>${pill}</td><td${ed("amount")} class="align-end ${isIncome ? "amount-income" : "amount-expense"}${actions ? " editable" : ""}">${amount}</td>${buttons}</tr>`;
}
function startInlineEdit(td) {
  if (td.querySelector("input")) return;
  const row = txCache.get(Number(td.closest("tr").dataset.id));
  if (!row) return;
  const field = td.dataset.field;
  const original = td.innerHTML;
  const input = document.createElement("input");
  input.className = "inline-input";
  input.type = field === "transaction_date" ? "date" : field === "amount" ? "number" : "text";
  if (field === "amount") { input.step = "0.01"; input.min = "0.01"; }
  if (field === "category") input.setAttribute("list", row.type === "income" ? "incomeCategories" : "expenseCategories");
  const initial = field === "category" ? catLabel(row.category) : String(row[field] ?? "");
  input.value = initial;
  td.innerHTML = "";
  td.appendChild(input);
  input.focus();
  let done = false;
  const finish = async (save) => {
    if (done) return; done = true;
    const raw = input.value.trim();
    if (!save || raw === initial) { td.innerHTML = original; return; }
    const value = field === "amount" ? Number(raw) : raw;
    const bad = (field === "amount" && !(value > 0)) || ((field === "category" || field === "transaction_date") && !value);
    if (bad) { toast(t("invalid")); td.innerHTML = original; return; }
    try { await updateTransaction({ ...row, [field]: value }); toast(t("updated")); await renderAll(); }
    catch (err) { toast(t("error")); td.innerHTML = original; console.error(err); }
  };
  input.addEventListener("keydown", e => { if (e.key === "Enter") finish(true); if (e.key === "Escape") finish(false); });
  input.addEventListener("blur", () => finish(true));
}

/* ============ CHARTS ============ */
function chartOptions() {
  const c = chartTheme();
  return {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { backgroundColor: c.tooltipBg, borderColor: c.tooltipBorder, borderWidth: 1, titleColor: c.title, bodyColor: c.body, padding: 10, cornerRadius: 8, displayColors: true }
    },
    scales: {
      x: { grid: { display: false }, ticks: { color: c.tick, font: { size: 10 } } },
      y: { grid: { color: c.grid }, ticks: { color: c.tick, font: { size: 10 } }, border: { display: false } }
    }
  };
}
function monthlyConfig(data, type) {
  const p = palette();
  const ds = (label, values, color) => type === "line"
    ? { label, data: values, borderColor: color, backgroundColor: color + "33", tension: .35, fill: true, pointRadius: 3 }
    : { label, data: values, backgroundColor: color, borderRadius: 6 };
  return {
    type: type === "line" ? "line" : "bar",
    data: { labels: data.monthly.map(x => x.month), datasets: [ds(t("income"), data.monthly.map(x => x.income), p.blue), ds(t("expenses"), data.monthly.map(x => x.expenses), p.orange)] },
    options: chartOptions()
  };
}
function drawCharts(data) {
  const p = palette(), c = chartTheme();
  if (cashChart) cashChart.destroy();
  cashChart = new Chart($("cashFlowChart"), monthlyConfig(data, settings.chartType.cash));
  if (reportChart) reportChart.destroy();
  reportChart = new Chart($("reportChart"), monthlyConfig(data, settings.chartType.report));
  $("categoryEmpty").style.display = data.categories.length ? "none" : "block";
  if (categoryChart) categoryChart.destroy();
  categoryChart = new Chart($("categoryChart"), {
    type: "doughnut",
    data: { labels: data.categories.map(x => catLabel(x.category)), datasets: [{ data: data.categories.map(x => x.total), backgroundColor: [p.blue, p.green, p.orange, p.purple, p.pink, p.cyan], borderWidth: 0 }] },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: "70%",
      plugins: {
        legend: { position: "bottom", labels: { usePointStyle: true, boxWidth: 7, padding: 14, font: { size: 10 }, color: c.tick } },
        tooltip: { backgroundColor: c.tooltipBg, borderColor: c.tooltipBorder, borderWidth: 1, titleColor: c.title, bodyColor: c.body, padding: 10, cornerRadius: 8 }
      }
    }
  });
  const total = data.categories.reduce((s, x) => s + Number(x.total), 0);
  $("topCategories").innerHTML = data.categories.map(x => `<div class="category-row"><span>${catIcon(x.category)} ${escapeHtml(catLabel(x.category))}</span><div class="category-track"><div class="category-fill" style="width:${total ? x.total / total * 100 : 0}%"></div></div><span class="category-value">${money(x.total)} ${escapeHtml(cur())}</span></div>`).join("");
  $("topCategoriesEmpty").style.display = data.categories.length ? "none" : "block";
}

/* ============ DATA LOADING ============ */
async function renderAll() {
  try {
    const month = $("dashboardMonth").value;
    const query = monthQuery(month);
    const [summary, rows, prev] = await Promise.all([
      loadSummary(query), loadTransactions(query),
      month ? loadSummary(monthQuery(prevMonth(month))).catch(() => null) : null
    ]);
    lastData = summary; lastRows = rows; lastPrev = prev;
    rows.forEach(r => txCache.set(r.id, r));
    renderDashboard(summary, rows, prev);
    await renderTransactionList();
  } catch (e) { toast(t("error")); console.error(e); }
}
function sortRows(rows) {
  const { key, dir } = sortState, m = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    let x = a[key], y = b[key];
    if (key === "amount") { x = Number(x); y = Number(y); } else { x = String(x || "").toLowerCase(); y = String(y || "").toLowerCase(); }
    return x < y ? -m : x > y ? m : 0;
  });
}
function updateSortIndicators() {
  document.querySelectorAll("th[data-sort]").forEach(th => {
    const active = th.dataset.sort === sortState.key;
    th.dataset.dir = active ? sortState.dir : "";
    th.setAttribute("aria-sort", active ? (sortState.dir === "asc" ? "ascending" : "descending") : "none");
  });
}
async function renderTransactionList() {
  const params = new URLSearchParams();
  if ($("typeFilter").value) params.set("type", $("typeFilter").value);
  if ($("searchInput").value.trim()) params.set("search", $("searchInput").value.trim());
  if ($("fromFilter").value) params.set("from", $("fromFilter").value);
  if ($("toFilter").value) params.set("to", $("toFilter").value);
  const rows = sortRows(await loadTransactions(params.toString() ? "?" + params.toString() : ""));
  rows.forEach(r => txCache.set(r.id, r));
  $("transactionsTable").innerHTML = rows.map(row => transactionRow(row, true)).join("");
  $("transactionsEmpty").style.display = rows.length ? "none" : "block";
  const sum = (type) => rows.filter(r => r.type === type).reduce((a, r) => a + Number(r.amount), 0);
  $("listSummary").textContent = rows.length
    ? fmt("listSummary", { n: rows.length, inc: money(sum("income")), exp: money(sum("expense")), net: money(sum("income") - sum("expense")), cur: cur() })
    : "";
  updateSortIndicators();
}
function showView(view) {
  document.querySelectorAll(".view").forEach(el => el.classList.add("hidden"));
  $(`${view}View`).classList.remove("hidden");
  document.querySelectorAll(".nav-item").forEach(el => el.classList.toggle("active", el.dataset.view === view));
  $("pageTitle").textContent = t(view);
  $("sidebar").classList.remove("open");
  if (view === "transactions") renderTransactionList();
  if (view === "settings") { renderSettings(); syncEditable(); }
  if (view === "debts") { renderDebts(); syncEditable(); }
}

/* ============ MODAL ============ */
function openModal(row = null) {
  $("transactionModal").classList.remove("hidden");
  $("transactionForm").reset();
  $("transactionId").value = row?.id || "";
  setType(row?.type || "income");
  $("amountInput").value = row?.amount || "";
  $("categoryInput").value = row ? catLabel(row.category) : "";
  setDateParts(row?.transaction_date || today);
  $("descriptionInput").value = row?.description || "";
  $("modalTitle").textContent = row ? t("editTransaction") : t("addTransaction");
  $("saveTransaction").textContent = t("saveTransaction");
  setTimeout(() => $("amountInput").focus(), 30);
}
const closeModal = () => $("transactionModal").classList.add("hidden");

/* ============ SETTINGS VIEW ============ */
const L = (k, tag = "span", cls = "") => `<${tag} class="${cls}" data-i18n="${k}">${escapeHtml(t(k))}</${tag}>`;
const head = (title, desc) => `<div class="panel-heading"><div>${L(title, "h3")}${L(desc, "p")}</div></div>`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

function renderSettings() {
  const root = $("settingsRoot");
  if (!root) return;
  const s = settings;
  const widgetKeys = { stats: "widgetStats", goal: "widgetGoal", charts: "widgetCharts", insights: "widgetInsights", recent: "widgetRecent" };
  root.innerHTML = `<div class="settings-grid">
    <article class="panel">${head("identity", "identityDesc")}
      <div class="field">${L("businessName")}<input data-s="businessName" value="${escapeHtml(s.businessName)}"></div>
      <div class="field">${L("tagline")}<input data-s="tagline" value="${escapeHtml(s.tagline)}"></div>
      <div class="field">${L("logoMark")}<input data-s="brandMark" maxlength="2" value="${escapeHtml(s.brandMark)}"></div>
      <div class="field">${L("currencyLabel")}<input data-s="currency" placeholder="${escapeHtml(translations[lang].currency)}" value="${escapeHtml(s.currency)}">${L("currencyHint", "small")}</div>
    </article>
    <article class="panel">${head("appearance", "appearanceDesc")}
      <div class="field">${L("theme")}<select data-s="theme"><option value="dark" ${s.theme === "dark" ? "selected" : ""}>${escapeHtml(t("dark"))}</option><option value="light" ${s.theme === "light" ? "selected" : ""}>${escapeHtml(t("light"))}</option></select></div>
      <div class="field">${L("accentColor")}<input type="color" data-s="accent" value="${escapeHtml(s.accent)}"></div>
      <div class="field">${L("expenseColor")}<input type="color" data-s="expenseColor" value="${escapeHtml(s.expenseColor)}"></div>
      <label class="check-row"><input type="checkbox" data-s-check="grouping" ${s.grouping ? "checked" : ""}>${L("thousandsSep")}</label>
    </article>
    <article class="panel">${head("widgets", "widgetsDesc")}
      ${Object.entries(widgetKeys).map(([k, label]) => `<label class="check-row"><input type="checkbox" data-widget-toggle="${k}" ${s.widgets[k] ? "checked" : ""}>${L(label)}</label>`).join("")}
    </article>
    <article class="panel">${head("categoriesTitle", "categoriesDesc")}
      <div class="field">${L("incomeCategories")}<input data-s="cat-income" value="${escapeHtml(s.categories[lang].income.join(", "))}"></div>
      <div class="field">${L("expenseCategories")}<input data-s="cat-expense" value="${escapeHtml(s.categories[lang].expense.join(", "))}">${L("categoriesHint", "small")}</div>
    </article>
    <article class="panel">${head("budgetsTitle", "budgetsSettingsDesc")}
      ${s.budgets.map((b, i) => `<div class="row-edit"><input data-b="category" data-i="${i}" list="expenseCategories" placeholder="${escapeHtml(t("budgetCategory"))}" value="${escapeHtml(b.category)}"><input type="number" data-b="amount" data-i="${i}" min="0" step="50" placeholder="${escapeHtml(t("budgetAmount"))}" value="${escapeHtml(b.amount)}"><button type="button" class="action-btn" data-action="remove-budget" data-i="${i}" title="${escapeHtml(t("remove"))}">×</button></div>`).join("")}
      <button type="button" class="secondary-btn" data-action="add-budget">${escapeHtml(t("addBudget"))}</button>
    </article>
    <article class="panel">${head("backup", "backupDesc")}
      <div class="btn-stack">
        <button type="button" class="secondary-btn" data-action="export-settings">${escapeHtml(t("exportSettings"))}</button>
        <button type="button" class="secondary-btn" data-action="import-settings">${escapeHtml(t("importSettings"))}</button>
        <button type="button" class="secondary-btn" data-action="reset-labels">${escapeHtml(t("resetLabels"))}</button>
        <button type="button" class="secondary-btn danger" data-action="reset-all">${escapeHtml(t("resetAll"))}</button>
      </div>
    </article>
    <article class="panel span-2">${head("recurringTitle", "recurringDesc")}
      ${s.recurring.map((r, i) => `<div class="row-edit recurring-row"><select data-r="type" data-i="${i}"><option value="income" ${r.type === "income" ? "selected" : ""}>${escapeHtml(t("recurringIncome"))}</option><option value="expense" ${r.type === "expense" ? "selected" : ""}>${escapeHtml(t("recurringExpense"))}</option></select><input data-r="category" data-i="${i}" list="allCategories" placeholder="${escapeHtml(t("category"))}" value="${escapeHtml(r.category)}"><input type="number" data-r="amount" data-i="${i}" min="0" step="0.01" placeholder="${escapeHtml(t("amount"))}" value="${escapeHtml(r.amount)}"><input type="number" data-r="day" data-i="${i}" min="1" max="31" placeholder="${escapeHtml(t("dayOfMonth"))}" value="${escapeHtml(r.day)}"><input data-r="description" data-i="${i}" placeholder="${escapeHtml(t("description"))}" value="${escapeHtml(r.description)}"><button type="button" class="action-btn" data-action="remove-recurring" data-i="${i}" title="${escapeHtml(t("remove"))}">×</button></div>`).join("")}
      <div class="btn-row"><button type="button" class="secondary-btn" data-action="add-recurring">${escapeHtml(t("addRecurring"))}</button>${s.recurring.length ? `<button type="button" class="primary-btn" data-action="apply-recurring">${escapeHtml(t("applyRecurring"))}</button>` : ""}</div>
    </article>
  </div>`;
}
const splitList = (v) => [...new Set(v.split(/[,،]/).map(x => x.trim()).filter(Boolean))];

$("settingsRoot").addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.s) {
    const k = el.dataset.s;
    if (k === "cat-income") settings.categories[lang].income = splitList(el.value);
    else if (k === "cat-expense") settings.categories[lang].expense = splitList(el.value);
    else if (k === "accent" || k === "expenseColor") settings[k] = el.value;
    else settings[k] = el.value;
    if (k === "businessName" && !el.value.trim()) settings[k] = DEFAULTS[k];
    saveSettings(); applySettings();
    if (["currency", "accent", "expenseColor", "theme"].includes(k)) scheduleRefresh();
  } else if (el.dataset.sCheck) {
    settings[el.dataset.sCheck] = el.checked; saveSettings(); scheduleRefresh();
  } else if (el.dataset.widgetToggle) {
    settings.widgets[el.dataset.widgetToggle] = el.checked; saveSettings(); applySettings();
  } else if (el.dataset.b) {
    settings.budgets[el.dataset.i][el.dataset.b] = el.dataset.b === "amount" ? Number(el.value) : el.value;
    saveSettings(); scheduleRefresh();
  } else if (el.dataset.r) {
    settings.recurring[el.dataset.i][el.dataset.r] = ["amount", "day"].includes(el.dataset.r) ? Number(el.value) : el.value;
    saveSettings();
  }
});
$("settingsRoot").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || editMode) return;
  const i = Number(btn.dataset.i);
  switch (btn.dataset.action) {
    case "add-budget": settings.budgets.push({ category: "", amount: 0 }); saveSettings(); renderSettings(); break;
    case "remove-budget": settings.budgets.splice(i, 1); saveSettings(); renderSettings(); scheduleRefresh(); break;
    case "add-recurring": settings.recurring.push({ id: uid(), type: "expense", category: "", amount: 0, day: 1, description: "" }); saveSettings(); renderSettings(); break;
    case "remove-recurring": settings.recurring.splice(i, 1); saveSettings(); renderSettings(); break;
    case "apply-recurring": await applyRecurring(); break;
    case "export-settings": exportSettings(); break;
    case "import-settings": $("importFile").click(); break;
    case "reset-labels": labelOverrides = {}; saveLabels(); applyLanguage(); toast(t("labelsReset")); break;
    case "reset-all":
      if (confirm(t("resetConfirm"))) { localStorage.removeItem(SETTINGS_KEY); localStorage.removeItem(LABELS_KEY); location.reload(); }
      break;
  }
});
$("settingsRoot").addEventListener("change", (e) => { if (e.target.dataset.s === "theme") { settings.theme = e.target.value; saveSettings(); applySettings(); scheduleRefresh(); } });

async function applyRecurring() {
  const month = $("dashboardMonth").value || today.slice(0, 7);
  const done = (settings.recurringApplied[month] ||= []);
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  let n = 0;
  try {
    for (const r of settings.recurring) {
      if (done.includes(r.id) || !(Number(r.amount) > 0) || !r.category.trim()) continue;
      const day = String(Math.min(Math.max(Number(r.day) || 1, 1), last)).padStart(2, "0");
      await createTransaction({ type: r.type, amount: r.amount, category: r.category.trim(), description: r.description, transaction_date: `${month}-${day}` });
      done.push(r.id); n++;
    }
  } catch (err) { toast(t("error")); console.error(err); }
  saveSettings();
  toast(n ? fmt("recurringApplied", { n, month }) : t("recurringNone"));
  if (n) await renderAll();
}
function exportSettings() {
  const blob = new Blob([JSON.stringify({ settings, labels: labelOverrides }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "biztrack-settings.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("importFile").addEventListener("change", async (e) => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data.settings !== "object") throw new Error("bad");
    settings = normalizeSettings(data.settings);
    labelOverrides = data.labels && typeof data.labels === "object" ? data.labels : {};
    saveSettings(); saveLabels(); applyLanguage(); toast(t("importDone"));
  } catch { toast(t("importFail")); }
});

/* ============ EDIT-TEXTS MODE ============ */
function syncEditable() {
  document.querySelectorAll("[data-i18n]:not(option), [data-setting]").forEach(el => {
    if (editMode) { el.contentEditable = "true"; el.spellcheck = false; } else el.removeAttribute("contenteditable");
  });
}
function setEditMode(on) {
  editMode = on;
  document.body.classList.toggle("edit-mode", on);
  $("editModeBtn").classList.toggle("active", on);
  $("editBanner").classList.toggle("hidden", !on);
  syncEditable();
  if (!on && document.activeElement?.isContentEditable) document.activeElement.blur();
}
$("editModeBtn").addEventListener("click", () => setEditMode(!editMode));
document.addEventListener("focusout", (e) => {
  if (!editMode) return;
  const el = e.target;
  if (el.dataset?.i18n) {
    const key = el.dataset.i18n, val = el.textContent.trim();
    labelOverrides[lang] ||= {};
    if (val) labelOverrides[lang][key] = val; else delete labelOverrides[lang][key];
    saveLabels();
    const finalText = t(key);
    document.querySelectorAll(`[data-i18n="${CSS.escape(key)}"]`).forEach(o => { o.textContent = finalText; });
    const active = document.querySelector(".nav-item.active")?.dataset.view;
    if (active) $("pageTitle").textContent = t(active);
  } else if (el.dataset?.setting) {
    const k = el.dataset.setting;
    settings[k] = el.textContent.trim() || DEFAULTS[k];
    saveSettings(); applySettings();
  }
});
document.addEventListener("keydown", (e) => {
  if (editMode && e.target.isContentEditable && e.key === "Enter") { e.preventDefault(); e.target.blur(); }
}, true);
// In edit mode, clicking a label must edit it instead of triggering its button/link.
document.addEventListener("click", (e) => {
  if (!editMode) return;
  const target = e.target.closest("[data-i18n],[data-setting]");
  if (target && target.closest("button:not(.nav-item), a, th")) { e.preventDefault(); e.stopPropagation(); }
}, true);

/* ============ EVENTS ============ */
document.querySelectorAll(".nav-item").forEach(el => el.addEventListener("click", () => showView(el.dataset.view)));
document.querySelectorAll("[data-go]").forEach(el => el.addEventListener("click", () => showView(el.dataset.go)));
$("languageToggle").addEventListener("click", () => { lang = lang === "en" ? "ar" : "en"; localStorage.setItem("biztrack-language", lang); applyLanguage(); });
$("themeToggle").addEventListener("click", () => { settings.theme = settings.theme === "dark" ? "light" : "dark"; saveSettings(); applySettings(); renderSettings(); syncEditable(); scheduleRefresh(); });
$("topAdd").addEventListener("click", () => openModal());
$("addFromTransactions").addEventListener("click", () => openModal());
$("closeModal").addEventListener("click", closeModal);
$("cancelModal").addEventListener("click", closeModal);
$("transactionModal").addEventListener("mousedown", (e) => { if (e.target === $("transactionModal")) closeModal(); });
$("mobileMenu").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("dashboardMonth").addEventListener("change", renderAll);
$("printReport").addEventListener("click", () => window.print());
$("goalInput").addEventListener("input", () => { settings.goal = Number($("goalInput").value) || 0; saveSettings(); if (lastData) renderGoal(lastData); });
$("cashType").addEventListener("change", (e) => { settings.chartType.cash = e.target.value; saveSettings(); if (lastData) drawCharts(lastData); });
$("reportType").addEventListener("change", (e) => { settings.chartType.report = e.target.value; saveSettings(); if (lastData) drawCharts(lastData); });
document.querySelectorAll(".type-option").forEach(el => el.addEventListener("click", () => setType(el.dataset.type)));
// Picking/typing a known category switches the type automatically (Rent -> expense, Sales -> income)
$("categoryInput").addEventListener("input", () => {
  const type = categoryType($("categoryInput").value);
  if (type && type !== selectedType) setType(type);
});
["dateDay", "dateMonth", "dateYear"].forEach(id => $(id).addEventListener("input", syncDateHidden));
document.querySelectorAll("[data-date-shift]").forEach(b => b.addEventListener("click", () => {
  const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.dateShift));
  setDateParts(localISO(d));
}));
$("categoryChips").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-chip]");
  if (!chip) return;
  setType(chip.dataset.chipType);
  $("categoryInput").value = catLabel(chip.dataset.chip);
  $("amountInput").focus();
});
["searchInput", "typeFilter", "fromFilter", "toFilter"].forEach(id => $(id).addEventListener(id === "searchInput" ? "input" : "change", () => renderTransactionList()));
// Quick date ranges for the transactions list (week starts on Saturday)
document.querySelectorAll("[data-range]").forEach(btn => btn.addEventListener("click", () => {
  const now = new Date(), r = btn.dataset.range;
  let from = "", to = "";
  if (r === "today") from = to = localISO(now);
  else if (r === "week") { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 1) % 7)); from = localISO(d); to = localISO(now); }
  else if (r === "month") { from = localISO(new Date(now.getFullYear(), now.getMonth(), 1)); to = localISO(new Date(now.getFullYear(), now.getMonth() + 1, 0)); }
  else if (r === "last30") { const d = new Date(now); d.setDate(d.getDate() - 29); from = localISO(d); to = localISO(now); }
  $("fromFilter").value = from; $("toFilter").value = to;
  document.querySelectorAll("[data-range]").forEach(b => b.classList.toggle("active", b === btn));
  renderTransactionList();
}));
["fromFilter", "toFilter"].forEach(id => $(id).addEventListener("input", () => document.querySelectorAll("[data-range]").forEach(b => b.classList.remove("active"))));
document.querySelectorAll("th[data-sort]").forEach(th => th.addEventListener("click", () => {
  const key = th.dataset.sort;
  sortState = { key, dir: sortState.key === key && sortState.dir === "desc" ? "asc" : "desc" };
  renderTransactionList();
}));

$("transactionForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  syncDateHidden();
  const data = { type: selectedType, amount: Number($("amountInput").value), category: $("categoryInput").value.trim(), transaction_date: $("dateInput").value, description: $("descriptionInput").value.trim() };
  if (!(data.amount > 0) || !data.category || !data.transaction_date) { toast(t("invalid")); return; }
  try {
    const id = $("transactionId").value;
    const res = await api(id ? `/api/transactions/${id}` : "/api/transactions", { method: id ? "PUT" : "POST", body: JSON.stringify(data) });
    closeModal();
    const typeName = t(data.type === "income" ? "incomeLabel" : "expenseLabel");
    await renderAll();
    const over = data.type === "expense" && budgetStatus(lastRows).find(b => catKey(b.category) === catKey(data.category) && b.spent > b.limit);
    if (res && res.type && res.type !== data.type) toast(fmt("typeMismatch", { type: t(res.type === "income" ? "incomeLabel" : "expenseLabel") }));
    else if (over) toast(`${id ? t("updated") : t("saved")} · ` + fmt("budgetAlert", { cat: catLabel(over.category), amt: money(over.spent - over.limit), cur: cur() }));
    else toast(`${id ? t("updated") : t("saved")} (${typeName})`);
  } catch (err) { toast(t("error")); console.error(err); }
});

$("transactionsTable").addEventListener("click", async (e) => {
  const edit = e.target.closest("[data-edit]"), del = e.target.closest("[data-delete]"), dup = e.target.closest("[data-dup]");
  const pill = e.target.closest("[data-toggle-type]"), cell = e.target.closest("td.editable");
  try {
    if (edit) { const row = txCache.get(Number(edit.dataset.edit)); if (row) openModal(row); return; }
    if (dup) {
      const row = txCache.get(Number(dup.dataset.dup));
      if (row) { await createTransaction({ ...row, transaction_date: today }); toast(t("duplicated")); await renderAll(); }
      return;
    }
    if (del) {
      const row = txCache.get(Number(del.dataset.delete));
      await api(`/api/transactions/${del.dataset.delete}`, { method: "DELETE" });
      await renderAll();
      toast(t("deleted"), row && { label: t("undo"), fn: async () => { try { await createTransaction(row); toast(t("restored")); await renderAll(); } catch { toast(t("error")); } } });
      return;
    }
    if (pill) {
      const row = txCache.get(Number(pill.closest("tr").dataset.id));
      if (row) { await updateTransaction({ ...row, type: row.type === "income" ? "expense" : "income" }); toast(t("updated")); await renderAll(); }
      return;
    }
    if (cell && !editMode) startInlineEdit(cell);
  } catch (err) { toast(t("error")); console.error(err); }
});

// Keyboard shortcuts: N = new transaction, / = search, Esc = close
document.addEventListener("keydown", (e) => {
  const typing = e.target.closest?.("input, textarea, select, [contenteditable=true]");
  if (e.key === "Escape") { if (!$("transactionModal").classList.contains("hidden")) closeModal(); else if (editMode) setEditMode(false); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.toLowerCase() === "n") { e.preventDefault(); openModal(); }
  if (e.key === "/") { e.preventDefault(); showView("transactions"); $("searchInput").focus(); }
});

/* ============ DEBTS (money owed to you / by you) ============ */
const DEBTS_KEY = "biztrack-debts";
let debts = readJSON(DEBTS_KEY, []);
let debtFilter = "all";
const saveDebts = () => localStorage.setItem(DEBTS_KEY, JSON.stringify(debts));

function renderDebts() {
  const root = $("debtsRoot");
  if (!root) return;
  const open = debts.filter(d => !d.paid);
  const total = (kind) => open.filter(d => d.kind === kind).reduce((a, d) => a + (Number(d.amount) || 0), 0);
  const isLate = (d) => !d.paid && d.due && d.due < today;
  const lateCount = open.filter(isLate).length;
  const filters = [["all", "allDebts"], ["owed_to_me", "owedToMe"], ["i_owe", "iOwe"], ["paid", "paid"]];
  const list = debts
    .filter(d => debtFilter === "all" || (debtFilter === "paid" ? d.paid : (!d.paid && d.kind === debtFilter)))
    .sort((a, b) => (a.paid - b.paid) || String(a.due || "9999").localeCompare(String(b.due || "9999")));
  const row = (d) => {
    const late = isLate(d);
    const status = d.paid ? ["income", t("paid")] : late ? ["expense", t("overdue")] : ["pending", t("pending")];
    return `<tr class="${d.paid ? "paid-row" : ""}" data-id="${d.id}">
      <td><input class="cell-input" data-df="person" value="${escapeHtml(d.person)}"></td>
      <td><span class="type-pill ${d.kind === "owed_to_me" ? "income" : "expense"}">${escapeHtml(t(d.kind === "owed_to_me" ? "owedToMe" : "iOwe"))}</span></td>
      <td><input class="cell-input num" type="number" min="0" step="0.01" data-df="amount" value="${escapeHtml(d.amount)}"></td>
      <td><input class="cell-input ${late ? "late" : ""}" type="date" data-df="due" value="${escapeHtml(d.due || "")}"></td>
      <td><input class="cell-input" data-df="note" value="${escapeHtml(d.note || "")}"></td>
      <td><button type="button" class="type-pill ${status[0]}" data-debt-act="toggle">${escapeHtml(status[1])}</button></td>
      <td class="align-end"><button type="button" class="action-btn" data-debt-act="delete" title="${escapeHtml(t("remove"))}">⌫</button></td></tr>`;
  };
  root.innerHTML = `
    <div class="stats-grid report-stats">
      <article class="stat-card">${L("owedToMe")}<strong>${money(total("owed_to_me"))} <small>${escapeHtml(cur())}</small></strong></article>
      <article class="stat-card">${L("iOwe")}<strong>${money(total("i_owe"))} <small>${escapeHtml(cur())}</small></strong></article>
      <article class="stat-card">${L("overdueCount")}<strong>${lateCount}</strong></article>
    </div>
    <article class="panel">
      <div class="panel-heading"><div>${L("addDebt", "h3")}${L("debtsFormDesc", "p")}</div></div>
      <div class="debt-form">
        <select id="debtKind"><option value="owed_to_me">${escapeHtml(t("owedToMe"))}</option><option value="i_owe">${escapeHtml(t("iOwe"))}</option></select>
        <input id="debtPerson" placeholder="${escapeHtml(t("personName"))}">
        <input id="debtAmount" type="number" min="0.01" step="0.01" placeholder="${escapeHtml(t("amount"))}">
        <input id="debtDue" type="date" aria-label="${escapeHtml(t("dueDate"))}" title="${escapeHtml(t("dueDate"))}">
        <input id="debtNote" placeholder="${escapeHtml(t("debtNote"))}">
        <button type="button" class="primary-btn" data-debt-act="add">＋</button>
      </div>
    </article>
    <article class="panel">
      <div class="quick-ranges">${filters.map(([k, label]) => `<button type="button" class="range-chip ${debtFilter === k ? "active" : ""}" data-debt-filter="${k}">${escapeHtml(t(label))}</button>`).join("")}</div>
      ${list.length ? `<div class="table-scroll"><table><thead><tr><th>${L("personName")}</th><th>${L("type")}</th><th>${L("amount")}</th><th>${L("dueDate")}</th><th>${L("debtNote")}</th><th></th><th></th></tr></thead><tbody>${list.map(row).join("")}</tbody></table></div>`
        : `<div class="empty-state" style="display:block">${L("noDebts")}</div>`}
    </article>`;
}
$("debtsRoot").addEventListener("click", (e) => {
  if (editMode) return;
  const filter = e.target.closest("[data-debt-filter]");
  if (filter) { debtFilter = filter.dataset.debtFilter; renderDebts(); return; }
  const btn = e.target.closest("[data-debt-act]");
  if (!btn) return;
  const act = btn.dataset.debtAct;
  if (act === "add") {
    const person = $("debtPerson").value.trim(), amount = Number($("debtAmount").value);
    if (!person || !(amount > 0)) { toast(t("invalid")); return; }
    debts.push({ id: uid(), kind: $("debtKind").value, person, amount, due: $("debtDue").value, note: $("debtNote").value.trim(), paid: false });
    saveDebts(); renderDebts(); toast(t("saved")); return;
  }
  const d = debts.find(x => x.id === btn.closest("tr")?.dataset.id);
  if (!d) return;
  if (act === "delete") {
    const index = debts.indexOf(d);
    debts.splice(index, 1); saveDebts(); renderDebts();
    toast(t("deleted"), { label: t("undo"), fn: () => { debts.splice(index, 0, d); saveDebts(); renderDebts(); } });
  } else if (act === "toggle") {
    d.paid = !d.paid; saveDebts(); renderDebts();
    if (d.paid) toast(t("debtPaidMsg"), { label: t("recordTx"), fn: async () => {
      try {
        await createTransaction({ type: d.kind === "owed_to_me" ? "income" : "expense", amount: d.amount, category: t("debtsCategory"), transaction_date: today, description: d.person });
        toast(t("saved")); await renderAll();
      } catch { toast(t("error")); }
    } });
  }
  syncEditable();
});
$("debtsRoot").addEventListener("change", (e) => {
  const field = e.target.dataset.df;
  if (!field) return;
  const d = debts.find(x => x.id === e.target.closest("tr")?.dataset.id);
  if (!d) return;
  d[field] = field === "amount" ? Number(e.target.value) || 0 : e.target.value;
  saveDebts(); renderDebts(); syncEditable();
});

/* ============ START ============ */
$("dateInput").value = today;
$("dashboardMonth").value = today.slice(0, 7);
applyLanguage();
