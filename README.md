# GymConnect Backend

Backend API for **GymConnect**, a multi-tenant gym management platform (modular monolith).
Node.js · TypeScript (strict) · Express 5 · PostgreSQL · Prisma 7 · Zod · Pino · Swagger · Vitest.

> **Status: Phase 14 (production hardening and deployment), the last phase.** Authentication (Phase 2); gyms, branches,
> per-gym staff roles, central tenant authorization and PostgreSQL Row-Level Security (Phase 3);
> staff HR profiles and a trainer directory (Phase 4); membership plans with GST (Phase 5);
> members, subscriptions, freezes and the member app's "my memberships" (Phase 6a); PT packages,
> PT credits and session logging, assigned trainers and the trainer's "my clients" (Phase 6b);
> member check-in at the desk or by rotating QR code, with access rules and overrides (Phase 7);
> payments, installments, dues, refunds and numbered GST receipts (Phase 8); expenses with
> categories and a front-desk petty-cash limit, staff salaries and PT commission payouts (Phase 9);
> notifications by email, push and in-app inbox, with reminders, digests and a queue (Phase 10);
> owner/manager reports: dashboard, collections, profit and loss, GST, memberships and churn, plan
> mix, attendance, inactive members and trainers, as JSON or CSV (Phase 11); what gyms pay
> GymConnect: tiers with limits and features, free trial, GST invoices paid offline, grace and
> read-only after a lapse (Phase 12); public gym discovery (search by text, city, distance and
> filters on opt-in branch listings), enquiries and trial requests, and a leads inbox (Phase 13);
> Docker images, a one-server Compose stack behind Caddy (HTTPS), liveness/readiness probes,
> Redis-backed rate limits, daily verified backups with a tested restore, optional Sentry error
> tracking, and a GitHub Actions pipeline (Phase 14).

## Requirements

- Node.js **22+** (`.nvmrc` is provided)
- PostgreSQL 16 (via Docker or Homebrew, see below)

## Run on macOS (Terminal)

### 1. Install tools (once)

```bash
# Homebrew (skip if `brew --version` already works)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Node 22 (either of these)
brew install node@22 && brew link --overwrite --force node@22
# or: brew install nvm  (then follow its shell setup)  &&  nvm install   # reads .nvmrc

node -v   # should print v22.x
```

### 2. Start PostgreSQL

**Option A - Docker Desktop** (install from docker.com, open it once, then):

```bash
cp .env.example .env          # see step 3 first: set POSTGRES_PASSWORD before starting
docker compose up -d          # PostgreSQL, Redis (queue) and Mailpit (catches dev email)
docker compose exec postgres createdb -U gymconnect gymconnect_test   # database for tests
```

**Option B - Homebrew PostgreSQL**

```bash
brew install postgresql@16
brew services start postgresql@16
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"

psql postgres -c "CREATE ROLE gymconnect LOGIN CREATEDB PASSWORD 'choose-a-password';"
createdb -O gymconnect gymconnect
createdb -O gymconnect gymconnect_test
```

### 3. Configure environment

```bash
cp .env.example .env
openssl rand -hex 32     # run three times; one value each for the two JWT secrets and CHECK_IN_CODE_SECRET
open -e .env             # edit: JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, CHECK_IN_CODE_SECRET, DB password
```

The password inside `DATABASE_URL` must match `POSTGRES_PASSWORD` (Docker) or the role password
(Homebrew). `.env` is git-ignored; never commit it. Optionally add `TEST_DATABASE_URL` pointing at
`gymconnect_test` so the database tests run.

### 4. Install and start

```bash
npm install                # also runs `prisma generate`
npm run db:deploy          # apply migrations (as MIGRATION_DATABASE_URL, the owner role)
npm run db:create-app-user # create the restricted API role named in DATABASE_URL
npm run dev                # http://localhost:4000, restarts on file changes
npm run worker             # second terminal: sends notifications, runs reminders (needs Redis)
```

### 5. Try it

```bash
curl -i http://localhost:4000/api/v1/health
open http://localhost:4000/api-docs
```

Expected health response (HTTP 200, or 503 with `"status":"degraded"` when the database is down):

```json
{
  "data": {
    "status": "ok",
    "database": "up",
    "version": "0.1.0",
    "timestamp": "2026-11-17T05:30:00.000Z"
  }
}
```

## Database roles (Row-Level Security)

The API must **not** connect as the table owner or a superuser: those roles bypass Row-Level
Security, which silently disables the database half of tenant isolation.

| Variable                 | Role                                         | Used by                                |
| ------------------------ | -------------------------------------------- | -------------------------------------- |
| `MIGRATION_DATABASE_URL` | Owner (e.g. the `POSTGRES_USER` from Docker) | `prisma migrate`, `db:create-app-user` |
| `DATABASE_URL`           | Restricted login role in `gymconnect_app`    | The API; may only read/write rows      |

`npm run db:create-app-user` creates (or re-passwords) the `DATABASE_URL` user and makes it a member
of `gymconnect_app`, which the migrations create and grant. At startup the API checks its role: if
it could bypass RLS it **refuses to start in production** and logs an error in development.

**Upgrading an existing Phase 2 setup:** rename your current `DATABASE_URL` to
`MIGRATION_DATABASE_URL`, add a new `DATABASE_URL` with a new user name and password, then run
`npm run db:deploy && npm run db:create-app-user`. For tests, do the same with
`TEST_MIGRATION_DATABASE_URL` / `TEST_DATABASE_URL` (the suite creates the test API role itself).

## Multi-tenancy

- Gym-scoped routes live under `/api/v1/gyms/:gymId/...`. The `:gymId` only **selects** a gym.
- `requireGymPermission('<permission>')` loads the caller's staff row for that gym on every
  request. Not staff (or revoked) → `404 GYM_NOT_FOUND`; gym suspended → `403 GYM_SUSPENDED`; role
  lacks the permission → `403 INSUFFICIENT_ROLE`. It sets `req.tenant` (`getTenant(req)`).
- Tenant tables (`gym_branches`, `gym_staff`, `gym_staff_branches`, `staff_profiles`,
  `trainer_profiles`, `trainer_branches`, `membership_plans`, `membership_plan_branches`,
  `members`, `member_subscriptions`, `subscription_freezes`, `pt_packages`, `pt_credits`,
  `pt_sessions`, `check_ins`, `payments`, `receipt_sequences`, `expense_categories`, `expenses`,
  `gym_notification_settings`, `notifications`, `notification_deliveries`, and every future one) have
  RLS FORCEd on. Query them only inside `withTenant()` / `withUserContext()`
  (`src/config/tenancy.ts`); their repositories require a `TenantDb`, so forgetting is a compile
  error. Outside that context they return no rows.
- Roles are fixed: `OWNER > MANAGER > RECEPTIONIST = TRAINER`. Permissions per role are in
  `src/modules/roles/roles.permissions.ts` (also served at `GET /api/v1/roles`). Staff can only
  manage roles ranked below their own (owners can manage anyone); the last owner cannot be removed.
- Staff can be limited to branches (`branchIds`); `null` means all branches.
- Platform admins (`/api/v1/admin`) have no implicit access to any gym's data.

## Staff profiles and trainers

