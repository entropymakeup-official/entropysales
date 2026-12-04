# Invoice number with country code (CEO decision 2026-12-05)

- Customer code: `[country 2]-[abbr 2~4]`, e.g. `JP-ABC`. Country is the ISO alpha-2 of the main sales region; house rules: United Kingdom `UK`, Middle East `ME`, Global `GL`.
- New invoice number: `[customer code]-[order date YYYYMMDD]-[NN]`, NN from `01`, always present, counted per customer code + order date (`100` after 99).
- Issued numbers are never renamed; editing keeps the number. Old-shape numbers never collide with or shift the new sequence.

## Install order

1. SQL (after `invoice-number-allocation.sql` and `request-revisions.sql`): `sql/invoice-number-country-code.sql`, one transaction.
   - Replaces `approval_private.allocate_invoice_numbers`: for a new `auto_number` invoice with a valid `order_date` the server ignores the client candidate and assigns the smallest free NN (confirmed + pending + same batch). Explicit/custom numbers, edits, the lock, conflicts and the `UNK` fallback are unchanged. An invalid date keeps the old validation path (no number is invented).
   - Prefixes existing `customers.code` with the ISO country (inline mapping, idempotent). A customer with a code whose country is outside the mapping aborts the install. Only the `require_change_approval` trigger is disabled during the UPDATE and re-enabled.
   - No server validation restricts `customers.code` or invoice `no` format/length (`check_values` only requires non-empty).
2. Static files (`app.js`, `index.html`).

Client: `genInvNo` proposes the same shape (RAW entry, RAW Excel, invoice Excel, manual modal; the manual modal fills the number once customer and order date are set and now sends `auto_number`). The customer form validates `^[A-Z]{2}-[A-Z0-9]{2,4}$` for new or changed codes only.
