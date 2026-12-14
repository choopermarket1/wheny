// TEMPORARY admin endpoint (ops only) — applies a Dodo Payments localized price
// (JPY 590) to product pdt_0Ntxxt6KoTPRzCPkOVQ0n, then is deleted immediately.
// Guarded by a sha-256 token check; returns 404 for anything else.

import crypto from "node:crypto";

const BASE = process.env.DODO_API_BASE || "https://live.dodopayments.com";
const PRODUCT = process.env.DODO_PRODUCT_ID || "pdt_0Ntxxt6KoTPRzCPkOVQ0n";
const TOKEN_SHA256 = "f058e7fbcb58415e0f9085bdfcf3b72a2119b3c5d923a4924a19a91831061f1b";

function authed(req) {
  const t = String(req.headers["x-k"] || "");
  if (!t) return false;
  const h = crypto.createHash("sha256").update(t).digest("hex");
  return h === TOKEN_SHA256;
}

async function call(key, path, init) {
  const r = await fetch(BASE + path, {
    ...(init || {}),
    headers: {
      Authorization: "Bearer " + key,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
  });
  const txt = await r.text();
  let body = txt;
  try { body = JSON.parse(txt); } catch (_) { body = txt.slice(0, 800); }
  return { status: r.status, body };
}

function summarizeProduct(p) {
  const b = (p && p.body) || {};
  return {
    http: p && p.status,
    id: b.product_id || b.id || null,
    name: b.name || null,
    pricing_mode: b.pricing_mode === undefined ? "(absent)" : b.pricing_mode,
    price: b.price || null,
    tax_inclusive: b.tax_inclusive,
    adaptive_pricing_enabled: b.adaptive_pricing_enabled,
    is_recurring: b.is_recurring,
  };
}

function summarizeRules(r) {
  const b = (r && r.body) || {};
  const items = Array.isArray(b.items) ? b.items : Array.isArray(b) ? b : [];
  return {
    http: r && r.status,
    count: items.length,
    items: items.map((x) => ({
      id: x.id, amount: x.amount, currency: x.currency, mode: x.mode, country_code: x.country_code || null,
    })),
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!authed(req)) { res.status(404).json({ error: "not_found" }); return; }

  const key = process.env.DODO_API_KEY;
  if (!key) { res.status(503).json({ error: "unconfigured" }); return; }

  const op = String((req.query && req.query.op) || "state");
  const out = { op, base: BASE, product: PRODUCT };

  try {
    if (op === "raw") {
      out.product = await call(key, `/products/${PRODUCT}`);
      out.rules = await call(key, `/products/${PRODUCT}/localized-prices`);
      out.payments_probe = await call(key, `/payments/pay_000000000000000000000000`);
      res.status(200).json(out);
      return;
    }

    if (op === "state") {
      out.product = summarizeProduct(await call(key, `/products/${PRODUCT}`));
      out.rules = summarizeRules(await call(key, `/products/${PRODUCT}/localized-prices`));
      res.status(200).json(out);
      return;
    }

    if (op === "set") {
      const before = await call(key, `/products/${PRODUCT}`);
      out.product_before = summarizeProduct(before);
      const mode = (before.body && before.body.pricing_mode) || null;

      if (mode !== "by_currency") {
        out.patch_mode = summarizeProduct(
          await call(key, `/products/${PRODUCT}`, {
            method: "PATCH",
            body: JSON.stringify({ pricing_mode: "by_currency" }),
          })
        );
        if (out.patch_mode.http !== 200) { res.status(200).json(out); return; }
      }

      const rules = await call(key, `/products/${PRODUCT}/localized-prices`);
      out.rules_before = summarizeRules(rules);
      const items = Array.isArray((rules.body || {}).items) ? rules.body.items : [];
      const jpy = items.find((x) => x && x.currency === "JPY" && !x.country_code) || null;

      if (jpy) {
        out.rule_write = { action: "patch", id: jpy.id, http: (await call(key, `/products/${PRODUCT}/localized-prices/${jpy.id}`, {
          method: "PATCH",
          body: JSON.stringify({ amount: 590 }),
        })).status };
      } else {
        const w = await call(key, `/products/${PRODUCT}/localized-prices`, {
          method: "POST",
          body: JSON.stringify({ currency: "JPY", amount: 590 }),
        });
        out.rule_write = { action: "create", http: w.status, body: w.status === 200 || w.status === 201 ? summarizeRules({ status: w.status, body: { items: [w.body] } }) : w.body };
      }

      out.product_after = summarizeProduct(await call(key, `/products/${PRODUCT}`));
      out.rules_after = summarizeRules(await call(key, `/products/${PRODUCT}/localized-prices`));
      res.status(200).json(out);
      return;
    }

    res.status(400).json({ error: "bad_op" });
  } catch (e) {
    res.status(500).json({ error: "exception", message: String((e && e.message) || e).slice(0, 300) });
  }
}