- **Staff HR profile** (`GET|PATCH /gyms/:gymId/staff/:staffId/profile`): job title, employee
  code (unique per gym), joined/left dates (`YYYY-MM-DD`), emergency contact, notes. Anyone can
  read their own; reading or editing anyone else's needs `staff:hr` (OWNER, MANAGER) plus the usual
  seniority and branch rules. Salary is deliberately not stored here (it arrives with Expenses).
- **Trainers are staff.** Any active staff member (usually role `TRAINER`) can have a trainer
  profile: bio, experience, specializations, certifications, languages, branches, `isPublic`.
  - `GET /gyms/:gymId/trainers?specialization=YOGA&branchId=...` - the directory (`trainers:read`,
    every role). Branch-restricted staff see only trainers at their branches.
  - `GET|POST|PATCH|DELETE /gyms/:gymId/staff/:staffId/trainer-profile`. Creating, deleting and
    editing someone else's profile need `trainers:manage` (OWNER, MANAGER). A trainer may edit
    their own bio, experience, specializations, certifications and languages; branches and
    `isPublic` stay with managers (`403 TRAINER_FIELDS_RESTRICTED`).
  - Trainer branches must lie within the staff member's branch access; narrowing that access
    drops trainer branches outside it automatically.
  - `isPublic` is stored now and used by gym discovery (Phase 13); nothing is public yet.
