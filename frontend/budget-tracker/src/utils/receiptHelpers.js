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

const numberFormattersCache = new Map();

export function formatMoney(amount, currency = "EUR") {
  if (!Number.isFinite(amount)) {
    return "Unknown amount";
  }

  const safeCurrency = normalizeCurrency(currency);
  try {
    if (!numberFormattersCache.has(safeCurrency)) {
      numberFormattersCache.set(
        safeCurrency,
        new Intl.NumberFormat("en-GB", {
          style: "currency",
          currency: safeCurrency,
          maximumFractionDigits: 2,
        })
      );
    }
    return numberFormattersCache.get(safeCurrency).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${safeCurrency}`;
  }
}

function buildSafeDate(year, month, day) {
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

export function parseReceiptDate(value) {
  if (!value) {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const text = String(value).trim();
  if (!text) {
    return null;
  }

  // Match day-first OCR formats like 02.04.2026, 02/04/2026, or 02-04-2026.
  const dayFirstMatch = text.match(
    /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:[ T].*)?$/,
  );
  if (dayFirstMatch) {
    const day = Number.parseInt(dayFirstMatch[1], 10);
    const month = Number.parseInt(dayFirstMatch[2], 10);
    const yearRaw = Number.parseInt(dayFirstMatch[3], 10);
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;

    const parsed = buildSafeDate(year, month, day);
    if (parsed) {
      return parsed;
    }
  }

  // Match year-first date-only formats and keep them timezone-safe.
  const yearFirstMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/);
  if (yearFirstMatch) {
    const year = Number.parseInt(yearFirstMatch[1], 10);
    const month = Number.parseInt(yearFirstMatch[2], 10);
    const day = Number.parseInt(yearFirstMatch[3], 10);

    const parsed = buildSafeDate(year, month, day);
    if (parsed) {
      return parsed;
    }
  }

  const fallback = new Date(text);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

export function formatDate(value) {
  if (!value) {
    return "Unknown date";
  }

  const parsed = parseReceiptDate(value);
  if (!parsed) {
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
  const currency = normalizeCurrency(receipt?.currency || data.currency);
  const amount =
    typeof receipt?.total_amount === "number" && Number.isFinite(receipt.total_amount)
      ? receipt.total_amount
      : parseAmount(data.total);
  const tripDate = formatDate(receipt?.receipt_date || data.date || receipt?.created_at);

  return `${tripDate}. ${formatMoney(amount, currency)}`;
}
