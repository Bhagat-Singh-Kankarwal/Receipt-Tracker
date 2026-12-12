<div align="center">
  <img src="docs/favicon.png" width="88" alt="Receipt Tracker Logo" />
  <h1>Receipt Tracker</h1>
  <p><strong>Your Grocery Ledger, Reimagined.</strong></p>
  <p>
    Turn paper grocery receipts and PDF invoices into a calm, searchable spending ledger.<br />
    Snap a receipt, let AI extract every item and discount automatically, and understand where your budget goes store by store, month by month, item by item.
  </p>

  <p>
    <a href="#see-it-in-action">See It in Action</a> •
    <a href="#what-it-does">What It Does</a> •
    <a href="#how-it-works">How It Works</a> •
    <a href="#quick-start">Quick Start</a>
  </p>
</div>

---

## See It in Action

Designed with a warm, tactile paper aesthetic that turns everyday grocery tracking into something you actually enjoy opening.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/images/home-upload.png" width="245" alt="Upload a Fresh Receipt screen" />
      <br />
      <strong>1. Snap &amp; Upload</strong>
      <br />
      <sub>Drop a photo or PDF receipt, rotate sideways shots cleanly before scanning.</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/images/spending-dashboard.png" width="245" alt="Spending Dashboard screen" />
      <br />
      <strong>2. Track the Big Picture</strong>
      <br />
      <sub>Monitor total spend, average basket size, monthly totals, and spending trends.</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/images/items-analytics.png" width="245" alt="Search and Compare Items screen" />
      <br />
      <strong>3. Compare Every Item</strong>
      <br />
      <sub>Search any product across trips to see purchase counts, averages, and price swings.</sub>
    </td>
  </tr>
</table>

---

## What It Does

### Effortless Receipt Capture

- **Photos & PDFs welcome:** Tap or drag-and-drop `PNG`, `JPG`, `WEBP`, or `PDF` receipts (first page rendered automatically).
- **Quick pre-flight rotation:** Straighten sideways or upside-down receipt photos in one tap before extraction.
- **Background upload queue:** Queue up multiple receipts from your weekly haul without waiting between uploads.
- **Duplicate protection:** Automatically spots matching store, date, and total combinations so the same receipt isn't counted twice.

### Smart Line-Item Extraction

- **Clean product names:** Automatically strips noisy receipt article numbers and product codes so your item list stays readable.
- **Discounts & deposits included:** Captures store coupons, percentage discounts, and bottle deposits (`Pfand` / `Leergut`) so line items reconcile cleanly with what you actually paid.
- **Side-by-side verification:** Open any receipt in your ledger to inspect the original receipt image next to every extracted item—and edit store names, prices, or items anytime with instant total recalculation.

### Item-Level Price Intelligence

- **Instant item search:** Look up any staple across hundreds of past purchases to see how often you buy it and how much you've spent on it.
- **Real price ranges:** Spot the lowest, highest, and average price you've paid for an item across different stores and months.
- **Full purchase timeline:** Expand any product to trace every single trip, store, date, and price paid.

### Calm Spending Insights

- **At-a-glance KPIs:** Track lifetime spend, average spend per trip, and any specific month using the interactive month selector.
- **Visual trends:** Follow your **Monthly Spend Trend** curve, see your **Top Stores** share, and check your **Top 5 Most Purchased Items** leaderboard.

### Built for Real-World Errands

- **Works offline:** Browse your saved receipts, receipt photos, item prices, and dashboard insights even without signal in the supermarket aisle.
- **Offline Outbox:** Uploads, edits, and deletions made offline are safely queued and sync automatically the moment you reconnect.
- **Installable app experience:** Add it straight to your phone or desktop home screen as a progressive web app.
- **Two editorial themes:** Switch anytime between **Warm Parchment Mode** and **Espresso Dark Mode**.
- **Private personal accounts:** Your receipts and analytics live inside your own password-protected account.

---

## How It Works

```text
  1. Upload Photo or PDF   ──▶   2. AI Reads & Organizes   ──▶   3. Search & Track Trends
     Rotate if needed,             Extracts store, date,           Compare item prices,
     or queue multiple             items, discounts & total        filter stores & view charts
```

---

## Quick Start

Want to run your own personal instance locally?

<details>
<summary><strong>Expand local setup steps</strong></summary>

### Prerequisites

- Python 3.10+
- Node.js 18+
- A [Groq API key](https://console.groq.com/) for receipt extraction

### 1. Start the Backend

```bash
cd python
python -m venv ../.venv
# Activate the virtual environment, then install dependencies:
pip install -r requirements.txt
```

Create a `python/.env` file with your API key:

```env
GROQ_API_KEY=your_groq_api_key_here
```

Run the backend server:

```bash
python app.py
```

### 2. Start the Frontend

```bash
cd frontend/budget-tracker
npm install
npm run dev
```

Open `http://localhost:5173` in your browser, register an account, and upload your first receipt.

</details>

---

<div align="center">
  <sub>Crafted with React, Tailwind CSS, Chart.js, Flask, and Groq Vision AI.</sub>
</div>