- Personal-training packages and assigned trainers: see [Personal training](#personal-training).

## Membership plans

- `GET|POST /gyms/:gymId/plans`, `GET|PATCH /gyms/:gymId/plans/:planId`. Every role can read
  plans (`plans:read`); only OWNER and MANAGER can create or change them (`plans:manage`).
- Terms: `durationValue` + `durationUnit` (`DAY` up to 3650, `MONTH` up to 120), `pricePaise` and
  `admissionFeePaise` (**GST included**, integer paise), `gstRateBps` (1800 = 18%; 0 if the gym
  does not charge GST), `sessionLimit` (null = unlimited), `ptSessionsIncluded`, and a freeze
  allowance (`freezeDaysAllowed` + `freezeCountAllowed`, both 0 or both set).
- Responses include `taxBreakdown` (taxable value + GST in each amount), computed with
  `splitInclusiveGst()` in `src/utils/money.ts`; the parts always add up to the amount exactly.
  The gym sets its own GST rate; confirm the applicable rate with an accountant.
- `branchIds: null` = valid at every branch. Branch-restricted staff see gym-wide plans and plans
  at their branches, and (as managers) can only create or change plans limited to their branches.
- Plans are never deleted: `PATCH {"status":"ARCHIVED"}` stops selling one, `"ACTIVE"` restores
  it. Names are unique per gym ignoring case (archived included). At most 100 active plans.
- Edits affect future sales only: subscriptions (Phase 6) copy the plan's terms when sold.
  Session limits and branch limits are enforced at check-in (see [Attendance](#attendance)).

```bash
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/plans -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Quarterly Unlimited","durationValue":3,"durationUnit":"MONTH","pricePaise":499900,"admissionFeePaise":50000,"gstRateBps":1800,"freezeDaysAllowed":15,"freezeCountAllowed":2}'
curl -s "localhost:4000/api/v1/gyms/$GYM_ID/plans?branchId=$BRANCH_ID" -H "Authorization: Bearer $TOKEN"
curl -s -X PATCH localhost:4000/api/v1/gyms/$GYM_ID/plans/$PLAN_ID -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"status":"ARCHIVED"}'
```

```bash
STAFF_ID=...   # from GET /gyms/$GYM_ID/staff
curl -s -X PATCH localhost:4000/api/v1/gyms/$GYM_ID/staff/$STAFF_ID/profile -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"jobTitle":"Head Coach","employeeCode":"IT-007","joinedOn":"2026-01-15"}'
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/staff/$STAFF_ID/trainer-profile -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"bio":"Strength coach","experienceYears":8,"specializations":["STRENGTH_TRAINING"],"languages":["en","hi"],"branchIds":["'$BRANCH_ID'"]}'
curl -s "localhost:4000/api/v1/gyms/$GYM_ID/trainers?specialization=STRENGTH_TRAINING" -H "Authorization: Bearer $TOKEN"
```

```bash
# Create a gym (requires a verified email); you become its OWNER
curl -s -X POST localhost:4000/api/v1/gyms -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Iron Temple","branch":{"name":"Kothrud","addressLine1":"12 Karve Road","city":"Pune","state":"Maharashtra","postalCode":"411038"}}'
curl -s localhost:4000/api/v1/gyms/mine -H "Authorization: Bearer $TOKEN"
# Add an existing user as staff, limited to one branch
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/staff -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"email":"trainer@example.com","role":"TRAINER","branchIds":["'$BRANCH_ID'"]}'
```

## Members and subscriptions

- **Members** (`/gyms/:gymId/members`) are the gym's own records: name, E.164 phone, optional
  email, home branch, and a per-gym member number. No app account is needed. Members are archived
  (`PATCH {"status":"ARCHIVED"}`), never deleted, and not while a subscription is running.
  `members:read` / `members:write`: OWNER, MANAGER, RECEPTIONIST (trainers use
  `/my-clients`). Branch-restricted staff see members whose home branch is one of theirs.
- **App accounts:** `POST /members/:memberId/account-link` links the _verified_ GymConnect account
  that uses the member's email. The member app then lists it at `GET /api/v1/users/me/memberships`
  (no staff notes, discount reasons or staff ids), and the member can unlink with
  `DELETE /api/v1/users/me/memberships/:memberId`. Those reads run with only the user in context;
  `member_self_read` RLS policies expose just their own rows (never inside a gym context).
- **Selling** (`POST /members/:memberId/subscriptions`, `subscriptions:write`) copies the plan's
  terms, so plan edits never change sold subscriptions. Without `startDate` it starts the day after
  the member's current subscription ends (a renewal) or today. The admission fee applies to a
  member's first live subscription. Subscriptions of one member never overlap (checked under a row
  lock, and by a PostgreSQL exclusion constraint). Discounts need a reason; above 10% they need
  `discounts:unlimited` (OWNER, MANAGER). Payment is recorded in Phase 8.
- **Dates** are calendar dates (`YYYY-MM-DD`, inclusive) in the selling branch's time zone.
  A 1-month plan from 15 Jan ends 14 Feb; from 31 Jan it ends on the last day of February.
  Status (`UPCOMING`, `ACTIVE`, `FROZEN`, `EXPIRED`, `CANCELLED`) is computed from the dates.
- **Freezes** (`POST /subscriptions/:id/freezes`): only after the subscription starts, never in the
  past, within the plan's freeze days and count. Each frozen day extends the subscription and any
  queued renewal. `DELETE /subscriptions/:id/freezes/:freezeId` ends a freeze early and returns
  the unused days. **Cancelling** (`POST /subscriptions/:id/cancel`) needs `subscriptions:cancel`.

```bash
MEMBER_ID=$(curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/members -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"fullName":"Asha Patil","phone":"+919876543210","email":"asha@example.com","homeBranchId":"'$BRANCH_ID'"}' | jq -r .data.id)
SUB_ID=$(curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/members/$MEMBER_ID/subscriptions -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"planId":"'$PLAN_ID'","discountPaise":10000,"discountReason":"Festival offer"}' | jq -r .data.id)
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/subscriptions/$SUB_ID/freezes -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"days":7,"reason":"Travelling"}'
curl -s "localhost:4000/api/v1/gyms/$GYM_ID/members?search=asha" -H "Authorization: Bearer $TOKEN"
```

## Personal training

- **PT packages** (`/gyms/:gymId/pt-packages`) are a gym-wide catalog separate from membership
  plans: session count, validity days, price incl. GST. Same permissions and rules as plans
  (`plans:read` / `plans:manage`; archived, never deleted; at most 100 active; unique names).
  Branch-restricted managers cannot manage them.
- **PT credits** are what a member holds: `POST /members/:memberId/pt-credits` sells a package
  (`subscriptions:write`; same discount rules as subscriptions), valid from `startDate` for the
  package's validity. A plan's included PT sessions become a credit with
  `POST /subscriptions/:id/pt-credit`; that credit follows the subscription's dates, freezes and
  cancellation. Each credit has one trainer (active staff with a trainer profile, working at the
  branch); `PATCH /pt-credits/:id` changes it, and past sessions keep who delivered them.
  `POST /pt-credits/:id/cancel` needs `subscriptions:cancel`.
- **Sessions** are logged after they happen (no booking): `POST /pt-credits/:id/sessions` by the
  credit's own trainer, or by OWNER/MANAGER (`pt:manage`); anyone else gets `404`. Dates must be
  within the last 7 days, inside the validity and not on a frozen day. The counter is decremented
  atomically, so concurrent logging can never overdraw a credit (`409 NO_SESSIONS_LEFT`); the
  database also refuses `sessions_used > sessions_total`. Managers void mistakes
  (`.../sessions/:sessionId/void`), which gives the session back.
- **Assigned trainer** (`PUT /members/:memberId/assigned-trainer`, `members:write`): one per member,
  independent of PT; `null` unassigns. It is cleared when the trainer leaves the gym or loses their
  trainer profile. A member with unused PT cannot be archived (`409 MEMBER_HAS_ACTIVE_PT`).
- **Trainers** see `GET /gyms/:gymId/my-clients` (and `/my-clients/:memberId`): members assigned to
  them or with open PT credits with them, limited to name, member number, phone, gender, age,
  membership status and their own PT credits (no prices). No email, address, date of birth,
  emergency contact, notes or payments.
- The member app's `GET /users/me/memberships` includes each membership's PT credits: trainer name,
  sessions left, validity and session dates (no prices or trainer notes).

```bash
PKG_ID=$(curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/pt-packages -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"10 PT sessions","sessionCount":10,"validityDays":45,"pricePaise":1000000,"gstRateBps":1800}' | jq -r .data.id)
CREDIT_ID=$(curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/members/$MEMBER_ID/pt-credits -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"packageId":"'$PKG_ID'","trainerStaffId":"'$TRAINER_STAFF_ID'"}' | jq -r .data.id)
# As the trainer:
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/pt-credits/$CREDIT_ID/sessions -H "Authorization: Bearer $TRAINER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"notes":"Upper body"}'
curl -s localhost:4000/api/v1/gyms/$GYM_ID/my-clients -H "Authorization: Bearer $TRAINER_TOKEN"
```

## Attendance

- **Front desk** (`POST /gyms/:gymId/check-ins {memberId, branchId}`, `attendance:write`: OWNER,
  MANAGER, RECEPTIONIST). `GET /check-ins/eligibility?memberId&branchId` shows the decision first.
- **Self check-in:** a screen at the branch (signed in as desk staff) shows
  `GET /check-ins/code?branchId=` as a QR code and fetches a new one at `refreshAt` (every 30 s).
  The member app sends it to `POST /api/v1/users/me/check-ins {code}`. Codes are HMAC-signed with
  `CHECK_IN_CODE_SECRET` and accepted for at most 60 s; the gym and branch come from the signed code,
  and the member is the caller's own linked record there (`404 NOT_A_MEMBER`).
- **Rules** (same for both, in the branch's time zone): one check-in per member per day (also a
  database constraint), a running subscription (not upcoming, expired or frozen), the plan's branch
  limit as it was when sold (`allowedBranchIds` on the subscription), and its session limit (every
  live check-in counts; `sessionsUsed` on subscriptions). A refusal answers `409` with the reason as
  the code (`NO_MEMBERSHIP`, `MEMBERSHIP_EXPIRED`, `MEMBERSHIP_FROZEN`, `BRANCH_NOT_INCLUDED`,
  `SESSION_LIMIT_REACHED`, ...) and `details[0].canOverride`.
- **Overrides:** OWNER/MANAGER (`attendance:manage`) send `overrideReason` to let the member in
  anyway; the refusal and reason are recorded. Archived members cannot be overridden.
- **History:** `GET /check-ins` (`attendance:read`; filter by branch, member, dates, `status`),
  limited to the caller's branches. `POST /check-ins/:id/void` (`attendance:manage`) keeps the record
  but stops it counting. The member app lists its own visits at `GET /api/v1/users/me/check-ins`.

```bash
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/check-ins -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"memberId":"'$MEMBER_ID'","branchId":"'$BRANCH_ID'"}'
CODE=$(curl -s "localhost:4000/api/v1/gyms/$GYM_ID/check-ins/code?branchId=$BRANCH_ID" \
  -H "Authorization: Bearer $TOKEN" | jq -r .data.code)
# As the member (linked app account):
curl -s -X POST localhost:4000/api/v1/users/me/check-ins -H "Authorization: Bearer $MEMBER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"code":"'$CODE'"}'
```

## Payments

- Staff **record** money received (no payment gateway yet): `POST /gyms/:gymId/payments` with
  `subscriptionId` or `ptCreditId`, `amountPaise`, `method` (CASH, UPI, CARD, BANK_TRANSFER, CHEQUE,
  OTHER), optional `reference`, `note`, `paidAt` (up to 30 days back). `payments:collect`: OWNER,
  MANAGER, RECEPTIONIST.
- **Installments:** any number of payments per sale. Every subscription and PT credit shows
  `amountPaidPaise`, `amountDuePaise` and `paymentStatus` (UNPAID, PARTIALLY_PAID, PAID, CANCELLED).
  A sale can never be overpaid (`409 AMOUNT_EXCEEDS_DUE`): the balance changes by atomic updates and
  the database checks `0 <= paid <= total`. `GET /gyms/:gymId/dues` lists what is still due.
- **Receipts:** every payment gets a gapless number per gym and Indian financial year, e.g.
  `IT/2026-27/000123` (refunds have their own series, `IT/RF/2026-27/000004`).
  `GET /payments/:id/receipt` returns it ready to print, with the GST contained in the amount. The
  gym's `legalName`, `gstin` (checked) and `receiptPrefix` are set with `PATCH /gyms/:gymId` (OWNER)
  and copied onto each receipt when issued.
- **Refunds and voids** (`payments:manage`: OWNER, MANAGER): `POST /payments/refunds` (up to what
  was paid, with a reason; also for cancelled sales) and `POST /payments/:id/void` for mistakes. Voided
  entries keep their receipt numbers.
- `GET /payments` lists payments at the caller's branches with day-end totals (collected, refunded,
  net). Members see their own receipts at `GET /api/v1/users/me/payments` (no staff notes).
- Sales made before this phase start unpaid.

```bash
curl -s -X PATCH localhost:4000/api/v1/gyms/$GYM_ID -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"legalName":"Iron Temple Fitness LLP","gstin":"27AAPFU0939F1ZV","receiptPrefix":"IT"}'
PAY_ID=$(curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/payments -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"subscriptionId":"'$SUB_ID'","amountPaise":50000,"method":"UPI","reference":"UPI-4242"}' | jq -r .data.id)
curl -s localhost:4000/api/v1/gyms/$GYM_ID/payments/$PAY_ID/receipt -H "Authorization: Bearer $TOKEN"
curl -s localhost:4000/api/v1/gyms/$GYM_ID/dues -H "Authorization: Bearer $TOKEN"
```

## Expenses and payroll

- **Categories** (`GET/POST /gyms/:gymId/expense-categories`, `PATCH .../:categoryId`): every gym
  starts with Rent, Electricity, Equipment, Maintenance, Marketing, Supplies, Salaries, Trainer
  commission and Other. Salaries and Trainer commission are system categories: they hold payouts
  only and cannot be archived. Managing categories needs `expenses:manage` and access to all branches.
- **Expenses** (`POST /gyms/:gymId/expenses`, `expenses:write`): branch, category, `amountPaise`
  (GST included), optional `gstPaise` from the supplier's bill, `method`, `payee`, `description`,
  `reference`, `paidAt` (up to 30 days back). The front desk (RECEPTIONIST) is capped per expense at
  the gym's `pettyCashLimitPaise` (default Rs 2,000; set with `PATCH /gyms/:gymId`), `403
PETTY_CASH_LIMIT`. `GET /expenses` lists with live totals: the front desk sees only what they
  recorded; managers see everything at their branches except payouts to managers and owners; owners
  see everything. Voids (`POST /expenses/:id/void`) need `expenses:manage`.
- **Pay** (`GET/PUT /gyms/:gymId/staff/:staffId/pay`): monthly salary and PT commission per session.
  Set with `payroll:manage` (OWNER, MANAGER) for staff ranking below you within your branches; never
  your own unless you are an owner. Anyone can read their own. Not part of the HR profile.
- **Payroll** (`GET /payroll?month=YYYY-MM`): everyone you may pay who was employed during the
  month, with salary, paid, due and status (UNPAID, PARTIALLY_PAID, PAID, OVERPAID, NOT_DUE). The
  full salary is due for any part of a month (no proration). **PT commission**
  (`GET /pt-commission?month=`): sessions delivered (not voided) per trainer; each session keeps the
  trainer's rate from when it was logged. Payouts: `POST /payroll/salary-payouts` and
  `POST /payroll/commission-payouts` record expenses in the system categories. `GET /my-pay?month=`
  shows any staff member their own.
- PT sessions logged before this phase carry no commission.

```bash
RENT_ID=$(curl -s localhost:4000/api/v1/gyms/$GYM_ID/expense-categories -H "Authorization: Bearer $TOKEN" | jq -r '.data[] | select(.name=="Rent") | .id')
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/expenses -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"branchId":"'$BRANCH_ID'","categoryId":"'$RENT_ID'","amountPaise":4500000,"method":"BANK_TRANSFER","description":"Rent, December"}'
curl -s -X PUT localhost:4000/api/v1/gyms/$GYM_ID/staff/$STAFF_ID/pay -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"monthlySalaryPaise":2500000,"ptSessionRatePaise":30000}'
curl -s "localhost:4000/api/v1/gyms/$GYM_ID/payroll?month=2026-12" -H "Authorization: Bearer $TOKEN"
curl -s -X POST localhost:4000/api/v1/gyms/$GYM_ID/payroll/salary-payouts -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"staffId":"'$STAFF_ID'","month":"2026-12","amountPaise":2500000,"method":"BANK_TRANSFER","branchId":"'$BRANCH_ID'"}'
```

## Notifications

- **Channels:** an in-app inbox (every notification), email over SMTP and push through Firebase
  Cloud Messaging. Only members with a linked app account are notified; staff get digests.
- **What is sent:**
  - receipts and refund vouchers (always; they ignore opt-outs);
  - PT sessions logged or voided;
  - desk check-ins (off by default: "your membership was used");
  - membership ending in N days, and ended;
  - money still due, every N days;
  - a daily or weekly (Monday) digest for owners and managers: memberships ending, money due,
    last month's unpaid salaries, within their branches.
- **Gym settings** (`GET/PATCH /gyms/:gymId/notification-settings`, `notifications:manage`): each
  switch, reminder days, dues interval, digest frequency and the local hour reminders go out
  (default 9:00 in each branch's time zone). `GET /gyms/:gymId/notifications` lists what members
  were sent, with email/push delivery status.
- **Member app** (`/users/me/notifications`): the inbox with `unreadCount`, `POST /:id/read`,
  `POST /read-all`, `GET/PATCH /preferences` (email / push opt-out for reminders and activity),
  `POST /push-devices` after sign-in and `POST /push-devices/unregister` on sign-out.
- **How it works:** the notification and one delivery per channel are written in the same
  transaction as the payment, session or check-in (an outbox), then queued in Redis (BullMQ).
  `npm run worker` sends them, retries failures (1, 4, 16, 64 minutes; FAILED after 5 attempts),
  sweeps every 15 seconds for anything whose job was lost, and runs reminders hourly. Reminders are
  deduplicated, so reruns never send twice. The API works without Redis; deliveries then wait for
  the worker. Inbox entries older than `NOTIFICATION_RETENTION_DAYS` (180) are deleted.
- **Configuration:** `REDIS_URL`; `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
  `SMTP_PASSWORD`, `EMAIL_FROM` (Redis, SMTP host and a real sender are required in production);
  `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` (optional). Without SMTP or FCM in
  development, email and push are written to the log. Locally, Mailpit catches email at
  http://localhost:8025 (`SMTP_HOST=localhost`, `SMTP_PORT=1025`).

