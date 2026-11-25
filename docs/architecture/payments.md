# Payments

Noetix sells five plans (Free, Starter $3, Pro $7, Max $15, Ultimate $20 per month). **Whop** is the
first payment provider. Billing code (plans, credits, entitlements) does not know who is paying:
a provider only starts checkouts and turns its webhooks into `SubscriptionEvent`s for
`services/billing/subscriptions.apply_event`.

## Flow

1. Web `/pricing` or `/account/billing`: the user clicks **Upgrade to X**.
2. `POST /api/v1/billing/checkout` `{plan_id}` (signed in). The backend creates a Whop *checkout
   configuration* server-side, with the buyer's id in `metadata`, and returns `checkout_url`.
3. The browser goes to Whop's hosted checkout: card, Apple Pay, Google Pay, PayPal and any local
   methods Whop offers for the buyer's location. whop.com is already approved for Apple Pay, so no
   domain setup is needed.
4. Whop returns the buyer to `/account/billing?checkout=success&plan=<id>`.
5. Whop calls `POST /api/v1/billing/webhooks/whop`. The signature is verified, the delivery is
   recorded in `provider_events` (its `webhook-id` is the key, so retries are no-ops), mapped, and
   applied with `apply_event`. The billing page polls `/billing/me` until the plan changes.

## Code map

```
app/services/payments/
  base.py        PaymentProvider protocol, CheckoutRequest/Session, WebhookDelivery, ResolvedEvent
  registry.py    PROVIDERS = {"whop": WhopProvider}; get_provider(name)
  webhooks.py    claim -> apply -> finish, in separate transactions; user resolution; staleness guard
  reconcile.py   python -m app.services.payments.reconcile [--apply]
  whop/          provider.py (HTTP), webhook.py (signature), mapper.py (event -> SubscriptionEvent)
app/routes/payments.py   POST /billing/checkout, POST /billing/webhooks/{provider}
```

Adding another provider (for example an Egyptian card/wallet processor) is one new package
implementing `PaymentProvider` plus one line in `PROVIDERS`. `subscriptions.provider` already records
which one a user pays through.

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

## Egypt

Whop has **no Egyptian local payment method** (no Fawry, Vodafone Cash, InstaPay, Meeza). Egyptian
buyers pay with an international Visa/Mastercard enabled for online use, Apple Pay, Google Pay or
PayPal, always charged in **USD**. The pricing page defaults to EGP for Egyptian visitors
(`Africa/Cairo` time zone or an `-EG` browser language) with USD as the second line, and a manual
toggle. EGP figures are display-only (`price_egp_monthly` in `catalog.json`, derived from
`settings.egp_per_usd`) and labelled as estimates.

## Configuration

Backend env (`apps/backend/.env.example`): `PAYMENTS_PROVIDER`, `WHOP_API_BASE`, `WHOP_API_KEY`,
`WHOP_ACCOUNT_ID`, `WHOP_WEBHOOK_SECRET`, `WHOP_PLAN_VARIANTS` (JSON, Noetix plan id to Whop `plan_…`),
`WEB_APP_BASE_URL`. Whop sandbox and production share no keys, products or webhooks; never mix them.

### Whop dashboard checklist (do in sandbox first)

1. Create the company; note the `biz_…` id.
2. One product with four **renewal** variants (Starter $3, Pro $7, Max $15, Ultimate $20; 30-day
   period; USD); note each `plan_…` id.
3. Turn on **Accept local currency payments** (adaptive pricing) on the checkout link settings.
4. Create an API key with checkout configuration create and membership read permissions.
5. Add a webhook to `https://<api host>/api/v1/billing/webhooks/whop` for `membership.activated`,
   `membership.updated`, `payment.succeeded`, `payment.failed`. Copy the `ws_…` secret (shown once).
6. Local development: Whop rejects `localhost`; use a tunnel (ngrok, Cloudflare Tunnel).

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
