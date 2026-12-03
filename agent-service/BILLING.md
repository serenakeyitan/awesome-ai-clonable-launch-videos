# Serena Launch billing

The browsable collection is free. With billing enabled, authenticated MCP calls use the monthly UTC allowance first and then draw from the paid balance. One call can use both balances. Paid credits carry over. Failed tool calls refund the original balances. A free credit from an earlier period expires with that period, even if its refund is recorded later. The credit balance tool and HTTP endpoint show the current UTC period and both available balances.

Set the final allowance and per-tool costs in `BILLING_CONFIG` in `billing.mjs`. Update `site/pricing.html` to match and replace its commercial placeholders before enabling purchases.

## Storage

Migration `0004_billing.sql` runs on `RECORDING_DB`.

| Table | Purpose |
| --- | --- |
| `credit_accounts` | Monthly allowance usage and current paid balance per account |
| `credit_usage` | Free and paid deductions, refunds, and credit grants with an MCP RPC request ID where applicable |
| `credit_grants` | Purchased credit grants keyed by payment reference |
| `animation_entitlements` | Access to all animations or one animation ID, optionally expiring |
| `animation_grant_references` | Processed access grant references retained across renewals and revocations |

Deductions, refunds, and grants each run in a D1 batch. A split charge records one usage row per balance, linked by the RPC ID. If an automatic refund fails, look up the logged `usage_id` and retry `refundCall` for the original user with `{charged:true,id:usage_id}`. A repeated refund only credits the account once.

## Deployment prerequisites

- Apply migration `0004_billing.sql` to the database before enabling billing or granting animation access. Set `BILLING_ENABLED` to `true` only when ready to meter signed-in MCP accounts. The checked-in default is `false`.
- Provision the private R2 bucket `serenatan-launchvideo-animations` for the `ANIMATION_ASSETS` binding. Store files as `animations/<animation-id>/<file>`. Keep public bucket access disabled.
- Set `ANIMATION_ASSET_SECRET` to a high-entropy Worker secret. Download links are bearer links valid for ten minutes. Every download checks the current D1 entitlement, including when credit metering is disabled.
- Publish the catalog data on GitHub main. The service reads each catalog from an immutable main revision. The UI catalog can be absent. The included animation entries are placeholders.

## Payments

`payments.mjs` contains the payment integration point for `POST /launchvideo/agent/billing/webhook`. The stub returns 501, including when `PAYMENT_PROVIDER` is set. A provider implementation should verify the signature over the raw request, map the verified product and customer to a grant, and call `grantCredits` or `grantAnimationAccess` with the provider's event ID as the idempotent reference. Keep grant references unique across providers if more than one is enabled. Use Unix milliseconds for entitlement expiry and omit the expiry for perpetual grants.

| Option | Fit |
| --- | --- |
| Stripe Checkout with webhooks | Sell prepaid credit packs or animation access. A verified payment event adds the purchased balance or entitlement. |
| Lemon Squeezy or Paddle | Merchant-of-record options for selling digital products and handling VAT. Verified webhooks can grant credits or access. |
| Polar | Developer-tool billing with usage-based offerings. Evaluate how its usage reporting maps to the MCP ledger. |
| Stripe usage-based billing | Report usage for later invoicing. Prepaid packs collect payment upfront and fit the existing balance check directly. Postpaid metering would need separate invoicing and credit-limit rules. |