```bash
curl -s localhost:4000/api/v1/users/me/notifications -H "Authorization: Bearer $MEMBER_TOKEN"
curl -s -X PATCH localhost:4000/api/v1/gyms/$GYM_ID/notification-settings -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"expiryReminderDays":[7,3,1],"staffDigest":"DAILY","checkInNotice":true}'
curl -s -X POST localhost:4000/api/v1/users/me/notifications/push-devices -H "Authorization: Bearer $MEMBER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"token":"<FCM registration token>","platform":"ANDROID"}'
```

## Reports

`GET /gyms/:gymId/reports/<name>`, permission `reports:read` (OWNER, MANAGER). Figures are computed
live from the records (no snapshots), within the caller's branches; `?branchId=` narrows to one.

| Report             | What it shows                                                                                                                      | CSV                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `dashboard`        | today and this month: collections, expenses, dues, running / frozen / expiring members, new members, sales, check-ins, PT sessions | -                     |
| `collections`      | payments and refunds per period, method, branch, membership vs PT                                                                  | per period            |
| `profit-and-loss`  | cash basis: income (net of refunds) minus expenses by category; also needs `payroll:manage`                                        | per period            |
| `gst`              | output GST per rate and month (split exactly as on receipts), input GST from expenses                                              | month × rate          |
| `memberships`      | new members, sales (new / renewal / returning), expiries (renewed / churned / pending), active members, renewal and churn rates    | per period            |
| `plans`            | plans and PT packages sold, revenue and share                                                                                      | per item              |
| `attendance`       | visits and distinct members per period, by weekday and local hour (heatmap), per branch                                            | per period            |
| `inactive-members` | running, not frozen memberships with no visit for `days` (14) days, longest absent first                                           | all rows (max 10,000) |
| `trainers`         | PT sessions, clients, assigned members, commission (null where you may not see pay)                                                | per trainer           |

