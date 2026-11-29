# Payments

Noetix sells five plans (Free, Starter $5, Pro $15, Ultimate $26 per month). Two payment providers
serve buyers by region with a single experience per locale:

- **International (`USD`, default outside Egypt): Whop** — monthly auto-renewing subscriptions
  (cards, Apple Pay, Google Pay, PayPal).
- **Egypt (`EGP`, auto-detected via `Africa/Cairo` timezone or `-EG` locale): Paymob Egypt** —
  30-day non-renewing passes via **Intention API + Unified Checkout** (Visa, Mastercard, Meeza,
  and mobile wallets such as Vodafone Cash, Orange Cash, Etisalat Cash, WE Pay).

Billing code (plans, quotas, entitlements) does not know who is paying: each provider only starts
checkouts and turns its webhooks into `SubscriptionEvent`s for `services/billing/subscriptions.apply_event`.

## Flow

1. Web `/pricing` or `/account/billing`: the user clicks **Upgrade to X** (or **Renew now**).
   Locale detection (`detectCurrency()`) picks `EGP` for Egypt and `USD` elsewhere, with no manual toggle
   and no cross-currency or cross-provider copy exposed in the UI.
2. `POST /api/v1/billing/checkout` `{plan_id, currency}` (signed in). The backend routes `EGP` to
   `PaymobProvider` (converting USD to live EGP rounded up to a pound ending in 9 via
   `app.services.billing.fx`) and `USD` to `WhopProvider`, and returns `checkout_url`.
3. The browser goes to the provider's hosted checkout:
   - **Whop:** card, Apple Pay, Google Pay, PayPal.
   - **Paymob:** Unified Checkout (`https://accept.paymob.com/unifiedcheckout/?publicKey=...&clientSecret=...`)
     with all configured `PAYMOB_INTEGRATION_IDS` (local Visa/Mastercard, Meeza, mobile wallets).
4. The provider returns the buyer to `/account/billing?checkout=success&plan=<id>` (Paymob also
   appends `success=true|false`, `pending=true|false`, `error_occured=true|false`).
5. The provider calls `POST /api/v1/billing/webhooks/{provider}` (`whop` or `paymob`). The signature
   is verified, the delivery is recorded in `provider_events`, mapped, and applied with `apply_event`.
   The billing page polls `/billing/me` until the plan/period updates (unless `success=false`).

## Code map

```
app/services/payments/
  base.py        PaymentProvider protocol, CheckoutRequest/Session, WebhookDelivery, ResolvedEvent
  registry.py    PROVIDERS = {"whop": WhopProvider, "paymob": PaymobProvider}; currency routing
  webhooks.py    claim -> apply -> finish, in separate transactions; user resolution; staleness guard
  reconcile.py   python -m app.services.payments.reconcile [--apply] [--provider whop]
  whop/          provider.py (HTTP), webhook.py (Standard Webhooks), mapper.py
  paymob/        provider.py (Intention API), webhook.py (HMAC-SHA512), mapper.py
app/routes/payments.py   POST /billing/checkout, POST /billing/webhooks/{provider}
```

## Event mapping (Whop)

| Whop event | Status / condition | Noetix event |
|---|---|---|
| `membership.activated` | active or trialing, variant mapped | `CREATED` |
| `membership.updated` | active or trialing, variant mapped | `RENEWED` |
| `membership.updated` | `cancel_at_period_end`, or status `canceled` | `CANCELLED` (access until period end) |
| `membership.updated` | `expired` or `completed` | `EXPIRED` |
| `membership.updated` / `payment.failed` | `past_due` | `PAYMENT_FAILED` |
| anything else, unmapped variant, no period | | ignored and recorded |

`apply_event` treats created/upgraded/downgraded/renewed identically (set plan from the variant, mark
active, store the period), so the plan always follows the membership's variant.

**Ordering.** Whop does not guarantee order. A plan-changing event older than the stored billing
period is skipped, and an event about a membership other than the stored one cannot expire it.

**Identity.** Resolved in order: `metadata.noetix_user_id` (set server-side only), the stored
`provider_subscription_id`, the stored `provider_customer_id`. If none match the event is recorded as
`ignored` and answered 200 (a 4xx would make Whop retry for ~71 hours and then disable the endpoint).

**Failures.** An exception while applying answers 500 so Whop retries; the failure and payload are in
`provider_events` (`status = 'failed'`) and the retry is processed again.

## Plan changes

**Early renewal and upgrades go through a new checkout.** A subscriber may buy their own plan again
("Renew now", typically after an allowance runs out) or any dearer plan while the current one still
runs. The new membership starts a fresh billing period, which resets every allowance. When its
webhook is applied, `superseded_membership` finds the old membership and `apply_delivery` cancels it
at Whop *inside the same transaction*: if Whop cannot be reached the delivery fails, rolls back and
is retried, so nobody is left paying for two memberships. Days left on the old period are not
carried over (the web app says so). A late event from the replaced membership is ignored by
`stale_reason`, because its period started before the replacement's.

**Downgrades** while the plan still renews are refused at checkout (`409 downgrade_via_subscription`)
and go through the Whop subscription page (`/billing/me` -> `subscription.manage_url`), so the time
already paid for is kept. A user whose plan is cancelled or ending can buy any plan. Whether Whop's
manage page offers an in-place plan switch has not been verified; upgrades no longer depend on it.

## Event mapping (Paymob)

