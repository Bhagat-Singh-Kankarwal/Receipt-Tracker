export function cleanBaseUrl(url) {
  return (url || "").trim().replace(/\/+$/, "");
}

export function classNames(...values) {
  return values.filter(Boolean).join(" ");
}

export function parseAmount(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  const text = String(value || "").trim();
  if (!text) {
    return Number.NaN;
  }

  const cleaned = text.replace(/[^\d,.-]/g, "");
  if (!cleaned) {
    return Number.NaN;
  }

  let normalized = cleaned;
  const hasComma = normalized.includes(",");
  const hasDot = normalized.includes(".");

  if (hasComma && hasDot) {
    normalized =
      normalized.lastIndexOf(",") > normalized.lastIndexOf(".")
        ? normalized.replace(/\./g, "").replace(",", ".")
        : normalized.replace(/,/g, "");
  } else if (hasComma) {
    normalized = normalized.replace(",", ".");
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function normalizeCurrency(value) {
  const code = String(value || "")
    .trim()
    .toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "EUR";
}

export function formatMoney(amount, currency = "EUR") {
  if (!Number.isFinite(amount)) {
    return "Unknown amount";
  }

  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: normalizeCurrency(currency),
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${normalizeCurrency(currency)}`;
  }
}

export function formatDate(value) {
  if (!value) {
    return "Unknown date";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

export function monthLabel(monthKey) {
  if (!monthKey || monthKey === "Unknown") {
    return "Unknown";
  }

  const parsed = new Date(`${monthKey}-01T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return monthKey;
  }

  return new Intl.DateTimeFormat("en-GB", {
    month: "short",
    year: "2-digit",
  }).format(parsed);
}

export function receiptNarrative(receipt) {
  const data = receipt?.data || {};
  const currency = normalizeCurrency(data.currency);
  const amount = parseAmount(data.total);
  const tripDate = formatDate(data.date || receipt.created_at);

  return `${tripDate}. ${formatMoney(amount, currency)}`;
}