- **Dates:** `from`/`to` (YYYY-MM-DD, at most 366 days; default the month so far) are compared
  with each record's local date (payment date, expense date, visit date...). "Today" is the chosen
  branch's date, else that of the caller's first branch. `groupBy=day|week|month` (weeks start on
  Monday; default by range length).
- **Renewals:** a sale is a RENEWAL when it starts at most `graceDays` (30) days after the member's
  previous subscription ended, otherwise RETURNING; a first subscription is NEW.
- **Salaries:** managers do not see salary or commission paid to managers and owners in any report
  (`payoutsIncluded: BELOW_YOUR_ROLE` in the profit and loss), as in the expense list.
- **CSV:** `?format=csv` downloads a UTF-8 (BOM) file with amounts in rupees; text cells starting
  with `= + - @` are prefixed with `'` so spreadsheets never run them as formulas.
- **Safety:** each report runs in a read-only transaction with a 15-second statement timeout.
  Measured on a laptop with 10,000 members, 129k subscriptions and 673k check-ins, a full year of
  any report takes under 1.5 s.

```bash
curl -s "localhost:4000/api/v1/gyms/$GYM_ID/reports/dashboard" -H "Authorization: Bearer $TOKEN"
curl -s "localhost:4000/api/v1/gyms/$GYM_ID/reports/memberships?from=2026-01-01&groupBy=month" -H "Authorization: Bearer $TOKEN"
curl -s -OJ "localhost:4000/api/v1/gyms/$GYM_ID/reports/gst?from=2026-11-01&to=2026-11-30&format=csv" -H "Authorization: Bearer $TOKEN"
```

## Platform subscriptions (what gyms pay GymConnect)

Each gym is on a **tier** (`platform_plans`) with limits (active branches, active members = members
with a current or upcoming subscription, active staff logins incl. owners; `null` = unlimited) and
features (`REPORTS` besides the dashboard, `REPORT_EXPORT` CSV, `SELF_CHECK_IN` by QR,
`PUSH_NOTIFICATIONS`). The migration seeds **Starter**, **Growth** and **Pro** with
**placeholder prices**: edit them before charging anyone.

- **Access is computed, never stored**, from the gym's free trial (`PLATFORM_TRIAL_DAYS`, on the
  trial tier, Pro by default) and its **paid** invoices: `TRIAL`, `ACTIVE`, `GRACE` (access ended;
  everything works for `PLATFORM_GRACE_DAYS`), then `READ_ONLY`. Overlapping paid periods: the
  latest paid wins (an upgrade). Dates are days in `PLATFORM_TIMEZONE`.
- **Read-only:** every gym-scoped write answers `402 SUBSCRIPTION_READ_ONLY`; reads and CSV exports
  keep working; still allowed: asking for a tier, editing the gym (legal name, GSTIN), revoking
  staff. Member self check-in stops; reminders and digests pause. Nothing is deleted.
- **Limits** answer `403 PLAN_LIMIT_REACHED` with `details: [{ limit, max, current }]`; checked
  under a per-gym lock (no overshoot under concurrency). A missing feature is
  `403 FEATURE_NOT_IN_PLAN`; push is silently dropped (email and inbox still go out).
- **Invoices** are issued by a platform admin (or the worker, for renewals
  `PLATFORM_RENEWAL_NOTICE_DAYS` before paid access ends), numbered per financial year without gaps
  (`GC/2026-27/00001`), GST-inclusive with the split stored; seller (`PLATFORM_LEGAL_NAME`,
  `PLATFORM_GSTIN`) and buyer (gym legal name, GSTIN) are copied on. Payment is recorded in full by
  the admin (offline); voiding a paid invoice removes its access.
- **Owners** see status and usage, tiers, invoices; they ask for another tier (one open request;
  a tier below current usage is refused) and the admin answers with an invoice or declines.
  Owners get emails for invoices, payments, trial/access ending (7, 3, 1 days), grace and
  read-only.
- **Isolation:** billing tables are under RLS; a gym can only read its own trial and invoices
  (no policy lets a gym write them). Admin routes and the worker use a separate platform context.

| Who         | Endpoint                                                                    |
| ----------- | --------------------------------------------------------------------------- |
| all staff   | `GET /gyms/:gymId/billing` (status; usage for OWNER/MANAGER)                |
| OWNER, MGR  | `GET /gyms/:gymId/billing/plans`, `/invoices[/:id]`, `/plan-requests`       |
| OWNER       | `POST /gyms/:gymId/billing/plan-requests`, `POST .../:requestId/cancel`     |
| SUPER_ADMIN | `GET/POST /admin/platform-plans`, `PATCH /admin/platform-plans/:planId`     |
| SUPER_ADMIN | `GET/PATCH /admin/gyms/:gymId/billing` (trial end, grace days, with reason) |
| SUPER_ADMIN | `POST /admin/gyms/:gymId/platform-invoices`, `GET /admin/platform-invoices` |
| SUPER_ADMIN | `POST /admin/platform-invoices/:id/payment`, `POST .../:id/void`            |
| SUPER_ADMIN | `GET /admin/platform-plan-requests`, `POST .../:requestId/decline`          |

```bash
# Owner: where do we stand, and ask for Growth, billed yearly
curl -s "localhost:4000/api/v1/gyms/$GYM_ID/billing" -H "Authorization: Bearer $TOKEN"
curl -s -X POST "localhost:4000/api/v1/gyms/$GYM_ID/billing/plan-requests" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d "{\"planId\":\"$GROWTH_ID\",\"billingCycle\":\"YEARLY\"}"
# Admin: invoice the request, then record the bank transfer
curl -s -X POST "localhost:4000/api/v1/admin/gyms/$GYM_ID/platform-invoices" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d "{\"planId\":\"$GROWTH_ID\",\"billingCycle\":\"YEARLY\",\"planRequestId\":\"$REQUEST_ID\"}"
curl -s -X POST "localhost:4000/api/v1/admin/platform-invoices/$INVOICE_ID/payment" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"method":"BANK_TRANSFER","reference":"NEFT-42"}'
```

## Gym discovery and leads

People find gyms **without logging in**, and signed-in users send an **enquiry** or ask for a
**free trial visit**. The desk works them in a **leads** inbox and can turn one into a member.