| Paymob transaction (`obj`) | Condition | Noetix event |
|---|---|---|
| `TRANSACTION` | `is_refunded=true` or `is_voided=true` | `EXPIRED` (`provider_subscription_id=txn_<id>`) |
| `TRANSACTION` | `success=true`, `pending=false`, `error_occured=false`, `currency=EGP`, valid amount & plan | `CREATED` (`cancel_at_period_end=true`, `period_end = created_at + PAYMOB_PASS_DAYS`) |
| `TRANSACTION` | `pending=true`, `success=false`, `error_occured=true`, currency/amount mismatch | ignored and recorded |

**Composite delivery id.** Paymob transaction callbacks use `txn:<tx_id>:<state>` (`paid`, `refunded`,
`voided`, `pending`, `failed`) as the `provider_events` primary key so a subsequent refund webhook for
an already-applied transaction is processed rather than treated as a duplicate.

**HMAC-SHA512 verification.** `paymob/webhook.py` reads `hmac` from query parameters (`?hmac=...`) or
JSON body and verifies the SHA-512 HMAC across the 20 ordered Transaction Processed fields.

**Silent cross-provider superseding.** If a user previously held an auto-renewing Whop subscription and
later purchases via Paymob (or vice versa), `superseded_subscription` cancels the old recurring
subscription inside the webhook transaction so the buyer is never double-charged, and `provider_manage_url`
is updated or cleared accordingly.

## Egypt (Paymob)

Egyptian buyers (`Africa/Cairo` timezone or `-EG` browser language) see **EGP only** and pay through
Paymob Unified Checkout using local Visa/Mastercard, Meeza, and mobile wallets (Vodafone Cash, Orange
Cash, Etisalat Cash, WE Pay). EGP prices are computed per request from the live USD/EGP rate
(`app.services.billing.fx`) rounded up to a pound ending in 9, and converted to piasters (`amount_minor`).
Purchases activate the plan for `PAYMOB_PASS_DAYS` (default 30) with `cancel_at_period_end=true`
(non-renewing pass).

### Paymob dashboard checklist (do in Test Mode first)

1. Sign in to [Paymob Egypt Dashboard](https://accept.paymob.com/) and toggle **Test Mode**.
2. Copy **Secret Key** (`egy_sk_test_...`), **Public Key** (`egy_pk_test_...`), and **HMAC Secret**
   from **Settings → Account Info**.
3. Open **Developers → Payment Integrations** and note each integer **Integration ID** (Online Card /
   Meeza, Mobile Wallet). Put them in `PAYMOB_INTEGRATION_IDS=[...]`.
4. Set callbacks on each integration:
   - **Transaction Processed Callback (Webhook):** `https://<api host>/api/v1/billing/webhooks/paymob`
   - **Transaction Response Callback (Redirect):** `https://<web host>/account/billing`
5. Local development: Paymob cannot reach `localhost`; use a tunnel (ngrok, Cloudflare Tunnel) and set
   `API_PUBLIC_BASE_URL` to the tunnel origin.

## Configuration

Backend env (`apps/backend/.env.example`): `PAYMENTS_PROVIDER`, `PAYMENTS_PROVIDER_USD`,
`PAYMENTS_PROVIDER_EGP`, `API_PUBLIC_BASE_URL`, `WHOP_API_BASE`, `WHOP_API_KEY`, `WHOP_ACCOUNT_ID`,
`WHOP_WEBHOOK_SECRET`, `WHOP_PLAN_VARIANTS`, `PAYMOB_API_BASE`, `PAYMOB_SECRET_KEY`,
`PAYMOB_PUBLIC_KEY`, `PAYMOB_HMAC_SECRET`, `PAYMOB_INTEGRATION_IDS`, `PAYMOB_PASS_DAYS`,
`WEB_APP_BASE_URL`. Never mix sandbox/test and live keys.

### Whop dashboard checklist (do in sandbox first)

1. Create the company; note the `biz_…` id.
2. One product with four **renewal** variants (Starter $3, Pro $7, Max $15, Ultimate $20; 30-day
   period; USD); note each `plan_…` id.
3. Turn on **Accept local currency payments** (adaptive pricing) on the checkout link settings.
4. Create an API key with checkout configuration create, membership read **and `membership:cancel`** permissions.
   Without `membership:cancel` every upgrade webhook answers 500 (the buyer stays on the old plan and keeps
   both memberships) and deleting a paid account fails. Seen on the sandbox key on 2026-11-29.
5. Add a webhook to `https://<api host>/api/v1/billing/webhooks/whop` for `membership.activated`,
   `membership.updated`, `payment.succeeded`, `payment.failed`. Copy the `ws_…` secret (shown once).
6. Local development: Whop rejects `localhost` webhooks; use a tunnel (ngrok, Cloudflare Tunnel). It also
   rejects a non-https checkout `redirect_url`, so the API leaves it out when the website is on http.

## Known gaps to verify against a real sandbox delivery

- **HMAC key derivation.** Whop's docs do not say whether the key is the literal `ws_…` text or its
  base64-decoded remainder. `whop/webhook.py` accepts either; drop the other once confirmed.
- **Metadata on memberships.** Docs confirm metadata reaches payments, not explicitly memberships.
  The stored-membership and customer-id fallbacks cover a miss, but the first purchase relies on it.
- **Payload shapes.** Membership fields follow Whop's REST Membership object; the webhook schema was
  not published. `payment.*` events are read defensively (`membership_id` or `membership.id`).
- **Seller payout** to an Egyptian bank account is not covered by Whop's public docs.

## Operations

Whop disables a webhook endpoint after 72 hours of failures and does not resend that window. The API
reconciles every subscription against Whop once a day and deletes expired `auth_rate_limits` rows
every hour (`app.services.maintenance`, on by default in production; `RUN_MAINTENANCE_JOBS` turns it
on or off). One worker runs each tick under an advisory lock. After an outage you can still run
`python -m app.services.payments.reconcile` (dry run) and `--apply` by hand.