- **Opt-in listing per branch.** OWNER/MANAGER (`listings:manage`, within their branches) save a
  draft: headline, description, locality, amenities, audience (all / women only / men only),
  contact phone, email, website, up to 10 https photo URLs (hosted elsewhere), a map pin, opening
  hours (`HH:MM`, several intervals a day, `24:00` = midnight, no overlaps) and featured plans
  (ACTIVE, sold at the branch). **Nothing is public until published.** Publishing needs a
  description and an active branch. Changes to a published listing are live at once.
- **What becomes public:** the listing, the branch's name and address, the gym's name, and the
  featured plans' public terms (price, duration, admission fee, sessions). **Never** staff,
  members, other plans or any figures. Inactive branches, suspended gyms and archived plans drop
  out automatically.
- **Search** (`GET /discover/listings`): text (gym/branch name, locality, headline), `city`,
  near me (`lat`, `lng`, `radiusKm` ≤ 50; nearest first, no PostGIS: a bounding box, then the
  exact great-circle distance), `amenities` (all of them), `audience`, `openNow` (each branch's
  own time zone), and featured-plan price (`minPricePaise`/`maxPricePaise`). Public responses
  carry `Cache-Control: public, max-age=60` and are rate limited per IP
  (`DISCOVERY_RATE_LIMIT_MAX`).
- **Enquiries** need a verified email; at most `ENQUIRY_RATE_LIMIT_MAX` an hour per account and
  one open enquiry per branch. The gym is the one owning the listing's slug, found on the
  server. A read-only gym (lapsed subscription) still shows its page but answers
  `409 ENQUIRIES_PAUSED`. The branch's owners and managers are notified (`LEAD_RECEIVED`, email
  and push; no contact details in the message).
- **Leads** (`leads:read` / `leads:manage`: OWNER, MANAGER, RECEPTIONIST, within their
  branches): `NEW → CONTACTED → CLOSED`, a closed lead can be reopened; **convert** marks it as
  an existing member or creates a member from the lead (linked to the enquirer's app account).
  Staff notes are never shown to the person. Leads are closed, never deleted.
- **Isolation:** anonymous queries run in a separate public context: a read-only transaction
  with a 3 s statement timeout, where only SELECT-only `public_read` policies apply (published
  listings and what they show). Leads are under tenant RLS; a user's own context reads only their
  own enquiries.

| Who        | Endpoint                                                                               |
| ---------- | -------------------------------------------------------------------------------------- |
| anyone     | `GET /discover/listings`, `GET /discover/listings/:slug`, `GET /discover/cities`       |
| signed in  | `POST /discover/listings/:slug/enquiries`                                              |
| signed in  | `GET /users/me/enquiries`, `POST /users/me/enquiries/:leadId/withdraw`                 |
| OWNER, MGR | `GET/PUT /gyms/:gymId/branches/:branchId/listing`, `POST .../publish`, `.../unpublish` |
| desk       | `GET /gyms/:gymId/leads[/:leadId]`, `PATCH .../:leadId`, `POST .../:leadId/convert`    |

```bash
# Owner: describe the branch, then publish it
curl -s -X PUT "localhost:4000/api/v1/gyms/$GYM_ID/branches/$BRANCH_ID/listing" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"description":"Strength gym with certified coaches","locality":"Kothrud",
  "amenities":["PARKING","SHOWERS"],"location":{"latitude":18.5074,"longitude":73.8077},
  "hours":[{"weekday":1,"opens":"06:00","closes":"22:00"}],"featuredPlanIds":["'$PLAN_ID'"]}'
curl -s -X POST "localhost:4000/api/v1/gyms/$GYM_ID/branches/$BRANCH_ID/listing/publish" -H "Authorization: Bearer $TOKEN"
# Anyone: gyms with parking within 5 km, open now
curl -s "localhost:4000/api/v1/discover/listings?lat=18.51&lng=73.81&radiusKm=5&amenities=PARKING&openNow=true"
# Signed-in user: ask for a trial visit
curl -s -X POST "localhost:4000/api/v1/discover/listings/$SLUG/enquiries" -H "Authorization: Bearer $USER_TOKEN" \
  -H 'Content-Type: application/json' -d '{"kind":"TRIAL_VISIT","fullName":"Asha Patil","phone":"+919876543210","preferredDate":"2026-12-10"}'
# Desk: mark contacted, then convert into a new member
curl -s -X PATCH "localhost:4000/api/v1/gyms/$GYM_ID/leads/$LEAD_ID" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"status":"CONTACTED","note":"Coming Saturday"}'
curl -s -X POST "localhost:4000/api/v1/gyms/$GYM_ID/leads/$LEAD_ID/convert" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{}'
```

## Authentication

| Client                     | Access token (15 min)              | Refresh token (30 days, rotated on every use)                   |
| -------------------------- | ---------------------------------- | --------------------------------------------------------------- |
| React dashboards (`"web"`) | `Authorization: Bearer`, in memory | httpOnly `gc_refresh` cookie, `SameSite=Strict`, `/api/v1/auth` |
| Flutter app (`"mobile"`)   | `Authorization: Bearer`            | JSON body; keep it in secure storage                            |

- Web requests must send an `Origin` listed in `FRONTEND_ORIGINS`, and use `credentials: 'include'`.
- Reusing an already-rotated refresh token revokes that whole session (theft protection). Mobile
  clients must therefore never run two refreshes at once. Web tabs that race get
  `401 REFRESH_TOKEN_ROTATED` and retry once.
- Logout-all, password change and password reset invalidate every access token immediately.
- There is no email provider yet: in development, emails (with their links) are written to the log.
- Platform administrators are created only from the command line, never through the API:

```bash
npm run admin:create -- --email admin@example.com --name "Platform Admin"   # prompts for a password
```

```bash
# Mobile: register, then call an authenticated endpoint
curl -s -X POST localhost:4000/api/v1/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"owner@example.com","password":"correct-horse-battery","fullName":"Asha Patil","clientType":"mobile"}'
curl -s localhost:4000/api/v1/users/me -H "Authorization: Bearer <accessToken>"
curl -s -X POST localhost:4000/api/v1/auth/refresh -H 'Content-Type: application/json' \
  -d '{"refreshToken":"<refreshToken>"}'

# Web: the refresh token travels in the cookie jar
curl -s -c jar -X POST localhost:4000/api/v1/auth/login -H 'Origin: http://localhost:5173' \
  -H 'Content-Type: application/json' \
  -d '{"email":"owner@example.com","password":"correct-horse-battery","clientType":"web"}'
curl -s -b jar -c jar -X POST localhost:4000/api/v1/auth/refresh -H 'Origin: http://localhost:5173'
```

All endpoints, request bodies and error codes are documented in Swagger at `/api-docs`.

## Deployment (one server, Docker Compose)

Everything runs on one Linux server (2 vCPU / 4 GB is plenty to start) from
`deploy/docker-compose.prod.yml`:

| Service    | What it does                                                                         |
| ---------- | ------------------------------------------------------------------------------------ |
| `caddy`    | The only public entry (80/443): automatic Let's Encrypt HTTPS, HSTS, gzip/zstd       |
| `api`      | The REST API (`dist/server.js`), read-only filesystem, non-root, no capabilities     |
| `worker`   | Notifications and platform billing (`dist/worker.js`), same image                    |
| `migrate`  | One-shot: `prisma migrate deploy` as `gymconnect_owner`, then creates the API role   |
| `postgres` | PostgreSQL 17, internal network only                                                 |
| `redis`    | Queue and shared rate-limit counters (append-only file, `noeviction`), internal only |
| `backup`   | Daily `pg_dump`, verified, pruned after `BACKUP_RETENTION_DAYS`                      |
| `admin`    | On demand only: creates a platform administrator                                     |

PostgreSQL and Redis sit on an `internal` network with no published ports. The API and worker get
only the restricted `gymconnect_api` login (Row-Level Security applies); the owner password goes
only to `migrate`, the superuser password only to `postgres` and `backup`.

### First deployment

1. Server: install Docker Engine with the Compose plugin; open ports 80 and 443 (and SSH) in the
   firewall, nothing else.
2. DNS: point an A/AAAA record for `API_DOMAIN` (e.g. `api.example.com`) at the server. Caddy needs
   it to obtain the certificate on first start.
3. Configure (all secrets: `openssl rand -hex 32`, each one different):

   ```bash
   git clone <repo> gymconnect && cd gymconnect/deploy
   cp env.production.example .env && chmod 600 .env
   nano .env
   ```

4. Start:

   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   docker compose -f docker-compose.prod.yml ps        # all healthy, migrate "Exited (0)"
   curl https://api.example.com/api/v1/health/ready
   ```

   On the very first start PostgreSQL runs `deploy/postgres/init/` (creates `gymconnect_owner` and
   hands it the database); `migrate` then applies every migration and creates `DB_APP_USER`. The
   `api` starts only after `migrate` succeeded, and the `worker` after it.

5. Create the platform administrator (prompts for the password):

   ```bash
   docker compose -f docker-compose.prod.yml run --rm admin --email you@example.com --name "Your Name"
   ```

### Updates

```bash
cd gymconnect && git pull
cd deploy && IMAGE_TAG=$(git rev-parse --short HEAD) docker compose -f docker-compose.prod.yml up -d --build
```

`migrate` runs again first (it does nothing when there is nothing new). Old images stay tagged, so
going back is `IMAGE_TAG=<old tag> docker compose ... up -d`. Migrations only move forward: an old
image on a newer schema is still ready (it checks only for the migrations it ships), but write new
migrations so the previous release keeps working (add, then remove in a later release).

Logs: `docker compose -f docker-compose.prod.yml logs -f api worker` (JSON, rotated at 5 × 20 MB).

### Health probes

| Endpoint                   | Meaning                                                                   |
| -------------------------- | ------------------------------------------------------------------------- |
| `GET /api/v1/health/live`  | 200 while the process answers; checks nothing else (Docker `HEALTHCHECK`) |
| `GET /api/v1/health/ready` | 200 when the API can serve: see below; 503 otherwise                      |
| `GET /api/v1/health`       | Summary for humans and uptime monitors (database up/down, version)        |

Ready means: PostgreSQL answers, every migration this build ships is applied, Redis answers (when
configured), and the server is not shutting down. None of them is rate limited or cached.

On `SIGTERM` the API fails readiness, stops accepting connections, finishes requests in flight,
then closes Redis, the queue and the database. The worker finishes jobs in progress (35 s grace)
and writes a heartbeat file every 10 s while its queues and Redis work; its healthcheck turns
unhealthy when the heartbeat is older than 60 s.

### Backups

The `backup` service dumps the database once a day after `BACKUP_HOUR` (`BACKUP_TIMEZONE`) into
`deploy/backups/` (`gymconnect-YYYYMMDD-HHMMSS.dump`, mode 600). Each dump is written under a
temporary name and checked with `pg_restore --list` before it counts. It connects as the superuser
because the tables `FORCE` Row-Level Security: any other role would dump them empty.

```bash
# A dump right now (e.g. before an upgrade)
docker compose -f docker-compose.prod.yml run --rm --entrypoint /bin/sh backup /scripts/backup.sh --once
```

**Copy the backups off the server** (another provider or object storage), e.g. nightly
`rclone copy deploy/backups remote:gymconnect-backups` or `rsync` from another machine. A backup
on the same disk does not survive the loss of the server.

### Restore

Test a dump without touching the live database (restores into a new `gymconnect_restore_<time>`
database and prints migrations, tables with forced RLS, users and gyms):

```bash
docker compose -f docker-compose.prod.yml run --rm --entrypoint /bin/sh backup \
  /scripts/restore.sh /backups/gymconnect-20261206-020000.dump
# then drop it: ... run --rm --entrypoint dropdb backup gymconnect_restore_<time>
```

Recover on a new server: steps 1 to 3 of the first deployment (same `.env`, or new passwords), put
the dump in `deploy/backups/`, then **before** starting the API:

```bash
docker compose -f docker-compose.prod.yml up -d postgres            # creates an empty database
docker compose -f docker-compose.prod.yml run --rm --entrypoint /bin/sh backup -c \
  'dropdb "$PGDATABASE" && /scripts/restore.sh /backups/<file>.dump "$PGDATABASE"'
docker compose -f docker-compose.prod.yml up -d --build              # migrate, api, worker, caddy
```

Roles are not part of a dump: the init script recreates `gymconnect_owner`, `restore.sh` recreates
the `gymconnect_app` group, and `migrate` recreates the API login with the password in `.env`.
Passwords of GymConnect users are in the dump, so everyone signs in as before.

### Error tracking (optional)

Set `SENTRY_DSN` (https only) and `SENTRY_ENVIRONMENT`. Only unexpected errors are sent: 500s from
the API (with request id, method and route pattern) and failed worker jobs. Request bodies,
headers, cookies, query strings, IP addresses, users and console output are never sent, and no
performance tracing is collected. Without `SENTRY_DSN` nothing is sent anywhere.

### Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to `main`:

- **check**: typecheck, lint, format check, the whole test suite against a real PostgreSQL 17
  (passwords generated per run, `REQUIRE_DB_TESTS=true`), a check that `schema.prisma` matches the
  migrations, and `npm audit` (high and above fails).
- **image**: builds both Docker targets, scans the runtime image with Trivy (fixable HIGH/CRITICAL
  fails), and
  smoke-tests the runtime image (liveness 200, readiness 503 without a database, clean stop).

Deployment itself stays manual (`git pull` + `up -d --build` on the server).

## Scripts

| Command                           | Purpose                                             |
| --------------------------------- | --------------------------------------------------- |
| `npm run dev`                     | Development server with reload (tsx + pretty logs)  |
| `npm run build`                   | `prisma generate` + compile to `dist/`              |
| `npm start`                       | Run the compiled build (`NODE_ENV=production`)      |
| `npm run worker`                  | Notification worker with reload (needs `REDIS_URL`) |
| `npm run worker:start`            | Run the compiled notification worker                |
| `npm run typecheck`               | `tsc --noEmit`                                      |
| `npm run lint` / `lint:fix`       | ESLint (type-aware)                                 |
| `npm run format` / `format:check` | Prettier                                            |
| `npm test` / `npm run test:watch` | Vitest + Supertest                                  |
| `npm run check`                   | typecheck + lint + format check + tests             |
| `npm run db:migrate`              | `prisma migrate dev` (create/apply migrations, dev) |
| `npm run db:deploy`               | `prisma migrate deploy` (apply migrations, CI/prod) |
| `npm run db:status` / `db:studio` | Migration status / Prisma Studio                    |
| `npm run admin:create`            | Create or promote a platform administrator          |
| `npm run db:create-app-user`      | Create the restricted API database role             |

## Testing

```bash
npm test
```

- Tests **never** use `DATABASE_URL`. They use `TEST_DATABASE_URL` or an unreachable dummy URL, so
  they cannot touch development data.
- The suite **deletes all rows** in the test database, so `TEST_DATABASE_URL`'s database name must
  end in `_test`; otherwise the run refuses to start. Migrations are applied to it automatically.
- Without a reachable test database, the real-database tests **skip**. Set `REQUIRE_DB_TESTS=true`
  (do this in CI) to make a missing database fail the run instead.

## Project structure

```
prisma/                 schema.prisma, migrations/
prisma.config.ts        Prisma CLI config
src/
  app.ts                builds the Express app (no listen) - used by server and tests
  server.ts             HTTP entrypoint, graceful shutdown
  worker.ts             worker entrypoint (BullMQ): delivery, sweep, reminders, platform billing
  config/               env (Zod-validated), logger, database, cors, openapi, swagger
  config/tenancy.ts     withTenant / withUserContext / withSystemTenant / withWorkerContext /
                        withReportTenant (read-only, statement timeout) / withPlatformContext /
                        withPublicContext (anonymous discovery: read-only, published listings)
  config/redis.ts       Redis connections: BullMQ, and a shared one for rate limits and probes
  config/rate-limit-store.ts  Redis store per rate limiter (own key prefix), shared by instances
  config/sentry.ts      optional error tracking with scrubbing (no bodies, queries, IPs, users)
  middlewares/          requestLogger, notFound, errorHandler, validate, rateLimiter,
                        authenticate, requireGymPermission, requirePlatformRole
  modules/              one folder per business module (routes, controller, service,
                        repository*, validation, types)  *only where useful
    health/             /health, /health/live, /health/ready (migrations, Redis, draining)
    auth/               register, login, refresh, logout, passwords, email verification
    users/              /users/me
    roles/              role → permission map, GET /roles
    gyms/               gyms + branches
    staff/              gym staff, role assignment, HR profiles (staff.guards.ts: shared rules)
    trainers/           trainer profiles and the trainer directory
    plans/              membership plans (pricing, GST, freeze/session/PT allowances)
    members/            gym members, app-account links, the member app's "my memberships"
    subscriptions/      selling/renewing, freezes, cancellation; date rules in *.rules.ts
    pt/                 PT packages, PT credits and sessions, the trainer's "my clients"
    attendance/         check-ins (desk and QR), access rules in *.rules.ts, QR codes
    payments/           payments, refunds, voids, receipts, dues; member-app receipts
    expenses/           expense categories, expenses, petty-cash limit; pay-month rules
    payroll/            staff pay settings, monthly payroll, PT commission, payouts, my pay
    notifications/      outbox, templates, delivery and retries, reminders and digests, gym
                        settings and log, the inbox, preferences, push devices
    reports/            live report queries (SQL aggregates), period rules, CSV columns
    billing/            platform subscriptions: tiers, entitlement (status, limits, features),
                        invoices, tier requests, admin side, worker renewals and alerts
    discovery/          public branch listings: owner side, search (text, city, near me,
                        filters), listing pages; hours / distance rules in *.rules.ts
    leads/              enquiries and trial requests, the desk's leads inbox, conversion,
                        "my enquiries"
    admin/              platform-admin endpoints
    index.ts            mounts module routers under /api/v1
  integrations/         third-party adapters: mailer (SMTP), push (FCM HTTP v1); log fallbacks
  utils/                AppError classes, zod (OpenAPI-enabled), password, openapi, money (GST),
                        dates (calendar dates, time zones, plan end dates), paid-at (backdating),
                        csv (formula-injection-safe export)
scripts/                create-admin.ts, create-app-db-user.ts
Dockerfile              multi-stage: migrate image (migrations, admin tool) and runtime image
deploy/                 docker-compose.prod.yml, Caddyfile, env.production.example,
                        postgres/init/ (owner role), backup/ (backup.sh, restore.sh)
.github/workflows/      ci.yml (checks, tests on PostgreSQL, image build, scan, smoke test)
  types/                shared API response types
  generated/            Prisma client (git-ignored, created by `prisma generate`)
tests/                  unit/, integration/, setup/ (test DB guard, auth helpers), helpers.ts
```

## Conventions

- ESM + `NodeNext`: relative imports end in `.js` (`import { x } from './x.js'`), even in `.ts` files.
- Import `z` from `src/utils/zod.js` so schemas can also generate Swagger docs.
- Errors: throw an `AppError` subclass; never build error responses by hand.
- Success: `{ "data": ..., "meta": ... }`. Error: `{ "error": { code, message, details?, requestId } }`.
- UUID primary keys, UTC timestamps, money as integer paise (see comments in `schema.prisma`).
- Use `.strict()` on request schemas so unknown fields (e.g. a client-sent `gymId`) are rejected.
- Protected routes use the `authenticate` middleware and read the caller with `getAuth(req)`.
- Repository functions take an optional `db` argument so services can run them inside
  `prisma.$transaction`. Repositories of tenant tables take a required `TenantDb` instead.
- Every new tenant table: `gym_id` column, composite FKs to `(gym_id, id)` of its parents, and in
  its migration `ENABLE` + `FORCE ROW LEVEL SECURITY` with a `tenant_isolation` policy. Add its
  endpoints to `tests/integration/tenant-isolation.test.ts`.
- Rate limiters: `createRateLimiter('<unique name>', { ... })`. The name is the Redis key prefix,
  so two limiters never share counters.
- Inside a transaction (`withTenant` and friends) run queries one after the other, never with
  `Promise.all`: a transaction has one connection.
- A new migration is picked up by `/health/ready` automatically (folder name under
  `prisma/migrations/`); the API role may only read `_prisma_migrations`.

## Troubleshooting

- **`Invalid environment configuration`** on start: the message lists the variables to fix.
- **`Database is not reachable`**: PostgreSQL is not running, or `DATABASE_URL` is wrong.
  `/api/v1/health` returns 503 until it is fixed.
- **Port in use**: change `PORT` in `.env`, or find the process with `lsof -i :4000`.
- **Production**: `API_DOCS_ENABLED` defaults to `false`; `TRUST_PROXY` must be the number of
  reverse proxies in front of the app (at least 1; the Compose stack sets it), otherwise rate
  limiting sees the proxy's IP for every client.
- **`api` stays "starting" / readiness 503**: `curl` the `/api/v1/health/ready` body inside the
  container (`docker compose ... exec api node -e "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>r.text()).then(console.log)"`):
  `migrations: "pending"` means `migrate` failed (`docker compose ... logs migrate`).
- **Certificate not issued**: DNS for `API_DOMAIN` must point at the server and ports 80/443 be
  open; see `docker compose ... logs caddy`.
- **Rate limits during a Redis outage**: limiters let requests through (fail open) and log a
  warning, so an outage does not lock everyone out; the API reports not ready meanwhile.
