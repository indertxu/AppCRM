# TIERS.md — Enterprise ⇄ Base: the shared log of both chats

> **Read this whole file at the start of every session, before touching anything.**
> **Add an entry to the [Change log](#9-change-log) after every change you make** (code, SQL, edge function, data).
> Two Claude chats work on this repo at the same time. This file is how they stay in sync.

| Chat | Owns | Works in |
|---|---|---|
| **Enterprise chat** | the full app + the shared kernel + the router + the superadmin console | `src/components/**`, `src/App.tsx`, `src/main.tsx`, `src/index.css`, `supabase/functions/**`, `sql/**` |
| **Base chat** | the simple app | `src/base/**` only (this folder; base SQL goes in `src/base/sql/`) |

Both chats share **one Supabase database**, **one sign-in**, **one repo**, **one deploy** (Vercel builds `main`).

---

## 1. The product (what the app does)

**Next** (repo `Facturacion-Consultoria`, React 19 + Vite + TypeScript + Supabase, deployed on Vercel) is a multi-tenant
operating system for consulting / software companies: CRM + sales pipeline + delivery + billing + customer success.
Each customer company is a **tenant** (`tenants` table); every row of every business table carries `tenant_id`
and Row Level Security keeps tenants apart (`current_tenant()` / `crm_my_tenant()` = the signed-in user's `profiles.tenant_id`).
UI text is **English**. Numbers are formatted `1.234.567,5` everywhere (main.tsx patches `toLocaleString`).

### Enterprise app pages (`src/components/pages/…`)
- **Home** (`homepage/`) — greeting hero with KPIs, a 5-day/month calendar widget (`HomeCalendar`), the tasks & tickets desk widget (`HomeTodo`), and role-specific widgets (consultancy / sales / management homes). Global search palette (`GlobalSearch`, ⌘K).
- **Tickets** (`/tickets`, `HomeTodo` → `TicketsPage`) — team ticket desk + personal tasks (tickets come from mailboxes too: `ticket_*` tables).
- **Calendar** (`calendar/`) — time logging (planned/confirmed/cancelled entries against clients/projects/work types, billable days), meetings, Outlook sync (edge fn `outlook-sync`), invites, time off, billing periods. Sales roles get `SalesCalendar` (meetings on deals) instead.
- **Contacts** (`contacts/`) — people; custom fields, import (spreadsheets), export, LinkedIn capture extension window (`/linkedin`), marketing lists (`MarketingPage`).
- **Companies** (`companies/`) — accounts; types (`crm_options` kind `relationship`, partner types), sectors, sources, custom fields, assignees, merge, import. Facts tables `company_facts` / `contact_facts` are pre-computed by triggers for fast server-side lists.
- **Clients** (`clients/`) — signed customers: directory, workspace (contracts, products, files/folders with templates, notes, health, CS owners), new client form, **Customer success** page.
- **Projects** (`projects/`) — delivery projects, backlog.
- **Deals / Sales** (`sales/`) — pipelines & phases, deal detail (`TrackingDetail`), products & calculators, proposals (AI templates, `proposal-ai`), handoff to client (contract, services), forecast, roles & access, import, **Reports** (`SalesReport`, report engine with periods/parameters).
- **Management** (`management/`) — team, backlog, billing & invoices, bonus plans, incoming, department document repositories.
- **Marketing**, **Customer success**, **Reports** — as above.
- **Settings** (`settings/`) — account, interface (dock order/labels), organization (departments, security levels, page access), users, catalog (products, services, tiers), pipelines, proposal templates, task settings, client folder templates.
- **Superadmin console** (`superadmin/`, `/superadmin`) — platform owner only (`profiles.is_superadmin`): companies (tenants), seats, users, usage, costs, **the company's plan (Enterprise/Base)**.

### Base app (`src/base/…`) — the simple tier
Pages: **Home**, **Tasks** (`/tickets`), **Calendar**, **Orbit** (`/orbit` — contacts, companies and clients in one page, see below), **Billing** (`/billing`), **Settings**.
No Projects, Management, Deals (no deals, pipelines, proposals or contracts at all — removed 2026-11-20). Same data, same tables, simpler screens and processes.
It started (2026-11-04) as an exact copy of the Enterprise pages it needs (plus everything they import), so it works on day one;
the Base chat simplifies it from there: remove features, remove imports of things Base doesn't have, etc.
- **Billing** (`src/base/pages/billing/`, dock "Billing", page access key `management`): **Invoices** (write / send / follow up — draft, unpaid, overdue, paid, void; print/PDF + e-mail), **To bill** (client work and shipments logged in the Calendar and not on an invoice yet, per client → "Create invoice"), **Time** (hours per person and per client in a month; only your own without Management › Billing "Everyone"). Base invoices = `invoices` with `project_id` null + `client_id` + `invoice_lines` (sql 103).
- **Billing › Automatic invoices** (`AutoInvoiceModal.tsx`, button in the header): on/off, cutoff = last day of the month or a set day, made as drafts or sent; the day after each cutoff one invoice per client for everything up to it (pg_cron + a catch-up when Billing opens). "Bill now" up to any day.
- **Calendar (Base)**: no roles/targets in the bar — hours on clients per person on screen + "Nd to cutoff" (when automatic invoices are on). A new entry first asks *Client work* (hours on a client) · *Shipment* (product × quantity × price, can make the draft invoice at once) · *Something else* (title + time, kind `internal`, not billed; "Open the full booking" for invites / repeats). `WorkModal.tsx`; kinds `client_work` / `shipment`; billed entries are read-only and can't be dragged. Only clients whose **Team** (`clients.team`, new card in the client workspace: `ClientTeam.tsx`) includes you, or with no team; Management sees all.
- **Settings › Products & Services** = `BaseCatalog` (one page: products — name, kind, billing, price or tiers — and services — steps, how it bills, price, in a one-page pop-up; no blueprints tab/discounts/calculator).
- **Orbit** (`src/base/pages/orbit/`, dock label "Orbit", page access key `contacts`) replaces Contacts + Companies + Clients. The title is an icon switch **All · Contacts · Companies · Clients** (names open on hover; Clients only with access to the Clients page)
  (`/orbit`, `/orbit?view=contacts`, `/orbit?view=companies`). *All* = one A–Z list of both (`OrbitAll`: reads `contacts_list` + `companies_list` a block at a time
  and merges them by name; search; kind chip per row; a row opens its usual panel). *Contacts* / *Companies* = the full lists (filters, views, bulk, export…).
  **New** always opens one panel with a **Contact | Company** switch in its header (`KindSwitch`); switching keeps e-mail, phone, address and notes.
  How: `OrbitPage` mounts a second copy of `ContactsPage` / `CompaniesPage` with `only={…}` that renders just the editor; the lists take `orbit={…}` (New goes to Orbit, `refresh` re-reads after a save).
  `/contacts`, `/companies`, `/people` (and `?new=1`, and the focus state of a link) redirect to Orbit.

---

## 2. How the two apps are wired

```
main.tsx ─ AuthProvider (kernel) ─ AppRoutes (kernel router)
   /login, /reset-password ............ LoginPage (kernel)
   /linkedin .......................... Enterprise LinkedInCapture (lazy)
   /superadmin/** ..................... Enterprise superadmin console (lazy)
   /*  (signed in, not superadmin) .... TierApp:
         useAuth().plan === "base"  →  src/base/BaseApp.tsx          (lazy chunk)
         otherwise                  →  src/components/routes/EnterpriseRoutes.tsx (lazy chunk)
```
- **Plan** = `tenants.plan` (`'enterprise' | 'base'`, default `'enterprise'`). Read after sign-in with RPC `my_plan()` in
  `AuthProvider`, exposed as `useAuth().plan`. `roleLoading` stays true until role **and** plan are known.
- The superadmin sets it: console → company page → **Enterprise | Base** switch, or **New company → App**. RPC `sa_set_plan(p_tenant, p_plan)` (superadmin only).
  A company's people get the other app on their next page load. Nothing is deleted when switching.
- Each app is its **own lazy chunk with its own CSS**: a Base user never downloads Enterprise code/styles and vice versa.
  So class names may be the same in both copies without clashing — but **only because they never load together**. Don't import across apps.
- Links inside Base that point at Enterprise-only pages land on `/home` (`BaseApp` catch-all). `/contacts`, `/companies` and `/people` redirect to `/orbit` (search and state kept).

### The shared kernel (both apps import it; **Enterprise chat owns it**, Base imports read-only)
| File | What Base may use |
|---|---|
| `src/components/api/supabase.ts` | `supabase` (the one client — never create another), `usageMeter`, `netFailures`, `rememberReturnTo`, `takeReturnTo`, `setRememberMe`, `RETURN_TO_KEY` |
| `src/components/api/authContext.ts` | `useAuth()` → `{ session, role, isSuperadmin, plan, loading, roleLoading }`, types `Role`, `Plan` |
| `src/components/api/AuthProvider.tsx` | re-exports `useAuth` (older imports) |
| `src/components/login/LoginPage.tsx` | `passwordProblem`, `PASSWORD_HINT`, `PASSWORD_RULES`, `JUST_SIGNED_IN_KEY`, `DEACTIVATED_*` |
| `src/components/framework/PageCube.tsx` (+ `.css`) | `PageCube`, `PageLoader`, `PageCover`, `PC_LAND_T`, `pcPoseAt`, `pcAdopt` (the cube carries on from sign-in into Home on one shared clock) |
| `src/components/routes/AppRoutes.tsx` | — (the router; Base never edits it) |

Base imports the kernel by relative path from `src/base/...` (e.g. `../../../components/api/supabase`).
**Base must not import anything else from `src/components/`.** If Base needs something only Enterprise has, copy it into `src/base/`.
Enterprise must not import anything from `src/base/` (only `AppRoutes` lazy-loads `BaseApp`).

Kernel changes: the Enterprise chat makes them, keeps them backwards compatible, and logs them here with **KERNEL** in the entry.
The Base chat asks for kernel changes in [§8 Requests](#8-requests-between-the-chats).

---

## 3. Shared database — rules for both chats
One Supabase project: **`eloadnqjcrvdnvdcoqap`**. Every table is used by both apps (Base companies' data lives in the same tables).
1. **Never drop/rename a column, table, function, trigger or policy the other app uses.** Add, don't break. If something must change shape, log a request first.
2. **Migration numbers are global.** Claim the next number in [§7](#7-sql-numbering) *before* writing the file. Enterprise files: `sql/NNN_name.sql`. Base files: `src/base/sql/NNN_name.sql`.
3. Test changes with a `DO` block that ends in `raise exception` (rolls back) before applying. Apply with Supabase `apply_migration`.
4. Every new table: `tenant_id uuid default current_tenant()` (or `crm_my_tenant()`), RLS on, tenant policy.
5. Heavy triggers hurt both apps (example: 99 — adding a list option used to refresh the facts of every contact/company, ~20 s, and timed out). Keep triggers targeted.
6. **Never apply `30_orphan_company_types.sql`.**
7. Base may simply not use a feature's tables; it must not delete Enterprise data. A company can be switched back to Enterprise at any time and must find all its data intact.

Key tables: `tenants`(plan) · `profiles`(tenant_id, role, department, is_superadmin, prefs) · `companies`, `contacts`, `company_contacts`, `company_facts`, `contact_facts`, `crm_options`, `company_fields`, `contact_fields`, `*_assignees` · `clients`, `client_*` · `projects` · `trackings` (deals) + `tracking_*`, `pipelines`, `pipeline_phases` · `calendar_entries`, `entry_actuals`, `entry_invites`, `work_types`, `holidays`, `billing_periods` · `tickets` live in `tracking_tasks`/`ticket_*` · `invoices` · `page_access*`, `security_levels`, `org_departments` · `platform_*` (superadmin metering).

## 4. Edge functions (shared, Enterprise chat owns the code)
`manage-tenants` (superadmin: tenants/users/costs), `manage-users` (in-app user admin), `outlook-sync` (calendar & mail), `act-as` (superadmin impersonation, logged), `proposal-ai`.
Source in `supabase/functions/**`. Both apps call them; changes must stay backwards compatible. Base asks for new actions in §8.

---

## 5. Workflow (both chats)
- The user's Mac repo: `~/Desktop/Projects/Facturacion-Consultoria` (reached through the linked-computer tools).
- **Never commit or push.** Give the user the command, e.g.
  `cd ~/Desktop/Projects/Facturacion-Consultoria && git add -A && git commit -m "..." && git push origin main`
- Before overwriting a file on the Mac, check its md5 against the version you started from, so the user's own edits (or the other chat's) are never lost. Never edit a file the other chat owns.
- Type-check: `tsc -b --noEmit` (the repo has a known baseline of pre-existing errors: 58 in `src/components`, the same 25 copied into `src/base` on day one — don't add new ones). Build: `vite build`.
- Verify UI at 1280 / 1440 / 1913 wide: no overflow, no clipping. The user is very demanding about UI quality.
- Reply to the user briefly, in Spanish. UI text in English.
- Don't enter passwords in browsers; don't ask the user to paste API keys.

## 6. Keeping the two apps in step
- When the **Enterprise chat** fixes a bug or improves something in a page/module that also exists in `src/base/`, it logs it with **PORT?** and the file(s), so the Base chat can decide to bring it over (Base copies diverge on purpose; porting is Base's call).
- When the **Base chat** builds something Enterprise could use, it logs it with **IDEA→ENT**.
- Anything touching shared data (new column, changed meaning of a value, new RPC) is logged with **DB**.
- Read the other side's entries since your last session before you start working.

## 7. SQL numbering
Next free number: **210** (204 Base = sql/204_base_contacts_match.sql, 203 Base = sql/203_base_mk_prospect_engine2.sql, 202 Base = sql/202_base_mk_maya_overview.sql, 201 Base = sql/201_base_mk_campaign_people.sql, 200 Base = sql/200_base_mk_lists_countries.sql, 199 Base = sql/199_base_mk_sender_today.sql, 198 Base = sql/198_base_mk_lists_people.sql, 197 Base = sql/197_base_mk_campaign_rounds.sql, 196 Base = sql/196_base_mk_campaign_sequence.sql, 195 Base = sql/195_base_booking_pages.sql, 194 Base = sql/194_base_mk_campaign_lists.sql, 193 Base = sql/193_base_mk_maya_campaigns.sql (191 superseded, never apply), 192 Base = sql/192_base_mk_prospect_schedule.sql, 191 Base = sql/191_base_mk_outreach.sql, written, not applied yet, 190 Base = sql/190_base_mk_icp_suggest.sql, 189 Base = sql/189_base_company_about.sql, 188 Base = sql/188_base_mk_prospect_find_companies.sql, 187 Base = sql/187_base_mk_prospect_sources.sql, 186 Base = sql/186_base_mk_prospect_per_run.sql, 185 Enterprise = sql/185_mk_prospecting.sql, 184 Enterprise = sql/184_mk_series_forms.sql, 183 Base = src/base/sql/183_base_mk_autopilot.sql, 182 Enterprise = sql/182_mk_recurring.sql, 181 Enterprise = sql/181_lusha_autosync.sql, 180 Base = src/base/sql/180_base_mk_brain_notes.sql, 179 Base = src/base/sql/179_base_mk_insights.sql, 178 Enterprise = sql/178_mk_form_folders.sql, 177 Enterprise = sql/177_mk_form_assets.sql, 164–165 Base, 166–167 Enterprise, 168 twice: Base src/base/sql/168_base_invoice_expected.sql + Enterprise sql/168_mk_campaign_template_close.sql, 169 Base, 170 Enterprise = sql/170_lusha_provider.sql, 171 Enterprise = sql/171_mk_list_folders.sql, 172 Enterprise = sql/172_mk_campaign_archive.sql, 173 Enterprise = sql/173_mk_workflow_folders.sql, 174 Enterprise = sql/174_mk_send_agg.sql, 175 Enterprise = sql/175_cs_offerings.sql, 176 Enterprise = sql/176_mk_post_folders.sql)  ← update this line when you claim one (and say which file in the log).
| # | File | Chat | What |
|---|---|---|---|
| 98 | sql/98_client_default_folders.sql | Enterprise | client folder templates → new clients |
| 99 | sql/99_crm_options_fast_triggers.sql | Enterprise | list options no longer refresh every contact/company |
| 100 | sql/100_tenant_plan.sql | Enterprise | `tenants.plan`, `my_plan()`, `sa_set_plan()`, plan in `sa_dashboard` |
| 101 | sql/101_sa_user_role.sql | Enterprise | `sa_roles(tenant)`, `sa_set_role(user, level)`: the superadmin sets someone's role |
| 102 | src/base/sql/102_base_service_billing.sql | Base | `services.billing` (upfront / by_step / monthly / hourly / daily) + `services.price` — Base's simple services |
| 104 | src/base/sql/104_base_auto_invoices.sql | Base | `base_billing_settings`, `base_billing_runs`, `base_bill_up_to` / `base_bill_now` / `base_billing_tick`, pg_cron `base-auto-invoices` (04:20 UTC) — applied 2026-11-05 |
| 103 | src/base/sql/103_base_billing.sql | Base | `invoices` + client_id / company_id / notes / tax_rate / bill_to, status may be `draft`; `invoice_lines`; `calendar_entries` + invoice_id / product_id / quantity / unit_price |
| 105 | sql/105_creator_sees_own_records.sql | Enterprise | creator auto-assigned to the companies / contacts they add (+ backfill from crm_history) |
| 106 | sql/106_marketing_manager_sees_crm.sql | Enterprise | marketing_manager sees every company / contact (companies_list, contacts_list, global_search, crm_is_lead) |
| 107 | sql/107_crm_scope_from_settings.sql | Enterprise | `crm_scope_ids(page)`: Companies / Contacts lists + search follow Settings › Security (page_data_scopes) |
| 108 | sql/108_cs_campaigns.sql | Enterprise | `cs_sequences.kind / from_address / launched_at / launched_by`: one-time CS campaigns, team mailbox |
| 109 | sql/109_mk_templates.sql | Enterprise | `mk_templates`: Marketing e-mail templates |
| 110 | src/base/sql/110_base_invoice_source_seller.sql | Base | `invoices.source` manual/auto; `base_billing_settings.seller_*` (issuer for invoices + Facturae XML); `base_bill_up_to` marks its invoices auto — applied 2026-11-05 |
| 111 | sql/111_crm_import_api.sql | Enterprise | `client_api_keys.scope` (files / crm) + `settings`, access `form`: companies & contacts import API keys (Settings › APIs) — applied 2026-11-06 |
| 112 | sql/112_company_fields_light_refresh.sql | Enterprise | `cf_trg_tenant_wide`: a company field's new choices / new field no longer rebuild every contact (only rename / retype / delete) — applied 2026-11-06 |
| 113 | sql/113_account_manager.sql | Enterprise | `company_assignees.is_manager` (one per company): account manager = starred person of Visibility; `companies_fx`/`companies_view_sql` key `account_manager`, `company_row_json.__manager`; old "Account Manager" custom field migrated to the star and removed — applied 2026-11-06 |
| 114 | sql/114_cs_flows.sql | Enterprise | CS sequences as trees (`cs_sequences.flow`), runs `node/wait_until/last_log_id`, `cs_email_log` opened/clicked/replied/links/node/from_address, `cs_run_events`, `cs_mailbox_sync`, `cs_track()`, `cs_mark_replies()`; hourly `cs_send_due()` → **cs-engine** — applied 2026-11-06 |
| 115 | sql/115_invite_bill_mode.sql | Enterprise | `entry_invites.bill_mode` fixed/they (who decides what an invitee bills); `alert_invite()` gives new series dates the figure the invitee chose; `calendar_entries.outlook_hide` (details left out of the Outlook event) — applied 2026-11-06 |
| 116 | sql/116_mail_known_only.sql | Enterprise | GDPR: `mail_is_known(tenant, email)` / `mail_row_known(...)` (contact, colleague, company e-mail, client contact list, or a company's own website / e-mail domain, or a company-linked contact's domain — never public domains); triggers drop unknown mail on insert (`ticket_mail_messages`) and e-mail tickets from unknown requesters (`tracking_tasks`); restrictive SELECT policy `mail_known_only` hides stored mail whose people left the CRM — applied 2026-11-07 |
| 117 | sql/117_purge_unknown_mail.sql | Enterprise | deletes the e-mail stored before 116 from people not in the CRM (64 rows on Konsolidator) — to run in the SQL editor |
| 118 | sql/118_project_team_alerts.sql | Enterprise | `alert_project_team()` + trigger `trg118_project_team_alerts` (after insert / update of team on `projects`): each person on the team gets a `user_alerts` row — kind `project_new` (created, e.g. Incoming › Build project) or `project_added` (put on an existing team), ref_type `project`, title = client, body = service · kick-off — applied 2026-11-09 |
| 119 | src/base/sql/119_connected_accounts.sql | Base | `connected_accounts` (several Gmail / Google Calendar / Outlook accounts per person: provider, email, services mail/calendar, status; RLS own rows select/delete) + `connected_account_tokens` (RLS on, no policies: service role only) — applied 2026-11-09 |
| 120 | src/base/sql/120_my_outlook_connection.sql | Base | `my_outlook_connection()` (security definer, caller only): account_email, connected_at, last_refresh (expires_at − 1h), scopes of your outlook_tokens row — never the tokens — applied 2026-11-09 |
| 121 | sql/121_client_churn_end.sql | Enterprise | `client_products.ends_on` (a running product stops that day: a churn on a future date) + `client_products_status_chk` widened to active/expired/cancelled/renewed/paused/ended — applied 2026-11-10 |
| 122 | sql/122_upsell_in_contract.sql | Enterprise | `client_products.contract_tracking_id` (+ index): the contract an upsell / hand-added product was signed into — applied 2026-11-10 |
| 123 | src/base/sql/123_connected_meta.sql | Base | `connected_accounts.provider` + `meta`; `connected_assets` (pages / Instagram / ad accounts of a Meta login, RLS own select) + `connected_asset_tokens` (service role only) — applied 2026-11-10 |
| 124 | src/base/sql/124_connected_linkedin.sql | Base | `connected_accounts.provider` + `linkedin`; `connected_assets.kind` + `linkedin_org` — applied 2026-11-10 |
| 125 | src/base/sql/125_connected_mailrelay.sql | Base | `connected_accounts.provider` + `mailrelay` (API-key account); `connected_assets.kind` + `mailrelay_group` |
| 126 | sql/126_report_sharing.sql | Enterprise | `sales_reports.shared_with` + `editors` (uuid[]); select/update policies widened; guard trigger (only the owner changes owner/sharing); alert trigger `report_shared` / `report_owner` — to run in the SQL editor |
| 127 | src/base/sql/127_whatsapp.sql | Base | `connected_assets.kind` + `whatsapp_number`; `whatsapp_messages` (in / out per number, RLS same tenant) — WhatsApp Cloud API |
| 128 | sql/128_handoff_alerts.sql | Enterprise | `billing_settings.handoff_notify` jsonb ({all, pipelines}) + trigger `trg128_handoff_alert` on handoffs insert → `alert_push(…, 'handoff_new', …, 'handoff', id)` — applied 2026-11-11 |
| 129 | sql/129_expansion_pipelines.sql | Enterprise | `pipelines.expansion_kind` (upsell / cross_sell) + `client_upsells.motion`; triggers: deal in such a pipeline ↔ client upsell (shared id `client_upsells.deal_id`), deal leads status/name/value/owner; `expansion_backfill(pipeline)` — applied 2026-11-23 (Enterprise, apply_migration) |
| 130 | src/base/sql/130_connected_google_ads.sql | Base | `connected_assets.kind` + `gads_customer` (Google Ads accounts of a Google login, last-30-days spend / clicks / conversions in extra) |
| 131 | sql/131_contracts.sql | Enterprise | `contract_templates` (catalogue contract blueprints, config jsonb) + `tracking_contracts` (contracts on deals: data jsonb, total, first_year), tenant RLS — applied 2026-11-11 (migration name "130_contracts", before Base claimed 130) |
| 132 | sql/132_ticket_mail_manual.sql | Enterprise | `ticket_mail_known()` (116's trigger) takes the tenant the row will get (it ran before trg_set_tenant, so every ticket created from Tickets › Inbox was dropped) and keeps a ticket filed by hand (request header `x-ticket-by-hand: 1`) — applied 2026-11-12 |
| 133 | src/base/sql/133_connected_google_analytics.sql | Base | `connected_assets.kind` + `ga_property` (Google Analytics 4 properties of a Google login, last-28-days users / sessions / key events in extra) |
| 134 | sql/134_fast_deal_visibility.sql | Enterprise | `my_visible_tracking_ids()` (uuid[], security definer) + the `team_visibility` policies of trackings and every deal table (products, services, contacts, employees, files, phase events, notes, meetings, tasks, proposals) check `tracking_id = any((select my_visible_tracking_ids())::uuid[])` instead of `can_see_tracking()` per row — same rule, a sales rep's page of deals 1.9 s → 23 ms — applied 2026-11-13 |
| 135 | sql/135_mk_forms.sql | Enterprise | Marketing › Forms: `mk_forms` (fields/settings jsonb, token, status draft/live/closed, response_count) + `mk_form_responses` (answers jsonb, contact_id, company_id, source, meta), tenant RLS; `mk_form_public(token)` and `mk_form_submit(token, answers, meta)` (security definer, granted to anon): saves the answer, finds the contact by e-mail / creates it, finds the company by name or website / creates it, links them, fills mapped fields (fill-blanks or overwrite), optional add to a fixed list — applied 2026-11-13 |
| 136 | sql/136_contract_groups.sql | Enterprise | Clients › Contracts: `contract_groups` (client_id, main_key, member_key, unique per tenant+member) — contracts of one client grouped under a main one; keys `t:<deal id>` / `l:<client id>|none`; tenant RLS — applied 2026-11-14 |
| 137 | src/base/sql/137_tenant_billing.sql | Base | `tenant_billing_manager()`; `tenant_billing_entities` (a company's legal entities / tax IDs to be billed under, one default; boss / org superadmin read+write) + `tenant_subscription_invoices` (what Next billed the company for the CRM: users, price per user per month, discount, VAT, bill-to snapshot, status, PDF; boss reads, platform superadmins write) — applied 2026-11-14 |
| 138 | sql/138_tenant_billing_events.sql | Enterprise | `tenant_billing_events` (each change to SQL 137's two tables, client or Next side, by triggers) + `tenant_billing_seen` (per person per company) + `user_alerts` kind `billing_next` to the company's bosses when Next changes their billing; realtime — applied 2026-11-14 |
| 139 | sql/139_mail_clients_only.sql | Enterprise | `mail_view_rules()`, `mail_is_client()`, `mail_row_allowed()`, `mail_can_see()`; sync trigger / read policy / ticket-from-mail trigger use clients-only (or the CRM, setting `keep`); restrictive policy `mail_whose` (who reads whose mail, page_data_scopes `mail_view`) — applied 2026-11-15 |
| 140 | sql/140_mail_view_reports.sql | Enterprise | `mail_can_see()`: scope `reports` (own + everyone below them via profiles.manager_id) and picked people add to any scope — applied 2026-11-15 |
| 141 | sql/141_mail_boss_follows_lists.sql | Enterprise | `mail_can_see()`: a Boss with their own line in 'mail_view' `users[id]` follows it (Settings › Tickets › Whose mail lists); unmoved Bosses still read all — applied 2026-11-15 |
| 144 | sql/144_marketing_senders_autopublish.sql | Enterprise | `marketing_campaigns.sender_account`, `marketing_posts.auto_accounts`, `mk_social_due()` + cron `marketing-social-due` (LinkedIn auto-publish) — applied 2026-11-16 |
| 145 | sql/145_connected_smtp.sql | Enterprise | `connected_accounts.provider` + `smtp`, `connected_accounts.settings jsonb` (IONOS Mail / SMTP mailboxes) — applied 2026-11-16 |
| 146 | sql/146_marketing_post_mentions.sql | Enterprise | `marketing_posts.mentions jsonb`, `marketing_posts.link_preview jsonb` (LinkedIn @mentions + the link card) — applied 2026-11-16 |
| 147 | sql/147_mk_form_actions.sql | Enterprise | `mk_form_submit` learns `settings.actions` (company on/off, company types, a deal, a task); `mk_form_public` hides actions — applied 2026-11-17 |
| 148 | sql/148_deal_phase_filter.sql | Enterprise | `phase_cond_sql()` + `deal_phase_index()`; `companies_view_sql` / `contacts_view_sql` learn filters of type `phase` (entered a deal phase since / before / between …) — applied 2026-11-17 |
| 149 | sql/149_mk_workflows.sql | Enterprise | Marketing workflows: `mk_workflows` / `mk_workflow_runs` / `mk_workflow_events`; `marketing_sends.campaign_id` nullable + `workflow_id, wf_run, wf_node, links`; `mk_track()` accepts the send’s own links; `mk_workflows_due()` + cron `marketing-workflows` (every 5 min) — applied 2026-11-17 |
| 150 | src/base/sql/150_entry_google_events.sql | Base | `calendar_entries.google_event_ids jsonb` ({ connected account id: Google event id }) — entries copied to Google Calendar get updated / removed instead of duplicated — applied 2026-11-17 |
| 151 | src/base/sql/151_entry_invite_mail.sql | Base | `calendar_entries.invite_mail jsonb` ({ team, guests, emails[] }) — e-mail calendar invitations chosen in the step-by-step pop-up — applied 2026-11-17 |
| 152 | sql/152_entry_roles_calendars.sql | Enterprise | `calendar_entries.split_of uuid` (the same time logged on more roles of a project: one entry per extra role, split from the first, on delete cascade) + `calendar_entries.calendars jsonb` ({ outlook, google: [account ids] }, null = all) — applied 2026-11-17 |
| 153 | sql/153_mk_workflow_list_trigger.sql | Enterprise | Marketing › Workflows "Joins a list": trigger on `marketing_list_members` insert + on `mk_workflows` (switched on with backfill) → `mk_workflow_runs` (source `list:<list>:<contact>`), functions `mk_wf_list_runs`, `mk_wf_list_member_added`, `mk_wf_list_backfill` — applied 2026-11-18 |
| 154 | sql/154_mk_workflow_dynamic_lists.sql | Enterprise | Marketing › Workflows "Joins a list" with dynamic lists: tables `mk_dynamic_members` (who is in each dynamic list, entries, left_at) + `mk_dynamic_sync` (lease), RPCs `mk_dyn_lease(minutes)`, `mk_sync_dynamic_list(list, contacts[])`, `mk_wf_dyn_runs`; `mk_wf_list_backfill` also takes dynamic members — applied 2026-11-18 |
| 155 | sql/155_mk_list_engine.sql | Enterprise | Marketing dynamic lists worked out on the server: `mk_list_ids` / `mk_list_people` (MkEngine in SQL, helpers mk_* and mk_lx_*), `mk_deal_values`, `mk_touch`, `mk_dyn_sync_all` (pg_cron marketing-dynamic-lists every 5 min), RPCs `mk_dyn_sync_now`, `mk_list_check`, table `mk_list_parity`; `mk_sync_dynamic_list` asks the server. Needs 154 — applied 2026-11-18 (in Supabase as migrations 155_mk_list_engine_part1 / _part2_rules / _part2_sync / _mk_touch_fast / _mk_lists_fast_lookups; the file is the final state) |
| 156 | sql/156_mail_signatures.sql | Enterprise | `mail_signatures` (each person's e-mail signatures: name, html, is_default — one default per person; RLS own rows); Tickets › reply by e-mail ends with it — applied 2026-11-19 |
| 157 | sql/157_ticket_files.sql | Enterprise | `ticket_files` (pictures and files on tickets / tasks: task_id, update_id = the comment they came with, storage_path, name, mime, size; RLS company + own rows) + private bucket `ticket-files` (<tenant>/<task>/…) — applied 2026-11-20 |
| 158 | sql/158_profile_photos.sql | Enterprise | `profiles.avatar_url` + public bucket `avatars` (own folder `<user id>/…` only) — profile photos instead of initials; Base can read the column too — applied 2026-11-20 |
| 159 | sql/159_profile_linkedin.sql | Enterprise | `profiles.linkedin_url` — your LinkedIn link on Settings › Your account ("Use my LinkedIn photo" goes through the profile-photo edge function) — applied 2026-11-20 |
| 160 | src/base/sql/160_base_sites.sql | Base | `base_sites` + `base_site_versions` (Growth › Website: the AI website builder — pages/sections as JSON, the published copy, SEO, history) + `public_site(slug)` (anon reads a live site) + `base_site_slug_free()` + public bucket `site-assets` — applied 2026-11-20 05:10 |
| 161 | sql/161_line_bill_to.sql | Enterprise | `bill_to jsonb` on client_products and tracking_potential_services (handoff: who each line is invoiced to) — applied |
| 162 | sql/162_license_bills.sql | Enterprise | `license_bills`: one row per billed licence period (Billing › Licenses) — applied 2026-12-02 |
| 163 | sql/163_cs_mail_signals.sql | Enterprise | What comes back that isn't the client: `client_contacts_log.auto_kind/preview`, `cs_email_log.auto_reply_at/auto_kind/bounced_at`, tables `mail_signals`, `mail_signal_sync`, `contact_mail_issues`, `mail_previews`; `cs_auto_subject()`, `cs_mark_replies()` leaves automatic replies out, `cs_apply_mail_signals()`, `mail_signals_due()` + pg_cron mail-signals-hourly (:03) — applied 2026-11-28 23:50 (existing data fixed: 38 automatic replies marked, 55 replies that were only automatic taken back) |
| 166 | sql/166_cs_audiences.sql | Enterprise | `cs_audiences` (saved CS audiences: by rule or a list of people made from a sent campaign; RLS tenant_all, set_tenant_id) — applied 2026-11-29 22:05 |
| 167 | sql/167_cs_start_dates.sql | Enterprise | cs_sequences.start_mode 'dates' (check widened), `cs_next_date()`, triggers `cs_runs_on_dates` (cs_sequence_runs) and `cs_seq_dates_moved` (cs_sequences) — applied 2026-11-29 22:30 |
| 164 | src/base/sql/164_base_shipments.sql | Base | Products that ship: products.ships / sku / weight_kg / size_cm / reorder_level / lead_time_days; tables `warehouses`, `shipments`, `shipment_lines`, `shipment_events`, `stock_moves`; view `product_stock` — applied 2026-11-29 |
| 164b | src/base/sql/164b_brazo_physical_demo.sql | Base | Brazo demo data only (5 physical products, 2 warehouses, sales, invoices, shipments with events) — applied 2026-11-29 |
| 165 | src/base/sql/165_base_shipment_entries.sql | Base | `shipments.entry_id` / `delivered_entry_id` (the Calendar's Shipment / Delivered entries) — applied 2026-11-29 |
| 165b | src/base/sql/165b_brazo_logged_demo.sql | Base | Brazo demo data only (calendar Shipment / Delivered entries, November shipments, auto invoices) — applied 2026-11-29 |
| 168 | src/base/sql/168_base_invoice_expected.sql | Base | `invoices.expected_date` (when the client said they'll pay; Billing bulk "Expected payment") — applied 2026-11-29 (filed as 166 first, renumbered) |
| 169 | src/base/sql/169_base_ai_access.sql | Base | AI per company: `ai_platform`, `ai_tenant_settings` (off by default), `platform_ai_usage.cost_eur` + trigger, `ai_allowance()`, `ai_month_spend()` — applied 2026-11-30 |
| 171 | sql/171_mk_list_folders.sql | Enterprise | `marketing_lists.folder` (text, null = no folder): Marketing › Audiences groups lists in folders — applied 2026-12-01 |
| 172 | sql/172_mk_campaign_archive.sql | Enterprise | `marketing_campaigns.archived_at` (null = not archived): Marketing › Campaigns archive / restore — applied 2026-12-01 |
| 173 | sql/173_mk_workflow_folders.sql | Enterprise | `mk_workflows.folder` (text, null = no folder): Marketing › Workflows groups workflows in folders — applied 2026-12-01 |
| 174 | sql/174_mk_send_agg.sql | Enterprise | `mk_send_agg()` (security invoker, RLS applies): per-campaign send counts in one query — Marketing opens without paging every send — applied 2026-12-01 |
| 175 | sql/175_cs_offerings.sql | Enterprise | `cs_offerings` (what we offer: name, linked catalog products, colour) + `cs_client_offerings` (client × offering: has true/false): Customer success › Accounts › Products matrix and audiences "has / doesn't have" — claimed 2026-12-02 |
| 176 | sql/176_mk_post_folders.sql | Enterprise | `marketing_posts.folder` (text, null = no folder): Marketing › Social groups posts in folders — claimed 2026-12-02 |
| 177 | sql/177_mk_form_assets.sql | Enterprise | storage bucket `form-assets` (public pictures of Marketing forms: background, header, footer, logo; <tenant>/<form>/<file>) — claimed 2026-12-02 |
| 178 | sql/178_mk_form_folders.sql | Enterprise | `mk_forms.folder` (text, null = no folder): Marketing › Forms groups forms in folders — claimed 2026-12-02 |
| 181 | sql/181_lusha_autosync.sql | Enterprise | Lusha AutoSync: `lusha_sync_rules`, `lusha_sync_runs`, `lusha_sync_changes`, `lusha_contact_checks`, `lusha_sync_candidates()`, hourly `lusha_sync_due()` (pg_cron → edge function lusha) — claimed 2026-12-03 |
| 182 | sql/182_mk_recurring.sql | Enterprise | Recurring campaigns: `mk_recurring` (schedule, list, e-mails in order, sender), `marketing_campaigns.recurring_id` + `server_send`, `mk_recurring_people()`, pg_cron every 5 min → marketing-hub `rec_due` — claimed 2026-12-03 |
| 185 | sql/185_mk_prospecting.sql | Enterprise | Maya › Prospecting: `mk_prospect_plans` (who to find, monthly Lusha credit budget, cadence, list), `mk_prospect_accounts` (target companies found on the web / added), `mk_prospects` (people found, score, tier A/B/C, revealed, imported), `mk_prospect_runs`, pg_cron hourly → lusha `prospect_due` — claimed 2026-12-05 |
| 184 | sql/184_mk_series_forms.sql | Enterprise | Automatic series with a form: `mk_recurring.form` (on, mode each/one, form_id, brief, list_id, origin), `marketing_campaigns.form_id`, mk_recurring status also `ended` (183 sets it; 182's check refused it) — claimed 2026-12-04 |
| 183 | src/base/sql/183_base_mk_autopilot.sql | Base | Clickwise automatic series: mk_recurring.ai/brief/learn/lang/avoid_days/max_per_send/context, `ai_allowance_for`, `mk_server_recipients`, `mk_series_reach`, `mk_recurring_due` also wakes ai-gateway `rec_prepare` — claimed 2026-12-03 |

## 8. Requests between the chats
Write requests here; the other chat answers in the log and ticks them.
- [x] **Enterprise → Base (2026-12-05): take the whole Maya into Base — Automatic series with a form in every e-mail, Find people (SQL 185), Inbound leads (SQL 185 mk_inbound) and the rows landing.** The user is moving his marketing to Base. Server side is shared and live; copy `src/components/pages/contacts/agent/*` + `series/*`, fix the import paths, wire MarketingHub like ContactExport, translate. Step-by-step + gotchas: §9 "2026-12-05 22:05 · Enterprise · HANDOFF → Base". DONE by Base 2026-12-05 22:50 (see §9).
- [x] **Enterprise → Base (2026-12-02, URGENT): production build is broken by `src/base/pages/billing/agent/BillingAgent.css`.** Under `/* ---------- the agent card ---------- */` two lines have no selector (`  background: radial-gradient(90% 160% at 100% 0%, …` and `  box-shadow: inset 0 0 0 1px …`) since commit ae5fc28; `vite build` stops there, so no Vercel deploy has gone out since 2026-12-02 00:38. Put their selectors back or delete the two lines (deleting them makes `vite build` pass). See §9 2026-12-02 09:55. DONE by Base 2026-12-02 10:20 (the two lines removed; see §9).
- [ ] **Base → Enterprise (2026-11-28): after signing in, always land on Home (KERNEL, `src/components/login/LoginPage.tsx`).** The user wants every sign-in to open Home first; today `launch()` goes to `takeReturnTo()` (the page the session ended on), so they land on Billing, Projects… Please make `dest` ignore `back` for the app (`/home`, superadmins `/superadmin`), and drop `rememberReturnTo` in ProtectedRoute if nothing else needs it. Base already does it on its side (BaseApp.tsx, see §9 2026-11-28 22:50); Enterprise users still get the old behaviour until this is done.
- [ ] **Base → Enterprise (2026-11-20): public route for Base websites (KERNEL, `src/components/routes/AppRoutes.tsx`).** Growth › Website publishes sites; visitors have no account. Please add, next to `/f/:token`, outside ProtectedRoute: `const SitePublicPage = lazy(() => import("../../base/pages/growth/website/SitePublic"));` and `<Route path="/w/:slug/*" element={<Suspense fallback={null}><SitePublicPage /></Suspense>} />`. And for the subdomains (`<slug>.<VITE_SITES_DOMAIN>`): at the very top of the router (before sign-in), `if (siteFromLocation())` (exported by the same file) render only `<SitePublicPage />` for every path. Needs `VITE_SITES_DOMAIN` (e.g. `sites.atebiz.com`) in Vercel plus a wildcard domain `*.sites…` on the project (DNS by the user). Until then a published site opens at /w/<slug> only for signed-in Base users (Base route in BaseApp).
- [x] **Base → Enterprise (2026-11-14): issue CRM invoices to companies (SuperAdmin).** DONE by Enterprise 2026-11-14 23:40 (console › a company › Billing; see §9). SQL 137 adds `tenant_subscription_invoices` (+ `tenant_billing_entities`, the legal entities / tax IDs a company is billed under). Base's Settings › Your account shows them to the company's boss. Please add to SuperAdmin › a tenant: list its billing entities and record / issue invoices into that table (number, dates, users, `price_per_user` per month, `discount_pct`, net, VAT, total, status, `bill_to_*` copied from the entity, PDF url). Only superadmins can write it (RLS).
- [ ] **Base → Enterprise (2026-11-14): include `src/base/**` in the i18n dictionary.** Base now has the Language picker (Settings › Interface, kernel `i18n.ts`). Texts that only exist in Base (Pipeline library and guide, Integrations panels, Organization steps, Interface page…) are not in `i18n/<lang>.json` yet, so they stay English. Please run the i18n script over `src/base` too (or tell Base how to run it).
- [x] **Base → Enterprise (2026-11-12): two accounts in two tabs (KERNEL).** DONE by Enterprise 2026-11-12 11:15 (see §9); Base sign-outs switched 2026-11-14 (v73) — Base: switch your own Sign-out buttons (src/base/framework/Dock.tsx, SuperAdmin.tsx, pages/settings/SettingsPage.tsx) to `signOut({ scope: "local" })`. Today `smartStorage` in `src/components/api/supabase.ts` prefers localStorage, so with "Keep me signed in" all tabs share one session: signing in as someone else in tab 2, or signing out there, leaves tab 1 sending a closed session → "Not authenticated" / "Session not found" (seen 2026-11-12 09:50, inder@brazo.com ↔ indera@konsolidator.com). Ready-to-paste replacement in `src/base/requests/supabase-tab-sessions.ts.txt`: each tab keeps its own session; localStorage only seeds new tabs and is shared by tabs of the same user. Also the logout button → `supabase.auth.signOut({ scope: "local" })` (global closes that user's other tabs too). Base can't edit these files.
- [ ] **Base → Enterprise (2026-11-09): edge function `connected-accounts` — DEPLOYED by Base 2026-11-09 21:20 (v1); Enterprise: just adopt the source into `supabase/functions/connected-accounts/` when convenient.** The code is in `src/base/requests/connected-accounts.index.ts.txt` — copy it to `supabase/functions/connected-accounts/index.ts` and deploy it. Actions `connect` / `disconnect` / `check` / `token`; tables from SQL 119. It needs the secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (plus the existing `MS_CLIENT_ID`, `MS_CLIENT_SECRET`). The front end also reads `VITE_GOOGLE_CLIENT_ID`. Base's Settings › Integrations calls it to add Gmail, Google Calendar and extra Outlook accounts (the first Outlook stays in `outlook_tokens` / `outlook-sync`, untouched). Enterprise can use the same table / function for its own multi-account mail.

---

## 9. Change log
Newest first. Format: `### YYYY-MM-DD HH:MM · Chat · title` then bullets: files, what changed, tags (**KERNEL / DB / PORT? / IDEA→ENT**), deploy state.

- **2026-12-13 · Base · Maya › Social UI polish v4 (CSS only).** Softer, rounder, more relief on the series page (set-up and posts): pill inputs and selects (46 px, `.msp .sel-trigger` restyled), 22 px textareas, 26 px section cards, 22 px network cards, layered shadows with a green ring + deeper shadow on hover and a lime-green focus ring; round segments, days and +/- steppers with hover states; the app's select drop-down is styled while Social is on screen (`body:has(.msp) .sel-pop`: 20 px, soft shadow, 38 px options, the chosen one dark with a lime tick, drop-in animation); sections rise in staggered on Set-up only; post cards lift 2 px on hover; save bar rounder.
- **2026-12-13 · Base · Maya › Social set-up: CTA drop-down, bar pill fix, Set-up only in order (no SQL).** What people should do is now a drop-down multi-select (`CtaPick`, portaled + fixed so it never gets clipped): the field shows the chosen ones as numbered chips (1 lime, 2 dark, 3 soft), the list numbers them in the order picked (max 3), “Something else…” + Add for your own; same cta storage. The bar's switch (and the post tabs) re-measure their sliding pill whenever a button changes size (translation / fonts arrive after the first paint) — it was misaligned on opening. Set-up only: three columns that reach the bottom (Where | When over What | Look), two columns below 1500 px (Where then Look | When then What); the page sits 4 px from the bottom. Renamed classes that clashed with the Marketing overview CSS (`.msp-row` → `.msp-wrow`, `.msp-auto` → `.msp-grow`, `.msp-card` → `.msp-pc`, `.msp-grid` → `.msp-lay`) — that clash put a raised box around “Posts a week” and a glow round the topic box. i18n added.
- **2026-12-13 · Base · Maya › Social series set-up: CTA priorities, your own colours, calmer back (no SQL, no deploy).** What people should do is now a picker like the campaigns' goals (`CTAS`: book a demo, visit the website, read or download, sign up to an event, comment or write to us, follow us, buy or ask for a price + “Something else” to type your own): up to 3, numbered 1 / 2 / 3 in the order clicked; stored readable in `mk_social_series.cta` as “1. Book a demo · 2. Visit the website” (old free text becomes the own entry), which ai-gateway already passes as call_to_action. Look: Dark / Light / Your colours — custom shows Background, Second tone and Text (swatch picker + typed hex) and the accents have a rainbow swatch for any colour; saved in look.bg / bg2 / ink / accent / accentInk, which pilotSvg already reads; the preview uses them. What to talk about grows with the text (no drag handle, count n / 1,500). Back button: same as campaigns but its hover now fades a lighter gradient in, a soft lime ring and the arrow nudging left (no flat-colour jump). Fixed the save bar being squashed in Set-up only. i18n added.
- **2026-12-12 · Base · Maya › Social series page: two layouts, fits the screen (no SQL).** The hub bar now holds a switch (`BarSeg`) between “Set-up + posts” (the set-up beside the post cards) and “Set-up only” (the set-up on the whole page, all four parts open: Where | When + What | Look in three columns ≥1500 px, two below); remembered in localStorage `msp-series-mode`. Clicking a number in the header goes back to the posts on that tab. The page no longer scrolls: the set-up and the posts each scroll inside their own card (`.msp.is-fit.is-series`), below 1060 px it stacks and scrolls normally. i18n: Set-up + posts, Set-up only.
- **2026-12-12 · Base · Maya › Social series header v3: light (no SQL).** The series page header is no longer the dark green band: a white raised card like the campaigns' rail and the overview card, with exactly the campaigns' back (`mcv-rback`: dark round, lime ←, no extra ring), the name in dark ink, the three filter numbers as the overview rows' soft tiles (chosen one lime, no tilt on hover) and Plan now / On as soft square tiles (green icons; pulsing green dot when on). No glow.
- **2026-12-12 · Base · Maya › Social series header: icon tiles (no SQL).** Plan now and On / Paused are now two square 56 px glass tiles with only an icon and a tooltip (`.msp-hico`): Plan now = a calendar with a sparkle (new `I.plan`, white), On / Paused = a power icon, lime and glowing with a pulsing lime dot when on, grey when paused, red dot if the last plan failed (`I.power`). Both Social pages sit closer to the hub's bar (`.mg.gp.msp { padding-top: 0 }`). i18n: the four tooltips.
- **2026-12-12 · Base · Maya › Social series page header v2 (no SQL).** Back is now the campaigns' / searches' round `mcv-rback` (← in lime); the “Maya · Social · Series” eyebrow is gone, only the editable name. The three numbers (To review / Coming up / Published) ARE the post filter (buttons, the chosen one lime; counts = the tab's posts); the tabs and Plan now left the posts card, which now starts with the cards. Plan now is a glass tile in the header (`.msp-hplan`); On / Paused is a tile too (`.msp-hrun`: pulsing lime dot, “On · Maya plans each week” / “Paused · Nothing is written”, switch with a ticked knob). i18n: Last plan failed, Nothing is written, {0} plans each week.
- **2026-12-12 · Base · Maya › Social overview: icon-only main action (no SQL).** In the By post list Approve / Publish now / I posted it / See it are a round 34 px icon (`.is-main.is-ico`); hovering (or focusing) it unrolls its name to the left. The actions column is now 230 px; the list's discard question reads “Discard?”. Save while editing keeps its text. i18n: Discard?.
- **2026-12-12 · Base · Maya › Social overview: list polish (no SQL).** By post list: no edit button — a click anywhere on a row (but its buttons) opens its text under it, folding open (grid-rows animation) with a character count, Esc closes (`PostRow`). Discard (the ×) now asks twice: the actions turn into “Discard this post? Keep / Discard” for 4 s (`PostActs` — also on the series page's cards). Round controls: pill Approve / Publish now (124 px), round 34 px icons, pill post tabs with a sliding dark pill (`.msp-tabs-ink`, also on the series page), pill series filter (modern pop). Smoother: rows re-rise on tab change, picture zooms softly on hover, the whole-page card no longer tilts on hover. i18n: Discard this post?, Post text, Esc to close, {0} characters.
- **2026-12-12 · Base · Maya › Social overview: the list's actions line up (no SQL).** In the By post list every row now has the same buttons in the same places (`PostActs … all`: copy always shown, download greyed out when there is no picture), the main button a fixed 122 px and the icons 32 px, so the right edge is even row to row. Cancel / Try again keep their text (`.is-txt`). i18n: No picture.
- **2026-12-12 · Base · Maya › Social overview: By post as a list (no SQL).** The overview's By post view is no longer cards but a list (`PostList`, `.msp-pl*`): one low row per post with a 52 px picture (opens it), the opening line in bold + the rest on one line, network, series, when (planned / scheduled / published) and the same actions as the cards (shared `PostActs` component); editing opens the text under the row. Sticky column header, only the list scrolls. The series page keeps its cards. By post's icon is now a speech bubble. i18n: See the picture, published.
- **2026-12-12 · Base · Maya › Social overview v5 (no SQL).** By series / By post and the round “+” (New series) moved into the hub's top bar (`BarSeg` = the bar's `mk-seg` with its sliding ink, `gp-newb`, in `.msp-tools`); the title “Post series” and the number pills are gone (the post tabs already count each state), so the card starts with the list. Only the list scrolls, as in v4.
- **2026-12-12 · Base · Maya › Social overview v4 (no SQL).** The overview no longer has the green band header nor scrolls as a page: one card fills the screen with a low top bar (icon + “Maya · Social / Post series”, the numbers as small pills — to review (lime when >0), coming up, published · 30 d, series on —, By series / By post, dark “New series” button; the old “+” in the tab bar and the dashed new-series row are gone), the post tabs + series filter under it when by post, and only the list (series rows with a sticky column header, or the post cards) scrolls inside, no visible scrollbar (`.msp.is-fit`, `.msp-top`, `.msp-st`, `.msp-scroll` in MkSocial.css). The series page is unchanged. i18n: Post series, coming up, published · 30 d.
- 2026-12-12 · Base · Maya › Social: the band is compact (one short row: name and state, low number tiles with the figure beside its label, the switch; ~95px instead of ~150). A demo series in Brazo (data, asked for): "Cierre de grupo para CFOs (demo)" — paused, launched 3 days ago, LinkedIn / Facebook / X shown first, Instagram publishing by itself, 3 a week Mon-Wed-Fri 10:00, topics, tone Expert, link + "Reserva una demo", dark look — with 7 posts (4 to review: LinkedIn, Instagram, X, Facebook; 1 coming up; 2 published) and Maya's graphics in public/demo/maya-social-1…6.jpg (no accounts set, so nothing publishes). ai-gateway: the kicker pill of the graphics is wider (long words fit). Files: MkSocial.css, ai-gateway/index.ts, public/demo/*.jpg.
- 2026-12-12 · Base · Maya › Social v3 — post SERIES (SQL 209, applied 2026-12-12). Like Campaigns: an OVERVIEW (band: to review · coming up · published 30 d · series on; "By series" — rows with name + topic, on/off/launch switch + rhythm, network chips (a lime dot = publishes by itself), posts to review / coming up / published, next post, delete; a dashed "New series" row and + in the bar — or "By post" — the three tabs, a series filter, the cards with their series name) and inside a SERIES (back, its name typed in the band, its numbers, Launch / on-off; left the folding set-up Where · When · What · Look; right its posts and "Plan now"). An empty Social shows the intro with "New series". Data: mk_social_series (one row per series, the old per-company mk_social_pilot is no longer used — it was empty); marketing_posts.pilot_series; mk_pilot_due wakes for due series. ai-gateway: pilotPlan per series (moments taken per series, the series name goes to Maya, posts get pilot_series, last_plan_at / last_error on the series), pilot_due loops due series, pilot_plan { series }. Deleting a series sets aside its unpublished posts. **Deploy ai-gateway.** Files: agent/MkSocial.tsx, agent/MkSocial.css, ai-gateway/index.ts, sql/209_base_mk_social_series.sql, i18n (+40).
- 2026-12-11 · Base · Maya › Social: the set-up is folding sections (Where · When · What · Look), one open at a time, each with a one-line summary when folded (networks with their colour dots and how many publish by themselves; rhythm; topic + tone; colour + theme + name); the column stays in view and scrolls inside (sticky, no scrollbar); a dark save bar slides up from its foot only when something changed (Undo / Save). Files: MkSocial.tsx, MkSocial.css, i18n (+10).
- 2026-12-11 · Base · Maya › Social (SQL 208): Maya writes, designs and publishes the company's posts by herself. New section in Maya's picker ("Social", tab msocial → agent/MkSocial.tsx + MkSocial.css). Left, the set-up (mk_social_pilot, one row per company): networks LinkedIn / Facebook / Instagram (account, LinkedIn "post as" page, Facebook page, Instagram account; mode "Show me first" or "Publishes by itself") and X / TikTok (prepared for you to post — no connection yet); posts a week, days, hour (Madrid); topics, tone, language, link, call to action; look (dark/light, accent, name and website on the pictures, AI photos when available). Launch = the standing yes to use the AI (confirm), then she plans at once; on/off switch afterwards. Right, her posts (marketing_posts series "maya-pilot", source "maya", one network each, pilot_state review/approved/rejected): To review (approve → scheduled with the account; edit; copy text / download picture; set aside), Coming up (publish now, "I posted it" for X/TikTok, back to review), Published (link). Server: ai-gateway pilot_plan (app "Plan now") + pilot_due (pg_cron "marketing-social-pilot" hourly → mk_pilot_due, companies not planned in 20 h): one idea per free moment of the next 7 (then 14) days, texts per network in each one's style (Claude tool "posts", MK_MODEL; feeds company_about, recent ideas and the company's own last published posts for its voice; never invents figures or people), one 1080×1080 brand graphic per idea (SVG templates headline / stat / quote / tips → PNG with resvg-wasm + Inter from GitHub, bucket mk-media public); optional AI photo when OPENAI_API_KEY is set (AI_IMAGE_MODEL, default gpt-image-1) and the look asks for photos; mode auto → status scheduled + auto_accounts, else draft + review; metered as "marketing_social_pilot" within the AI allowance. marketing-hub: publishMeta — Facebook page (/photos or /feed with the page token) and Instagram (/media + /media_publish, retried while processing); social_due publishes LinkedIn + Facebook + Instagram parts named in auto_accounts; social_publish takes network "facebook"/"instagram". mk_social_due wakes for all three. Maya's picker: "Inbound leads" and "Automatic series" are out. **Deploy ai-gateway and marketing-hub.** Files: MarketingHub.tsx, agent/MkSocial.tsx, agent/MkSocial.css, ai-gateway/index.ts, marketing-hub/index.ts, sql/208_base_mk_social_pilot.sql, i18n (+90).
- 2026-12-11 · Base · Maya's section picker: "Inbound leads" and "Automatic series" are out (Find people, Campaigns remain); their pages stay in the code. File: MarketingHub.tsx.
- 2026-12-11 · Base · Maya campaigns › journey board: fixed — leftover declaration lines from two removed multi-line rules (.mcv-jb-x, .mcv-jb-it) swallowed the .mcv-jb-road rule, so the columns stacked on top of each other (only E-mail 1 showed). Removed; braces balance, esbuild parses the file clean. File: MkGrow.css.
- 2026-12-11 · Base · Maya campaigns › journey board header: no "Campaign journey · <name>" title; the numbers are white raised tiles (icon chip, figure, what it is; a thin bar for reached and replied; demos lime, AI dark) at the same height (48px); "Back to the list" is an icon-only button (title + aria-label). Files: MkCampaigns.tsx, MkGrow.css.
- 2026-12-11 · Base · Maya campaigns › journey board: the coloured strip on the left of the live iteration card is gone (the green edge and the "now" badge mark it). File: MkGrow.css.
- 2026-12-11 · Base · Maya campaigns › journey board: the open/close animation redone. It grows leftwards from exactly the panel (its measured width, clip-path), then the header and the columns come in one by one; closing, the content goes first and the card folds back onto the panel. Meanwhile the list behind steps back (faded, slightly smaller, blurred) and returns; the panel hides under it. Board items use --c (not --i, which .mg.gp's entrance rule grabs). Reduced motion: no animation. Files: MkCampaigns.tsx, MkGrow.css.
- 2026-12-11 · Base · Maya campaigns › journey board v2: the "over time" box is gone; the e-mail columns take the whole height — a raised header (number, dates, how many got it), reply % and demos with a bar, then the iterations as cleaner cards (number chip, now / retired, subject, four icon tiles: got it · opened · replied · demos, a bar, who booked and how it was traced); the live one is marked (green-lime edge, light glow), retired ones are flatter; the current e-mail's column has a lime ring; the cards scroll inside with a faded end. Files: MkCampaigns.tsx, MkGrow.css.
- 2026-12-11 · Base · Maya campaigns › Who got it: the journey BOARD + demos traced to their e-mail (SQL 207). "Board" on the journey panel opens it over the list (grows out of the panel, Esc / "Back to the list" folds it back): the campaign's numbers; the road — each e-mail a column left to right with the wait between them, its dates, reply and demo bars, and its iterations as cards (subject, got it / opened / replied / demos, who booked and how it was traced, AI cost; a card → back to the list filtered to it); then over time — a lane per e-mail, a bar per day (week past 12 weeks) of sends with replies and demos on it. Tracing: the click tracker (manage-users ?mk=c) adds ?mks=<send> to booking-page links (/b/<slug>), the booking page passes it (p_meta.send), so a demo booked from an e-mail's link belongs to that send ("link"); without it, it still goes to the last e-mail of the campaign before booking ("last"); mk_campaign_people uses it, mk_campaign_demos(p_series) says how. The "is-people" panes now sit at fixed grid cells (row 1) so the board can lie over them. **Deploy manage-users.** Files: MkCampaigns.tsx, MkGrow.css, grow.ts, BookingPublic.tsx, manage-users/index.ts, sql/207_base_mk_demo_trace.sql, i18n (+25).
- 2026-12-11 · Base · Booking page: required fields block the request. SQL 206 applied (fields per page; the server refuses a booking without them — tested, rolled back). The page's button stays off until a time is picked AND every required field is in ("2 required fields left"), and each required label turns into a green tick once filled. Files: BookingPublic.tsx/.css, i18n (+4).
- 2026-12-11 · Base · Booking page v3: a deep green page with soft lights drifting behind (lime, emerald, teal; a faint grid; still for reduced motion) and one frosted-glass frame (max 1320px, compact): who on the dark glass, two light glass panels — calendar on top (tiles 48px) with the day's times below as a grid of pills (scroll inside, faded end), and Your details one field per line. Back from the full-screen v2. Texts that were blocked from translating (No time picked yet, N times free) now translate. Files: BookingPublic.tsx/.css.
- 2026-12-11 · Base · Booking page: more room — the page takes the screen (up to 1760px wide, the height of the window): wider panes (340 | calendar | 440), bigger calendar tiles and times, the times fill the height (scroll inside, faded end), Your details one field per line (no two side by side), larger fields, the request button stays in view; compact on short screens (≤900px high); below 1240px it goes back to growing with the content. Times show their length instead of "until …". Files: BookingPublic.tsx/.css.
- 2026-12-11 · Base · Booking page redesigned + what people fill in (SQL 206). /b/<slug>: three raised cards — who (dark green, lime, facts as chips, the steps Pick a day › Pick a time › Your details), the day and time (calendar of raised tiles with a lime bar for how free each day is, today underlined; times as 3D pills, the picked one lime) and Your details (picked time on top, fields with icons, Required / optional, red when missing; "Request this time" only once a time is picked). Responsive: 3 columns → who on top + 2 (≤1240px) → 1 column (≤820px, the details pane scrolls into view after a time). Settings › Booking page: "What people fill in" — Company, Job title, Phone, What they want to talk about: Required / Optional / Don't ask; name and e-mail always. SQL 206: mk_booking_pages.fields, mk_bookings.job; mk_booking_public returns fields; mk_booking_request checks the required ones (job in p_meta.job — same signature), drops the ones switched off, new contacts get the job as position. 206 applied on 2026-12-11. Files: BookingPublic.tsx/.css, BookingCard.tsx/.css, sql/206_base_booking_fields.sql, i18n (+24).
- 2026-12-11 · Base · Marketing: no general Overview tab any more — the Overview is E-mail's own, first in its drop-down (Overview, Campaigns, Templates, Audiences, Workflows) and where E-mail opens (TOP_OF overview → email, TOP_FIRST email → overview; the page still opens on it). Its cards are about e-mail only: out went Social views, Engagement, Form answers, Write with AI, Social by network, Best posts, Forms; Coming up / This week / Planned / Drafts / Needs you only count e-mails (no posts, forms or failed posts); Quick actions = E-mail, List, Workflow; card groups Figures · E-mail · Audiences · Plan & act. New board key "mkOverviewEmail" (default: reach, delivered, open, click, replies, bounce + coming up, last campaigns, funnel, needs you, latest opt-outs). Customer success button still shows on the Overview. Social, Ads and Landing will get their own overviews later. File: MarketingHub.tsx, i18n (+13).
- 2026-12-11 · Base · Maya: her overview page is gone from the section picker — Maya starts at Find people, then Campaigns, Inbound leads, Automatic series (TOP_FIRST agent → "prospect"; an old link or remembered tab "agent" lands on Find people). MkAgent.tsx stays in the code, unused by the menu. The journey panel inside a campaign's "Who got it" stays. File: MarketingHub.tsx.
- 2026-12-11 · Base · Maya › Campaigns › Who got it: the journey panel (SQL 205). On the right of "Who got it" a panel that folds to a thin rail (animated width, kept per browser in localStorage "mk.camp.journey"; folded it shows one dot per e-mail). On top: e-mail N of max, people reached of the people in the lists (bar), e-mails sent / replied / demos / AI so far. Then each e-mail as a timeline (got it, replied %, demos, AI €) with its iterations (got it, replies, demos, reply bar, AI cost); a click filters the list on the left (fE/fI, again = everyone) and the list zooms in with a lime flash. At the end "Where they came from": each list / Maya search of the campaign — people in it, reached, replied, demos. SQL 205: platform_ai_usage.ref_id (nullable) + index; mk_campaign_ai(p_series) and mk_campaign_lists(p_series) (security definer, own company). ai-gateway fills ref_id for the sequence job (s.id) and for user calls that send `ref` (campWrite/campTranslate now pass the campaign id) — AI cost per campaign counts from now on; a call goes to the iteration written within 15 min of it. Files: MkCampaigns.tsx, MkGrow.css, grow.ts, ai-gateway/index.ts, sql/205_base_mk_campaign_journey.sql, i18n (+19). **Deploy ai-gateway.**
- **2026-12-10 · Base · Imports into lists: people already in the CRM — fill, replace or keep.** App + **SQL 204 (APPLIED: sql/204_base_contacts_match.sql)**. `contacts_match(p_rows jsonb)` (security invoker, the caller's company by RLS, read-only): for many people in one call, the contact already in the CRM, best first — same e-mail · same LinkedIn profile · same phone (mobile or landline, last 9 digits, either way round, same first name when the row has one; the exact same name wins a shared number) · same full name at the same company (website domain or name) · same full name when the row has no e-mail and only one contact has it — with their current data. Lusha (companies/LushaProspect.tsx: search people / a Lusha export → contacts + a Marketing list): the people already there are flagged ("In your CRM", found by …) and stay ticked; over the import bar a question — "N of them are already in your CRM · found by e-mail / LinkedIn / phone / name — what should the import do with their data?": **Fill empty fields only** (recommended) · **Replace with Lusha's data** · **Keep the CRM data** (only added to the list, and not revealed — no credits) · Leave them out; each option says how many fields it fills / overwrites (importCore diffRecord / patchFor, the same as Contacts › Import). On import they're matched again after the reveal and updated as chosen; the done screen says how many were updated; the import batch counts them. Contacts › Import (contacts/ContactImport.tsx): contacts are now also found by LinkedIn and by landline (ContactFoundBy + "linkedin", importCore). i18n +22 (incl. the main import's "Fill empty fields only" / "Keep the CRM data" / "recommended", untranslated before). tsc clean.

- **2026-12-10 · Base · Find people: engine v2 — more people per search, less AI.** Functions **lusha + ai-gateway (DEPLOY BOTH)** + **SQL 203 (APPLIED: sql/203_base_mk_prospect_engine2.sql: mk_prospect_runs.beat_at, hops)** + app. Why a search of 1,000 brought ~100 ("Prueba 1": 70–155 looked, 8–37 new a run): one Lusha query with every filter at once (all roles × countries × sizes × 12 sector words × has a work e-mail) — a universe of ~150 people — and each run started again at page 0, so it saw the same people. Now (lusha/index.ts, "Engine v2" above prospectFind): the search is split into **slices**, most precise first — the target companies 25 at a time (all of them, max 5 a company), roles + countries + sizes + sector words, each country without the sector words, then the departments + senior levels the roles belong to (Lusha's own filter values); every slice keeps its **own page** in the plan's cursor (`cursor.pg`, Lusha's pagination.total says when it's done; all done → starts over at most once a week); the roles are **widened once by Maya** (ai-gateway server job `prospect_expand`, feature marketing_prospect_expand, AI_MODEL_PROSPECT = Haiku by default, cached on the search as cursor.xk / xt, the allowance applies; AI off → the roles as written); a run counts **NEW people** (per_run = new people, 1–2,000) and when a call's 2½ minutes run out it **hands over** to the next call of the same run (action `prospect_more`, x-cs-cron, up to 12 calls, the run row beats `beat_at`; the reveal + import only on the last call); Lusha first for all of it, Apollo for what's missing (before: half each); Apollo also counts new people with a fixed page of 100; a Lusha error stops the hand-overs; the hourly runner skips a search that is still going. Cost: Maya on the web only below 200 targets (was 600), 5 web searches a call (was 8, ~110k tokens a call), 30 companies asked (was 20), its brief cached, model AI_MODEL_PROSPECT_WEB (Sonnet unless set). App: isLive uses beat_at (grow.ts Run + beat_at, hops); "People per run" hint says new people. Deno check: no new errors (lusha 1 and ai-gateway 6 pre-existing). Tags: shared functions (lusha, ai-gateway are Enterprise's too) — **PORT?** to Enterprise's copy of MkProspect / grow if it differs.

- **2026-12-10 · Base · Maya's overview: her campaigns first, and what her AI costs; the Marketing tabs redone.** App + **SQL 202 (APPLIED: sql/202_base_mk_maya_overview.sql)**. SQL 202 (additive, two read-only security-definer functions, the caller's company only): `mk_maya_campaigns()` — per Maya campaign: e-mails sent, people reached, opened / clicked / replied, demos (a booking on your page by someone it wrote to, after its first e-mail to them, not cancelled), the furthest e-mail sent, last 30 days, last send; `mk_ai_spend(p_days)` — this month's AI in € (the company's and Maya's = features 'marketing%'), the limit, Maya's calls / tokens / by feature, and per day for the last p_days. Maya page (MkAgent): the band's four tiles are now Campaigns sending, Reply rate (of the people written to), Demos booked, My AI this month (€ of the limit, last 14 days as bars); under it **My campaigns** — every active (then paused) campaign as a raised row: name + state, who it goes to (lists with their size, Maya's searches in lime), where it is (E-mail N of up to 8 as a track, the live iteration as a dark pill, last send), reply rate with a bar and a tick at her average, demos as a lime coin; opening a row opens the campaign (setCampWant + go("mcamp")); a strip with e-mails / replies of the last 30 days, opened %, e-mails since they started; drafts as a link. Beside it a dark card **My AI this month**: € (counting up) of the limit, a meter (Maya lime, the rest of the company's AI mint), 30 days of bars, by what (finding companies, who to find, writing e-mails, automatic series, studies and answers) and tokens · calls · € per reply (30 days). Then Next moves · What I'm doing for you · Best moment, then What I've learned · the e-mail chart; Winners and flops and Who answers left (they live in E-mail). Maya's series list no longer counts her campaigns (kind 'maya'). AgentGo + "mcamp". Tabs (MkTabs, MarketingOverview.css "Section tabs v3"): a raised white track, the tab you're on a dark-green 3D pill with a lime icon and a soft lime glow under it, springing to the tab picked; the others lighten on hover with the icon lifting. Files: agent/MkAgent.tsx, agent/MkAgent.css, MarketingOverview.css, sql/202_base_mk_maya_overview.sql; i18n +42. tsc clean.

- **2026-12-10 · Base · Marketing: the section drop-down redone; Maya's page bar emptied.** MkSubPick (the drop-down beside the tabs: Maya › Maya / Find people / Campaigns / Inbound leads / Automatic series, and the same in E-mail, Social, Landing): a raised white pill (lime orb for the page you're on, the chevron in a round chip that turns dark + lime when open, a lime ring), the menu springs out of the button (scale, a slight 3D tilt, blur clearing, a small pointer), a small section eyebrow, rows come in one by one with raised tiles; the page you're on is lime with a dark tile and a check that pops; the others show an arrow on hover; it folds back on close (160 ms); arrow keys move through it, Esc closes; reduced motion respected. Maya: the green "Ready" state and "Study my marketing" left the page bar — the study is now the chip in Maya's band (Study my marketing / Study vN +new, a spinner while she studies). Files: campaigns/MarketingHub.tsx (MkSubPick), MarketingOverview.css (Section picker v3), agent/MkAgent.tsx, agent/MkAgent.css. tsc clean.

- **2026-12-10 · Base · Workflows: folders as cards (ported from Enterprise 455fae3).** Enterprise's 2026-12-09 22:45 change applied 1:1 to Base's copy (the same diff, only the paths differ; Base's imports kept): each folder is one white card with a coloured folder tile, name, "N workflows · N paused" and its totals in the list's columns (on / off, a dot per workflow, in progress, e-mails, opened %, replies); click or the chevron opens it; rename / remove on hover; open, its workflows are plain rows with hairlines; "Not in a folder" is the same kind of card. Base and Enterprise MkWorkflows are again identical apart from the imports. Files: src/base/pages/growth/campaigns/workflows/MkWorkflows.tsx, MkWorkflows.css. tsc clean.

- **2026-12-10 · Base · Find people: inside a search, as Campaigns.** Same layout as a campaign: the rail (back, name, state; four steps — Who to find, Where she looks, Companies, Credits and rhythm — then People; at the bottom Find people now and the on / off switch), one question per step in the middle and, on the right, Found (seen + Best / Good / Others / Imported bars), Credits this month (with a meter) and Last searches. Who to find: one row per criterion with its chips in the field style, Maya's proposal in the header, company size as pills. Where she looks: the sources as tiles (people / companies) with their state. Companies: the switch for adding them before each search, add by website, then the list fills the rest with Suggest companies in its bar. Credits and rhythm: the standard rows (credits, reveal, per run, rhythm, days, hour, list). People: full width, search · count · tiers, the chosen bar, the table restyled. The band with the big KPIs and the step bar are gone. No data changes. MkProspect.tsx, MkGrow.css (page class `mcv-fp`), i18n (+ "{0} targets" → "{0} objetivos").

- **2026-12-10 · Base · Campaigns: rounder controls.** Fields 16px corners (link 18, signature 20, the open list 20), the chevron and link chips round, segment pills 13px, the rail switch card 20px, the sequence flow 20/14. MkGrow.css.

- **2026-12-10 · Base · Campaigns: controls v2.** Every field on the campaign pages (selects, numbers, link, search, signature) is now the same white field: 42px, 12px corners, a hairline and a soft lift, a green ring on focus; the select chevron sits in a small lime chip (dark when open) and its list is rounder with a lime chosen row. Segments (Text/HTML, days/weeks/months, Read/Edit, filters, languages) are a light track with a raised white pill instead of the dark pill. Switches are dark green with a lime knob and a check. The rail switch is a light card: status dot (lime on, amber paused) + word on the left, switch on the right. CSS only, scoped to `.mcv` (the dropdown list via `body:has(.mcv)`); MkGrow.css.

- 2026-12-10 · Base chat · App only. Campaigns: the iterations of an e-mail are a dropdown next to the e-mail one (newest first, "· now" on the live one, sent · replied as the hint). Who got it takes the whole width (no right panel): search, an e-mail filter (All the e-mails / E-mail N · sent) and an iteration filter (All its iterations / Iteration N), the Everyone / Replied / Demos segment; clicking a person opens their timeline and reply right under their row. Files: MkCampaigns.tsx, MkGrow.css; i18n +6.

- 2026-12-10 · Base chat · App only. Campaigns: **Who got it is its own item on the rail** (under The e-mails, step `people`): the people by e-mail × iteration with a search, the Everyone / Replied / Demos filter as the standard segment (counts in pills) and the group counts as pills (sent · replied · 1 demo / N demos); on the right the person picked (timeline + reply) or, with nobody picked, all the e-mails (sent, replied, demos, a row per e-mail that opens its newest group). The e-mails view keeps only the e-mail (full height) and its numbers + Ask Maya. Files: MkCampaigns.tsx, MkGrow.css; i18n.

- 2026-12-10 · Base chat · App + functions + **SQL 201 (APPLIED: sql/201_base_mk_campaign_people.sql)** + demo data. Campaigns are a **sequence per person that learns**: e-mail 1 when they come in; with "Again to whoever didn't reply" on, e-mail 2, 3… (up to 8) go to each person who didn't reply one period after the one before (per person, mk_seq_recipients with p_wait_days = the period in days; no rounds by date any more). Each e-mail has **iterations**: the versions Maya writes as she learns — ai-gateway `seqPrepareOne`: one live version that went to ≥40 people (or ≥15 and 3 weeks) and is a week old → she writes a better one from the results (challenger + history), the old one is retired with its result; the next e-mail is written once the last one went out, up to 8 (`max = gapDays ? 8 : 1`), rounds-by-date off (`m.rounds_by_date`). marketing-hub `seqDue`: steps > 1 only with a period (`gapDays`), wait = the period, asks Maya every send day (iterations / next e-mail). SQL 201: `marketing_sends.reply_preview` (nullable) + `mk_campaign_people(series)` (caller's company): one row per send — e-mail, iteration, when, opened / clicked / replied, the reply (reply_preview or the first inbound ticket mail after it), a booking on the booking page by the same e-mail after it and before their next e-mail. App: The e-mails = a selector of e-mails (iterations · sent), iteration chips (It. N + reply %, the live one marked), Read | Edit (earlier iterations read-only), the e-mail, and **Who got it** below: groups e-mail × iteration (count · replied · demos), filter Everyone / Replied / Demos, rows with Opened / Clicked / Replied / Demo flags; click a person → right panel: their timeline and their reply. Step 3: "Again to whoever didn't reply" + Every N days/weeks/months + the flow E-mail 1 → +N → … up to 8 (no draft-days / OK rows). Campaigns with sends open on The e-mails. grow.ts: `campPeople`, `CampPerson`; mayaOf max = again ? 8 : 1 (steps kept). **Demo data (asked by the user)** in Brazo: list "Maya · Directores financieros de grupos (demo)", Find-people search "Directores financieros de grupos (demo)" (paused) with 23 weekly runs and 195 people (contacts/companies custom.demo = true, e-mails on .example), campaign "Directores financieros · Demo" (id 7d516252-e32d-405b-82c3-b273841d421b, **paused**) with 4 e-mails / 10 iterations, 573 sends, 26 replies with text, 14 demos (mk_bookings meta.demo, past, accepted). **Deploy marketing-hub and ai-gateway.** Files: MkCampaigns.tsx, MkGrow.css, grow.ts, supabase/functions/marketing-hub/index.ts, supabase/functions/ai-gateway/index.ts, sql/201_base_mk_campaign_people.sql; i18n +33.

- 2026-12-10 · Base chat · App only. Campaigns › The e-mails redone in look A (same three columns as the steps): in the middle the title (+ A/B chips, Read | Edit), then e-mail 1 and each "everyone again" round as raised cards on one line (label + date, subject, state; the picked one dark; unwritten ones outlined), and the picked e-mail below in a white card (the reader / the fields). On the right: how it's going (sent, then Opened / Clicked / Replied bars; or when it goes / when Maya drafts it) with Maya's angle, and "Ask Maya" — the change box always open with the quick suggestions and "Change it", then the other actions as rows (Another angle, Another version A/B when A/B is on, Give my OK, Remove). Rail: the launch switch is one line, 48 px, no description; "The e-mails" counts e-mail 1 + the rounds written. Old list/inbox markup gone (dropStep, canNext, title/sub, SEQ_WAITS import removed). Files: MkCampaigns.tsx, MkGrow.css; i18n +13.

- 2026-12-10 · Base chat · App + functions (no SQL). Campaigns are **warm only: no follow-ups**. One e-mail per person (e-mail 1 to whoever is new, every day), then "everyone again" rounds to whoever didn't reply. "E-mails per person" removed from step 3; `mayaOf` keeps only step 1 (`seq.max` = 1, older written follow-ups dropped on the next save); `blankSeq` max 1. marketing-hub `seqDue` only sends step 1 (steps sliced to 1, so rounds go to whoever got e-mail 1) and no longer asks Maya for a follow-up; ai-gateway `seqPrepareOne` never writes one (max = 1). **Deploy marketing-hub and ai-gateway.** Files: MkCampaigns.tsx, grow.ts, supabase/functions/marketing-hub/index.ts, supabase/functions/ai-gateway/index.ts.

- 2026-12-09 · Base chat · App only. Campaigns: the step's head is one compact line (a 44 px icon tile, the question, the 4-part progress) — no "Step N of 4" and no line under it. Changing the lists no longer reloads the right side: the count, the countries and the people stay until the new answer arrives (`whoKey` drops late answers for other lists), the people dim a moment instead of emptying, no row entry animation there, the bars slide to their new width; the bottom spinner only when loading more. Files: MkCampaigns.tsx, MkGrow.css.

- 2026-12-09 · Base chat · App only. Campaigns › step 2 Who: one list (a row each: name, "Maya's search" / "Your list" beside it, the count on the right), not two columns; the search stays at the top and Everyone / Only new at the bottom — only the list scrolls (the step's body gets `is-<step>`; `.mcv-stepb.is-who` doesn't scroll, `.mcv-wt` does). Files: MkCampaigns.tsx, MkGrow.css.

- 2026-12-09 · Base chat · App only. Campaigns, look A v2: no footer (Back / Saved / Next) — you move through the steps on the rail; the rail is light (white → pale green, raised; the step you're on is the dark card with a lime number, done steps lime checks, the line between them pale green; the back button dark with lime). Each step opens with a raised lime icon tile (the goal's icon / people / clock / mail), "Step N of 4", the question, its line and a 4-part progress (done dark, current lime), under a soft lime glow. Goal and list tiles raised white; the summary cards get a dark icon tile in their heads, the top country bar in lime. Fix: the step body was class `mcv-body`, already the composer's textarea class — now `mcv-stepb`. Files: MkCampaigns.tsx, MkGrow.css.

- 2026-12-09 · Base chat · App only (no SQL). Campaigns: **the campaign in 4 steps, look A** (the user picked sketch A of 4 on a design canvas). Steps `goal` · `who` · `when` · `how` (+ `mails`). The page is a grid: a dark rail (290 px: back, the name to edit, draft/on state; the 4 steps on a line with what you chose — goal, N people, every day · hour, the mailbox — lime check when done; then "The e-mails" with Maya's count; at the bottom the On / Launch switch), the step in the middle (eyebrow "Step N of 4", one big question, a line, the answer, Back / "Next: X" in lime — step 4: "Launch the campaign", or "See the e-mails" when on), and on the right what you're building (Gets it: N people, repeated ones, the top 5 countries as bars; Some of them: the people, searchable, scrolling). Step 1: the 6 goals as tiles (icon, name, what it leads to; the first picked is Main), the button's link(s), what Maya should tell them. Step 2: the lists and Maya's searches as tiles with their counts and a search, then Everyone / Only new. Steps 3 and 4: the same standard rows as before (When it goes / How it goes out). The e-mails (inbox) sit beside the rail. Launched campaigns open on The e-mails, new ones on step 1. MultiPick removed (unused). Files: MkCampaigns.tsx, MkGrow.css; i18n +36.

- 2026-12-09 · Base chat · App only. Campaigns › The e-mails, look 3 — inbox style (chosen by the user: "too much empty space"): one card; a 330 px list of rows on the left (number, subject, day · sent · replied; the picked one white with a dark left bar and a lime number; "Everyone again" rounds below), the e-mail filling the rest — a 64 px bar (E-mail N, day chip / wait select, A/B; Read | Edit, Ask Maya, the grouped actions), then the e-mail full width: sender avatar + name + mailbox, "Sent to" with the 3 real people as small tabs, the language chips, a big subject, the preheader, the body. Edit shows the fields in the same place, full width. No stage, no centred sheet. Files: MkCampaigns.tsx, MkGrow.css.

- 2026-12-09 · Base chat · App only. Campaigns › The e-mails, new look: the list is a timeline (a node per e-mail on a line — dashed to the ones Maya hasn't written yet — and a raised card beside it, dark + lime when picked; no version count there, it's in the header). The one you picked: one header row (E-mail N + its day chip / the wait select / the round's date, the A/B chips; then Read | Edit as one segment, Ask Maya in lime, the other actions in one grouped pill), and a soft green stage where the e-mail sits as a sheet of paper in the middle (max 760 px): sender avatar + name (first line of the signature) + mailbox, "To <name>", a big subject; Edit shows the fields on the same sheet. Files: MkCampaigns.tsx, MkGrow.css.

- 2026-12-09 · Base chat · App only (no SQL, no function change). Campaigns: **The e-mails is no longer a step** — you launch with 1 (goal & who) and 2 (sending). Launching (On switch) asks once, in the confirm, for the AI: Maya writes e-mail 1 right then (client campWrite, saved with its translations) and `seq.auto` is forced on, so ai-gateway seq_prepare writes each next follow-up / round when its time comes. `notReady` no longer needs e-mail 1 inside the campaign (from the list: "Open the campaign to launch it — Maya writes e-mail 1 then"). The third button of the stepper ("The e-mails", spark icon, never "done") opens a list + detail: left, every e-mail (written ones with day, sent / replied, versions; the next follow-up Maya will write; the "everyone again" rounds with their date and state); right, the one you picked shown with real people and the language chips (Edit → the fields; "Ask Maya" → the change bar; another angle; another version A/B; Give my OK for rounds; remove). Not written yet → what Maya will do and when, with "Write it myself" / "Maya, write it now". Launched campaigns open on The e-mails. "E-mails per person" (Up to N) and "Try two versions" (A/B) moved to Sending › When it goes; the "Maya writes & learns" switch and "Add a follow-up" are gone. Files: growth/campaigns/agent/MkCampaigns.tsx, MkGrow.css; i18n +28.

- 2026-12-09 · Base chat · App only (no SQL). Campaigns › Sending: the page no longer moves when you click a field, a dropdown or type — CampView snapshots the scroll of every container around the page (and the window) on mousedown/focusin/keydown/click and puts it back (rAF, 60 ms, 260 ms), so a dropdown's scrollIntoView or a focus can't shift the hub. "How it goes out" now uses the same rows as "When it goes": Mailboxes is one row with an "Add a mailbox…" select (first option "New sending mailbox…" opens the SMTP box, which now has a close ×); each mailbox is a sub-row with a × to remove it; "Each mailbox, at most a day" is a sub-row; the language counts moved into the hint of "Maya writes in"; Signature has Text/HTML in the control column and the editor fills the rest of the card, bottom level with the left card. Files: growth/campaigns/agent/MkCampaigns.tsx, MkGrow.css; i18n +4 s, +2 p.

### 2026-12-11 10:30 · Enterprise · Marketing › Social: why LinkedIn posts didn't go out by themselves, and the fix
- files: src/components/pages/contacts/ContactExport.tsx, MarketingOverview.css
- cause: the 5-minute runner (cron marketing-social-due → mk_social_due → marketing-hub social_due) only publishes posts whose auto_accounts has `linkedin` (the sign-in). Posts made by the AI series, the CSV import, or the composer before LinkedIn was connected only carried `linkedin_as` (the page), so they were "publish by hand" and nothing went out. Runner and function work (the cron succeeds every 5 min)
- fix: the AI series and the CSV import give new LinkedIn posts the sign-in as the composer does (liAutoFor: the page the post names, or the first page you run, or your profile); the posts list shows "You publish it" for by-hand ones and "Didn't go out" (red, the reason on hover) when the runner failed; a bar above the list counts the future scheduled LinkedIn posts still set by hand and "Let them go out by themselves" switches them on in one click (auto_accounts.linkedin + linkedin_as, clears an old auto_error)
- tags: PORT? (src/base marketing)
- deploy: written to the Mac · user to commit

### 2026-12-11 10:05 · Enterprise · Marketing › Social: a published post says "Published"
- files: src/components/pages/contacts/ContactExport.tsx, MarketingOverview.css
- the posts list showed a published post's figures (👁 0 ♥ 0) instead of its status as soon as it had any result row (a LinkedIn post published from the app always has one: its link), so nothing said it had gone out. Now a published post always shows the green "Published" chip (hover: when), its views and likes beside it only once there are figures, and a ↗ link to the post
- the hub says once, as a toast, when a post went out on LinkedIn since you last looked (by itself or from here; this browser remembers what it showed, localStorage mk.pubSeen)
- noted: most scheduled LinkedIn posts carry only the page (auto_accounts.linkedin_as) and not the sign-in (auto_accounts.linkedin), so they are "publish by hand" and the hourly runner skips them; they show "Ready now" when due
- tags: PORT? (src/base marketing, if it has the same list)
- deploy: written to the Mac · user to commit

### 2026-12-11 09:15 · Enterprise · Calendar: entry buttons above the photos, Today's shadow no longer cut
- files: src/components/pages/calendar/CalendarModern.css
- hovering one of your entries shows ✓ / ✕ / log on top; the colleagues' photos step aside (fade down) while the buttons show, instead of covering them
- the Today pill's shadow was clipped by its slide-in box (overflow hidden): the box now has room around the pill (padding with matching negative margin)
- tags: PORT? (src/base calendar)
- deploy: written to the Mac · user to commit

### 2026-12-11 09:05 · Enterprise · Calendar: Today only when needed, relief and motion everywhere
- files: src/components/pages/calendar/CalendarPage.tsx, CalendarModern.css
- Today (lime pill with a back-arrow) slides in only once you leave this week / month, and out again when you're back
- relief: the lime card has a soft light-to-lime gradient, a top highlight and a lime-tinted shadow; the white card, the grid and the month get layered shadows; the round buttons, arrows and To-do have depth
- motion: Week / Month is one black thumb that slides; buttons lift on hover and press on click (the bell rings, the time-off gear turns, the arrows nudge); the booked bar grows in; day headers react; the week's cards rise in day by day; cards lift and tilt slightly toward you on hover and press on click; month cells and chips lift; all off with reduced motion
- checked at 1280 / 1440 / 1913: nothing overlaps (the week label got wider for "Nov 30 – Dec 4, 2026")
- tags: PORT? (src/base calendar)
- deploy: written to the Mac · user to commit

### 2026-12-11 07:55 · Enterprise · Calendar header: a lime card and a white card (design 3)
- files: src/components/pages/calendar/CalendarPage.tsx, CalendarModern.css
- the header (class cv-bar cvl, styles cvl-*) is two round cards. Lime (#dcf46a): back (white circle) · "Week 51" big over its dates (month view: the month over the year; a click opens the date picker) · black round arrows · "Booked this week" (the Counting picker sits in that label) with your days / target and a white bar (booked light, confirmed black), "N% of your target · Nd confirmed" under it (a click on the figure opens the split). White: Week / Month as a pill with the chosen one black · Today (dimmed when you're on today) · marketing's figures when the megaphone is on · people · marketing · other calendars · invitations · time off (grey circles) · To-do (black pill)
- Revenue and Cutoff left the header (they live in the progress block's tooltip); when colleagues are on screen the bar shows yours. The one-bar (cvx) styles were replaced
- checked at 1280 / 1440 / 1913, week and month, the Counting list: nothing overlaps
- tags: PORT? (src/base calendar header)
- deploy: written to the Mac · user to commit

### 2026-12-11 01:40 · Enterprise · Calendar header: everything in one bar
- files: src/components/pages/calendar/CalendarPage.tsx, CalendarModern.css
- the header is one white bar (hairline ring, soft shadow, aligned with the grid card) instead of separate pills: back · Week / Month · ‹ date › · Today | the figures | people · marketing · other calendars · invitations · time off | To-do, with thin dividers and flat controls
- Week / Month: two icons, the chosen one a mint chip that opens to show its name (icons only below 1500px); the date: week small over the dates, centred, fixed width; Today: a soft grey button with a back-arrow icon, slides in once you leave this week / month
- the figures (new markup, classes cvx-*): Counting as a flat dropdown (label over value), Booked / Revenue / Cutoff as label over value with a thin meter under each (booked lightly, confirmed in full; the cutoff's meter empties as it nears, green → amber → red); StatRing removed (no longer used); the split popover and the Counting list open under the bar
- checked at 1280 / 1440 / 1913 with and without Today, plus the Counting list and the date picker: nothing overlaps or leaves the bar
- tags: PORT? (src/base calendar header)
- deploy: written to the Mac · user to commit

### 2026-12-11 01:05 · Enterprise · Calendar header: icon switch, centred date, dark Today pill, no title
- files: src/components/pages/calendar/CalendarPage.tsx, CalendarModern.css
- the "Calendar" title is gone (the page says it). Week / Month is an icon switch (week and month grid icons in a soft track, a white thumb slides under the chosen one, the chosen icon green); W / M keys unchanged
- the date: the week number (or year) and the dates (or month) are centred on the same axis in a fixed 128px block, so the arrows never move; no dropdown caret (a click still opens the date picker)
- Today: a small dark pill with a lime dot, sliding in once you leave this week / month; round, quiet arrows; the card has a hairline ring and a soft shadow
- checked at 1280 / 1440 / 1913, with and without Today: nothing overlaps
- tags: PORT? (src/base calendar header)
- deploy: written to the Mac · user to commit

### 2026-12-11 00:45 · Enterprise · Calendar header: the date in one card (Week / Month switch + navigator)
- files: src/components/pages/calendar/CalendarPage.tsx, CalendarModern.css
- the Week / Month two-button pill, the "Week 50 · 2026" line under the title and the date navigator are one white card: a switch (Week ◐ Month, a pine track with a lime knob; W / M keys unchanged) · ‹ · the week number and year small over the dates (month view: the year over the month) · › · Today (slides in once you leave this week / month). The title keeps only "Calendar" (hidden below 1520px as before); below 1520px the switch shows only the chosen word
- checked at 1280 / 1440 / 1913: nothing overlaps, also with Today showing
- tags: PORT? (src/base calendar header, if it wants the same card)
- deploy: written to the Mac · user to commit

### 2026-12-11 00:20 · Enterprise · Calendar: answer Outlook / Google invitations (Yes / Maybe / No) from the event card
- files: supabase/functions/outlook-sync/index.ts, src/components/api/outlookSync.ts, src/components/api/googleCalendar.ts, src/components/pages/calendar/CalendarPage.tsx, CalendarModern.css
- the event card (OutlookCard, also used by SalesCalendar) shows "Going?" with Yes / Maybe / No when you're a guest (not the organiser); the answer goes to Outlook / Google and the organiser is told; a declined invitation leaves the calendar (as in Outlook / Google); errors show under the buttons
- outlook-sync: new action `respond` { id, answer: accepted | tentative | declined } → Graph /me/events/{id}/accept | tentativelyAccept | decline (sendResponse; retried without it when the organiser asked for no answers); `events` now also returns `response` and `canRespond` (old fields unchanged). Needs Calendars.ReadWrite, which the connection already has
- Google: respondGoogleEvent patches my own guest status (attendees[self].responseStatus, sendUpdates=all) with the account's token (scope calendar.events, already granted); events carry accountId, response, canRespond; useGoogleEvents re-reads on next:outlook-events
- grid: an invitation not answered yet has a small amber dot by its logo (class is-ask); the card's source chip says "Google" / "Outlook" (Close no longer pushed off the card)
- tags: PORT? (src/base has its own googleCalendar.ts and calendar: the same answer buttons would fit there)
- deploy: written to the Mac · user to deploy outlook-sync (Google works without a deploy) · user to commit

### 2026-12-10 23:58 · Enterprise · Calendar: Tint cards, modern work-type colours, bare logos
- files: src/components/pages/calendar/CalendarPage.tsx, CalendarModern.css, CalendarSettingsModal.tsx
- the week grid's cards (your entries and Outlook / Google events) are a solid wash of their colour with the text in a deep shade of it: no coloured left edge, no gradient. Took place / didn't = a bare tick / cross after the title; cancelled grey and struck; someone else's = grey stripes; not on target = white, dashed. Outlook / Google: tentative = white dashed, free = white outlined, out of office = stripes, working elsewhere = dotted, several at once = stacked
- the calendar's logo floats bare in the card's corner (Outlook = an envelope in its blue, Google = the four-colour G, no tile or circle; SrcGlyph also draws these in the all-day tags, month chips and the event card); the join-the-call button is a bare video icon (no white circle), the live one a dark pill with "Join"
- readableBg keeps a colour that is already lively as chosen (it used to over-saturate them); fallback type colour #17b26a; the work-type colour swatches in calendar settings are the new modern set
- DB (data only, no schema): work_types colours of the old seeded set were changed in every tenant: #12b57f→#17b26a (green), #b51233→#7a5af8 (red internal → violet), #b59f12→#f79009, #b57112→#ef6820, #128cb5→#0ba5ec, #b51297→#dd2590 · Base reads the same work_types colours
- tags: DB · PORT? (src/base calendar cards, if it has its own copy of CalendarPage / CalendarModern)
- deploy: written to the Mac · colours applied in Supabase · user to commit

### 2026-12-10 22:58 · Enterprise · Deals › Overview: the list's column titles in their own white band again
- files: src/components/pages/sales/sales/SalesModern.css
- the sticky column header of the deals list (Deal · Stage · Product and owner · Potential value · Close chance) sits in a rounded white band like the rows (it was flat on the page colour since the modern look); the page colour around it still hides the rows scrolling under it
- deploy: written to the Mac · user to commit

### 2026-12-10 21:12 · Enterprise · Billing › Licenses: Period and When centred in their columns
- files: src/components/pages/management/LicenseBilling.css
- Period and When (Renews, How and Next invoice on Renewals; Status on Billed) are centred under their titles, the late / soon chips with them; the header's side padding now matches the rows', so the columns line up
- deploy: written to the Mac · user to commit

### 2026-12-10 21:10 · Enterprise · Billing › Licenses: no coloured left edge on the rows
- files: src/components/pages/management/LicenseBilling.css
- late rows lose the red left edge and renewing-soon rows the amber one; the state is now a soft chip on the text that says it ("9 days late" in red, "in 67 days" in amber)
- deploy: written to the Mac · user to commit

### 2026-12-10 16:30 · Enterprise · Reports: modern, flat charts (no more 3D)
- files: src/components/pages/sales/extras/ReportCharts.tsx, src/components/pages/sales/extras/ReportCharts.css (new), src/components/pages/sales/extras/ReportsModern.css
- the 3D columns, tilted donut, glossy bars and glowing lines are gone: flat rounded columns in one calm emerald (a colour per series when there are several), the figure over each column, a flat donut with gaps, clean lines with their points, a tooltip in pine
- crowded column charts lean their names instead of cutting them to "Com…"; the funnel is a row per step (name · bar · figure · % that went on), so small steps no longer squeeze their names
- a chart in a taller card sits in its middle; the donut's legend stays near it; ready-made reports in New report show their whole name
- the charts' look now lives in ReportCharts.css (imported by ReportCharts.tsx), so Reports, the Reports home and the homepage report cards look the same
- deploy: written to the Mac · user to commit

### 2026-12-10 12:35 · Enterprise · Deal page: every screen size, nothing overlaps or gets cut
- files: src/components/pages/sales/trackings/TrackingDetail.tsx, src/components/pages/sales/trackings/DealModern.css
- medium screens (board 760–980px, e.g. a 1024 laptop): the cards go two by two (HomeBoard duo) instead of three 250px columns; narrow screens: stacked cards are as tall as what they hold (max 720px), a collapsed one just its header
- cards get dk-narrow (430–600px) next to dk-slim (<430px). Activity: no double side padding on slim cards, Note/Task/Meeting split in thirds with the pill matching, words only when narrow, History chips scroll with a fade. Contacts: the company chip shrinks to its icon on slim cards and card titles never run under what sits beside them. Close probability: on slim cards the slider gets its own line. Calculator: "Total if won" readable on the pine
- Close probability collapsed: "No estimates yet" instead of "Sales — · Mgmt —"
- deploy: written to the Mac · user to commit

### 2026-12-10 10:15 · Enterprise · Sales › Deals › Funnel: "there now" inside the bars, "got this far" on the right
- files: src/components/pages/sales/sales/SalesFunnel.tsx
- each stage's bar now holds the deals in it now (count + value, or value + count) and is as wide as they are; the right column "Got this far" counts the deals that reached the stage. The bands between bars still give the share that went on (from the "got this far" figures)
- deploy: written to the Mac · user to commit

### 2026-12-10 09:35 · Enterprise · Sales › Deals: the first deal no longer goes under the header on hover
- files: src/components/pages/sales/sales/SalesModern.css
- the sticky column header paints 6px of page colour below itself and the list started only 6px down, so the first row's hover lift and lime ring were cut; the list now starts 12px down
- deploy: written to the Mac · user to commit

### 2026-12-10 09:05 · Enterprise · Management › Department: a cleaner department dropdown in the header
- files: src/components/pages/management/ManagementPage.tsx, src/components/pages/management/MgmtRelief.css
- with more than 5 departments the header picker is no longer the generic Select inside a groove (the colour dot sat outside it): one white pill (colour dot · name · chevron) opens a list in the period picker's style, each department with its colour, the current one in lime
- deploy: written to the Mac · user to commit

### 2026-12-10 08:55 · Enterprise · Management › Department: rename folders from the tree
- files: src/components/pages/management/ManagementPage.tsx, src/components/pages/management/MgmtRelief.css
- the left tree now renames in place: double-click a folder's name, F2, or right-click › Rename (Enter saves, Esc cancels)
- right-click on a tree folder gives that folder's own menu (open, rename, new folder inside, upload here, cut, copy, paste into, duplicate, delete) instead of the background menu
- deploy: written to the Mac · user to commit

### 2026-12-10 01:30 · Enterprise · Management › Department: the directory works like a client's (file explorer)
- files: src/components/pages/management/ManagementPage.tsx, src/components/pages/management/MgmtRelief.css, src/components/pages/clients/ClientExplorer.tsx
- the department picker moved into Management's header (a segmented pill with each department's colour; a dropdown when there are more than 5); "Pinned" and "Recently changed" removed
- DeptDrive rebuilt on the client explorer's look and behaviour (xpl- styles): tree + folder panes filling the whole height, real app logos (Excel, Word, PDF, Outlook…), image thumbnails, multi-select (click · ⌘/Ctrl · Shift · drag a box), drag to move (Alt copies), cut / copy / paste / duplicate, rename in place (F2), right-click menus on items, folders, tree and path, back / forward / up, search over names, notes, links, tables and authors, drop files to upload; links, notes and tables stay (labelled page icons) with their editors
- ClientExplorer: Menu, Ic, FolderArt, FileArt and MenuItem exported (no change for Clients) and the context menu now stays inside the window (it measured itself mid scale-in and could open past the bottom edge)
- same tables and bucket (dept_folders, dept_items, dept-files); dept_pins no longer read (table untouched)
- tags: PORT? (src/components/pages/clients/ClientExplorer.tsx menu clamp fix)
- deploy: written to the Mac · user to commit

### 2026-12-10 01:15 · Enterprise · Management › Team: the Days / Amount filter chips removed
- files: src/components/pages/management/ManagementPage.tsx
- the "Days · real ▾" and "Amount · real ▾" chips (basis, range and sort per metric) are gone from the Consultants header: MetricChip removed, its state turned into fixed defaults (realized figures, no range, default order); the search and the status legend stay
- deploy: written to the Mac · user to commit

### 2026-12-10 01:05 · Enterprise · Management › Team: the headline as one strip (design I)
- files: src/components/pages/management/ManagementPage.tsx (TeamStrip replaces TkMetric / TkTarget / TkRate), MgmtRelief.css (mts-* block replaces mtk-*; Team card height 86px)
- one raised strip cut into four, two lines each: Days delivered (pine) and Value (lime) with "% of goal", the figure, "of goal" and a small groove; On target with the count, "N below" and a bead per consultant; Avg day rate with the figure, days per consultant and value each
- every part is a button: Days / Value → delivered + planned in a groove with a notch at the goal, and "% with planned"; On target → who is below / met / high; Avg day rate → the two highest consultant rates
- deploy: written to the Mac · user to commit

### 2026-12-10 00:45 · Enterprise · Management › Team: the four headline cards redesigned
- files: src/components/pages/management/ManagementPage.tsx (TkMetric / TkTarget / TkRate replace TeamKpi / TeamStat; rowTone helper), MgmtRelief.css (the mtk-* block; Team card height 148px via --mg-card-h on .mg-tab-team)
- Days delivered / Value: figure, goal and "N% with planned" on the left, a 3D ring with the % of goal delivered (planned share faint) on the right, and a groove across the bottom split into delivered and planned with a notch at the goal + legend. The old "Show planned" swap is gone (everything shows at once)
- On target: the count and one bead per consultant coloured by status (initials, name on hover), then below / met / high
- Avg day rate: the figure and a small bar per consultant (their own €/day) against a dashed team-average line, then days per consultant and value each
- note: class prefix mtk- (tk- is the homepage tasks')
- deploy: written to the Mac · user to commit

### 2026-12-09 23:40 · Enterprise · Management header: selectors centred, period picker
- files: src/components/pages/management/ManagementPage.tsx, MgmtRelief.css, NEW MgPeriodPicker.tsx
- the Team/Backlog/… and Week/Month/… sliders sat at fixed pixel offsets (84px / 58px a step) and missed the buttons (off-centre, Team and Department cramped); buttons are now sized by their words and useSegSlider measures the active button onto the slider (left/top/width/height as CSS vars, every render + ResizeObserver)
- the period ("December 2026") is a button: Month view → a year with its 12 months; Week view → months, then that month's weeks (Mon–Fri); Year view → years; "This month" / "This week" shortcut. The arrows still step one at a time
- deploy: written to the Mac · user to commit

### 2026-12-09 23:20 · Enterprise · Management: the Team page in relief (design E)
- files: NEW src/components/pages/management/MgmtRelief.css (imported last in ManagementPage.tsx)
- the same page lit from above: raised header and cards (white top edge, two-step shadow), grooved tab/period selectors with a lime knob for the active tab, raised prev/next buttons and a pine gear; the green and lime figure cards with depth, gauges as a groove with the value laid in it and a white knob at the tip; On target as beads in a groove; consultant cards raised with no coloured left edge, glossy avatar, bars as grooves with a glossy fill and striped planned part, a raised status pill and a lime "open" knob. Data and layout unchanged
- the header and figure-card styling also reach Backlog / Bonus / Incoming (same classes)
- deploy: written to the Mac · user to commit

### 2026-12-09 22:45 · Enterprise · Marketing › Workflows: folders as cards with their totals
- files: src/components/pages/contacts/workflows/MkWorkflows.tsx, MkWorkflows.css
- each folder is one white card: a coloured folder tile (tint picked by name), name, "N workflows · N paused", and in the list's columns its totals (N on / All off, a dot per workflow by status, in progress, e-mails, opened %, replies); click or the chevron opens it; rename / remove on hover. Open, its workflows sit inside as plain rows with hairlines (no cards in cards, no yellow left edge, folder button only on hover). "Not in a folder" is the same kind of card
- deploy: written to the Mac · user to commit

### 2026-12-09 13:10 · Enterprise · Lists: remembered filters per user (no filters carried from one company to another) · Deals drop a pipeline that isn't there
- files: src/components/pages/companies/CompaniesPage.tsx (useStoredView), src/components/pages/sales/sales/SalesPage.tsx
- useStoredView (Deals, Companies, Contacts, Clients, Contracts, Projects, CS accounts) now keys the browser-stored view by the signed-in user ("np-deals-view:<user id>"): Basilio, using Konsolidator and Atebiz on one browser, got Konsolidator's "Pipeline is any of <id>" in Atebiz → 0 deals. Old unkeyed views are not carried over (filters start clean once)
- Deals: once pipelines load, pipeline ids in the filter that don't exist (deleted, other company) are removed
- tags: PORT? (if Base keeps list filters in localStorage)
- deploy: written to the Mac · user to commit

### 2026-12-09 — Maya › Campaigns: each person in their own language, from their country; Maya translates every e-mail (Base chat, SQL 200)
- SQL 200 `sql/200_base_mk_lists_countries.sql` (APPLIED; tested as Inder: ES 3,196 · CO 219 · MX 132 · IT 76 · PT 71 · DE 71 · FR 10 · GB 4): `mk_lists_countries(lists)` — the countries of the lists' people, each e-mail once (current_tenant, authenticated).
- Languages es, en, pt, fr, de, it — country (ISO code or name, any case / accents) → language in `grow.ts langOf`, the same table in marketing-hub `mkLangOf` (Spain + Latin America → es; Portugal, Brazil, Angola… → pt; France, Belgium, Morocco… → fr; Germany, Austria, Switzerland → de; Italy → it; others → en; no country → the campaign's language).
- Data: `maya.auto_lang` (default on), `maya.langs` (the languages needed besides `lang`), each version / round `tr[lang] = { mail, html, src }` with src = `srcKey` (djb2 of subject, preheader, paragraphs, button, P.S. — the same hash as ai-gateway `trKey` / marketing-hub `mkTrKey`); a translation counts only while its src matches the current text.
- `ai-gateway`: action `mk_campaign_translate` { mail, from, to } (native copywriter brief; keeps placeholders, links, names, list lines; metered as marketing_campaign_write); seqPrepareOne step 4 translates what Maya writes by herself (and anything without a current translation) into maya.langs. `marketing-hub` seqDue: `launchL` splits one e-mail's people by the language of their country (contacts.country) and sends each group its current translation (campaign name "· EN"), else the original. Deploy both.
- `MkCampaigns.tsx`: Sending › "Each in their language" (switch) · "Maya writes in" (6 languages) with "and translates into PT, IT, EN" and chips of people per language; on Save, Maya translates the e-mails that changed (the user's own request: automatic translations) — the Save button says "Translating…"; The e-mails › the preview shows each person in their language, with ES / PT / IT / EN chips (a missing version: "made when you save"). `MkGrow.css`: `.mcv-langs`, `.mcv-pv-langs`. i18n 26 strings.
- marketing-hub: `new Set<string>` for senders (TS2322 from the previous commit).

### 2026-12-09 — Maya › Campaigns › Sending: no "At most a day" — everyone it can, within each mailbox's limit (Base chat)
- `MkCampaigns.tsx`: the "At most a day" row removed; "Each mailbox, at most a day" shows with one mailbox too; new and saved campaigns get max_per_send 2000. `marketing-hub` seqDue: each mailbox's limit (sender_cap, default 40, counted across campaigns) applies always, also to a single mailbox — the only cap. Deploy marketing-hub. i18n 3 strings.

### 2026-12-09 — Maya › Campaigns › Sending: one standard for every control (Base chat)
- `MkGrow.css` (scoped `.mcv .mcv-sendx`): every select, number, segment and text area is the same well (40px, 12px corners, the same grey and inset, the same type), in one right-hand column of the same width (340px, 290 under 1500px) so edges line up row by row; segments = the well with a dark pill; numbers 72px centred; switches at the right end; the buttons beside a row's name 40px. App only.

### 2026-12-09 — Maya › Campaigns › Sending: no launch bar at the bottom (Base chat)
- `MkCampaigns.tsx`: the dark bar under Sending (summary + Launch) removed — On / Off in the top line launches it; `MkGrow.css`: `.is-send2 .mcv-sendx` one row, the two cards take the whole height. App only.

### 2026-12-09 03:45 · Enterprise · Management: every tab out of line (header and cards misaligned) — CSS clash with Maya's Grow pages
- files: src/components/pages/contacts/agent/MkGrow.css, src/components/pages/contacts/agent/MkProspect.tsx, src/components/pages/contacts/agent/MkInbound.tsx
- Maya's Find people / Leads pages used the class prefix `mg` (`.mg > * { max-width: 1640px; margin: auto }`, `.mg-btn`, `.mg-hero`…), the same as Management's root `.mg`, so once loaded it shrank and shifted Management's header, figures and lists. Renamed that namespace to `mkg` (classes and keyframes); Management untouched
- lesson for both chats: global class prefixes must be unique per page (mg = Management)
- deploy: written to the Mac · user to commit

### 2026-12-09 — Maya › Campaigns: several sending mailboxes taking turns (custom SMTP added right there, a daily limit each) + no more shadows cut (Base chat, SQL 199)
- SQL 199 `sql/199_base_mk_sender_today.sql` (APPLIED): `mk_sender_today(ids)` (service role) — sends queued / sent today (Madrid) per sending account, across all campaigns.
- `marketing-hub` seqDue: `maya.senders` (connected account ids, "" = your Outlook) take turns, each at most `maya.sender_cap` a day (default 40, counted across campaigns); signed-out mailboxes are skipped; one campaign per mailbox per (e-mail, version) with `sender_account`; "Every mailbox reached its limit for today" when full. A campaign without `senders` sends as before (its one sender_account). Deploy.
- `MkCampaigns.tsx` › Sending › How it goes out: "Mailboxes" (the chosen ones with remove, "Add another of your mailboxes…", "New mailbox" → `NewBox`: IONOS / Google Workspace / Microsoft 365 / Zoho / Other host+port, address, (app) password typed by the user, the name they see → `addSender` = marketing-hub `smtp_connect` with label "Campaigns"; the password stays on the server) + "Each mailbox, at most a day". `grow.ts`: CampMaya.senders / sender_cap, SenderBox, addSender. Save keeps sender_account = the first mailbox.
- `MkGrow.css`: `.mcv-box*`, `.mcv-newbox*`; shadows: `overflow-clip-margin: 34px` on the page and the hub body, room around what scrolls (the e-mails rail, the preview's people, the people list, the dropdown panel). i18n 37 strings.

### 2026-12-09 03:30 · Enterprise · Deals › Deal tracker: the Handoff pop-up fits on screen and looks like the rest
- files: src/components/pages/sales/trackings/DealModern.css
- the pop-up opened to the right of the Handoff button and was cut off at the screen edge; it now opens towards the left (right-aligned to the button, max 400px), with soft grey rows, a green tick box, wrapping names, a soft red notice and a pill "Send" button
- deploy: written to the Mac · user to commit

### 2026-12-09 03:20 · Enterprise · Deals › Deal tracker: header without the at-a-glance figures
- files: src/components/pages/sales/trackings/TrackingDetail.tsx, src/components/pages/sales/trackings/DealModern.css
- removed the strip next to the deal name (Potential · services, Close by, days in phase, Owner): all of it is already on the deal's cards; the actions stay on the right. Team menu still opens from the actions menu, the revenue view from the calculator card
- deploy: written to the Mac · user to commit

### 2026-12-09 03:10 · Enterprise · Management › Incoming: a handoff with several services builds one project per service
- files: src/components/pages/management/IncomingPanel.tsx/.css, src/components/pages/management/IncomingConvertModal.tsx/.css
- the list shows one row per service ("Service 1 of 2"), each with its own Build project and Dismiss; the build modal takes only that service (its roles, days, price, discount, signing date, bill-to, its documents) and its own kick-off, and shows the handoff's other services and where they stand
- per-service progress is kept in handoffs.package.built ({ index: project id | "dismissed" }); the handoff turns converted (last project) or dismissed once every service is settled. No SQL; handoffs with one service work as before
- tags: PORT? (if Base has an incoming/handoff page)
- deploy: written to the Mac · user to commit

### 2026-12-09 02:55 · Enterprise · Deals › Tracker › Won: the pop-ups' main button showed blank
- files: src/components/pages/sales/trackings/HandoffModern.css
- the --ho-* colour tokens were only set on .hc/.dct/.hx, so the small prompts (HxPrompt: "Deal won…", "Send to management?") and other pop-ups outside them got an empty button background with white text; the tokens now also live on body, and the prompt buttons keep one line
- tags: PORT? (if Base uses HandoffModern.css / HxPrompt)
- deploy: written to the Mac · user to commit

### 2026-12-09 02:45 · Enterprise · Products & services › Phase blueprints: new designer (blueprint list, timeline, phase cards, task inspector)
- files: src/components/pages/settings/CatalogPage.tsx (Blueprints sub-tab now renders the designer; old inline editor + helpers removed), NEW src/components/pages/settings/BlueprintDesigner.tsx/.css
- three columns: blueprint list (phases · tasks · days, weight check) · the blueprint (title, stats, linked services, a timeline sized by weight with milestones ◆ and optional phases striped, "Balance weights by days", phase cards with milestone / deliverable / optional, task rows with code, R, waits-for and days, Enter adds a task) · an inspector (RACI with role suggestions, delivers, done when, days, move to another phase, waits-for chips; overview of milestones and days per phase when nothing is selected)
- same data shape (phase_blueprints.phases jsonb), still saved by the page's "Save changes"; no DB change
- tags: PORT? (if Base has its own blueprint editor)
- deploy: written to the Mac · user to commit

### 2026-12-09 02:10 · Enterprise · Phase blueprints: milestone + deliverable per phase, RACI / deliverable / done when / depends on / days per task · Atebiz's "Data Warehouse · Implantación"
- files: src/components/pages/settings/blueprintsApi.ts (types), CatalogPage.tsx (blueprint editor), pages/clients/ClientsPage.css
- A blueprint phase can now carry `milestone` (e.g. "H1 · Diseño aprobado"), its own `deliverable` and `optional`; a task can carry `raci {r,a,c,i}`, `deliverable`, `done_when`, `depends_on` (task codes) and `days` (indicative). All optional, stored inside phase_blueprints.phases (jsonb, no SQL); old blueprints are unchanged. Editor: "+ Milestone and deliverable" under a phase; "Details" on each task opens the five fields; a closed task shows its days and "after F0.2…".
- Data (tenant Atebiz): new blueprint "Data Warehouse · Implantación" — 7 phases (F0 Diagnóstico y diseño → H1 · F1 Plataforma e ingesta (bronze) · F2 Normalización y modelo contable (silver) → H2 · F3 Dimensiones, intercompañía y reglas (gold) · F4 Datos de gestión (optional) · F5 Verificación → H3/H4 · F6 Puesta en servicio → H5), 37 tasks with draft RACI, deliverable, done-when, dependencies and days; weights 15/18/13/14/10/15/15. Linked to the service "Datawarehouse Implementation" (services.blueprint_id + phase_blueprints.service_id).
- Not yet: a project created from the blueprint copies only phase / task names (useClientsData, IncomingConvertModal) — the new fields stay in the template.
- PORT? (Base's catalogue has the same blueprint editor if it wants the fields)
- deploy: written to the Mac · data inserted in Supabase · user to commit

### 2026-12-09 — Maya › Campaigns › Sending: every day (no days to choose), rounds every N days / weeks / months, "Maya writes it N days / weeks before", signature as text or HTML with pictures; no sideways slide (Base chat)
- `MkCampaigns.tsx` / `grow.ts`: the Days row is gone — a campaign sends every day at its hour (mayaOf and save force rhythm "daily"): e-mail 1 to whoever is new (everyone when it starts), each follow-up when its wait comes. "Every" N days | weeks | months (`again_unit` adds "days"; `againUnit`, `againDays`); "Maya writes it" N days | weeks before (`draft_unit`; draft_days kept inside the period). Signature: Text | HTML (`sig_mode`, `sig_html`; `SigHtml`): use one of my signatures (mail_signatures, `useSignatures` / `cleanSignature` / `SignatureManager` from homepage/shared/MailSignatures), edit the HTML with a live preview, add a picture; pasted data: pictures go to the public bucket form-assets `<tenant>/signatures/…` on save (`sigUpload`), so every mail app shows them. `campHtml(mail, lang, sigOf(m))` puts the HTML signature under the sign-off.
- `ai-gateway`: `campHtmlSrv` takes the HTML signature too (`sigSrv(m)` in seqPrepareOne), rounds' unit "days"; `marketing-hub` seqRoundDate unit "days". Deploy both.
- `MkGrow.css`: `.mcv-seg.is-unit/2`, `.mcv-ctl-t`, `.mcv-set-a`, `.mcv-sigh*`; the hub body and the page `overflow: clip` (focusing a field could slide the page sideways by the -28px margin). i18n 15 strings.

### 2026-12-09 — Maya › Campaigns: Sending is step 2 (before The e-mails), as two cards of plain settings rows (Base chat)
- `MkCampaigns.tsx`: steps are Goal & who → Sending → The e-mails. Sending = "When it goes" (Days · Which days · Hour · At most a day · Everyone again → Every N weeks/months · Maya writes it N days before · Wait for my OK · a lime "Next round / Maya writes it" line that opens that round's e-mail) and "How it goes out" (From · Language · Signature, growing), each row an icon, a name with one line, and its control on the right (`SetRow`); the launch bar under both. The rounds list and the tiles are gone.
- `MkGrow.css`: `.is-send2`, `.mcv-sendx`, `.mcv-sets`, `.mcv-set` (is-sub, is-col), `.mcv-ctl-*`, `.mcv-nextr`. i18n 18 strings. App only.

### 2026-12-09 — Maya › Campaigns › Who gets it: no "Where they come from" (the dropdown already shows it), no repeated count (Base chat)
- `MkCampaigns.tsx`: the rows of chosen lists / searches under "Start with" removed (the chips in the dropdown are the same); the list's title is just "Everyone who gets it" (the number is in the card's header). `MkGrow.css`: `.mcv-srcs` removed. App only.

### 2026-12-09 — Maya › Campaigns › Who gets it: everyone in the lists (each e-mail once), scrolling in its own box; why the number is what it is (Base chat, SQL 198)
- SQL 198 `sql/198_base_mk_lists_people.sql` (APPLIED; tested as Inder: 2 lists = 4,375 entries → 3,503 people = mk_lists_reach; pages of 200; search): `mk_lists_people(lists, q, limit ≤ 200, offset)` — everyone with an e-mail, each e-mail once (lower(trim(email)), the newest contact, as the sends), `in_lists`, by name, searchable; `mk_lists_counts(lists)` → { people, entries, no_email, same_email }. Both the caller's own company (current_tenant), authenticated.
- `MkCampaigns.tsx` step 1 "Who gets it": "Everyone who gets it · N" with a search, the whole list loading 60 more as you scroll (only that box scrolls, the card stays still), a "2 lists" badge on people in more than one list, and a lime line: "N were in more than one list · N e-mails on two contacts · each e-mail gets it once · N without an e-mail are left out". `grow.ts`: listsPeople, listsCounts. `MkGrow.css`: `.mcv-sec.is-list`, `.mcv-lq`, `.mcv-dedup`. i18n 9 strings. App only.

### 2026-12-09 — Maya › Campaigns: title and steps in one line, no figures band, no heroes; cards end level with the side menu again (Base chat)
- `MkCampaigns.tsx`: the band with Sent / Opened / Clicked / Replied is gone (the Campaigns list keeps them); one raised line instead: back, the name, the three steps (`mcv-stepper`), On / Off. Step 1 drops the lime / dark heroes for the compact headers (the people still count up). Unused `Arcs` / `tilt` removed.
- `MkGrow.css`: `.mcv-top`, `.mcv-stepper`, `.mcv-onoff`; hero rules removed; `.mcv-two, .mcv-work { grid-template-rows: minmax(0, 1fr) }` — the grid rows had grown past the window (the cards ended below the side menu), now they take the room there is and scroll inside. App only.

### 2026-12-09 — Maya › Campaigns: a more modern, raised, animated look (Base chat)
- `MkCampaigns.tsx`: step 1 opens with two heroes — lime "The goal" (main goal big, its link's site, "+N more", a dark round badge with its icon) and dark "Who gets it" (the people counting up, searches / lists pills, a lime badge) — with slowly turning line art and a gentle 3D tilt toward the pointer (`Arcs`, `tilt`, `CountUp`); the empty "who" shows three floating faces.
- `MkGrow.css` "the look" block (scoped `.mcv`): 32px corners, layered raised shadows on cards, inset wells for what you type, raised chips / rows / options, lime avatars, dark-gradient active steps and tabs, a shine passing over the launch bar, staggered entrance; `prefers-reduced-motion` turns the motion off. i18n 8 strings. App only.

### 2026-12-09 00:40 · Enterprise · Marketing header: the "N ready to publish" alert removed
- files: src/components/pages/contacts/ContactExport.tsx
- The amber "🔔 N ready to publish" button in Marketing's header is gone (the user asked). Posts that are due still show in Overview's "Coming up" / action list and in Social (status "Ready now").
- deploy: written to the Mac · user to commit

### 2026-12-09 — Maya › Campaigns: the three steps reach the bottom, level with the side menu (Base chat)
- `MkCampaigns.tsx`: no footer (Back / Next) — the steps bar moves between steps; every step is bare (no card around): step 1 two cards; step 2 the rail + the e-mail and its preview as two cards; step 3 two columns (It goes + Everyone again with the next 4 rounds — date, Maya's draft day, state, a click opens its e-mail — and Max a day / Language / From / Signature) + a dark launch bar (what happens, Launch). "Start with" without its label: two option cards with icon and a line each.
- `MkGrow.css`: `.mg.gp.is-steps.mcv` no bottom padding and `.mk.mkh:has(.mg.gp.mcv)` 5px, so the cards end where the side menu ends; `mcv-start`, `mcv-col`, `mcv-rounds`, `mcv-launch`. i18n 5 strings. App only.

### 2026-12-09 — Maya › Campaigns · Goal & who: two separate full-height cards (Base chat)
- `MkCampaigns.tsx` step 1: no card around the two panes (`.gp-card.mcv-card.is-bare`); each pane is its own raised card as tall as the page, scrolling inside. The goal: "Where the button takes them" links + "Notes for Maya" growing with quick tips (client case, short, formal, their role, no prices). Who: "Where they come from" (each chosen list / search with its count, remove) + "Some of them" (up to 10 real people with e-mail; `listsSample(ids, n)`), or an empty state that says why nobody's there.
- `MkGrow.css` (`mcv-sec`, `mcv-sh`, `mcv-tips`, `mcv-srcs`, `mcv-ppl` as rows, `mcv-none`); i18n 16 strings. No deploy needed (app only).

### 2026-12-09 — Maya › Campaigns redone: compact dropdowns, e-mails as tabs, "everyone again" = a new e-mail per round that Maya drafts ahead (Base chat, SQL 197)
- SQL 197 `sql/197_base_mk_campaign_rounds.sql` (APPLIED; tested in a rolled-back transaction: 6 people got e-mail 1 30 days ago, 1 replied → round 2 = 5; with a 2-step sequence the one mid-sequence (10 days) waits → 4; a round that opened before they got anything → 0; 2 already queued for R2 → 3): `mk_round_recipients(series, round, open_at, last_step, max)` (service role): people of the lists who got this campaign before the round opened, finished the sequence (or quiet 21 days), last e-mail ≥ 7 days ago, never replied / bounced / unsubscribed, not yet in this round, not e-mailed by the company in avoid_days.
- Rounds: `maya.again` + `again_unit` (weeks | months, custom N), `again_from` (set the first time it's switched on), `draft_days` (Maya drafts the round's e-mail N days before), `round_ok` (it waits for your OK); `maya.seq.rounds[]` = { n, at, mail, html, by, written_at, ok_at }. Round sends are campaigns with seq_step 0 / seq_variant `R<n>`. E-mail 1 now goes once per person (series_avoid_days 36500): "everyone again" no longer repeats e-mail 1.
- `marketing-hub` seqDue: before the new people's e-mail 1 sends the open round's e-mail (if written and OK'd when asked; else last_error says so / wakes Maya); sets ai_due to the next round's draft day (07:00Z). `ai-gateway` seqPrepareOne: writes the open round's and (from its draft day) the next round's e-mail with `mkCampaignWrite({ round: n, sequence.previous: every earlier e-mail + round with its rates })` (new ROUND brief: fresh, 90–150 words, learns from results) and `alert_push(created_by, kind "mk_round", ref_type "mk_campaign")`.
- `MkCampaigns.tsx` (CampView rewritten; classes `mcv-*` — `.cv-*` belongs to the Calendar): 1 · Goal & who = two panes with a multi-select dropdown (`MultiPick`, portal panel; goals ordered, click a chip to make it main; who = Maya's searches + lists with search), links, notes, reach, "start with", 3 real people. 2 · The e-mails = a rail of tabs (e-mail 1…n with day/versions/reply %, +, then the rounds) + compact switches (Maya writes & learns, A/B, up to N) over the e-mail (composer rows, icon actions: improve / another angle / A/B version / remove; round: Give my OK) and its preview side by side, each scrolling inside. 3 · Sending = tiles; "Everyone again" switch + every N weeks/months + Maya drafts it N days before + Wait for my OK + next round / draft dates. Save computes rounds' HTML and ai_due. `grow.ts`: SeqRound, addPeriod/roundDate/roundNow/roundFrom/againText, Camp.ai_due, setCampWant/takeCampWant. `MkGrow.css`: old step styles removed, new `mcv-*` block.
- `HomePage.tsx`: alert kind `mk_round` ("Maya wrote a new e-mail for …") opens Growth › Maya › Campaigns on that campaign (`MarketingHub.tsx` useHomeLink `mcamp` → setCampWant). **PORT?** Enterprise HomePage doesn't know `mk_round` (nor `booking`).
- i18n: 61 strings (en/es). Deploy: `marketing-hub`, `ai-gateway`.

### 2026-12-08 — Maya › Campaigns: a sequence of e-mails that learns (follow-ups, A/B, Maya writes the next ones) + simpler 3-step design (Base chat, SQL 196)
- SQL 196 `sql/196_base_mk_campaign_sequence.sql` (APPLIED; mk_seq_recipients tested in a rolled-back transaction: step 1 → 114 people of a list, step 2 → 0): marketing_campaigns.seq_step / seq_variant, mk_recurring.ai_due; `mk_seq_recipients(series, step, wait_days, max)` (service role: step 1 = people of the lists not in a round within the "everyone again" window, not e-mailed by the company in avoid_days; step k = got step k-1 ≥ wait days ago in their current round, not step k yet, no reply / bounce / unsubscribe since the round began; unsubscribes out; newest first); `mk_seq_stats(series)` (per e-mail and version: sent, opened, clicked, replied, first_at, waiting); `mk_recurring_due` also wakes ai-gateway `seq_prepare` when a Maya campaign has ai_due.
- Model (mk_recurring.maya.seq): steps [{ id, wait_days, variants [{ id A/B/…, mail, html, by, written_at, retired, winner_at, result }] }], auto (Maya writes the follow-ups and challengers — the yes to the AI), ab, max (1–6), log. Old campaigns: their one e-mail becomes e-mail 1 version A (mayaOf).
- marketing-hub `seqDue` (from recPlainDue for kind maya with steps): follow-ups first (last step down to 1), then e-mail 1; each active version gets its share of the people; one campaign per (e-mail, version) in status sending with its queued sends (recSend sends them); at most max_per_send in all; sets ai_due when the last written e-mail went out and there's room, or an A/B round runs; recAdvance.
- ai-gateway `seq_prepare` (cron): A/B — 2+ active versions with ≥ 40 sends each (or ≥ 15 after 14 days): best by replies → clicks → opens stays, the others retire with their numbers; with A/B on, a new challenger (also when one version alone has ≥ 30 sends; ≤ 8 versions per e-mail); the next follow-up from the earlier e-mails and their numbers (wait 3/4/7/10/14 days); saves seq (+ log), emails[] = e-mail 1; within ai_allowance_for, metered as marketing_campaign_seq on the creator. mkCampaignWrite takes `sequence` {step, previous} (follow-ups 60–130 words, something new, never "just following up", learn from the numbers) and `challenger` (keep what worked, change one lever). `campHtmlSrv` = the app's campHtml.
- MkCampaigns redone in 3 steps: Goal & who (two soft blocks: goals + links + notes; Maya's searches + lists + start with), The e-mails (switches: Maya writes the follow-ups and learns · Test versions A/B · up to N e-mails; a timeline of e-mails with wait, versions as chips with their reply rate, add a follow-up; the e-mail on the right: Maya writes it / Another angle / Version (a new A/B version) / Improve (box) / write it myself / remove; edit + 3 real people), Sending (tiles + Launch). Save writes each version's HTML. CSS: new `.gc-block`, `.gc-auto`, `.gc-opt`, `.gc-seq`, `.gc-tl*`, `.gc-vars`, `.gc-ed`, `.gc-empty`…
- i18n: 39. Deploy `marketing-hub` and `ai-gateway`.

### 2026-12-08 — Campaigns: an editor's second read, and "Improve this one" with what to change (Base chat)
- ai-gateway mkCampaignWrite: every e-mail now goes through two calls — the writer (MK_CAMP_BRIEF) and an editor (new MK_CAMP_EDITOR: first line specific to their world, cut filler and clichés, concrete facts only from About, short active sentences, parallel outcomes, one easy yes, honest curious subject + 2 different angles, perfect spelling/capitals, same rules); if the editor fails the draft goes. New `improve` + `current`: improves the e-mail on screen with the person's request (applies it fully, keeps the rest), then the editor reads it keeping the request.
- grow.ts campWrite: improve?, current?. MkCampaigns e-mail step: "Improve this one" (ghost, next to "Another version") opens a box: what to change (Enter applies, Esc closes) + quick chips (more direct, shorter, more personal, a stronger subject, less salesy, add a concrete result — they add their shown, translated text) + "Uses the AI"; Improve → Maya improves it. CSS `.gc-imp*`, `.gc-impb`.
- i18n: 13. Deploy `ai-gateway`.

### 2026-12-08 — Campaigns: better e-mails from Maya (capitals, structure, list, P.S.) (Base chat)
- ai-gateway MK_CAMP_BRIEF rewritten: senior B2B copywriter; structure (opening about them → problem and its cost → what we do + one proof from About only → 2–3 outcomes as a "- " list → low-friction call to action) + optional P.S. (secondary goal); 110–180 words; impeccable spelling/accents/punctuation, sentence case everywhere, ¿? ¡!, "tú"; subject 3–7 words sentence case (the old brief asked for "lower-case style" — the cause of the lower-case subjects). Tool: paragraphs 3–6, `ps`. Server post-pass: capital first letter of subject, alternatives, preheader, button, every paragraph line and every sentence after a full stop of a real word (not "p. ej."); "P.S."/"P.D." prefix stripped. max_tokens 2600.
- grow.ts: CampMail.ps; campHtml: 15px/1.6 wrapper, a paragraph whose lines start with "- " becomes a list (<ul>), bigger button, "P. D.:" (es) / "P.S." after the signature; `capFirst` (subject and preheader saved and previewed with a capital).
- MkCampaigns: P.S. field in the editor; the text field says how to make a list.
- i18n: 2. Deploy `ai-gateway`.

### 2026-12-08 — Campaigns: "Maya writes it" failed with "tool_choice … not supported" (Base chat)
- ai-gateway mkCampaignWrite forced tool_choice {type: "tool"}; Sonnet 5.5 refuses it. Now auto (forced only for Haiku), as the other AI features; the existing second ask gets the tool call if she answers in words first. Deploy `ai-gateway`.

### 2026-12-08 — Booking page: a public page where anyone books a meeting / demo with you (Base chat, SQL 195)
- SQL 195 `sql/195_base_booking_pages.sql` (APPLIED 2026-12-08 18:15; tested in a rolled-back transaction: page → busy list, request → booking + ticket portal/ticket #, 1 booking alert, decide → calendar meeting with date_key y-(m-1)-d): mk_booking_pages (one per person: is_on, slug, title, intro, durations[], windows jsonb [{d ISO weekday, f, t minutes}], buffer_min, notice_hours, horizon_days, tz, meeting_kind, location, sender_account, lang; RLS read tenant / write own), mk_bookings (pending/accepted/declined/cancelled, local_date + start/end minutes + start_at/end_at, name, email, company, phone, note, contact_id, ticket_id, entry_id, answer, mailed_at). RPCs: `mk_booking_public(slug)` (anon: the page + only busy start/end from calendar_entries and bookings, never what they are), `mk_booking_request(…)` (anon: re-checks window, notice, horizon, buffer overlap, ≤3 pending per e-mail, ≤40 a day; contact by e-mail or new; ticket in tracking_tasks — source portal, category ticket, assigned to the owner, its "assigned you" alert removed; alert_push kind `booking`), `mk_booking_decide(id, accept, note)` (owner: accept → calendar_entries meeting, status planned, date_key y-(m-1)-d, the contact; ticket resolved / closed; booking alert done).
- New public route `/b/:slug` (src/components/routes/AppRoutes.tsx) → `src/base/pages/booking/BookingPublic.tsx` + .css: dark-green side (who, title, intro, lengths, how, time zone, the picked time), month calendar with only the free days, the free times of the day (visitor's own time too when their zone differs), the details form, "your request is on its way". Free times: inside the windows, after the notice, clear of busy ± buffer, step 15/30 min.
- Settings › Your account (left column): new `BookingCard.tsx` + .css: set it up (slug from your name), publish switch, the link (copy / open), requests waiting (Accept / Decline → mk_booking_decide + marketing-hub `booking_mail`), coming up, and the settings fold (title, link, intro, lengths, windows per weekday — several per day, gap, notice, how far ahead, how you meet + link/address, the mailbox the answer goes from, language).
- marketing-hub `booking_mail` {id} (owner only, once): accepted → confirmation with where + "add to my calendar" (Google link); declined → sorry + the booking link; es/en/pt; from the page's mailbox or the owner's Outlook (wfSend).
- Notifications (Base HomePage): kind `booking` ("… booked a meeting with you", meetings tab), click → Settings › Your account.
- Maya › Campaigns › goal "Book a demo": a "My booking page" button next to the link (or a hint to set it up).
- i18n: 62. Deploy `marketing-hub`. **PORT?** Enterprise HomePage notifications don't know kind booking yet.

### 2026-12-08 — Campaigns: the On/Off box the same size as the figures (Base chat)
- MkGrow.css: in a campaign's band `.gc-go` stretches to the KPI boxes' height (72px), 16px corners, the same glass background when off (lime when on). Checked: KPI and switch box both 72.4px tall, same top.

### 2026-12-08 — Maya › Campaigns redone: four steps, several goals, several lists + Maya's searches (Base chat, SQL 194)
- SQL 194 `sql/194_base_mk_campaign_lists.sql` (APPLIED, 194 + 194b): mk_server_recipients reads mk_recurring.maya->'list_ids' (several lists, each person once by e-mail, newest first; list_id alone as before when absent). New RPCs `mk_lists_reach(uuid[])`, `mk_lists_sample(uuid[], n)`. Tested on a real campaign.
- MkCampaigns rewritten as four steps like Find people (`.gp.is-steps`, one card per step that scrolls inside — the old two-card grid overflowed and didn't scroll in the app): 1 The goal (6 tiles, several on, the first is "Main"; a link field per goal that needs one; notes for Maya), 2 Who gets it (Maya's searches — Find people plans, with found / with-e-mail counts; their list is created on save if they have none, the same list the search imports into — and your lists, ticked, with search; start with everyone or only new ones), 3 When (tiles: rhythm + days + hour, everyone again, at most a day, from, language, signature), 4 The e-mail (Maya writes it / Another version — asks first — or write it myself; edit left, 3 real people of all the chosen lists right; Launch). Band: back, name, 4 KPIs, On/Off switch.
- grow.ts: CampMaya.goals[] + links{} + lists[] + plans[] + list_ids (old goal/url/list_id migrated by mayaOf), mainLink, listsReach/listsSample (replace listReach/listSample), campWrite(goals, links…).
- ai-gateway mk_campaign_write: several goals (main first): one button for the main goal with a link, the others in one natural line; up to 5 paragraphs.
- MkGrow.css: the Campaigns block replaced (`.gc-*`: goals tiles, links, searches/lists checklists, when tiles, e-mail editor + preview).
- Why "Prueba 1" wasn't a list: Find people only makes its list when it imports someone (reveal + import); 178 found, 0 imported → no list. Now picking the search creates it.
- i18n: 39 more. Deploy `ai-gateway`.

### 2026-12-08 — Marketing section menus: only the page names (Base chat)
- MarketingHub `MkSubPick`: the menu (Maya · Find people · Campaigns · Inbound leads · Automatic series, and the other sections) no longer shows each page's explanation line (hint kept in the data, not rendered); MarketingOverview.css: menu 232px wide, tighter rows, 32px tiles.

### 2026-12-08 — Maya › Campaigns: automatic e-mail campaigns Maya writes from a goal (Base chat, SQL 193)
- SQL 193 `sql/193_base_mk_maya_campaigns.sql` (APPLIED, plus 193b fix inside the same file): mk_recurring.kind ('series' | 'maya'), maya jsonb, series_avoid_days (exclude whoever THIS series e-mailed in the last N days; 36500 = once per person; 90 = everyone again every 3 months; 0 = no rule, as before), only_since (only contacts created after it). `mk_server_recipients` keeps its signature: also skips the per-series window and only_since, skips empty e-mails, newest contacts first (scalar variables — a record left unassigned broke campaigns without a series; tested on a real campaign). New RPC `mk_list_sample(p_list, p_n)` (3 real people of a list, for the preview; authenticated, own tenant). **191 (mk_outreach…) is superseded — never apply it.**
- A Maya campaign = a plain series (ai = false, after_last repeat, one e-mail in emails[]), so marketing-hub rec_due sends it with no changes: each date a campaign to the list minus the windows, at most max_per_send (the daily cap), avoid_days 2 (anyone the company e-mailed in 2 days), tracking + {{unsubscribe_url}} footer.
- ai-gateway `mk_campaign_write` (feature marketing_campaign_write): goal (demo / buy / reply / form / content / event) + link + notes + language + audience (list name, 3 sample roles/companies) + About your company (read server-side) [+ previous version → a new angle] → subject, 2 alt subjects, preheader, 2–4 paragraphs, CTA label/url, why. Rules: 50–110 words, plain, about them first, one CTA, no spam words; the app adds greeting, sign-off, signature, unsubscribe.
- grow.ts: GOALS, CampMail/CampMaya/Camp, CAMP_COLS, blankMaya/mayaOf, campSchedule (daily / weekdays / some days at an hour, Madrid like every series), campWrite, listSample, listReach, campUrl, campHtml (greeting {{first_name}}, paragraphs, one button, sign-off + signature, unsubscribe line), campFill (preview). GrowWorld gets accounts + outlookMail.
- New `agent/MkCampaigns.tsx` (Maya › Campaigns, tab `mcamp` in MarketingHub, between Find people and Inbound leads): intro when empty; overview list (goal icon, name + subject, on/off switch + rhythm, list, sent / opened / clicked / replied, next send, delete) with "+" in the header; a campaign = band (back, name, KPIs, Launch/On switch with next send) + two cards that scroll inside: left goal (6 chips, link, notes), who (list, reach, everyone-then-new / only new from now), when (every day / weekdays / some days + hour, everyone again never/3/6/12 months, at most a day), from (mailbox, language ES/EN/PT, signature); right the e-mail (Maya writes it — asks first, "Another version"; or write it yourself; subject + alternatives, preview line, text, button + link) and the preview with 3 real people of the list (From / To / subject / the e-mail filled in). Launch asks to confirm with the first send date. CSS `.gc-*` in MkGrow.css.
- MkSeries (Automatic series) no longer lists kind 'maya'.
- i18n: 77 strings/patterns.
- Deploy `ai-gateway`. **PORT?** Enterprise could reuse it as is.

### 2026-12-08 — Find people: the on/off switch inside a search moves (Base chat)
- MkProspect PlanView `flip()`: sets d.status at once (back if the save fails); the server-sync effect now also follows plan.status. Before, d.status never changed, so the tile switch and the header's run/pause button looked dead.

### 2026-12-08 — Find people: searches run on the server, on/off switch, hour and weekdays (Base chat, SQL 192)
- SQL 192 `sql/192_base_mk_prospect_schedule.sql` (APPLIED): mk_prospect_plans.run_hour (0–23, default 8), run_days smallint[] (ISO 1–7, default {1}), run_tz (default Europe/Madrid); cron `marketing-prospecting` moved to minute 2 of every hour.
- lusha: `nextRunAt(plan)` (daily at run_hour / weekly on run_days at run_hour, in run_tz) replaces +1 day / +7 days. runPlan writes the "running" run row first (also when no people source is connected → the run fails with the message); new arg `web` runs Maya on the web server-side for searches started in the app. `prospect_run` with `background: true`: stale running runs (>4 min) → failed "Stopped before it finished", one already going → { running }, else `EdgeRuntime.waitUntil(runPlan(…, 140 s, findOnly, web))` → { started }.
- grow.ts: Plan.run_hour/run_days/run_tz, `prospectStart`, `isLive(run)`, `DAYS`, `myTz`, `nextRunAt` (same rule as the server), `hourText`, `whenOf`.
- MkProspect: Find → prospectStart, the page polls the runs every 4 s until the run ends (toast with the numbers, list reloads), also when you come back to a search that's running; the search button spins while it runs. Save writes run_hour/run_days/run_tz and next_run_at = nextRunAt. Credits & rhythm tile "Maya looks": on/off switch (= the header's run/pause), Daily / Weekly / When I ask, weekday chips (weekly) and an hour select. Overview: State column = switch (on/off, sets next_run_at) + "Searching…" with spinner while a run is live (overview polls every 5 s) or the schedule (Every day / Every week + days + hour). CSS `.gp-swb`, `.gp-ovl-run`, `.gp-live`, `.gp-when-h`, `.gp-at`, `.gp-days`, `.gp-hour`; overview grid state column 190px; spend grid 3×1fr + 1.55fr + 1.3fr.
- i18n: 10 strings + 2 patterns.
- Deploy `lusha`.

### 2026-12-08 — Find people: back arrow is just the icon (Base chat)
- Plan band `.gp-back-b`: no circle or ring (it clashed with the band's edge), 30×38 transparent, white icon 18px; on hover the icon turns lime over a soft radial glow, nothing moves.

### 2026-12-08 — Find people: list only, New search is a round "+" next to Quick actions (Base chat)
- MkProspect Overview: no cards/list switch (always the list; OV_KEY gone), no "New search" row under the list or card. The header's New search is a round 44px "+" (`.gp-newb`, pine with lime icon) pushed to the right, next to Quick actions; the plan view's header has the same "+" instead of the ghost "New search" button.
- Also today: source chips were oval (class clash `.gp-srcs`, now `.gp-psrc` for the people rows); back arrow pinned to the band's left edge on wide screens (`.gp-id.is-plan` justify-content flex-start).

### 2026-12-08 — Find people: Wikidata no longer times out, GLEIF websites, About in the web search, company source on people (Base chat)
- lusha `prospectCompanies`: lighter Wikidata query (no label service or company types; companies with website + head count inside the sizes asked, max 6 countries, LIMIT 400, 50 s), one row per company (Spanish/Portuguese name first). New `gleifSites`: GLEIF companies without a website → LEI (from source_url/why) → Wikidata P1278 → P856, so their people can be searched. Scheduled web search sends `company_about`.
- ai-gateway `mkProspectWeb`: profile gets `seller` (website, what we do, who we sell to) from About your company; `mk_prospect_web` reads company_about itself when the caller didn't send it.
- MkProspect people table: the company's source logo (Maya web / Wikidata / GLEIF…) next to the person's source (Lusha…), tooltip says which found what. CSS `.gp-srcs`.
- Note: people always come from Lusha/Apollo/Hunter; web/Wikidata/GLEIF only find companies. Deploy lusha + ai-gateway.

### 2026-12-07 19:10 · Base · Find people: the CRM's guard (no customers, no one already known, no one who said no); SQL 191 written (campaigns), not applied yet
- files: supabase/functions/lusha/index.ts (shared: `crmGuard`, `isGenericBox`, `CUSTOMER_REL`, `domOf`; storePeople + prospectImport use it), sql/191_base_mk_outreach.sql (**DB**, NOT applied yet: the Supabase tool's confirmation timed out).
- Before a found person is kept or imported Maya checks the CRM: a company marked client / customer / key account (companies.relationship, by website domain) → skipped "Already a customer"; the same LinkedIn, or the same name with an e-mail at the same domain → "in CRM" with the contact; unsubscribed anywhere, bounced, or contacts.marketing_opt_out → skipped; generic mailboxes (info@, ventas@, sales@ …) → skipped. Skipped people stay stored (never paid for twice) with the reason first. The import checks again (an e-mail revealed later can be generic, unsubscribed or a customer's).
- SQL 191 (for Maya › Campaigns, next): mk_outreach (sequence, status proposed/approved/running/paused/ended, steps, mailboxes, daily cap + ramp-up, window, weekdays, stop on reply, max bounce), mk_outreach_recipients (step, next_at, status, first line, mailbox, thread), mk_outreach_countries (per-country cold switch, off by default), mk_mailbox_days (sends per mailbox and day). RLS by tenant.
- Plan agreed with the user: Maya proposes, the user approves (preview on 3 real recipients); sending from the connected mailboxes (a second domain later = more mailboxes); cold sequences behind a per-country switch the user turns on after legal advice (LSSI art. 21 in Spain).
- Needs deploying: `lusha`. Next free SQL number: 192 (191 written). **PORT?** Not pushed.

### 2026-12-07 18:45 · Base · Find people: Maya's Suggest is a button with a dropdown; Companies without the switch and Find; no "Reveal the best now"
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (`Suggest` → `.gp-sugpop` button + `.gp-sug.is-pop`; companies `gp-cobar` with `coAsk`; `revealBest` removed), MkGrow.css (end of file); i18n en/es.
- Who to find: Maya's Suggest no longer takes a whole line — a lime "Suggest" / "Maya's proposal" button at the end of the Sources row; its panel (ask · busy · pick · errors) opens as a dropdown under it and closes on a click outside. A search that has never run opens it by itself, as before.
- Companies: the "Companies first" switch and "Find companies" are gone (finding companies first stays on — find_companies default true). One line: Add by website · "Suggest companies" (Maya; a small dropdown asks before using the AI, then the web + public registers search) · n targets · Back · Next.
- Credits & pace: the "Reveal the best now" button is gone.
- **PORT?** Not pushed.

### 2026-12-07 18:20 · Base · Find people › Companies: everything above the list in one line; lime button hover; back arrow at the edge
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (`gp-cobar`, the step's footer removed), MkGrow.css (end of file); i18n en/es.
- Step 2 Companies: one 40 px line — "Companies first" switch (its explanation in the tooltip) · Find companies · Add by website · n targets · Back · Next: credits; the "No personal data" tag moved into Find companies' tooltip; no footer. The table takes the rest of the height.
- The band's lime search button went grey-white on hover (`.gp-icob:hover` beat `.is-lime`): it stays lime now. The back arrow sits at the band's left edge (10 px).
- **PORT?** Not pushed.

### 2026-12-07 18:00 · Base · Find people: band without the state line, icon buttons; the switch in one line; only the list scrolls, never the page
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (band: `gp-meta` gone, `.gp-icob` buttons; root `is-steps`), MkGrow.css (end of file).
- Band of a search: just ← name · the five numbers · two 46 px icon buttons (lime search = Find people now · free, with a spinner while it runs; people = Change who to find / rows = See the people), their words in the tooltip. The "Not on yet · Last search … · failed" line is gone (the user found it redundant).
- Step 2's switch "Find companies that fit first" is one 48 px line (icon, title, text cut with …, logos, switch).
- Scrolling: in the set-up steps the page no longer scrolls; the step's card fills the screen and scrolls inside (bar hidden), and in Companies only the table's rows scroll (switch, tools and the table's header stay). The people list already did this.
- **PORT?** Not pushed.

### 2026-12-07 17:30 · Base · Find people: the band in one row, companies as a table with logos or initials, company logos in the people list
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (band actions to the right, `niceName`, `CoLogo`, `GENERIC`, companies table), MkGrow.css (end of file); i18n en/es.
- Band of a search: one row — name + state · the five number tiles (as tall as their content: no more empty space under the numbers) · the two buttons stacked on the right ("Find people now", "Change who to find" / "See the people"). Under 1,350 px the tiles go to a second row.
- Step 2 Companies: a table instead of 7-column tiles that cut every name to "GRUPO …": logo · whole name (registers' capitals made readable: "GRUPO DE EMPRESAS AZVI SL" → "Grupo de Empresas Azvi SL") · website or "no website yet" · country · sector · where it was found (source logo + name) · why it fits · link / leave out (on hover). All rows, scrolling inside (no bar).
- Logos: the website's icon; when there's no website (GLEIF gives none) or the site has no icon (Google's 16 px default is detected), the company's initials on a colour of its own, skipping words like Grupo / Empresarial / SL. The same logo now sits by the company in the people list; the Score column is wide enough for "Puntuación".
- The switch's source logos are in a line again (they stacked in a column).
- **PORT?** Not pushed.

### 2026-12-07 05:00 · Base · Find people › Who to find: a tidy list, one row per criterion
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (`CRITS`, `crit`; `SizeDrop` removed), MkGrow.css (end of file); i18n en/es.
- With real data (12 roles, 15 sector words, 8 competitors) the three-column grid grew to uneven heights with holes. Now one white list, one row per criterion, all the same height: Sources (the source chips) · Roles · Countries · Sector words · Competitors (one-line summary: the first few values, "+n", the count; a click opens the row in place with its chips field and a line of help — one open at a time) · Company size (the seven sizes as small toggles in the row). Maya's panel stays on top.
- **PORT?** Not pushed.

### 2026-12-07 04:30 · Base · Find people: Maya's proposal is kept for the next searches (SQL 190); Who to find half as tall; a lower band
- files: sql/190_base_mk_icp_suggest.sql (**DB**, applied in Supabase), src/base/pages/growth/campaigns/agent/MkProspect.tsx (`Suggest` keeps/reuses, `SizeDrop`, one-row sources), grow.ts (`loadSuggest`, `saveSuggest`, About `updated_at`), MkGrow.css (end of file); i18n en/es.
- SQL 190 (additive): `mk_icp_suggest` — one row per company (tenant_id pk, default current_tenant()), `data` jsonb, created_at/by; RLS: the company reads and writes its own.
- Every proposal Maya makes is kept. The next search shows it without any AI: a new search opens with the kept proposal ready to tick ("Maya's proposal · 7 Dec", Ask again); other searches show "Maya's proposal is ready — Use it / Ask again". If About your company changed after it, the line says so. Asking again still asks permission first (AI), and replaces the kept one.
- Who to find, compact: the sources are one row of small chips (logo, name, Free/AI/Not connected, tick; what/cost in the tooltip) instead of two rows of big tiles; the fields are three columns (Roles across two, Countries; Company size as a dropdown with ticks, Sector words, Competitors); Maya's proposal lays its groups out in two columns (roles across). About half the height it had.
- The band of a search is lower: 14 px padding, 34 px name, smaller number tiles.
- Needs deploying: `ai-gateway` (from the previous entry). **PORT?** Not pushed. Next free SQL number: 191.

### 2026-12-07 04:00 · Base · Find people › Who to find: Maya proposes the search from "About your company" (asks first)
- files: supabase/functions/ai-gateway/index.ts (**shared**: new action `mk_prospect_suggest`, `MK_SUGGEST_BRIEF`, `MK_ICP_TOOL`), src/base/pages/growth/campaigns/agent/MkProspect.tsx (`Suggest`), grow.ts (`loadAbout`, `aboutFilled`, `prospectSuggest`), MkGrow.css (`.gp-sug*`); i18n en/es.
- Step 1 of a search opens with a Maya panel. A search that has never run asks right away ("Shall Maya fill in who to look for?" · Not now / Yes, suggest); other searches show a slim "Suggest" line. Nothing uses the AI until the person says yes.
- Yes → ai-gateway `mk_prospect_suggest` (within the company's AI allowance, metered as marketing_prospect_suggest): from company_about (SQL 189) + the search so far it returns roles (in English and the target languages), countries, sizes (the 7 keys), sector words, competitor domains (checked with up to 4 web searches; never the company's own domain) and a one-line why. No personal data.
- The proposal comes as ticked chips per group (already-in values shown as in, not addable); Untick all / Tick all, Discard, "Add n" merges into the search (nothing is saved until the search is saved, as before). Without About filled in: a slim line pointing to Settings › Your account.
- Needs deploying: `ai-gateway`. **PORT?** (the action is in the shared function; Enterprise's MkProspect has no panel). Not pushed.

### 2026-12-07 03:15 · Base · Settings › Your account › About: the open field's green line no longer disappears at the sides
- files: src/base/pages/settings/AccountSettings.css (end of file).
- Cause: the open field's line was an inset shadow of the tile, and the text box (full width) got a white background from the generic field hover/focus rules (`.ya-fields input:hover:not(:disabled), .ya-about-f textarea:hover:not(:disabled)`, higher specificity), which covered the line below the title. Now the line is an `::after` drawn above the content, and the text box sits inside the padding with a transparent background in every state. Checked with a forced white textarea background.
- **PORT?** Not pushed.

### 2026-12-07 02:30 · Base · Settings › Your account › About: folded fields show only their title; hover no longer cut
- files: src/base/pages/settings/AccountSettings.tsx, AccountSettings.css (end of file); i18n en/es.
- Folded fields show only the icon, the title and a tick (or "To fill in"); a click opens the text. The two-line previews are gone.
- The hovered tile's shadow was drawn under the next tile (later in the page) and looked cut in a straight line: the hovered / open tile now sits above its neighbours (z-index) with a gentler shadow.
- **PORT?** Not pushed.

### 2026-12-07 02:20 · Base · Settings › Your account, the company column: a cleaner band, a real heading for About, nothing cut at the edges
- files: src/base/pages/settings/AccountSettings.tsx (band tiles, `site`, About `meta`/`onSite`), AccountSettings.css (end of file); i18n en/es.
- Band: the website (from About) as a chip under the company's name; three tiles instead of five — People in Next (n / seats, free seats, bar) · Paid to Next so far (price per user and last invoice under it, or "No invoices yet") · AI this month (ring). No more tiles full of "—".
- About your company: a heading (19 px), a line on what Maya does with it, a "Maya uses this" chip and "Updated 6 Dec · Inder" (updated_at / updated_by → profiles). Long previews fade out instead of ending in "…".
- Split page: card and band shadows shortened to fit the columns' 14 px margin and the gap widened to 28 px, so no shadow is cut at the column edges (the visible vertical cut between the columns is gone).
- **PORT?** Not pushed.

### 2026-12-07 00:05 · Base · Settings › Your account › About your company: one field per row, one open at a time; cards no longer cut
- files: src/base/pages/settings/AccountSettings.tsx (About: `open`, fold), AccountSettings.css (end of file).
- The four fields are full width, one under the other. One is open at a time (the first empty one on arrival); the others fold to their title and a two-line preview; a click opens one (cursor at the end) and folds the rest; a chevron shows which.
- Bug: in the split page the cards shrank to fit the column's height (overflow hidden + flex) and were cut at the bottom; `.ya-col > * { flex-shrink: 0 }`.
- Data: Brazo's About was filled in from konsolidator.com/es (what you do, who you sell to, mission, goal, website) at the user's request.
- **PORT?** Not pushed.

### 2026-12-06 23:50 · Base · Settings › Your account: nothing moves when you click into a field
- files: src/base/pages/settings/AccountSettings.css (end of file), AccountSettings.tsx (`lean` order).
- Cards leaned towards the pointer and snapped straight on focus (and a field tile rose 1 px), so the page jumped on every click. Cards now stay still — only their shadow and light change on hover; the band's tiles and the icons still lean. **PORT?** Not pushed.

### 2026-12-06 23:40 · Base · Settings › Your account: two columns that scroll on their own, About as tiles that grow, billing in one line when empty
- files: src/base/pages/settings/AccountSettings.tsx (`GrowArea`, `is-split`, `ya-bill`), AccountSettings.css; i18n en/es.
- The boss's page is split: you on the left, the company on the right; the page is one screen high and each column scrolls on its own; no scroll bars anywhere on the page (scrolling still works). Under 1,150 px it's one column and the page scrolls as before.
- About your company: each field is a soft tile with its icon (pine once filled or while typing, a tick when filled), the text boxes grow with what's written and can't be dragged; the website is one slim tile with an open-link button; the counter is five little bars; Save shows only when something changed ("Saved" after).
- Billed as / Billing history with nothing in them: one slim line each ("None yet — …"), side by side; they go back to full cards as soon as there's something.
- **PORT?** Not pushed.

### 2026-12-06 23:15 · Base · SQL 189 applied in Supabase (company_about)
- **DB**: `company_about` created with RLS on and its 3 policies (read: the company + superadmin; insert/update: the boss). Settings › Your account › About your company now saves. The two earlier entries that say "NOT applied" are superseded by this one.

### 2026-12-06 23:05 · Base · Settings › Your account: shorter and with depth — cards lean towards the pointer, 3D icons, password folds open
- files: src/base/pages/settings/AccountSettings.tsx (`lean()` on the page, one "security" card), AccountSettings.css (the modern block rewritten); i18n en/es.
- Vertically about 30% shorter: tighter paddings and gaps, 40 px fields, a 76 px photo; Password and Sign out are one card — the password fields fold open with "Change" (Cancel / Update password), sign out is a row under it; About your company: website on top then two by two (what you do · who you sell to / mission · goal), its Save button in the card header; empty states slimmer.
- Depth: cards and the band's tiles lean a little towards the pointer with a lime light that follows it (as Maya's Find people), icons are 3D pine blocks (top light, inner shade, drop shadow) that tilt on their own, buttons are raised and press down, the AI ring draws itself in; reduced motion switches the movement off.
- SQL 189 still NOT applied: the Supabase tool's confirmation timed out again.
- **PORT?** Not pushed.

### 2026-12-06 22:45 · Base · Settings › Your account: the modern look, the AI ring inside the company band, "About your company" (SQL 189)
- files: sql/189_base_company_about.sql (**DB**, NOT applied yet — the Supabase tool's confirmation timed out), src/base/pages/settings/AccountSettings.tsx, AccountSettings.css; i18n en/es.
- Look (as Maya): soft green canvas with a lime light, raised white 28 px cards with the shared layered shadow, no coloured blobs, every card icon pine with a lime glyph (sign out stays red), white inputs with a thin green line and a green focus, lime primary buttons, white outlined secondary ones, empty states striped. The profile card has a lime light behind an 84 px photo.
- The AI ring left the header: it's the 5th tile of the company band ("AI this month · 91% left", ring in lime, amber/red when low; % used and the restart day in its tooltip). Band tiles are raised glass.
- New card **About your company** (boss, right column, under the band): website (with an open-link button), what you do, mission, goal, who you sell to, "n / 5 filled"; saves to `company_about` (one row per company; everyone reads, only the boss writes — RLS with my_role()='boss'). Without SQL 189 the card says to run it and stays read-only. Maya doesn't read it yet — next step: give it to her prompts (find people, e-mails, forms).
- Next free SQL number: 190. **PORT?** Not pushed.

### 2026-12-06 22:30 · Base · Settings › Your account: a tidy photo row, the boss sees the company on the right (as Enterprise) and an AI ring
- files: src/base/pages/settings/AccountSettings.tsx, AccountSettings.css; i18n en/es.
- The photo buttons wrapped over two lines in four styles (Change photo, Use my Gmail photo, Use my Outlook photo, Use my LinkedIn photo, Remove). Now one row: a dark "Change photo" pill (camera), an "or use" group with three round brand buttons (Google, Outlook, LinkedIn — the full text in their tooltip) and Remove. The level chip (Boss) sits next to the name instead of floating on the right; the photo is 72 px.
- Part "you" with role boss: two columns like Enterprise — you on the left, `Company` (plan, who Next bills, billing history) on the right; subtitle "You, and the company you manage". Settings › Your company › Plan & billing stays as it was.
- Boss only, in the header on the right: **AI this month** — a ring of what's left of the monthly AI limit set in Superadmin (`ai_allowance()`, SQL 169), as % only, never money: "38% used · 62% left", "Starts again on 1 Jan"; amber under 30% left, red under 10%; "Switched off for your company" when AI is off.
- **PORT?** (Enterprise has the old photo buttons, no Gmail, no AI ring.) Not pushed.

### 2026-12-06 22:15 · Base · Find people › all searches, list view: no coloured edge on the rows
- files: src/base/pages/growth/campaigns/agent/MkGrow.css (`.gp-ovl-r::before` gone).
- The user didn't want the thin strip on the left of each row; the state pill already says it. **PORT?** Not pushed.

### 2026-12-06 22:10 · Base · Find people › all searches, list view: each search is its own raised row
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (Overview list), MkGrow.css; i18n en/es.
- The list rows were loose text on one white card, hard to tell apart. Now the list is a soft green tray and every search is a white raised row (hover lifts it) with a coloured edge for its state (green on, orange paused, grey not on). The name carries "who to find" under it; seen / best / good / imported are four small tiles like the cards (best in lime); credits and last search have a small line under them (this month / never spends · N looked at). Header: Name · State · Sources · People found · Credits · Last search. Under 1,400 px sources and last search hide.
- **PORT?** Not pushed.

### 2026-12-06 11:00 · Base · Find people: a new search opens on its set-up; "find companies that fit first" switch, companies then people in one go
- files: sql/188_base_mk_prospect_find_companies.sql (**DB**, applied in Supabase), supabase/functions/lusha/index.ts (shared function), supabase/functions/ai-gateway/index.ts (**shared**: new server job), src/base/pages/growth/campaigns/agent/MkProspect.tsx, grow.ts, MkGrow.css; i18n en/es.
- A search that has never run opens on step 1 (Who to find), not on the people list (blankIcp has default roles, so the old rule "has roles → list" sent new searches straight to the list).
- SQL 188 (additive): `mk_prospect_plans.find_companies boolean not null default true`.
- Step 2 Companies opens with a switch **Find companies that fit first** (on by default, the company sources' logos beside it). "Find people now" then does it all in one press: Maya on the web from the app first (button: "Finding companies…" → "Companies, then people…"), then the search on the server, which adds companies from Wikidata / GLEIF / Hunter Discover (now every search while the search has < 600 targets, was only < 30) and looks for their people. Off: no companies phase, people by roles/countries/size and the companies already there. The manual "Find companies that fit" button stays.
- Scheduled searches (cron, no one signed in) do the web part too: `lusha` → `ai-gateway` server job `prospect_web` (header x-cs-cron + service key; the company's AI allowance `ai_allowance_for`; usage metered on the search's creator, feature marketing_prospect_web), only when ≥ 95 s are left for that search (75 s cap; out of time = next search tries again).
- Needs deploying: `lusha` and `ai-gateway` (until then: "Unknown job" → a note on the search). **PORT?** Not pushed.

### 2026-12-06 10:30 · Base · Find people: renaming a search saves, delete a search from the overview, cards or list
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx, MkGrow.css; i18n en/es (+5).
- The name field only changed local state (saved with "Save"), so a new name was lost on going back. Now it saves itself on leaving the field or Enter (Esc undoes, empty goes back to the old name), and ← back saves anything still pending.
- Overview: every search has a delete button (shown on hover, always on touch) that asks once more ("Delete?" for a few seconds). Deleting removes the search, its target companies and runs (FK cascade); the people it found stay (mk_prospects.plan_id → null) so nobody is paid for twice.
- Overview has a Cards / List switch in the bar (remembered in the browser). The list: name, state, who to find, sources, seen, best, good, imported, credits, last search, delete, open. Cards are now div role=button (a button can't hold the delete button).
- **PORT?** No new typecheck errors. Not pushed.

### 2026-12-06 10:10 · Base · Find people and Integrations: the sources' own icons (Apollo, Hunter, Lusha, Wikidata, GLEIF)
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (`SrcLogo`, `SRC_SITE`), MkGrow.css (`.gp-src-logo.has-img`), src/base/pages/settings/Integrations.tsx (Apollo/Hunter `logo.img`).
- Apollo and Hunter showed coloured letters; now, like Lusha's, each source shows its site's own icon (Google favicons, DuckDuckGo as second try) on a white tile, in Integrations, the "Where Maya looks" tiles, company tiles, people rows and the search cards. The letters stay as fallback if the icon doesn't load. "Maya on the web" keeps its W.
- **PORT?** No new typecheck errors. Not pushed.

### 2026-12-06 03:10 · Base · Find people: more data sources (Apollo, Hunter, Wikidata, GLEIF) and a multi-select of where Maya looks
- files: sql/187_base_mk_prospect_sources.sql (**DB**, applied in Supabase), supabase/functions/lusha/index.ts (shared function), src/base/pages/growth/campaigns/agent/MkProspect.tsx, grow.ts, MkGrow.css, src/base/pages/settings/Integrations.tsx, src/base/api/connectedAccounts.ts; i18n en/es (+38 s, +10 p).
- SQL 187 (additive): `mk_prospect_plans.sources text[] default '{lusha,web}'`; `connected_accounts` provider check + `apollo`, `hunter`; `mk_prospect_accounts.source` check + `apollo`, `hunter`, `gleif`, `wikidata`.
- Edge function `lusha` (one key per source, kept in connected_accounts + connected_account_tokens like Lusha): new actions `src_status`, `src_connect` (checks the key: Apollo `/auth/health`, Hunter `/v2/account`), `src_disconnect`, `prospect_companies`. `runPlan` now looks in every source the search picked: companies first when < 30 targets (Wikidata SPARQL with website/country/size, GLEIF LEI records per country × keyword, Hunter Discover), then people (Lusha prospecting + Apollo `mixed_people/api_search`, per-run split), reveals within the month's budget per source (Lusha / Apollo `people/bulk_match`), Hunter domain-search at the targets (e-mails come revealed), import. People are deduped across sources (source id, name@domain, LinkedIn, e-mail already in the CRM). It only errors when no people source is connected.
- UI: step 1 "Who to find" opens with **Where Maya looks** — tiles per source in two rows (People: Lusha, Apollo, Hunter · Companies: Maya on the web, Wikidata, GLEIF) with logo, what it brings, cost, state (Connected / Not connected / Free / AI) and a tick; pick as many as you like; a note when a picked one isn't connected. "Find companies that fit" runs the web and the public sources together. Company tiles, people rows and the search cards of the overview show the source's little logo; the Score column filter gets "Source".
- Settings › Integrations: **Apollo** and **Hunter** apps with a key panel each (`SourceKeyPanel`: connect, credits for Hunter, check now, use another key, disconnect, where to find the key). They count as connected for the whole company like Lusha.
- Needs deploying: `lusha` (and still `ai-gateway`, `marketing-hub`). **PORT?** (Enterprise's MkProspect has no sources picker yet; the server is shared, so Enterprise searches keep `{lusha,web}`.) No new typecheck errors in these files. Not pushed.

### 2026-12-06 02:45 · Base · Find people: a search's band in three tidy rows, the list down to the bottom
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx, MkGrow.css; i18n en/es (+7).
- The band's left side was a jumble of pills of different sizes; now three rows: ← (40px) + the name (40px field, its own padding — typing no longer slides under the back button) · one line of text: state · next run · last search (seen, A) · two 44px pills side by side: "Find people now · free" (lime) and "Change who to find" (glass, only on People).
- "Last runs" chips under the list are gone (the last search is in the band's line); the list card goes down to 16px from the bottom with a small shadow that isn't cut.
- Typecheck: 13 (baseline). Not pushed.

### 2026-12-06 02:20 · Base · Find people: an overview of all searches, equal raised number tiles, shadows not cut
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (`Overview` — all the plans; `tilt()`; PlanView gets a back button, the bar's plan picker goes), MkGrow.css; i18n en/es (+13).
- Find people now opens on **Your searches**: the green band with the totals of every search (seen, A, B, credits this month, imported) and a card per search — name, state (every day / week / paused / not on), roles and countries, Seen · Best · Good · Imported, the month's credits, last run — plus a "New search" card. A card opens the search; its band has ← back to all searches. "Plan" is called "search" in the UI.
- The band's number tiles are one height and raised (gradient, top light, inner shade, drop shadow), lean towards the pointer with a light that follows it; the lime one has the same edges as the rest. White cards and search cards lean and light up too.
- Shadows: the band's shadow is shorter (it darkened the list), the list mode keeps 40px under the list for its shadow and 20px between band and list.
- **PORT?** Typecheck: 13 (baseline). Not pushed.

### 2026-12-06 01:55 · Base · Find people › People: the list gets the screen, filter by any column, no stale Lusha alert
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx, MkGrow.css; i18n en/es (+6).
- On the People step the step pills hide (the band gets "Change who to find"), the band is slimmer, and the page stops scrolling: the list card takes the rest of the height and scrolls inside, with a sticky header row; 150 rows at a time, more as you scroll ("Show more · N left").
- Every column header is the app's `ColumnHead` (sort + filter, like Contacts / Companies / Campaigns): Person (name, role, seniority) · Company (company, country, sector) · Score (score, tier) · Why (reasons) · E-mail (state, found date). `applyView` from CompaniesPage (as MarketingHub). "N people" and "Clear filters · N" beside the search.
- To filter client-side the plan's people are read in full (pages of 1,000, up to 50,000), not 60 at a time; tabs and search are client-side too.
- The "Last run: Lusha isn't connected" alert: the plan's last_error / last_run_at / next_run_at now follow the server after each run (onChanged after find / reveal), the alert hides when Lusha answers as connected, and it can be closed.
- **PORT?** Typecheck: 13 (baseline). Not pushed.

### 2026-12-06 01:30 · Base · Settings › Integrations: Lusha (one API key for the whole company), as Enterprise has it
- files: src/base/pages/settings/Integrations.tsx (Lusha in Available / Connected, `LushaPanel` — key form, credits, check now, use another key, disconnect, "where to find the key" guide; `Logo` takes an image like Enterprise's), IntegrationsModern.css (Enterprise's `.ig-lu*` / `.ig-logo.is-img` block), src/base/api/connectedAccounts.ts (Provider / Service += "lusha", providerReady("lusha") = true, `addAccount` refuses lusha — it's an API key); i18n en/es (+35).
- Uses the shared `src/components/api/lusha.ts` and the edge function "lusha" (connect / disconnect / status, SQL 170) — nothing new on the server. Enterprise's AutoSync button is left out (Base has no LushaAutoSync).
- Needed by Maya › Find people (Brazo had no Lusha connection). Typecheck: 13 (baseline). Not pushed.

### 2026-12-06 01:05 · Base · Find people: "Unknown action" explained, people per run 1–2,000 (SQL 186, lusha)
- files: sql/186_base_mk_prospect_per_run.sql (applied), supabase/functions/lusha/index.ts (prospect_run: per_run clamped 1–2,000; a small run asks Lusha for a page of max(10, per_run) — `size` also ends the paging), src/base/pages/growth/campaigns/agent/MkProspect.tsx (the field types freely, clamps on leaving it and on save; hint "1 – 2,000"), grow.ts (`fn()`: a server answer "Unknown action" becomes "the "lusha" function needs deploying"); i18n en/es (+2).
- "Unknown action" on "Find people now": the deployed lusha function is v3 (before prospect_run / prospect_reveal / prospect_due). **Deploy: lusha** (and ai-gateway for "Find companies that fit", mk_prospect_web, if not deployed since the Enterprise change). Brazo still has no Lusha connection (connected_accounts provider lusha = 0).
- **DB**: 186 only widens `mk_prospect_plans_per_run_check` (25–1,000 → 1–2,000). Enterprise: MkProspect there still clamps 25–1,000 — PORT? if wanted.
- Typecheck: 13 (baseline). Not pushed, not deployed.

### 2026-12-06 00:40 · Base · Marketing › Maya › Find people: step by step and compact, with Maya's look
- files: src/base/pages/growth/campaigns/agent/MkProspect.tsx (first-time screen and the plan's layout; data, saving, find / reveal / import logic unchanged; the old `Step` → `Kpi`), MkGrow.css (new `.mg.gp` block at the end; `.mg-tools` as 44px pills — Inbound's bar too); i18n en/es (+46).
- Asked by the user: the Setup / Who to find panels were huge and tall, with a lot of empty space; make it step by step, compact, like Maya's overview.
  - First time: one green band — title, "Set up who to find", the 4 stages as glass tiles.
  - A plan: the green band (editable name, status chip, "Find people now · free", 5 glass numbers that count up: seen, A, B, credits / budget with a meter, imported) → 4 step pills (Who to find · Companies · Credits and rhythm · People, done ones ticked) → one card at a time:
    - Who to find: roles | countries, sizes as pills, sector words | competitors — two columns, "Next: companies".
    - Companies: "Find companies that fit", add by website, a grid of company tiles (favicon, name, domain; leave out / where found on hover).
    - Credits and rhythm: 5 tiles in one row (credits a month, people per run, reveal, Maya looks, the list), the month's meter, "Reveal the best now" and "Find people now · free".
    - People: tier tabs, search, the table, "Start a series for this list", the last runs as chips.
  - Opens on People when the plan already says who to find, else on Who to find. Two JSX sentences made whole template strings so Spanish translates them ("Maya runs it · Pause", "Let Maya run it").
- **PORT?** Base's MkProspect / MkGrow.css now differ from Enterprise's.
- No SQL, no server change. Typecheck: 13 (baseline). Not pushed.

### 2026-12-06 00:10 · Base · Marketing › Maya: opens fast, uses the header's width, clear icons, a readable bar
- files: src/base/pages/growth/campaigns/agent/MkAgent.tsx, MkAgent.css; src/base/pages/growth/campaigns/MarketingHub.tsx.
- Opens fast:
  - MarketingHub: `coreReady` — Maya, Find people and Inbound show as soon as lists, campaigns and their numbers are in; the list members (~20,900 rows in Brazo, 21 pages) load after (`mkReady` as before for the other tabs). Opening those three tabs no longer pulls the whole CRM in at once (`startWorld` still runs right after).
  - MkAgent: shows after the 3 light reads (templates, series, last study); `mk_insights` (≈1.7 s avg, up to 4 s in pg_stat_statements) and the AI status (edge function) fill in after; the last reads are kept in memory, so coming back to Maya is instant and refreshes behind.
- Width: the page scrolls with no visible scrollbar and reaches 28px into the canvas margin (`.ma.mv { margin: 0 -28px; padding: 14px 28px }`, `.mkh-body.is-fixed:has(> .ma.mv) { overflow: visible }`), so cards line up with the header and no shadow is cut.
- Icons: the "fix" icon is a real wrench now (was a shape nobody could read).
- Bar (on the light canvas): the status pill was white text on white — now a white 44px pill with a green dot; "Study…" is the app's dark-green pill with a lime sparkle, like the actions launcher.
- No SQL, no server change. Typecheck: 13 (baseline). Not pushed.

### 2026-12-05 23:45 · Base · Marketing › Maya v5: the app's dark green instead of black, shadows that aren't cut, more relief and 3D
- files: src/base/pages/growth/campaigns/agent/MkAgent.tsx (`tilt()` on the page: the card under the pointer leans a little and a soft light follows it), MkAgent.css (the `.mv` block recoloured and deepened). No i18n change.
- Asked by the user: black drifted from the app's look — use our dark green; shadows were cut straight; more relief, motion and 3D.
  - Black → the Marketing header's greens: the band is the header's gradient (#0e4a36 → #06211a) with an emerald and a lime glow; dark chips, buttons, icons, the series row, the best-moment tile and the winner badges use a dark-green gradient (#136045 → #072519); the chart line is forest (#0a6f4d); role bars go dark green → emerald; text and greys are the app's green-greys.
  - Shadows: the page keeps 14–18px of room inside its scroll area, so no card's shadow is clipped any more; every shadow is green-tinted and layered (a 1px ring, a near one, a far one).
  - Relief and motion: cards enter with a small 3D tilt-in, lean towards the pointer (perspective rotateX/Y) and lift on hover with a mint light following the cursor; glass tiles tilt more; the rows (what I do, learned) are raised with an inner highlight.
- No SQL, no server change. Typecheck: 13 (baseline). Not pushed.

### 2026-12-05 23:20 · Base · Marketing › Maya v4: modern and clean — black band with glass tiles, real chart, lime accents, motion
- files: src/base/pages/growth/campaigns/agent/MkAgent.tsx (the page's layout and pieces: Tile, Count, Bars, Ring, Chart, Learned, Camp, Heat, Who; the data, the study, ask and moves logic unchanged), MkAgent.css (Enterprise's per-card rules replaced by one `.mv` block; the shared `.ma-*` base, avatar, thread and `.mkh-agent-ico` kept); i18n en/es (+13).
- Asked by the user (too much text, not visual, no motion, not using the width), after lumin / glass-card references:
  - ① black band with a slow lime glow: Maya, her headline (3 lines max, full text on hover), a glass "Ask Maya" pill | 4 glass tiles — e-mails (12-week bars), open rate and reply rate (animated rings), form answers (the lime tile). Numbers count up.
  - ② "How your e-mails go": smooth month-by-month curve (Opens / Replies / E-mails switch), line draws in, lime bubble on the peak or the hovered month, month pills underneath | "Next moves": the first one as a big lime card with a black "Set it up ↗" button, the rest as rows; why and evidence on hover.
  - ③ "What I'm doing for you" as black / lime / white rows (series, Find people, Inbound) · best moment as rounded lime tiles, the best one black with a check · who answers with animated bars.
  - ④ what I've learned (working | not, one line each, detail on hover) · winners and flops in two columns with round index badges.
  - Cards lift on hover, the tiles tilt in 3D, round ↗ buttons turn; all motion off with prefers-reduced-motion.
- **PORT?** Base's Maya now differs from Enterprise's (`MkAgent.tsx/.css`); MkProspect / MkInbound / grow.ts / MkGrow.css are still the same as Enterprise's.
- No SQL, no server change. Typecheck: 13 (baseline). Not pushed.

### 2026-12-05 22:50 · Base · Marketing › the whole Maya from Enterprise: Find people, Inbound leads, Maya's rows landing (HANDOFF done)
- Answers §8 "Enterprise → Base (2026-12-05): take the whole Maya into Base" — DONE.
- files: src/base/pages/growth/campaigns/agent/{MkAgent.tsx, MkAgent.css} (replaced by Enterprise's working copy of 2026-12-05 20:40 — rows layout; Base's v3 look is gone), new {MkProspect.tsx, MkInbound.tsx, grow.ts, MkGrow.css}; brainEngine.ts and series/* unchanged (already identical to Enterprise's); MarketingHub.tsx; i18n en/es (+204).
- Imports per the handoff (`components/api/*`, `src/base/framework/*`, `../../../contacts/contactProfile`). Each copied file has a "BASE: a copy of Enterprise's …" line under its header.
- MarketingHub: `MhTab` += "prospect" | "inbound" (both under the Maya section), drop-down Maya · Find people · Inbound leads · Automatic series, `growWorld()`, both tabs in the `.mkh-tools is-on` list.
- Two small text changes so Spanish translates whole sentences (PORT→ENT, worth copying back): MkProspect's intro paragraph is one template literal + <b> + one string; MkAgent's study line uses `Study v${…} · ${date}` and `` ` · ${n} new since` ``.
- Brazo (076c824d…) at port time: 5,300 contacts · 230 campaigns · 49,221 sends · 1,437 replies · 224 lists · 0 series · 0 form answers. Hub totals come from `mk_send_agg`, Maya's from `mk_insights` (server-side), so volume is fine.
- No SQL (185 is live), no server change. Typecheck: 13 (baseline). Not pushed.

### 2026-12-05 22:05 · Enterprise · HANDOFF → Base: the whole Maya (series + forms, Find people, Inbound leads, rows landing) — how to take it so it works first time
- The user is moving his day-to-day marketing to Base (lots of e-mails and contacts there) and wants Base to have everything below. All server pieces are shared and already live; Base only copies front-end files and wires them. Request in §8.
- **What exists in Enterprise now** (src/components/pages/contacts/…):
  - `agent/MkAgent.tsx + .css` — Maya's landing (rh490, rows with equal heights): desk + ask | 4 numbers · up to 3 moves ("N more ideas") · working | not | best moment · who answers | winners & flops | "What I'm doing for you" (series, Find people, Inbound — counts from mk_prospect_plans, mk_prospects this month, mk_form_responses 30 d). `agent/brainEngine.ts` = Base's old Clickwise engine (unchanged).
  - `series/MkSeries.tsx + .css + series.ts` — Automatic series incl. "A form in every e-mail" (SQL 184) and `seedSeries(patch)` (pre-filled new series; call it, then bump `startTick`).
  - `agent/MkProspect.tsx`, `agent/grow.ts`, `agent/MkGrow.css` — Find people (SQL 185).
  - `agent/MkInbound.tsx` (+ grow.ts, MkGrow.css) — Inbound leads (SQL 185 `mk_inbound`, applied 2026-12-05 21:55).
- **Copy**: `src/components/pages/contacts/agent/*` → `src/base/pages/growth/campaigns/agent/` and `…/contacts/series/*` → `src/base/pages/growth/campaigns/series/` (Base already has older MkAgent / MkSeries there: replace or merge — Base's v3 MkAgent has Spanish i18n and its own look; the user asked for "super pro", so the rows layout of rh490 + Base's t() strings is the suggestion).
- **Import paths to change** (same pattern Base used before): `../../../api/supabase` → `../../../../../components/api/supabase`; `../../../api/appUrl` → `../../../../../components/api/appUrl`; `../../../framework/{Select,DatePicker,NumInput}` → `../../../../framework/…`; MkProspect / MkInbound import `countryList` / `countryName` from `../contactProfile` → `../../../contacts/contactProfile` (Base's has the same exports); `type MailAcct` from `../../../../../components/api/marketingHub`.
- **Wire in MarketingHub.tsx** (copy what ContactExport.tsx does): `MhTab` += `"prospect" | "inbound"`; `TOP_OF.prospect = TOP_OF.inbound = "agent"`; Maya's drop-down subs = Maya · Find people (`MkIco.people`) · Inbound leads (`MhIco.form`) · Automatic series; render `tab === "prospect" ? <MkProspect w={growWorld()} /> : tab === "inbound" ? <MkInbound w={growWorld()} />`; `growWorld(): GrowWorld = { bar, toast, lists, me, reload: () => void reloadMk(), newSeries: (seed) => { seedSeries(seed); setSeriesTick((n) => n + 1); setTab("series"); }, go: (k) => go(k) }`; `AgentGo` now also has "prospect" | "inbound" (agentWorld.go passes them through); add both tabs to the `.mkh-tools is-on` list. Base has no header lead slot: fine, none of these pages need it.
- **i18n**: every new string is an English literal — wrap with Base's t() and add the es entries (Find people / Inbound have ~150 strings).
- **Server (nothing to do, shared, deployed by the user)**: lusha `prospect_run` { planId, findOnly } · `prospect_reveal` { planId, ids } · `prospect_due` (pg_cron 'marketing-prospecting', hourly :17); ai-gateway `mk_agent` (study / ask), `mk_prospect_web` (companies only, web search), `rec_prepare` (AI series + their forms); marketing-hub `rec_due` (plain series + `{{form}}`).
- **Each company needs**: Lusha connected (connected_accounts provider lusha — Base's LushaProspect already uses it) for Find people; AI on (ai_tenant_settings, Superadmin › AI) for Maya's study / ask, "Find companies that fit" and AI series. Without AI everything else still works from the numbers.
- **Gotchas**:
  - Credits: Find people never spends unless the plan's `monthly_credits` > 0 (then only on its cadence, best tiers first) or the user picks people and clicks "Reveal & import". Counted as 1 credit per e-mail revealed. "Find people now · free" = preview only.
  - Plan countries are English names ("Spain", "Portugal") because Lusha's location filter takes names; imported contacts get ISO-2.
  - Imported people: contacts (+ company made if missing, `source` "Maya · Prospecting", company_contacts), the plan's list ("Maya · <plan>", made on first import), an `import_batches` row "Maya · <plan>". People already in the CRM (e-mail / LinkedIn) are linked, never doubled (status `in_crm`).
  - `mk_inbound` is one row per company; the trigger on mk_form_responses adds every answerer to that list without touching the form's own `settings.list_id`.
  - Big data: Inbound reads up to 3,000 answers of the last 90 days; the people table pages 60 at a time; counts use `head: true`. Keep paging anything new (PostgREST stops at 1,000 rows).
  - The campaign runner must keep skipping `server_send` campaigns (Base already does).
- **Quick test after porting**: Maya › Find people › "Set up who to find" (budget 0) → "Find people now · free" → tabs A / B / C fill, credits stay 0; Inbound › "Every answer joins one list" → Switch on → list "Maya · Inbound leads" appears with the last 90 days' answerers.
- tags: DB (185 complete) / PORT
- deploy: SQL 185 mk_inbound applied now · nothing new to deploy

### 2026-12-05 21:50 · Enterprise · Marketing › Maya: landing page redone in rows (equal heights, no holes)
- files: src/components/pages/contacts/agent/MkAgent.tsx (the page's layout; new Card / Lines; "What I'm doing for you" reads mk_prospect_plans / mk_prospects / mk_form_responses counts), MkAgent.css (rewritten)
- Rows, each card in a row the same height and filled: ① her desk (avatar, headline, study state, ask box + 3 suggestions) | 4 numbers 2 × 2 (delivered, open, reply, form answers) · ② what I'd do next: up to 3 cards in one row, "N more ideas" opens the rest · ③ what's working | what's not (+ watch) | best moment (the heat map stretches) · ④ who answers | winners and flops | what I'm doing for you (automatic series, find people, inbound leads — each opens its page). Under 1280px the numbers go in one row under her desk; under 1100px two columns.
- Removed: the separate "What I'm running" list and "what changed" card (the series are in ④; the study's version and "N new since" stay in her desk).
- No data or server change. tags: PORT? (Base's Maya v3 has its own layout)
- deploy: written to the Mac · user to commit

### 2026-12-05 12:10 · Enterprise · DB: 185_mk_prospecting · Maya › Find people + Inbound leads
- files: NEW sql/185_mk_prospecting.sql (applied, except the last block "mk_inbound" — see deploy); NEW src/components/pages/contacts/agent/{grow.ts, MkProspect.tsx, MkInbound.tsx, MkGrow.css}; pages/contacts/ContactExport.tsx (Maya's drop-down: Maya · Find people · Inbound leads · Automatic series; growWorld); supabase/functions/lusha/index.ts (prospect_run, prospect_reveal, prospect_due; the cron branch reads the body once); supabase/functions/ai-gateway/index.ts (mk_prospect_web)
- Find people (Maya finds new people to write to, spending as few Lusha credits as possible):
  - a plan = who to find (roles, countries, company sizes, sector words, competitors), monthly credit budget, which tiers to reveal (A / A+B / all), people per run, cadence (daily / weekly / when I ask), the list they go into ("Maya · <plan>", made the first time);
  - target companies: "Find companies that fit" (ai-gateway mk_prospect_web: web search for COMPANIES only — websites, directories, trade fairs, competitors' public customer stories; each website opened to check it exists; needs the company's AI on) or added by website;
  - people: Lusha's prospecting PREVIEW (no credits) — first at the target companies, then by the plan's filters (only people with a work e-mail when Lusha allows the filter); each scored 0–100 → A ≥ 70 / B ≥ 50 / C (role, seniority, work e-mail, verified, country, target company, sector); kept once per tenant (mk_prospects);
  - reveal (credits): the best tiers first within the month's budget (counted as 1 credit per e-mail revealed), automatically on the plan's cadence when it's on, or "Reveal the best now", or chosen rows → imported: contact + company (made if missing, source "Maya · Prospecting") + company_contacts + the plan's list; people already in the CRM (by e-mail / LinkedIn) are linked, not doubled; an import batch "Maya · <plan>".
  - No personal data is scraped from social networks (the user asked for LinkedIn / Instagram followers scraping; declined for GDPR/ToS — companies from the web + people from Lusha instead).
- Inbound leads (Maya handles everyone who answers a form): last-30-day numbers (answers, new people, hot A, good B, best source); "Every answer joins one list" (mk_inbound + trigger on mk_form_responses → "Maya · Inbound leads", whatever list the form fills; past 90 days added when switched on); "New leads get a welcome series" (opens a pre-filled AI series on that list); "The best leads are flagged" (same idea of score from role / work e-mail / country → "Maya · Hot leads"); series with / without a form; where leads come from (utm_source); newest leads; what to fix or add (first form, forms with no answers, series without a form, a form on the website, a lead magnet).
- DB 185: mk_prospect_plans, mk_prospect_accounts, mk_prospects, mk_prospect_runs (RLS per company), mk_prospect_due() + pg_cron 'marketing-prospecting' (hourly :17 → lusha prospect_due); mk_inbound + mk_inbound_route() trigger.
- tags: DB / PORT? (Base could show the same two pages; the server side is shared)
- deploy: written to the Mac · **run the last block of sql/185 (mk_inbound) — not applied yet** · user deploys lusha + ai-gateway · user to commit

### 2026-12-05 08:30 · Base · Marketing › Maya v3: calm design — white cards, one brand green, a real trend chart
- files: src/base/pages/growth/campaigns/agent/MkAgent.tsx (top, ask and next-outreach markup; new `Trend` SVG chart; weeks carry their date), MkAgent.css (the v1 and v2 `.mz-*` blocks replaced by one v3 block; the `.ma-*` base rules above it untouched); i18n en/es (+2).
- Same order as v2 (how it's going → ask → your next outreach → the details), new look:
  - no neon lime band and no dark card; everything is white cards with a 1px border and a soft shadow, one green (#17694b) for actions, good news and the chart; red only for drops and flops.
  - How it's going: 4 big numbers split by hairlines with a green/red change pill, and an area chart of e-mails per week (12 weeks, hover a week for its numbers). What Maya runs: numbers row, series list, "Start your next outreach with Maya".
  - Ask Maya is one slim line (input + send + 2 suggestions).
  - Next outreach: white card with a green left rail, eyebrow, title, why, evidence, schedule as plain icon text, one solid green button; her other ideas as a list; the "Or something else?" panel in light grey with the 4 steps.
  - The bar above: the state pill and "Study" button are white/translucent on the dark header (were lime). Maya's avatar is green here. Heatmap, role bars and winner badges in the same green.
- No SQL, no server change. **PORT?** Typecheck: 13 (baseline). Not pushed.

### 2026-12-05 07:40 · Base · Marketing › Maya v2: how it's going + your next outreach, full width
- files: src/base/pages/growth/campaigns/agent/MkAgent.tsx (layout v2; MoveCard, the dismiss and "see all" removed; new `Stat`), MkAgent.css (v2 block at the end: `.mz-top/.mz-pulse/.mz-maya/.mz-ask2/.mz-next/.mz-grid`; `.ma-tools` now carries the colour variables — the bar pill and "Study" button were unreadable because the bar sits outside `.ma`); i18n en/es (+38).
- The page uses the full width and reads top to bottom:
  - ① How it's going: dark card with Maya's headline, 4 numbers for the last 30 days with the change vs the 30 before (e-mails, open, reply, form answers) and 12 weekly bars · "What Maya is running" (series on, e-mails, opened, answers, up to 4 series with the next send, button "Start your next outreach with Maya" that scrolls down and focuses the box) · Ask Maya (a slim bar under ≤1500px).
  - ② Your next outreach (lime band): her top series/campaign move with why + evidence + schedule tags and one big button "Start it with Maya" / "Write it with Maya"; her other ideas as chips; on the right "Or something else?" — write a goal and start it "As an automatic series" (opens the series editor with AI on, every 2 weeks on the best day/time, a form in each e-mail) or "As one campaign".
  - ③ The details in a 4-column grid: what's working / what's not, best moment, who answers, winners and flops; "since my last study" chips.
- No SQL, no server change. **PORT?** Enterprise's Maya keeps its own layout unless it wants this one.
- Typecheck: 13 (baseline). Not pushed.

### 2026-12-05 06:10 · Base · Marketing › Maya: cleaner page (Base differs from Enterprise from here)
- files: src/base/pages/growth/campaigns/agent/MkAgent.tsx (the page's layout, MoveCard; Kpi removed), MkAgent.css (new `.mz-*` block at the end; old `.ma-*` rules kept for the shared pieces); i18n en/es (+47).
- Four numbered blocks, one header style (number tile, title, sub-line, hairline), cards in a row share their height:
  - hero: Maya (avatar, name, greeting, her headline) + 3 fact pills (e-mails / series on · next / form answers) + study status; "Ask Maya" box on the right (2-line input, send, 3 suggestions). The 5 KPI tiles are gone (Overview has the rates). Answers show in their own card under it.
  - 1 What I'd do next: 3 move cards per row (kind, Maya's idea / From your numbers, impact as "High impact / Medium impact / Quick win", title, 3-line why, evidence, series tags, button at the bottom); "See all N" shows the rest.
  - 2 What I've learned: what's working | what's not as clean lists (dot, title, detail, evidence on the right), watch notes, "Since my last study" chips (Confirmed / New / Revised / Dropped).
  - 3 Your numbers: best moment heat map | who answers | winners and flops (equal height).
  - 4 What I'm running: one row per series (next, e-mails, open, answers).
- Measured moves and every label now translate whole (no more half-English "Win back the people who never abiertos", "What I'm en curso").
- **Enterprise**: same page could take this layout — copy MkAgent.tsx's return block + MoveCard and the `.mz-*` CSS (PORT?).

### 2026-12-05 05:40 · Base · Marketing: Clickwise removed — Maya + Automatic series, as Enterprise has them
- files: NEW src/base/pages/growth/campaigns/agent/{MkAgent.tsx, MkAgent.css, brainEngine.ts} and series/{MkSeries.tsx, MkSeries.css, series.ts} — copies of Enterprise's src/components/pages/contacts/agent + series (as on 2026-12-05 ~05:30, uncommitted there), only the import paths changed (Base's framework Select / DatePicker / NumInput); MarketingHub.tsx; i18n en/es (+160: Maya and the series in Spanish, shared with Enterprise); DELETED src/base/pages/growth/campaigns/brain/ (Clickstein.tsx/.css, SeriesParts.tsx, brainEngine.ts, series.ts).
- MarketingHub.tsx wired like ContactExport.tsx: first tab "Maya" (MhTab agent / series, MhTop agent; drop-down Maya · Automatic series), `seriesContext()`, `seriesWorld()` (lead = null: Base has no header lead slot, the back button stays in the page), `agentWorld()`, `seriesTick`, HubCtx.newSeries, Actions "New automatic series", New menu "Automatic series"; E-mail drop-down no longer has Clickwise (EmView back to campaigns | templates). Runner already skips `server_send`.
- Server side shared and unchanged here: ai-gateway `mk_agent` (Enterprise, uncommitted) + `rec_prepare`, marketing-hub `rec_due`, SQL 179/180/182–184. Old Base series rows (made with Clickwise) show in the new series page (same mk_recurring rows).
- **Enterprise**: when you change agent/ or series/, tell Base (or copy to src/base/pages/growth/campaigns/agent|series with the import paths as they are there) — they're meant to stay the same.
- deploy: user deploys ai-gateway (mk_agent) + marketing-hub, pushes.

### 2026-12-05 06:20 · Enterprise · Marketing: Automatic series moved from E-mail to Maya
- files: src/components/pages/contacts/ContactExport.tsx
- The E-mail drop-down no longer lists "Automatic series". The series page now sits in Maya's section: Maya's drop-down = Maya · Automatic series. "New automatic series" (New menu) and Maya's moves still open it.
- deploy: written to the Mac · user to commit

### 2026-12-05 05:40 · Enterprise · Marketing › Maya — the marketing team as one person (Clickwise's brain + the automatic series)
- files: NEW src/components/pages/contacts/agent/{MkAgent.tsx, MkAgent.css, brainEngine.ts}; pages/contacts/ContactExport.tsx (first tab "Maya", agentWorld); series/MkSeries.tsx (`seedSeries()`: a new series can open pre-filled); supabase/functions/ai-gateway/index.ts (action `mk_agent`)
- Maya (name in `AGENT`, MkAgent.tsx) is the first tab of Marketing. She:
  - measures everything (no tokens) with a copy of Base's brainEngine.ts (Clickwise): rates, best moment (day × time heat map), who answers by role, drivers, winners and flops, plus the series she runs and their form answers;
  - studies it with the AI — ai-gateway `mk_agent` "study" (Clickwise's measured summary + series + forms + CRM catalogue + lists) → headline, wins, flops, watch, moves; she remembers: each study is a row in mk_brain_notes kind "agent" (SQL 180) and the next one updates it with only the campaigns since (changes: confirmed / new / revised / dropped);
  - proposes MOVES: an automatic series (schedule from the best moment, audience, max per send, rest days, a form in every e-mail when answers help) → "Set it up" opens the series editor pre-filled, the person checks it and switches it on; a one-off campaign → the composer with her brief; a fix → the page to go to. Measured moves always (no series yet, bouncing list, never-openers, repliers, wearing-out template, series without a form, a habit that costs opens); her AI moves on top. "Not now" hides one (per browser).
  - answers questions ("Ask Maya", `mk_agent` "ask", replies in the person's language, may add up to 3 moves).
- ai-gateway `mk_agent` (feature "marketing_agent") goes through ai_allowance like every ai-gateway feature: **the Konsolidator company has AI off** (ai_tenant_settings) → Maya works on measured numbers only, and AI series can't prepare their e-mails, until a superadmin switches it on.
- No SQL (uses 179 mk_insights, 180 mk_brain_notes, 182–184 series).
- tags: PORT? (Clickwise could use mk_agent's moves → series in Base too) · IDEA→ENT n/a
- deploy: written to the Mac · user deploys ai-gateway · user to commit

### 2026-12-04 11:50 · Enterprise · Automatic series: new design (list cards, ideas, step-by-step editor with a live e-mail)
- files: src/components/pages/contacts/series/MkSeries.tsx, MkSeries.css
- List: a summary line (series, on now, sends made, next send) and one card per series — what writes it, who gets it, the form, the next 4 sends as calendar tiles, sends / e-mails / opened / answers, pause-resume.
- Empty page: a hero plus three ideas to start from (monthly tip; news every two weeks + a poll form; quarterly "how are we doing?" with a 0–10 form) that open the editor pre-filled.
- Editor: three columns — the steps on the left (each with a one-line summary, a check when done, what is still missing), one step at a time in the middle (Next / Back), and "What people get" on the right: a live e-mail (sender, subject, the brief, the form block in its colour with one-click answers, or "Add a form") plus the next sends as tiles. "When" shows two months with the send days marked. Below 1200px the steps go on one row above.
- No data or server change.
- tags: PORT? (Clickwise's series set-up could take the same look)
- deploy: written to the Mac; user to commit

### 2026-12-04 10:30 · Enterprise · DB: 184_mk_series_forms · Marketing › E-mail › Automatic series + a form in every e-mail
- files: NEW sql/184_mk_series_forms.sql (applied); NEW src/components/pages/contacts/series/{series.ts, MkSeries.tsx, MkSeries.css}; pages/contacts/ContactExport.tsx; supabase/functions/ai-gateway/index.ts; supabase/functions/marketing-hub/index.ts
- Enterprise now has Base's automatic series (183) as its own page: Marketing › E-mail › "Automatic series" (also in the New menus). The AI writes each send (brief, language, learns from past sends) or my own e-mails go in order; audience = a fresh one each time or always one list; avoid people mailed in N days; max per send; every N days / weeks on weekdays / months, or chosen dates; ends never / after N / on a date. series.ts is a port of Base's brain/series.ts (+ madridToday, fmtSend, scheduleText).
- NEW: "A form in every e-mail". mode "each": before each send ai-gateway `rec_prepare` asks the AI for a new form for that e-mail (≤8 questions, e-mail always mapped to the contact), publishes it (mk_forms live, folder "Series · <name>") and puts a block in the e-mail (title, one-click answers for the first choice/rating question, button). mode "one": always the same form (made live if it wasn't). The link is `<origin>/f/<token>?e={{email}}&utm_source=email&utm_campaign=<campaign>` so each answer lands on the contact and says which send it came from; `marketing_campaigns.form_id` ties the campaign to its form. Plain series (my e-mails) get the same block in marketing-hub `rec_due`: `{{form}}` in the e-mail, else before the footer.
- DB 184: `mk_recurring.form` jsonb {on, mode each|one, form_id, brief, list_id, accent, origin}; `marketing_campaigns.form_id`; mk_recurring status check also takes 'ended' (183's functions set it; 182's check refused it).
- ai-gateway `rec_prepare`: an AI series with `list_id` set now sends to that fixed list (no new list each time). If making the form fails, the e-mail goes without it and the reason is in last_error.
- ContactExport's campaign runner skips `server_send` campaigns (Base's §9 request, done).
- **Base (PORT?)**: the form option lives in `mk_recurring.form`; the server side is shared, so Clickwise only needs the toggle (see MkSeries.tsx section 4) to use it.
- tags: DB / PORT?
- deploy: written to the Mac; SQL applied; user deploys ai-gateway + marketing-hub, then commits

### 2026-12-03 18:00 · Base · DB: 183_base_mk_autopilot · Clickwise › automatic series (a new campaign by itself, sent by the server)
- files: NEW src/base/sql/183_base_mk_autopilot.sql (applied); NEW src/base/pages/growth/campaigns/brain/series.ts (schedule maths), NEW brain/SeriesParts.tsx (set-up card, activate, list of series); brain/Clickstein.tsx + .css; MarketingHub.tsx (runner skips `server_send` campaigns); supabase/functions/ai-gateway/index.ts (`rec_prepare`, mk_brain make "series"); supabase/functions/marketing-hub/index.ts (`rec_due`); i18n en/es (+69)
- Create › 4th type "An automatic series": the goal (brief) + When it goes out (every N days / weeks on chosen weekdays / months, or chosen dates; time; start; ends never / after N / on a date; Madrid time), Send from (the user's Gmail / Outlook / IONOS or their Outlook), don't write again to people e-mailed in the last N days, at most N people per send. Step 3 shows an AI example of the first send + the next dates → "Switch the series on" (the example becomes the first send). Step 1 lists the company's series (next, sent, pause / resume / stop, last problem).
- Server, no browser needed (fully automatic, the user chose it — no approval step):
  - DB 183 (on top of Enterprise's 182 `mk_recurring`): columns ai, brief, learn, lang, avoid_days, max_per_send, context (+context_at), ended_at; `ai_allowance_for(tenant)`; `mk_server_recipients(campaign, avoid_days, max)` (182's list people minus anyone sent anything in N days, shuffled, capped, with merge fields); `mk_series_reach(list)`; `mk_recurring_due()` (182's cron job 'marketing-recurring', every 5 min) now also wakes ai-gateway.
  - ai-gateway `rec_prepare` (x-cs-cron, no user): each AI series due within 3 h without its campaign → mk_brain plan (make "series": a NEW template + NEW audience every time, learning from the series' own last sends and the history snapshot) → mk_templates + dynamic marketing_lists (folder Clickwise) + marketing_campaigns (status scheduled at next_at, server_send, recurring_id). Within the company's AI allowance; metered as `marketing_autopilot` to the series' creator. Not prepared 6 h after its date → that date is skipped and the series says so.
  - marketing-hub `rec_due` (x-cs-cron): plain (non-AI) series → a campaign from its next e-mail; due server campaigns → recipients → queued sends → sending (series moves to its next date or ends); sends one by one with tracking (pixel, clicks, unsubscribe) through `wfSend` (the series' account or its creator's Outlook), pacing per provider; finished → sent with stats. A sender problem pauses the campaign and writes it on the series.
  - The app refreshes active series' history snapshot (`context`) when Clickwise is opened (at most every 6 h).
- The schedule maths exists 3 times (brain/series.ts, marketing-hub recNext, ai-gateway recNext) — keep them equal. Tested: weekly / every 2 weeks on 2 days / daily / monthly on the 31st / chosen dates / after N / until / DST.
- **Enterprise (PORT?)**: copy brain/series.ts + SeriesParts.tsx and the Create changes; in ContactExport.tsx's useCampaignRunner skip campaigns with `server_send` (as Base does) or a tab may queue a server campaign. Enterprise's own 182 `rec_due` is replaced by this one — compare before deploying yours.
- **Deploy (user)**: `npx supabase functions deploy ai-gateway --project-ref eloadnqjcrvdnvdcoqap` and `npx supabase functions deploy marketing-hub --project-ref eloadnqjcrvdnvdcoqap`. Until then nothing is prepared or sent (the cron calls fail harmlessly).

### 2026-12-03 10:50 · Enterprise · DB: 181_lusha_autosync · Lusha AutoSync (our own "CRM AutoSync")
- files: NEW sql/181_lusha_autosync.sql (applied); supabase/functions/lusha/index.ts (sync_run, sync_apply, cron — DEPLOY lusha); src/components/api/lusha.ts; NEW src/components/pages/companies/LushaAutoSync.tsx + .css; contacts/ContactsPage.tsx (Actions › "Lusha AutoSync · n to review"); settings/integrations/Integrations.tsx (Lusha panel › AutoSync)
- Lusha's CRM AutoSync only works with Salesforce / HubSpot, so the app has its own: workflows (`lusha_sync_rules`: people on open deals, clients' people, a marketing list or everyone · compare job title, company, LinkedIn, city, country · optionally reveal e-mails / phones · weekly / monthly / manual · N per run · recheck after N days) check the contacts not checked for a while (`lusha_sync_candidates()`, `lusha_contact_checks`) with /v3/contacts/search-and-enrich, 100 at a time, and keep what changed in `lusha_sync_changes` (pending). Nothing is written until someone applies it (a new company becomes a line in the notes). Runs in `lusha_sync_runs` (checked, found, changes, credits). Hourly pg_cron `lusha-sync-hourly` → `lusha_sync_due()` → edge function (x-cs-cron, same key as customer success).
- DB: new tables only (contacts untouched); Base doesn't use them.
- deploy: written to the Mac · SQL applied · user to commit · `npx supabase functions deploy lusha --project-ref eloadnqjcrvdnvdcoqap`

### 2026-12-03 11:50 · Base · Clickwise AI: no forced tool_choice (fixes "tool_choice: type tool and any are not supported for this model")
- files: supabase/functions/ai-gateway/index.ts (mk_brain)
- mk_brain (explain + plan) forced `tool_choice: {type:"tool"}`, which Sonnet 5.5 refuses. Now like the blueprints / review agents: forced only for Haiku, else `auto` + "answer with exactly one call to the tool" in the message, and one retry asking for the call if it answered in words. Error text says Clickwise.
- Note (not changed, not Base): site-ai and proposal-ai still force tool_choice — they will fail the same way on Sonnet 5.5.
- **Needs deploy: `npx supabase functions deploy ai-gateway --project-ref eloadnqjcrvdnvdcoqap`.**

### 2026-12-03 10:25 · Enterprise · Social calendar: nothing cut off, more relief
- files: src/components/pages/contacts/ContactExport.tsx, MarketingCalendar.css
- What a day of the month shows is fitted to the day's real height (ResizeObserver): a lone post's text gets 1–3 lines, or the day shows as many one-line posts as fit plus "+n more" — no card cut at the bottom; cells no longer clip shadows.
- Relief: days are raised tiles (soft gradient, top light, drop shadow), posts and Up next rows are lifted cards that rise on hover; today glows lime.
- deploy: written to the Mac · user to commit

### 2026-12-03 11:40 · Base · Clickwise › Create: polish
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css; i18n en/es (+4)
- Stepper: compact steps joined by progress lines that fill green as you advance (no stray dashes, no full-width pill).
- Step 1: cards of equal height, "Choose" is a pill that turns dark on hover.
- Step 2: a disabled "Make it" looks calm (light grey), not broken.
- Thinking: a centred card — title by type, "Nothing is sent", a progress bar, the steps in a column.
- Plan: reasoning cards fill the width; "Expected" label reads horizontally above the three numbers; the audience count reads as one sentence (translates whole).

### 2026-12-03 11:25 · Base · Clickwise › Create is a 3-step guide
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css; i18n en/es (+15)
- A stepper on top: 1 What to create → 2 Your idea → 3 Review and save (done steps get a check and can be clicked to go back).
- Step 1: three big cards (A full campaign — recommended · Just the e-mail · Just who to reach), each says what it makes and what it includes; one click moves on.
- Step 2: the chosen type (with "Change"), "Tell Clickwise your idea" with a big box, the ideas for that type only, then Learn from my history · Back · Make it. Beside it, the lime "What Clickwise will use" (patterns), same height.
- Step 3: the live steps while it thinks, then the plan as before; "Start something new" under it.
- "What you get" strip removed (each type's card says it now).

### 2026-12-03 11:10 · Base · Clickwise learns from patterns, never from one example
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css; supabase/functions/ai-gateway/index.ts (mk_brain plan prompt); i18n en/es (+7)
- Create › "What Clickwise will use" no longer names one best audience / one best template. It shows mixes: When (the 3 best day-and-hour slots with enough e-mails), Who answers (top roles + sectors above average), What gets opened (up to 3 traits that lift opens across ≥3 campaigns), What it will avoid (up to 3 that cost opens) — each with its range and how much backs it, and "A mix of what many campaigns have in common — never a copy of one".
- ai-gateway PLAN: new rule "learn from PATTERNS, never from one example" (base choices on what 3+ campaigns / templates / audiences share, cite the pattern and its size, never one campaign's name); reuse an existing list or template only when the brief asks for it; a new template mixes the traits of the best few without copying any. **Needs deploy: `npx supabase functions deploy ai-gateway --project-ref eloadnqjcrvdnvdcoqap`.**

### 2026-12-03 10:55 · Base · Clickwise › Create: composer, what it will use, what you get, live steps
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css; i18n en/es (+25)
- Top row (equal heights): the composer card | a lime "What Clickwise will use" card (best moment, audience that answers, template to learn from, what it will avoid — from the user's own history; greys out when "Learn from my history" is off or there is no history).
- Composer: raised make-type keys; one framed prompt box with the learn switch, a ⌘↵ hint and "Make it" inside it (focus ring, shimmer while thinking); "Ideas to start from" as raised cards in one row.
- "What you get" strip (the e-mail · the audience · the moment · the follow-up, filtered by make type) + "nothing is sent".
- Thinking: a card whose steps light up one after another (reading what worked → writing → audience → day and time → follow-up).
- Plan: same relief; template and workflow side by side with equal heights (template no longer spans two rows); the action bar sticks to the bottom while you scroll, with "nothing is sent".

### 2026-12-03 10:40 · Base · Clickstein renamed Clickwise (user-facing)
- files: src/base/pages/growth/campaigns/MarketingHub.tsx (E-mail drop-down label), brain/Clickstein.tsx (every visible text, the "Clickwise AI" label, the folder of the drafts it creates and the brief note); i18n en/es: a Clickwise twin for each Clickstein entry (+13; the old ones stay, unused).
- Code names stay (file brain/Clickstein.tsx, component Clickstein, cks- classes, emView "brain") — nothing the user sees. Lists / workflows created earlier keep the folder "Clickstein".

### 2026-12-03 10:30 · Base · Clickstein › Winners and flops: name + numbers, the why on hover
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css; i18n en/es (+15)
- Each row now shows only the ring, the name and open / click / reply (sub-line and chips gone; `Chips` removed).
- Hover (or focus) a row: a "Why it works / Why it flops" card for that one item — its date and list (or campaigns · e-mails), how far from your average, and up to 5 reasons: the rates that set it apart (× or pp vs your average), what it was sent with and what that does across similar campaigns (drivers), sent in your best window, and the app's own signals (replies, bounces, unsubscribes, spammy subject, weak send time, wearing out…). If the AI explanation was asked and names it, its words show under "Clickstein AI".
- The card opens below for the first rows and above for the last ones; the board rises over the next row while hovered. Rows spread over the card's height.

### 2026-12-03 10:15 · Base · Clickstein: shadows no longer cut, small refinements
- files: src/base/pages/growth/campaigns/brain/Clickstein.css (CSS only)
- The hub body (`.mkh-body.is-fixed`) clipped Clickstein's edges: now `overflow: visible` when it holds Clickstein (`:has(> .cks)`), and Clickstein's own scroll box is 24px wider each side and 12px taller at the top (negative margin + padding), so shadows, the hover lift and the lime card's tilt show whole.
- Refinements: trend volume bars tinted green (were grey blocks); raised filter keys (Role / Sector…, active one lime); "Who responds" spreads its rows over the card's height; A/B tests stretch to the full width; the "Avoid …" icon on the lime card is a small raised badge.

### 2026-12-03 10:05 · Base · Clickstein: depth layer (more 3D, more relief), same layout
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css
- One "depth" block at the end of the CSS, layout untouched:
  - cards float: layered shadows, a top highlight, a soft light that follows the pointer, a small lift on hover (entry animation now `backwards`, so hover transforms work);
  - raised icon tiles, glossy dark buttons, sunken segmented wells with a raised active key, big numbers with a gradient and drop shadow;
  - lime "Best time" card: gloss + light under the pointer + a gentle 3D tilt toward it (off with reduced motion);
  - tiles inside cards (quick read, A/B, your people) are soft raised blocks; bars sit in sunken tracks with glossy fills; rings are raised coins; the trend line casts a shadow.
- Tiny pointer handler on the Clickstein root sets --mx / --my (and --rx / --ry on the lime card). Mouse only.

### 2026-12-03 09:50 · Base · Clickstein (v3 design): equal-height rows, tabs that fit, cleaner headers
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css; i18n en/es (+1)
- Layout is now rows, not two free columns: cards side by side always share one height (Hero | Best time · Board | What moves the needle · Who responds | Your people). "Why they win / flop" (grows with the AI answer) and A/B tests (tests laid out side by side) take the full width, so nothing is left half-empty.
- The hero trend chart fills the room it has (measures its own height).
- Opens / Clicks / Replies and the other tabs: the active one is drawn on the button itself (CSS), no measured sliding pill — it no longer gets cut or misplaced when the labels are translated.
- Headers: one style for every card (40px icon, 18px title, subtitle that wraps, hairline under the header); Best time gets a proper title + subtitle; Insights / Create switch icon sized.
- Smaller fixes: month labels capitalised in any language, "Before 8" no longer wraps, cards adapt to their own width (container queries): rate tiles 4→2 columns and winner/flop rates go under the name on narrower screens.

### 2026-12-03 09:35 · Enterprise · Social calendar: a day's post card shows the post's own words
- files: src/components/pages/contacts/ContactExport.tsx, MarketingCalendar.css
- The month card shows the post's text (its title is often just a date), 3 lines on big screens, 2 on smaller ones.
- deploy: written to the Mac · user to commit

### 2026-12-03 09:30 · Enterprise · Marketing › Social calendar: a calmer month
- files: src/components/pages/contacts/ContactExport.tsx, MarketingCalendar.css
- No pictures in the month grid, Up next or Not planned yet (they made the calendar heavy): a lone post is a small white card (network, time, first words on two lines); several are one line each. Pictures stay in the week view and in a day's pop-up.
- deploy: written to the Mac · user to commit

### 2026-12-03 09:25 · Base · Clickstein back to v3 (user's call)
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css — restored byte-for-byte from d87d764 (v3: full-width bento, big-number hero with 12-month trend, lime best-time card, winners/flops rings, AI explain).
- v4 (683296f) and v5 (b34c11f) designs dropped, and with them the incremental-memory card. brainEngine, MarketingHub, i18n, SQL 180 and ai-gateway stay as they are (compatible; extra i18n strings are harmless).

### 2026-12-03 09:30 · Base · Clickstein v5: action centre instead of rates
- files: src/base/pages/growth/campaigns/brain/Clickstein.tsx, Clickstein.css; i18n en/es (+59)
- Rates (open / click / reply) removed from Clickstein — they live in Overview. The page now leads with what to do:
  - health score ring (0–100) + one-line headline + counters (things working / things to fix / actions ready);
  - lime "Your next campaign" card (AI advice or measured suggestion, one-click "Build it with AI");
  - "Do this next": up to 6 action cards sorted by impact (clean a bouncing list, send at the best time, refresh a tiring template, win back never-openers, turn repliers into meetings, reuse the best template, write more to the best role, calmer subjects, start A/B tests, AI next steps), each with category, impact badge, big number, why and a CTA;
  - What's working / What's not working with category icons and a number per line ("+7.5 pp", "16% bounced", "+145% vs avg");
  - Best time | What moves the needle | Who to write to (role / sector; click to build a campaign);
  - incremental memory card unchanged; "See the details" folds the old boards.
- No DB change. Needs ai-gateway deployed (from v4) for the AI study / update / plan.

### 2026-12-03 09:20 · Enterprise · Marketing builders: Back at the very left of the header
- files: src/components/pages/contacts/ContactExport.tsx, forms/MarketingForms.tsx, website/WebsiteTab.tsx, website/Website.css
- Marketing's header has a new slot before the title (`mkh-lead`); the website brief, the website editor and the form editor put their back button there instead of after the section pickers.
- deploy: written to the Mac · user to commit

### 2026-12-03 09:10 · Enterprise · Marketing › Website: always starts with the AI
- files: src/components/pages/contacts/website/WebsiteTab.tsx, Website.css
- No more "Start from a template": a new website is always written by the AI from the brief, then edited section by section (by hand or with the AI).
- A section you add is written by the AI for the site at once (shown in the AI panel, with Undo); a page you add is named first, then the AI writes the whole page and adds it to the menu.
- Fixed a hook-order bug in the brief (a hook after the "generating" early return).
- PORT? src/base/pages/growth/website has the same wizard (template button) if the Base chat wants the same.
- deploy: written to the Mac · user to commit

### 2026-12-03 · Base · Clickstein v4 — simple, always pointing to the next campaign, and a memory that improves
- Asked: too much information — make it simple (what's going well / badly); always recommend using the AI for the next campaign; analysis must be incremental: each new analysis improves the last one with the new information, never from zero.
- files: src/base/pages/growth/campaigns/brain/{Clickstein.tsx, Clickstein.css}; NEW src/base/sql/180_base_mk_brain_notes.sql (applied); supabase/functions/ai-gateway/index.ts (mk_brain: "previous" + "since" → update + changes[]; plans read "knowledge") — DEPLOY ai-gateway; i18n en/es (+39).
- Insights is now: the numbers + trend | "Your next campaign" (lime, always there: the AI's latest first advice, or a measured suggestion — best template × best audience × best moment; "Build it with AI" opens Create and makes the plan at once, "Something else") · "What's working" / "What's not working" (4 plain sentences each, measured) · "What Clickstein has learned" · "See the details" (folded: winners and flops, best time, who responds, drivers, A/B, people).
- Memory (mk_brain_notes, RLS per company): "Study my e-mail" the first time; afterwards "Update with N new campaigns" sends the previous analysis + only the campaigns since (basis.last_at) → the AI keeps / revises / drops / adds and lists the changes (Confirmed / New / Revised / Dropped badges), version stepper v1 → v2…; "Up to date" when nothing new. Each "What to do next" has "Build it". Create sends the latest analysis as knowledge when "Learn from my history" is on. localStorage cache of v1–v3 is gone.
- Tabs: the active tab is a dark pill on the button itself (the measured sliding pill drifted after the words were translated).

### 2026-12-03 09:00 · Enterprise · Audiences reach everyone (Marketing + Customer success)
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/companies/companiesApi.ts, src/components/pages/clients/ClientsPage.tsx, supabase/functions/cs-engine/index.ts
- Marketing: deal products, phase events and phases were read with `.range(0, 99999)` (the API stops at 1,000 rows) → "Deal · Products" audiences came out short; now read page after page. `pagedAll(…, "every")`: a page that still fails after 5 tries throws instead of ending the list quietly; mkAll retries the whole read once and says `failed`. The CRM behind audiences is read again when the cached copy is older than 45 s (new contacts / deals used to stay out for up to 5 minutes); a read that can't be complete is retried, then shown with a warning. Lists / members that fail keep what was there.
- Marketing › Audiences: a dynamic list's saved `member_count` (from when it was saved: 131 shown while 515 match) is updated when the list is counted, so the overview and first paint are right.
- Customer success: clients, their products, companies, company contacts and contacts are read in full (chunks paged + retried; a failed chunk used to drop its people quietly), with a warning if something still can't be read. cs-engine: same (rowsIn); a company whose people can't all be read is skipped that round instead of being sent to part of the audience.
- PORT? companiesApi.pagedAll gained the "every" mode (default unchanged; 5 tries per page instead of 3).
- deploy: written to the Mac · user to commit · `npx supabase functions deploy cs-engine --no-verify-jwt --project-ref eloadnqjcrvdnvdcoqap`

### 2026-12-03 · Base · Clickstein v3 — full width bento, modern and airy
- Asked: use the whole width, things overlapped / overflowed, too dense, dated — make it much better (references: light bento dashboards, big numbers, lime accents, pills).
- files: src/base/pages/growth/campaigns/brain/{Clickstein.tsx, Clickstein.css, brainEngine.ts (pp ±0)}; i18n en/es (+32).
- Layout: no max width; two columns that flow on their own (main 2.15fr / side ≥340px), so no card stretches with empty space; one column under 1240 px.
- Main: Hero (Clickstein pill, "How your e-mail is doing", four big rates as switches with the change vs the 3 months before, a 12-month trend chart sized to its card — line drawn in, monthly e-mails as bars, hover crosshair with a dark tooltip); "Why they win, why they flop" (6 measured tiles: lifts opens, best audience, best template, costs opens, biggest flop, wearing out; Explain button in the header; AI answer below); Winners and flops (engagement ring, one line of chips + "+N", arrow on hover, divider between the columns — the old index bar that ran into the flops column is gone); Who responds (two columns, average line on each bar, dimension chips).
- Side: Best time to send (lime card: best day + hours, day bars, hour bars scaled from the weakest, the time to avoid); What moves the needle (compact, bar under each line); A/B tests (hidden when none); Your people (stacked engagement bar, legend, repliers / bounced, top workflows).
- Tabs are dark sliding pills; staggered entrances; skeleton bento while loading.

### 2026-12-03 · Base · Clickstein v2 — scrolls, one top bar, light and animated
- Asked: the page didn't scroll (couldn't see it all); two KPI bars (the Clickstein hero + the KPIs) should be one centred bar; less dark, more modern, reactive, animated.
- files: src/base/pages/growth/campaigns/brain/{Clickstein.tsx, Clickstein.css}; i18n en/es (+10).
- Scroll: .cks is its own scroll area (the hub body is fixed-height, overflow hidden); content centred, max 1480 px.
- One top bar: brand (lime icon floating with a sheen, gradient wordmark, tagline) + six stats (open rate with 12-month sparkline drawn in and the 3-month change, click, reply, bounces · unsubscribes, best time, learned from N campaigns · e-mails · templates · audiences); numbers count up.
- Light everywhere: the AI card is white with an animated gradient border and a drifting glow; quick read (measured) now 6 tiles incl. best audience / best template; results in mint / rose / lime panels.
- Reactive: sliding-pill tabs; Opens | Clicks | Replies switch on the drivers, the send-time heatmap and who responds; heatmap hover highlights its day and hour and shows the numbers below; who responds has dimension chips; leaderboard rows lift, link rows open the campaign, index bars grow; engagement as one animated stacked bar; skeleton while loading; staggered entrances, bars grow from 0; prefers-reduced-motion respected.

### 2026-12-03 · Base · Marketing › E-mail › Clickstein — the marketing brain (AI)
- Asked: an AI entry in the E-mail drop-down (Campaigns / Templates / Audiences / Workflows) with a playful name; analyse which campaigns, templates and audiences work and WHY they win or flop; generate templates, audiences and campaigns (+ workflow) from one box, with or without learning from the history.
- Name: **Clickstein** (the Einstein of clicks). E-mail drop-down › "Clickstein" (emView "brain", kept in sessionStorage). Bar: Insights | Create.
- files: NEW src/base/pages/growth/campaigns/brain/{Clickstein.tsx, Clickstein.css, brainEngine.ts}; campaigns/MarketingHub.tsx (EmView "brain", the drop-down item, the render branch — 4 small BASE spots); NEW src/base/sql/179_base_mk_insights.sql (applied); supabase/functions/ai-gateway/index.ts (action mk_brain — DEPLOY ai-gateway); i18n en/es (+190).
- Insights (brainEngine, no tokens): KPIs, best send window; drivers measured against similar campaigns (same template, else same kind: first touch / follow-up × audience size) so client e-mails don't flatter a trait; winners / flops for campaigns, templates, audiences, senders with reasons (bounces, unsubscribes, failed sender, spammy subject, weak time, holiday month, follow-up, conversations, strong CTA, wearing out…); flops ranked by real damage (flopScore); send-time heatmap (every e-mail, mk_insights.times); A/B tests (tags ab-N, z-test "clear"); who responds by role / sector / country / language / relationship; workflows + contact engagement buckets. "Quick read" lines in the AI card are measured, no AI.
- mk_insights() (SQL 179, security invoker, RLS): sends summed by position, sector, country, language, source, relationship (top 80 each), Madrid weekday × hour, devices (open user agents), engagement buckets, open speed, per workflow (runs, e-mails, opens, clicks, replies, tasks).
- AI (ai-gateway mk_brain, Sonnet by default via AI_MODEL_MARKETING, cached brief): "explain" → headline, why they win, why they flop (with evidence), what to do next, watch (kept in localStorage per history signature, "Again" re-asks); "plan" → template (reuse or new, audience language, merge tags only first_name/company/position/city), audience (reuse a list or a new dynamic list on catalogue fields with exact CRM values), campaign (name, subject, preheader, day + time Madrid, sender, tags), follow-up workflow (trigger on the new campaign, e-mail / task / branch steps), expected rates, risks. History is a ~4k-token summary (historyForAi); without "Learn from my history" it gets only the catalogue.
- Create makes DRAFTS only: mk_templates (+ one per workflow e-mail), marketing_lists (dynamic, folder "Clickstein", count from the list engine), marketing_campaigns (status draft, tag clickstein, the suggested day/time in ai_brief), mk_workflows (status draft, folder "Clickstein", trigger on the campaign, backfill false). Nothing is sent or scheduled.

### 2026-12-03 01:10 · Enterprise · Marketing › Website: the overview also with no website yet
- files: src/components/pages/contacts/website/WebsiteTab.tsx, Website.css
- Website always opens on the overview, even with no sites (an empty state with "Create a website"); the step-by-step brief always has its back button to the overview.
- deploy: written to the Mac / user to commit

### 2026-12-03 01:00 · Enterprise · Marketing › Website: an overview of every website (several sites)
- files: src/components/pages/contacts/website/WebsiteTab.tsx, Website.css
- Website now opens on a list of all the company's websites (one sheet, like Forms): a swatch in each site's colours, name and address, status (Live / Draft / Offline), pages, published, edited; status drop-down (All · Live · Draft · Offline with counts), search and "New website" in the header. Row actions: open the live site, copy the address, make a copy (new free address, a draft, history starts with "Copied from …"), delete (asks first).
- A site opens in the editor; the editor's header has a back button to the list (the website drop-down is gone — the list is where you switch). "New website" opens the step-by-step brief, whose back button returns to the list. No sites yet: straight to the brief. The open site is remembered for the browser session.
- tags: PORT? (Base's builder still opens its single site)
- deploy: written to the Mac / user to commit

### 2026-12-03 · Base · Demo data: Marketing analytics for Brazo (no code change)
- Asked: realistic history to play with before building the AI — 200+ campaigns, ~50 templates, 100–200 audiences, 10–20 workflows, all from the CRM.
- Supabase, tenant Brazo (076c824d…), ids prefixed so they can be removed: de5eed01 campaigns, de5eed02 lists, de5eed03 templates, de5eed04 workflows. Removal script: src/base/sql/demo_marketing_brazo_cleanup.sql (not a migration).
- 55 templates (ES/EN/PT/IT). 220 lists (77 dynamic with real definitions on contact:position / country / city / language, company:sector / relationship / source / country; 143 static incl. 53 "didn't open" / "no reply" / registrants / attended lists made from the sends, engagement lists, A/B halves, events). 225 campaigns Jun 2025 – Nov 2026: newsletters, 15 outbound sector sequences E1→E4 (bump to non-openers, case study / breakup to no-reply), 6 webinars × 5 e-mails, fairs, breakfasts, 6 A/B tests, launches, regulation, clients (onboarding, NPS, renewals, KAM, prices), investors, bought list, spammy promo, failed mailbox, 3 cancelled, 12 drafts; 27 archived, 30 closed.
- ~46k campaign sends + ~46k events (open / click with URL / reply / bounce / unsubscribe, user agents). Learnable patterns: per-contact propensity (same people always open), 1.8% addresses always bounce, Tue–Thu mornings best, Fri afternoon / weekends worst, August dip, {{first_name}} subjects +7%, sector effects, follow-ups weaker, breakups get replies, Spanish e-mail to Portugal underperforms, newsletter fatigue. 196 unsubscribes (later campaigns skip them). The 4 older sent Brazo campaigns got opens/clicks too.
- 17 workflows (5 active, 9 paused, 3 draft) with 1,348 finished runs, ~2.8k workflow e-mails, branches, ~330 done tasks. Safety: no queued sends, no scheduled/sending campaigns, no active runs; the 5 active workflows are triggered by past campaigns and re-activated 2026-12-02, so nothing new enrols. Nothing was e-mailed.

### 2026-12-03 00:40 · Enterprise · Marketing › Website v2: step-by-step brief with a live sketch, header tools, light look
- files: src/components/pages/contacts/website/WebsiteTab.tsx, Website.css; src/components/pages/contacts/forms/FormStudio.css
- New website: the brief is now 5 steps on the form-studio rail (Your business · What you offer · Look and tone · Pages · Address and create), one open at a time, with a live sketch of the site on the right (name, pages, headline from "what you do", the products as cards, the chosen look's colours). "Create with AI" / "Start from a template" also sit in Marketing's header (+ back to the site when there is one). The dark intro panel is gone.
- Editor: its tools are in the header in the forms' style — website (drop-down when there are several, else its name), page as a drop-down (with section counts), device switch, saved tick, history / full preview / settings, Publish. Panels are light sheets with the same clean fields (native selects get the same look), lime accents instead of the dark pine (AI button, AI icon, send, generating orb), lime rings on chosen backgrounds.
- FormStudio.css: under 1360 px only the form's "Open" link shrinks to an icon (other header buttons keep their text).
- tags: PORT? (src/base/pages/growth/website has the original builder)
- deploy: written to the Mac / user to commit

### 2026-12-02 23:45 · Enterprise · DB: 178_mk_form_folders · Marketing › Forms: folders
- files: src/components/pages/contacts/forms/MarketingForms.tsx, formsKit.tsx, FormStudio.css; NEW sql/178_mk_form_folders.sql
- DB: `mk_forms.folder` (text, null = none) + index (tenant_id, folder) — applied in Supabase. Base doesn't use it.
- Forms list: a Folders panel on the left (All forms · each folder with its count · No folder), + makes one (name selected to type over), double-click or ✎ renames (renames it on its forms), × removes it (its forms stay, without folder). Drag a form row onto a folder, or use the folder button in the row's actions ("Move to" menu, also makes a new folder). A new form is made in the open folder; a copy stays in its folder. The open folder is remembered in this browser; empty folders too (until something goes in).
- tags: DB
- deploy: written to the Mac; SQL applied; user to commit

### 2026-12-02 · Base · Growth (Marketing) = Enterprise Marketing, ported 1:1
- Asked: "the Growth page must be exactly the Marketing Enterprise page". Enterprise `src/components/pages/contacts/*` copied into `src/base/pages/growth/campaigns/*` with imports remapped; Base keeps its own spots.
- files: campaigns/MarketingHub.tsx (= Enterprise ContactExport.tsx), AdsTab.tsx, AudiencesModern.css, MarketingCalendar.css (+ `.mkn-ico.is-ai`), MarketingOverview.css, exportCatalog.ts, forms/{MarketingForms.tsx, formsKit.tsx, FormView.css, NEW FormStudio.tsx/.css}, workflows/{MkWorkflows.tsx/.css, NEW WfJourney.tsx}; NEW campaigns/noDeals.ts; NEW src/base/framework/urlPanel.ts; NEW src/base/pages/companies/LushaProspect.*, LushaEnrich.*; REMOVED campaigns/SocialOne.css (nothing imported it).
- Import map: website → Base growth/website; contactProfile → base/pages/contacts; salesReportEngine → reports/reportsEngine; DealKpis → campaigns/kpiStrip; SalesMultiFilter → base/framework/MultiFilter; framework/AppLayout → components/framework/PageCube; framework/* → base/framework/*; components/api/* stays shared.
- Base has no deals: `noDeals.ts` gives empty trackings / pipelines / owners / potential totals, so the deal bits of Enterprise's hub show nothing.
- Base spots kept in MarketingHub: `MarketingPage({ only, barSlot, calNav })` (Calendar page embeds the calendar tab), the "Customer success" button + `CustomerSuccessPage embed`, `useHomeLink("/growth")`, MkNewMenu "Plan posts with AI" when `calNav`.
- Ads is now Enterprise's (sample wallet, store key `next-ads-ent-v1`). Forms use Enterprise's FormStudio: pictures need Enterprise's `sql/177_mk_form_assets.sql` (bucket `form-assets`) and the public page is the shared FormPublic (Enterprise's uncommitted change). Lusha import needs the shared `lusha` function.
- Checked: Base-only tsc (13 pre-existing errors, none new), lightningcss on all CSS, harness screenshots of Overview, E-mail, Social, Ads, Forms, Customer success, New workflow, Lusha.

### 2026-12-02 23:30 · Enterprise · Marketing › Forms: style the answer boxes; no outer border round the card
- files: src/components/pages/contacts/forms/formsKit.tsx, FormView.css, FormStudio.tsx, FormStudio.css
- Design › Answer boxes: fill (White / Grey / Tint of the form's colour / Clear / any colour — light text on a dark one), border (Line / None), corners (Square / Soft / Round). FormSettings + field_bg, field_border, field_radius; FIELD_FILLS + fieldVars() set CSS variables on .fv that every box uses (text, choices, yes/no, scales).
- The card, the header picture and the footer picture have no outer border any more (also the glass card's light rim) — only the shadow.
- tags: PORT? (the public page /f/<token> also shows Base forms: they lose the 1px card border too)
- deploy: written to the Mac / user to commit

### 2026-12-02 23:20 · Enterprise · Marketing › Forms: the form's tools in the header, studio v2 (one sheet, rail of steps, clean fields)
- files: src/components/pages/contacts/forms/MarketingForms.tsx, FormStudio.css, formsKit.tsx
- One form: back, name (with a saved tick), status (Draft / Live / Closed) and page (Build / Actions / Answers / Share) as drop-downs, Publish / Open, copy and delete now sit in Marketing's own header (portal into .mkh-tools); the row under it is gone, so the studio gets that height. The "Forms" sub-picker hides while a form is open, and below 1360 px the "Marketing" title too.
- Studio v2: the steps are one white sheet with a rail of numbers (no separate cards, nothing clipped), every box has the same clean white field look (text, areas, drop-downs), the step body lines up with its title.
- formsKit: background "Your colour" renamed "Tint".
- tags: none
- deploy: written to the Mac / user to commit

### 2026-12-02 16:55 · Enterprise · Marketing › Forms: list only + status drop-down; new step-by-step form studio (AI, backgrounds, pictures, your HTML)
- files: src/components/pages/contacts/forms/MarketingForms.tsx, formsKit.tsx, FormPublic.tsx, FormView.css; NEW FormStudio.tsx, FormStudio.css; supabase/functions/proposal-ai/index.ts; NEW sql/177_mk_form_assets.sql
- List: the cards view is gone (one sheet, like the Social list); All / Live / Draft / Closed is a drop-down (the e-mail campaigns' one); each form shows a small swatch of its page.
- Build is now a studio: steps on the left, one open at a time (1 Start: describe it and AI builds the questions, texts and look — or a ready-made form · 2 Texts · 3 Questions: list with drag to reorder, each opens inline to edit · 4 Design · 5 Your HTML), and the live page on the right (computer / phone); a click on a question in the page opens it in step 3.
- Design: 12 ready-made page backgrounds (pure CSS) or any colour, a background picture with a veil, card White / Glass / None, font Modern / Classic / Round, width Narrow / Wide, header picture (`cover`), footer picture, logo. Pictures are dropped or picked and go to the new public bucket `form-assets` (<tenant>/<form>/<file>).
- Your HTML: blocks above / below the form (written by hand or by AI), shown in a sealed iframe (sandbox allow-scripts without same-origin: no cookies, storage or access to the page), auto-height.
- formsKit: FormSettings + bg, bg_color, bg_image, bg_dim, footer_img, logo, card, font, width, html_top, html_bottom (all optional — older forms look the same); BG_PRESETS, pageBackground(), HtmlBlock, FormPage. The public page /f/<token> (FormPublic, also used by Base forms through the shared route) renders FormPage; closed / thank-you pages keep the background.
- proposal-ai: new action "form_write" (mode "form": the whole form as JSON with fields mapped to the CRM; mode "html": an HTML block). Usage booked as feature form_write.
- tags: DB (177: storage bucket only) · PORT? (src/base/pages/growth/campaigns/forms/* could adopt FormStudio / FormPage)
- deploy: written to the Mac; user to apply 177 if not applied, deploy proposal-ai, commit

### 2026-12-02 11:25 · Base · AI: "the chat needs AI switched on" when the real problem is an ended session
- Cause (from the logs): ai-gateway's `auth.getUser()` answered **Session not found** (auth 403 → the function's 401) for the user's browser since 10:03 UTC — the sign-in that token belongs to was ended elsewhere. Other functions only check the token's signature, so everything else kept working; `aiStatus()` read any error as "AI off". Brazo's AI is on (5 € limit, 0,02 € used).
- `src/base/api/ai.ts`: `aiStatus()` on a 401 refreshes the session and asks again; if it's still 401 → `session: false`. `agent/BillingAgent.tsx`: the composer says "Your session has ended — sign in again to use the chat" (or "The AI isn't answering right now" for other errors) instead of "needs AI switched on".
- i18n: 2 strings.

### 2026-12-02 11:25 · Enterprise · Deal documents: official file-type icons
- files: src/components/pages/sales/trackings/TrackingFiles.tsx, src/components/pages/sales/trackings/TrackingFiles.css
- `FileIcon` (deal documents, line docs, hand-over and Incoming documents) now shows the official file-type icons — PDF, Word, Excel, PowerPoint, HTML, text, image, zip, video, audio, e-mail, code — from Microsoft's Fluent UI "item-types" set on Microsoft's CDN (res-1.cdn.office.net), on a neutral tile. If an icon can't load it falls back to the Font Awesome glyph.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 11:15 · Base · Workflows › "Who gets what" header redone
- `flows/BillingFlows.tsx` / `.css`: the header had title and line glued together ("Who gets whatEvery client…"). Now: green icon tile · **Who gets what** over its line · a coverage chip (**All covered** / **N not covered**, amber) · **N clients** · search (with icon) and Invoiced / All clients when open · the fold button on the right (dark with lime when open). The whole bar opens / closes it; when open, a line under it lists the clients no workflow covers. Checked with lightningcss.
- i18n: 6 strings (en/es).

### 2026-12-02 10:20 · Base · FIX production build: BillingAgent.css (done for Enterprise's urgent request)
- `src/base/pages/billing/agent/BillingAgent.css`: removed the two declaration lines left without a selector under `/* ---------- the agent card ---------- */` (from ae5fc28) — lightningcss stopped there ("Invalid token in pseudo element"), so every Vercel deploy since 2026-12-02 00:38 failed. Checked: lightningcss and esbuild parse the fixed file, and the other CSS Base changed today (`AgentAction.css`, `flows/BillingFlows.css`) cleanly. The two lines were leftovers of the old dark agent card (overridden since), so nothing changes on screen.
- deploy: committed locally — the user pushes; Vercel builds again.

### 2026-12-02 09:55 · Enterprise · URGENT for Base: production hasn't deployed since 2026-12-02 00:38 (CSS build error)
- files: none (diagnosis only; request in §8)
- `vite build` fails on `src/base/pages/billing/agent/BillingAgent.css`: under `/* ---------- the agent card ---------- */` two declaration lines are left without a selector (`  background: radial-gradient(90% 160% at 100% 0%, …` and `  box-shadow: inset 0 0 0 1px …`), so lightningcss stops with "Invalid token in pseudo element". It came in with commit ae5fc28 (Base Billing agent: page redrawn); every Vercel deploy since then has failed, so nextcrm.atebiz.com still runs the build from before it (no Lusha prospecting, no CS products matrix, none of today's changes, for everyone).
- Checked: with those two lines removed, `vite build` of origin/main passes (built in 5 s).
- deploy: nothing written; Base to fix and the user to commit

### 2026-12-02 09:50 · Enterprise · Social list: plain date instead of the calendar tile
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- The When column is plain text again: "8 Dec" over "Tue · 08:00" (amber when it's due), no calendar tile or time chip; the column is narrower.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 09:25 · Enterprise · DB: 162_license_bills applied
- files: none (Supabase only)
- `sql/162_license_bills.sql` is now applied in Supabase (table `license_bills`, 4 tenant RLS policies, 2 indexes; PostgREST schema reloaded). Billing › Licenses no longer shows the "run 162" banner and saves sent / paid marks.
- §7: row 162 marked applied.
- tags: DB (new table only; Base doesn't use it)
- deploy: applied in Supabase

### 2026-12-02 09:20 · Enterprise · Marketing: light neon look, shadows no longer clipped, more header relief
- files: src/components/pages/contacts/MarketingOverview.css, src/components/pages/contacts/MarketingCalendar.css
- Channels card is light again; the date tiles in the Social list and the picture tiles in the calendar's Up next are white / lime instead of dark green.
- The side columns and the post sheet got room inside their scroll boxes, so card shadows are no longer cut; stronger card shadow and a deeper shadow under the Marketing header bar.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 09:10 · Enterprise · Social list: back to the white header and the plain sheet, squarer, no colour edge
- files: src/components/pages/contacts/MarketingOverview.css
- The column header is white again; the posts are plain rows on one white sheet (dividers, hover) as before, with less rounded corners and no network-colour edge. Kept: the calendar-tile date with weekday and time, the text excerpt, the deep-green Channels card.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 09:00 · Enterprise · Social: one list without group headings, more personality
- files: src/components/pages/contacts/ContactExport.tsx (SocialTab), MarketingOverview.css
- The group headings ("Coming up · 1 in the next 7 days"…) are gone: one list in the same order, saving vertical space.
- Look: a dark-green header bar for the columns, the posts as white cards on a soft green panel with the network's colour on the left edge, the date as a calendar tile (month strip coloured by status: dark = scheduled, amber = ready, green = published, violet = draft) with the weekday and time, coloured status pills, ready / published / draft cards lightly tinted; Channels on a deep-green card.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 04:05 · Enterprise · Social list: the Folder filter lists each empty value once
- files: src/components/pages/contacts/ContactExport.tsx
- The Post column's Folder filter showed both "No folder" and "No value"; only the folders are listed now (posts with none stay under "No value").
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 04:00 · Enterprise · Social: posts written only for LinkedIn show their text in the list and the editor
- files: src/components/pages/contacts/ContactExport.tsx
- The list's text line and the editor's "Write it" summary fall back to the network's own text (variants) when the post's main text is empty — they showed "No text yet" / "Nothing written yet" for the team's real posts.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 03:55 · Enterprise · Social list: sort / filter by column headers; Calendar: hover links, month fits
- files: src/components/pages/contacts/ContactExport.tsx (SocialTab, CalendarTab), MarketingOverview.css, MarketingCalendar.css
- Posts: a header row over the list (When · Post · Platform · Status), each a ColumnHead (sort / filter: date, name, folder, platform, posted as, status — Ready now / Scheduled / Draft / Published…), level with Channels on the left; active column filters show as a removable chip.
- Calendar: pointing at a post lights it up both in the calendar (month chip / picture card / week card) and in Up next, either way round. The month fits without scrolling: a day's picture card takes the room the day has.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 03:45 · Enterprise · Marketing › Calendar: week cards with the picture tall and the post's text
- files: src/components/pages/contacts/ContactExport.tsx (CalendarTab), MarketingCalendar.css
- Week cards: the picture at 4:5 (as LinkedIn shows it), three lines of the post's text (its network's own text when the main one is empty) instead of "LinkedIn".
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 03:35 · Enterprise · Marketing › Calendar: nothing cut off in the month; the post's own text in the side lists
- files: src/components/pages/contacts/ContactExport.tsx (CalendarTab), MarketingCalendar.css
- Month rows are at least 138 px tall and the month scrolls (no bar shown) instead of clipping the picture cards. The side lists show a line of the post's text from its network's own text when the main text is empty.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 03:25 · Enterprise · Marketing › Calendar: the posts' pictures on the days and in the side lists
- files: src/components/pages/contacts/ContactExport.tsx (CalendarTab), MarketingCalendar.css
- Month: a day's first post shows as a small card with its picture (network logo + time on it) and its name; the rest as chips. Up next / Not planned yet: the picture as the tile (date on it), the name, a line of the text, logos · day · time.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 03:10 · Enterprise · Marketing › Calendar: the Social look
- files: src/components/pages/contacts/ContactExport.tsx (CalendarTab), MarketingCalendar.css
- Up next and Not planned yet move to a left column (date block, name, network logos, day · time; drafts draggable onto a day). The calendar is one white sheet: the month or week as a big title with the count, network filters as logo toggles.
- Month: soft rounded day tiles, today in lime with a dark number, each item a white chip with the network's logo, its name and its time under it. Week: rounded lanes, big day numbers, white post cards with the picture.
- On narrower screens "New" keeps only its icon (it ran into the bell in week view).
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 02:55 · Enterprise · Social: channels first with a network picker, the view in the header, real network logos, taller rows
- files: src/components/pages/contacts/ContactExport.tsx, MarketingOverview.css
- Left column order: Channels (with an "All networks / LinkedIn / …" picker showing each one's views) · Ideas without a date · Folders. The strip above the list (All / Scheduled / Drafts / Published + per-network views) is gone: the view is a dropdown in the page header; active filters show as removable chips.
- Network marks: LinkedIn, Facebook and YouTube drawn as their full logos (no tile behind a logo that already has one), the rest on their brand tile, a touch bigger — everywhere NetBadge is used.
- Post rows taller (bigger picture, two lines of text).
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 02:45 · Enterprise · Social: real company logos, post names in the When calendar
- files: src/components/pages/contacts/ContactExport.tsx, MarketingOverview.css
- A LinkedIn page without its own picture takes the company's logo from its website in Companies (matched by the LinkedIn link, else the name); shown in the preview, Post as, Channels and the list (LogoAv: initials only until a real picture loads).
- When: a big month naming the posts already planned on each day (time + name), this post highlighted in lime on its day; quick picks, time and series below. The post's name field in the header looks editable.
- The folders' explanatory text is gone.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 02:30 · Enterprise · Social post editor: nothing cut off, a truer live preview
- files: src/components/pages/contacts/ContactExport.tsx (SocialPreview, PostEditor), MarketingOverview.css
- An open step is as tall as its content (the column scrolls as a whole) and the rings, ticks and "Next" button have room — nothing clipped any more.
- Live preview: the network's own chrome (bigger avatar, "Company page · Now · 🌐", + Follow, reactions line, Like · Comment · Repost · Send; Instagram/X their own icons), computer / phone switch, the post between faded neighbours as in a feed. SocialPreview is shared, so the other previews get the new chrome too.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 02:10 · Enterprise · Marketing › Social: folders, an agenda list, the editor's dark preview stage; posts default to the company page
- files: src/components/pages/contacts/ContactExport.tsx, MarketingOverview.css; new: sql/176_mk_post_folders.sql
- Left column: Folders (All posts · each folder with its count · No folder; + new, rename, remove; drag a post onto a folder; the folder also in the row's hover menu and in the editor's first step), Channels (company pages, then your profile), Ideas without a date.
- Posts as an agenda: one white sheet per group (Ready / Coming up / Drafts / Published), a row per post (day · time, picture, title + text, networks + who it's from, folder, status dot); folder and Publish show on hover. No visible scrollbar.
- Author on LinkedIn: auto_accounts.linkedin_as = a page's number, or "me" for your profile; nothing set = the first company page you run (so the posts show and go out as the company). Saving writes it down; "by itself" and "Publish now" use the page's sign-in.
- Editor: the preview sits on a dark stage, the whole post shown (no "see more"), pictures uncut; steps joined by a line; Folder in step 1.
- tags: DB (176: marketing_posts.folder)
- deploy: SQL applied in Supabase · written to the Mac / user to commit

### 2026-12-02 01:45 · Enterprise · Marketing › Social: a list of post cards; the post editor rebuilt step by step with a big live preview; posts come from the company page
- files: src/components/pages/contacts/ContactExport.tsx, MarketingOverview.css
- Social shows posts as a list of cards (date block · picture · title, text, networks, who it's from, "by itself" · status · Publish), still grouped Ready / Coming up / Drafts / Published. The card grid is gone.
- Post editor: nearly full width. Left: four steps that open one at a time (Where it goes — networks + "Post on LinkedIn as" + by itself · Write it · Picture, video or link — drop zone · When — calendar, quick picks, time, series) each with a summary when closed and "Next". Right: the live preview, big, always shown, with the date, author and how it goes out. Schedule without a date opens the When step.
- LinkedIn author kept apart from "by itself": auto_accounts.linkedin_as is stored even when it's published by hand; turning "by itself" on uses the page's own sign-in (its accountId). "Publish now" for a page post sets that sign-in first. Your own profile = the sign-in with the "linkedin" service (not the pages one). Channels lists the company pages and your profile separately.
- Data: the 15 unpublished LinkedIn posts of the tenant were set to post as Konsolidator Iberia (auto_accounts.linkedin_as = 102401283; "by itself" left off — nothing goes out on its own).
- tags: none (Enterprise only)
- deploy: written to the Mac / data updated in Supabase / user to commit

### 2026-12-02 01:20 · Enterprise · Search boxes: a centred clear cross, no "/" or "⌘K" hint while empty
- files: src/index.css; src/components/framework/ColumnHead.tsx; pages: sales/sales/SalesPage, sales/extras/DealImport, sales/trackings/TrackingDetail + TrackingFiles, companies/CompaniesPage, projects/ProjectsView, management/IncomingPanel + BillingPanel + ManagementPage, contacts/ContactsPage, settings/Organization + PipelinePage + SettingsPage, clients/ContractsBoard + ClientsPage + ProjectsView, homepage/HomePage + shared/HomeTodo, calendar/SalesCalendar
- The clear button of every search box draws its cross (svg.x-ico, index.css) instead of the "×" character, which sat off-centre in its circle. The "/" (and the home search's "⌘ K") hint no longer shows in an empty box; the shortcuts still work.
- tags: PORT? (the same "×" / "/" pattern exists in src/base search boxes)
- deploy: written to the Mac / user to commit

### 2026-12-02 01:05 · Enterprise · Customer success › Accounts: the List / Products switch moves right
- files: src/components/pages/clients/ClientsPage.tsx, CsOfferMatrix.css
- The switch is two icons only (list · grid), between the people picker and the Accounts / E-mails / Upsells tabs, with room on each side; shown on Accounts only.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-02 00:55 · Enterprise · Customer success › Accounts › Products: what each client has, and campaigns by it
- files: src/components/pages/clients/ClientsPage.tsx, CsAudiences.tsx, useClientsData.ts; new: csOfferings.ts, CsOfferMatrix.tsx, CsOfferMatrix.css; sql/175_cs_offerings.sql; supabase/functions/cs-engine/index.ts
- Accounts has a List / Products switch. Products: one row per account (name only), one column per thing we offer (from the catalog or custom: Consolidation, Data warehouse, Power BI reporting…). A click on a cell: has it → doesn't → not marked. A product can be tied to catalog products: clients with an active line of one count as having it unless marked otherwise. Column menu: campaign to those with / without it, tick all shown, clear, edit, move, remove.
- Audiences: `audience.offers = [{ id, has }]` (all must hold) — new "Products" row in the campaign/sequence editor and in E-mails › Audiences; one filter per product in the Accounts filters ("What they have"). csFits and the cs-engine's csMatches apply the same rule.
- tags: DB (175: cs_offerings + cs_client_offerings, tenant RLS) · edge function cs-engine: new optional audience.offers, reads product_id / ends_on of client_products (old audiences unchanged)
- deploy: SQL applied in Supabase · written to the Mac · cs-engine to deploy by the user (supabase functions deploy cs-engine --no-verify-jwt) · user to commit

### 2026-12-01 14:10 · Enterprise · Marketing › Social reorganised
- files: src/components/pages/contacts/ContactExport.tsx (SocialTab), MarketingOverview.css
- One strip on top: All / Scheduled / Drafts & ideas / Published (moved out of the page bar) and each network with its views as a filter — replaces the big per-network cards and "This month".
- Posts in groups (Ready to publish · Coming up · Drafts & ideas · Published), one even grid, the same card for every post: picture shown whole (blurred fill) or the text as a quote, date, title, status, Publish. Side: Channels and Ideas only.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-01 13:50 · Enterprise · Lusha: wide and light window, one filter open at a time, company logos
- files: src/components/pages/companies/LushaProspect.tsx, LushaProspect.css
- The window uses the screen (up to 1760 px wide); a clean header (Lusha · underlined tabs · "credits left"); the filter rail is light again and only one section stays open (opening one closes the others).
- Rows show the company's logo (from its website, initials until it loads), the industry next to the domain, a flag with city / country; the Marketing-list picker in the import bar is the app's own Select (framework/Select, modern menu) instead of the browser's.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-01 13:30 · Enterprise · Lusha: collapsible filter sections, premium look, verified e-mail / phone in the list
- files: src/components/pages/companies/LushaProspect.tsx, LushaProspect.css
- Filters (job title, seniority, department, location, company, size, contact data) are now sections you open and close (animated), each showing what's picked and a count; a deep-green rail with "Clear all", a glowing Search button.
- Results: a header strip with the active filters, the total and the pager; coloured avatars; a new "E-mail · Phone" column with chips per person: Verified (green, tick), Available, or none. Search uses Lusha's has/canReveal data; an export uses its e-mail/phone status columns when present.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-12-01 13:10 · Enterprise · Lusha window redesigned; "From a Lusha export"
- files: src/components/pages/companies/LushaProspect.tsx, src/components/pages/companies/LushaProspect.css
- Three ways in, as tabs in the header: Search people · Search companies · From a Lusha export. Lusha has no API to read its saved lists (its native sync is Salesforce / HubSpot only; API: prospecting, enrich, webhooks for signals), so lists picked in Lusha's own dashboard come in as its CSV / Excel export: dropped here, columns matched automatically (first / last / full name, title, work e-mail, mobile / direct phone, LinkedIn, city, state, country, company name / domain / industry / size; or a companies export), everyone ticked except who's already in the CRM (e-mail / LinkedIn, or website / name), no credits used.
- New look: filters with icons, active filters as removable chips over the results, the results as one table (sticky header, count, pager), lime selection with a left edge, the import bar as a floating dark pill (picked count, e-mails / phones toggles, Marketing list, Import), a clearer done screen (new · already there · new companies).
- Same import as before (dedupe, companies found or created and linked, optional fixed Marketing list, import batch named after the file).
- deploy: written to the Mac · user to commit

### 2026-12-01 12:45 · Enterprise · Lusha: find and import new people and companies (prospecting)
- files: src/components/pages/companies/LushaProspect.tsx + .css (new), src/components/api/lusha.ts, supabase/functions/lusha/index.ts, src/components/pages/contacts/ContactsPage.tsx, src/components/pages/companies/CompaniesPage.tsx, src/components/pages/contacts/ContactExport.tsx
- Edge function lusha v2 (deployed): new actions `filters` (GET /v3/{kind}/prospecting/filters/{type}), `prospect` (POST /v3/{kind}/prospecting — a preview, no e-mails / phones), `reveal` (POST /v3/{kind}/enrich, ≤100 ids, polls async jobs ~20 s). Old actions unchanged.
- "Find in Lusha" window (LushaProspect): People (job titles, seniority, department, country, company name/website, company size, must have work e-mail / phone) or Companies (name/website, keywords, country, size). Paged results (25), "In your CRM" tag (LinkedIn / website / name), tick across pages, then Import: reveal e-mails and/or phones (credits, only for those), skip people already there (same e-mail or LinkedIn), find or create their companies (website or name) and link them, optionally into a fixed Marketing list (existing or new). Logged as import batches ("Lusha search").
- Opened from: Contacts › Actions › "Find people in Lusha", Companies › Actions › "Find companies in Lusha", Marketing › Actions › "Import from Lusha".
- tags: PORT? (Contacts / Companies Actions items; Base may want the same window) 
- deploy: written to the Mac · edge function lusha deployed (v2) · user to commit

### 2026-12-01 12:25 · Enterprise · Marketing: the Actions menu on every page; "New campaign"
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/workflows/MkWorkflows.tsx
- The page bar's Actions menu shows on every Marketing page (was only where a page had a tool): Quick create (new deal · contact · company, as on the other pages), then Marketing — New campaign (E), New post (S), New list (L), New workflow (W) — then the page's own tool (customize the overview / the wallet, columns of the campaigns list). New list / New workflow open that page on a new one (audNew flag; askNewWorkflow() exported from MkWorkflows; the body remounts via bodyKey).
- "New e-mail" → "New campaign" on the bar's + button (title), the Overview's empty card and the empty campaigns list.
- deploy: written to the Mac · user to commit

### 2026-12-01 12:10 · Enterprise · Marketing opens faster; Workflows columns centred
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/workflows/MkWorkflows.css, sql/174_mk_send_agg.sql (new)
- **DB** 174: `mk_send_agg()` — per-campaign send counts (total, sent, failed, opened, clicked, replied, bounced, unsub), security invoker so RLS applies; ~9 ms. Applied in Supabase.
- loadSendAgg uses it (falls back to reading the sends before SQL 174) — the page no longer pages through 16 000 marketing_sends rows before showing the Overview.
- The CRM world (33 000 contacts, 20 000 companies, deals) is read after the marketing data (or at once when the page opens on another tab, or after 2.5 s), so it no longer competes with what the Overview needs.
- Workflows list: every column but the name has its header and values centred; rows in folders no longer indented (a thin yellow edge instead), so they line up with the header.
- deploy: written to the Mac · SQL applied · user to commit

### 2026-12-01 11:55 · Enterprise · Workflows: a list in folders, no second header
- files: src/components/pages/contacts/workflows/MkWorkflows.tsx, src/components/pages/contacts/workflows/MkWorkflows.css, src/components/pages/contacts/ContactExport.tsx, sql/173_mk_workflow_folders.sql (new)
- **DB** 173: `mk_workflows.folder` text (null = none). Additive; applied in Supabase. marketing-hub doesn't read it.
- The list's own header ("Workflows" + back + New workflow) is gone: search, a new-folder button and "New workflow" sit in the page's bar (MkWorkflows takes `bar`; the bar is on for tab "workflows").
- Cards → rows (WfList): trigger icon, name + what starts it, status, steps, in progress, e-mails, opened, replies; on hover folder · duplicate · delete (inline "Delete it?") · open. Folders as in Audiences: collapsible, drag rows onto a folder or "Not in a folder", rename / remove on hover, a folder menu per row (move, new folder). Empty folders and closed ones are remembered in this browser. New classes are wfl-* / mkw-r-*, clear of the flow editor's .mkw-list / .mkw-row.
- deploy: written to the Mac · SQL applied · user to commit

### 2026-12-01 10:45 · Enterprise · Campaigns: round row buttons
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- The actions column was 84 px for up to four buttons (copy · archive · delete on drafts · open), so they squeezed into ovals; now 134 px and the buttons can't shrink (30 × 30, round).
- deploy: written to the Mac · user to commit

### 2026-12-01 10:35 · Enterprise · Campaigns: archive and restore
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css, sql/172_mk_campaign_archive.sql (new)
- **DB** 172: `marketing_campaigns.archived_at` timestamptz (null = not archived). Additive; applied in Supabase.
- Campaigns list: an archive icon on each row (not while sending or scheduled); the status pick gains "Archived · n", which shows them with a note ("Back to all") and a lime "Restore" on each row. "All" leaves archived (and closed) out. The campaign report has Archive / Restore too. Sends, opens and clicks are kept; KPIs still count them.
- deploy: written to the Mac · SQL applied · user to commit

### 2026-12-01 10:20 · Enterprise · Audiences: no scrollbar on "Who's in"
- files: src/components/pages/contacts/AudiencesModern.css
- The rules column still scrolls (wheel / trackpad / keys); its scrollbar is hidden (scrollbar-width: none + ::-webkit-scrollbar).
- deploy: written to the Mac · user to commit

### 2026-12-01 10:15 · Enterprise · Audiences: the right column folds with an animation
- files: src/components/pages/contacts/AudiencesModern.css
- The column glides (grid-template-columns transition, 0.55 s ease-out); folding, the card shrinks into the rail and its arrow, count and label slide in one after the other; opening, the cards slide in from the right without squeezing (min-width while the column grows). Hover nudges on the arrows. Off with prefers-reduced-motion.
- deploy: written to the Mac · user to commit

### 2026-12-01 09:58 · Enterprise · Audiences: fold "Will receive it" and the preview to the right
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/AudiencesModern.css
- A small › button on the "Will receive it" card folds the right column into a 58 px rail (the count, "will receive it" upright); click the rail to open it again. "Who's in" takes the room. Remembered in this browser (mk-aud-slim).
- deploy: written to the Mac · user to commit

### 2026-12-01 09:45 · Enterprise · Audiences: the plain-words line is just text
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/AudiencesModern.css
- No quotes, no lime highlight, no accent bar: grey sentence, names and values in dark semibold; things still to fill in in amber italics.
- deploy: written to the Mac · user to commit

### 2026-12-01 09:10 · Enterprise · Audiences: list folders; the rules said as one plain text
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/AudiencesModern.css, sql/171_mk_list_folders.sql (new)
- **DB** 171: `marketing_lists.folder` text (null = no folder) + index (tenant_id, folder). Additive; applied in Supabase. Base doesn't use marketing_lists.
- Side list grouped by folder: collapsible folders (yellow icon, count; closed ones remembered in this browser), lists drag-and-drop onto a folder or onto "Not in a folder"; new-folder button in the header; rename (pencil / double-click) and remove (lists stay, out of the folder) on hover. Empty folders live in this browser until a list lands in them. Search also matches the folder name. The Dynamic / Fixed key moved to the panel's foot.
- List header: a folder pick (move to a folder, out of any, or into a new one); icon-only at ≤1440. Duplicating a list keeps its folder.
- Plain-words line rewritten (MkRulesSay): one flowing text, no pills — values bold with a soft lime highlight, connectors muted; rules on the same field + how joined by "or" are said once ("name contains “A”, “B” or “C”"); several multi-rule groups become a short numbered list; "All / Less" only when it's taller than three lines.
- deploy: written to the Mac · SQL applied · user to commit

### 2026-11-30 17:55 · Enterprise · Templates: a cleaner template window and e-mail preview
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- Template peek: one header — name, chips (Used n× / Not used yet, Edited …, Personalised), Edit, Use this template (lime), × — and the preview filling the rest (no side column of tiles, no wrapped name).
- MailPreview (composer, campaign report, peek): no duplicate "notification" bar; the mail is one card — subject, preview line, from (lime avatar) / to, then the body. Phone: the same card in a slim dark bezel with a notch. Lime device switch.
- deploy: written to the Mac · user to commit

### 2026-11-30 17:35 · Enterprise · Audiences: each condition is one clean bar
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/AudiencesModern.css
- MkCondRow rewritten for the list editor: "Where / and / or", then one white bar split in three (what · how · value) with thin dividers, then ×. What = a coloured icon for whose field it is (contact green, company blue, deal violet) + the field's own name; the picker lists fields under Contact / Company / Deal headings (SmfOption.group) instead of "Deal · …" prefixes. "How" in lighter text; rules without a value (is yes) let "how" take the value's room; whatever is still to fill in gets a warm tint.
- "Pipeline · Stage" options show the stage, with the pipeline as heading in the menu. Entered phase: [phases] | [since ▾ · day], same first column as the other rows.
- Plain-words line: yes/no rules read "is in a deal" / "not is in a deal".
- deploy: written to the Mac · user to commit

### 2026-11-30 17:15 · Enterprise · Audiences: lists told apart by icon and colour; names-only preview; clearer deal-phase rules
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/AudiencesModern.css
- Side list: no "Dynamic · contacts" line any more — the icon says who's in (people / building), its colour how the list behaves (green dynamic, blue fixed; a small key in the header; the header's icon and chip use the same colours). Full name and kind on hover.
- Preview: just the names (e-mail and company on hover), tighter rows. "1 contact matches · 1 person checked" grammar.
- "Deal · Entered phase" now reads in order: which phases, then when (since / before / between… + the day). The plain-words line says "a deal entered Lead since 25 Nov 2026" (stage name; pipeline on hover). "Deals that count" → "Deal rules look at: Only deals they're on / Their company's deals too".
- deploy: written to the Mac · user to commit

### 2026-11-30 16:55 · Enterprise · Audiences: a lighter, easier list editor
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/AudiencesModern.css
- Side list: one line per name (full name on hover), smaller rows; the picked list in neon green (lime-soft, lime icon, pine count).
- Rules: one "Who's in" card. The rules in plain words on top (MkRulesSay: "Companies where Name contains … or …"). Groups are soft blocks joined by a small OR/AND switch (click flips it); conditions read "Where … / and … / or …" (click the and/or to flip the group's match) — replaces the source chip, the "match all/any" control and the big OR/AND cards. Add-condition chips are smaller; "Remove group" is an icon; "Deals that count" only shows when a rule is about deals; "Who gets the e-mail" is one row. The list's own fields go plain in the field picker ("Name"; others "Contact · Position"). MkCondRow gains an optional lead.
- Will receive it: only the reasons that apply, "Everyone has a valid e-mail" when all do; Save is lime.
- deploy: written to the Mac · user to commit

### 2026-11-30 16:25 · Enterprise · Templates: copy one, designed HTML e-mails; the neon-green look on the bar and on Templates
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- Templates: a "Make a copy" icon on each row ("<name> (copy)").
- Designed e-mails: the composer's HTML (</> HTML) takes a whole HTML document (pasted, or "Open an .html file"). isFullDoc() → buildMail sends it as it is (no wrapper div): preview line after <body>, the unsubscribe footer (styled) and the open pixel before </body>; mailDoc() previews it as it is. Such a body opens in code and stays in code (the visual editor would undo its layout) with the live preview beside it.
- Look (neon green): the bar's current section is a lime pill, the page drop-down's icon a lime dot, New lime; Templates rows (lime avatar, "used" pill, lime Use, lime ring on hover); the template preview (lime Used tile and Use button, sentence-case labels); the editor (lime icon, eyebrow pill, Save buttons, active toolbar buttons). Campaign composer shares the editor styles.
- deploy: written to the Mac · user to commit

### 2026-12-02 09:45 · Base · Billing › Agent v4.3: Run now in green
- `agent/BillingAgent.css`: "Run now" (the header's main button and the one in the agent panel) in Next's green gradient with a lime icon, instead of near-black.

### 2026-12-02 09:40 · Base · Billing › Agent v4.2: days counted from the end of the month
- Billing day, the month-end review and a monthly summary can be **a fixed day (1-28, the last day) or N days before the month ends** (1-14), which moves with each month's length. Encoded in the same number: `day` / `schedule.dom` = 1-28, 0 = last day, **-N = N days before the last day**.
- billing-flows `agent.ts`: `dayIn(y, m, day)`; `stepNext` (billing day / summaries) and `nextRun` (the review, now reading `schedule.dom`) use it. **Deploy billing-flows.**
- `agent/agentApi.ts`: `dayIn`, `dayWords`, `whenWords`; `Schedule.dom`; `firstAt`, `withNext`, `everyText`, `scheduleText` understand it.
- `agent/AgentSetup.tsx` / `BillingAgent.css`: the day picker has two tabs — **Day of the month** / **Before the month ends** — and shows where it falls in the next 4 months; the review defaults to 3 days before billing day (billing on the 1st → 3 days before the month ends); the review saves `dom`. The preview header stacks (title, then when).
- i18n: 14 strings (en/es).

### 2026-12-02 09:20 · Base · Billing › Agent v4.1: buttons in the e-mails (approve / send / mark paid, no sign-in), menus close on an outside click, panel shadows
- **E-mail buttons** — the review e-mail (and a billing day that waited for you) gets **"Approve the N ready" / "Approve all M, the ones to review too"** for the next billing date (when billing day is "once I approve"), and **"Send the N ready now" / "Send all M now"**; the summaries' overdue invoices get **"✓ Mark paid"**. Each is an HMAC-signed link (21 days; key derived from `cs_cron_key`, no new secret) to the app's **`/a/<token>`** page.
- **`src/components/routes/AppRoutes.tsx` (shared kernel, Enterprise-owned — 4 lines, additive):** public route **`/a/:token`** → lazy `base/pages/billing/agent/AgentAction` (next to `/f/:token`). No sign-in.
- `agent/AgentAction.tsx` / `.css` (new): shows what the button does with today's figures (count, €, how many still "to review", billing date) and **one tap** does it (so a mail scanner opening the link can't). Result: approved / N sent · € / failures / "N more in a few minutes" / marked paid. Speaks es/en from the company (kept out of the translator).
- **billing-flows** `index.ts`: action **`agent_link {token, go?}`** (before the sign-in check) — info / do: approve (billing.approved + `approved_scope` ready|all; a date that has come → sends now via `cont`), send now (ready / all; what doesn't fit in ~95 s → `cont.ids`, the cron goes on a minute later), paid (status paid, paid_date today). `billingOf` honours `approved_scope: all` and `cont.ids` / `cont.now`; `agent_due` also runs a `cont` when billing day is off. `agent.ts`: `Acts`, `actsRow` (the buttons block; only "all" when nothing is ready), `reportHtml` / `billingHtml` take `acts`, digest overdue rows take `paid`. Preview shows the buttons (as "#"). **Deploy billing-flows.**
- Menus that didn't close when clicking outside inside a modal (React stops the event before window/document): **day picker** (agent settings), **Earlier** reports menu (now closes outside / Esc), the **mailbox picker** in Send invoices, a picker in `BillingPage` — all listen in the capture phase now.
- `agent/BillingAgent.css`: the agent grid clipped its panels' shadows (straight cut on the left and at the bottom) → room around it (padding + negative margin); a bit more depth on the panels, bubbles, figures card and prompt cards.

### 2026-12-02 04:10 · Base · Billing › Agent v4: billing day, summary e-mails, the e-mail preview — and "Who gets what" folds
- **SQL `178_base_billing_agent_reports.sql` (applied):** `base_billing_agent` + `billing` jsonb ({on, day 1-28 / 0 = last, at, send off|approve|auto, approved, last, waiting, cont, next_at}), `reports` jsonb ([{id, on, every daily|weekly|biweekly|monthly, at, weekday, day, next_at}]), `due_at`; `base_billing_agent_due()` also wakes for `due_at`.
- **billing-flows** (`agent.ts` + `index.ts`) — plain figures, no AI: `stepNext` / `advance` / `windowOf`; `digestHtml` (invoiced in the period · this month · drafts · billing day in N days · what already breaks a rule · what's overdue); `billingHtml` (what went out / waiting for your approval); `reportHtml` mentions billing day. `agent_due` now runs per company: the month-end review (as before), **billing day** (the drafts with nothing to review go out by themselves, or only if that date was approved; out of time → `cont`, goes on 5 min later; then one e-mail) and **the summaries that are due**. New action **`agent_preview` {kind review|billing|digest, every, agent}** → {subject, html} with real figures (nothing sent). The "send" action's loop is now `sendDrafts()` (shared with billing day). **Deploy billing-flows.**
- `agent/AgentSetup.tsx` step 5 = **Billing & reports**: who gets them; **Billing day** card (day picker 1-28 / last, time, "Sends once I approve" / "Sends by itself" / "I send them"); **Month-end review** card (its own day + time, default 3 days before); **Summaries** from templates (Daily / Weekly / Every two weeks / Monthly), each with frequency, weekday / day, time, on/off, remove. On the right, **the e-mail as it arrives** (from / to / subject + the HTML at 680 px scaled), for the card you click.
- `agent/BillingAgent.tsx`: over the figures, a **billing day bar** — "Billing day · date — the N ready go out once you approve [Approve]" / approved [Undo] / by itself / a past one that waited [Approve & send now] (sets `cont` + `due_at` now).
- `flows/BillingFlows.tsx` / `.css`: **"Who gets what" folds** (closed by default, remembered in localStorage, animated).
- **`src/components/framework/i18n/i18n.ts` (shared, Enterprise too):** a pattern keeps the spaces between its words and values ("On {0}" no longer matches "Once a week", "Every {0} on {1}" no longer "Every Monday…"); a text with a bullet / punctuation around it tries every cut ("Invoice no.:" = "Invoice no." + ":"), keeping its spaces. Checked against all patterns + ~3.000 strings: ~550 texts go from half-English/garbled to translated, none from translated to worse.
- i18n: ~90 strings (en/es), ordinals 1st…28th.

### 2026-12-02 03:10 · Base · Billing › Agent v3.5.1: the label next to its figure
- `agent/BillingAgent.css`: "usual 1.248 €" / "client's terms 45 days"… now sit **beside** the coloured figure, at 14 px semibold (not under it, not smaller).

### 2026-12-02 03:05 · Base · Billing › Agent v3.5: each draft's key figure big on the right
- `agent/agentApi.ts`: `findingKey(f)` → the finding's figure + a short label (deviation "−82%" / "+40%" · "usual 1.248 €"; due "30 days" · "client's terms 45 days"; VAT "21%" · "client's VAT 0%"; future date; lines at 0; unbilled "10 h + 4 shipments" · "not invoiced"; duplicate number · "same total"; over max).
- `agent/BillingAgent.tsx` / `.css`: in an open row each draft = logo · client + **number · date** (left) · **the figure in a coloured pill, its label under it** (right; deviation down in red with ↘, up in amber with ↗) · total · actions. Findings without a figure keep their sentence on the left.
- i18n: 9 strings (en/es).

### 2026-12-02 02:55 · Base · Billing › Agent v3.4: smooth rows, only the findings scroll, short agent header — and a fix in the translator (shared)
- `agent/BillingAgent.tsx` / `.css`: no more colour bar on a row's left on hover / open (it was cut at the rounded edge); hover = a soft ring in the row's colour. A row now **opens with a smooth height + fade** and its drafts come in one after the other (the body is always there, `inert` while closed). **Only "What I found" scrolls**: the report's title, pills and figures stay put. The agent's header is just **"Your agent"** + Run now (the next report is already on the right). Columns wide enough for Spanish ("de 38 borradores", "38 arreglables").
- **`src/components/framework/i18n/i18n.ts` (shared, Enterprise too):** (1) patterns are tried **most specific first** (by literal text length) — before, a short one like "Due {0}" beat "Due in {0} days; the client's terms are {1}" and gave half-translated text; (2) the "strip the punctuation and translate the middle" step only uses exact strings before the patterns, and the recursive try comes after them ("I checked 38 drafts." showed "I checked 38 borradores."); (3) values are trimmed (no double spaces). Checked against every pattern + 1.500 strings: 416 texts change, all from half-English to fully translated, none worse.
- i18n: "Your agent", "{0} fixable" in es → "{0} arreglables", "I checked {0} drafts", "{0} h and {1} shipment(s)", "{0} shipment(s)".

### 2026-12-02 02:40 · Base · Billing › Agent v3.3: more relief — modern chat and raised finding rows
- `agent/BillingAgent.tsx` / `.css`: the agent panel with depth (soft glows, dotted backdrop fading down, glass header, a live dot next to "Your billing agent"); white floating bubbles with layered shadows, yours in a green gradient; the report message now carries a **mini stat card** (N/M ready · € to bill · N to review). "Try asking" = **2×2 prompt cards** with an icon tile; the composer is a **floating white pill** (sparkle, round dark send, green focus glow). "What I found": header with a count badge + "N things I can fix · the rest are your call"; each kind is a **separate raised row** (gradient icon tile in its colour, a **progress ring** + "N of M drafts", lime "N fixable" / grey "Your call", round chevron that turns dark when open), hover lifts it with a glow in its colour, the open row is tinted and its drafts are small raised rows. Same columns on every row.
- i18n: 5 strings (en/es).

### 2026-12-02 02:05 · Base · Billing › Agent v3.2: light green agent, report head with fact pills, figures strip, pill buttons, findings back as rows
- `agent/BillingAgent.tsx` / `.css`: the agent panel in a soft green (white bubbles, yours in deep green, dark Run now / Do it / send with lime icons) instead of the dark one. Report head = "Last report" + pills (date · sent to / in the app only · next report). Figures strip: **N/M ready to send · € ready to bill · N to review (· N blocked)**, then **Fix for me [N]** (lime) and **Review & send [N]** (dark, lime badge) like Billing's header pill, and the bar under them. "What I found" back to **one list of rows** (rule colour icon tile · name + one-line description · a bar + "N of M" · "N fixable" / "Your call" · chevron); a row opens below with Fix / Ignore and the drafts as small white rows.
- i18n: 8 strings (en/es).

### 2026-12-02 01:50 · Base · Billing › Agent v3.1: dark agent, compact report top, coloured finding cards
- `agent/BillingAgent.tsx` / `.css`: the agent panel in Next's dark green (glass bubbles, your messages in lime, plans with a lime Do it); the suggestions as a "Try asking" list of prompt rows (one line each, sparkle + arrow). The report's top in **two short rows**: "Last report · date · sent to / in the app only · next report" + Earlier menu, then one strip with the big N "of M ready to send", € ready + ready / to review / blocked + bar, and **Fix N** / **Review & send N** on the right. "What I found" = **cards in a grid** (one colour per kind of finding: top edge, icon tile, count "of M", a bar of how many drafts it touches, "N fixable" / "Your call"); an open card takes the full width with its Fix / Ignore and drafts.
- The agent's summary message is now separate sentences (each one translates whole — it showed "I checked 38 borradores" before); "Sent to" + the address (notranslate).
- i18n: 7 strings and patterns (en/es).

### 2026-12-02 01:35 · Base · Billing › Agent v3: the minimum — buttons in the header, the agent + chat on the left, the last report on the right
- `agent/BillingAgent.tsx` / `.css` (rewritten, classes `bag3-*`): **Run now · Run & send · Adjust** go into Billing's header (portal into a new `bz-slot`, `slotR`). **Left**: "Your billing agent" (orb, next report / runs when you ask, Run now) and a **chat about the report on screen**: it opens with the report in words + the kinds found as chips; you ask or tell it things; requests (and the Fix / Ignore / Bring them in clicks on the right) arrive as a plan inside an agent message with **Do it / Not now** — nothing changes before Do it; then it checks again and says so. **Right**: the last report, plainly — date, e-mailed to / in the app only, the big "N of M ready to send" + € ready, one bar, ready / to review / blocked, next report, **Review & send N** and **Fix N for me**, then "What I found" one line per kind (count, "N fixable"); a line opens its description, Fix / Ignore and the drafts (fix one, open it). Earlier reports in a menu ("Earlier · N"), which also has "Show the N ignored again".
- `agent/agentApi.ts`: `askAgent(…, items)` sends the report compact (client, number, total, usual, level, finding codes, ≤120).
- `supabase/functions/ai-gateway/index.ts` (agent_command): it also **answers questions** about the report from those items (≤3 sentences, no ops, offers the matching change). **Needs deploy.**
- `BillingPage.tsx`: `agentR` slot in the header for the agent view; `slotR={agentR}`.
- i18n: 38 strings and patterns (en/es).

### 2026-12-02 01:10 · Base · Billing › Agent: compact summary; add the mailbox the e-mails go out from (Gmail, Outlook or your own SMTP address)
- `agent/BillingAgent.tsx` / `.css`: the summary card is half as tall (176 px): title + Fix everything / Review & send on one row, the bar and its key on one line, the instruction box 44 px; the suggestions open as a menu under it while it's empty and focused. In the rail, **"E-mails go out from <mailbox> · Change"** opens the settings on step 3.
- **`agent/AddMailbox.tsx` (new)**: "Add a mailbox" — Gmail / Google Workspace and Outlook / Microsoft 365 through their sign-in popup (`addAccount(provider, ["mail"])`, any account), or **your own address** (IONOS, your domain, any SMTP: e-mail, the mailbox's password, the name clients see, optional server + port) through `connectSmtp` (marketing-hub `smtp_connect`; the password goes to the server only). The new mailbox is picked as the agent's sender at once.
- `agent/AgentSetup.tsx`: `startAt` prop; the mailbox list on step 3 ends with an "Add a mailbox" card (always shown, also when none is connected).
- i18n: 27 strings (en/es).

### 2026-12-02 00:55 · Base · Billing › Agent: the page redrawn — the agent and its reports on the left, the report on the right, both scroll
- `agent/BillingAgent.tsx` / `.css` (v2, classes `bag2-*`): left rail = the agent (animated orb, status + schedule), **three buttons** (Run now · Run & send · Adjust) and **every report by day** (Today / Yesterday / date: time, Manual/Scheduled, e-mailed icon, a ready/to-review/blocked bar); click one to see it (an older one is read-only, with "Back to the latest"). Right = the report: a dark summary in the agent's words ("24 of 38 drafts are ready to send — 14 need a look, I can fix 31 things"), a bar with Ready € / To review / Blocked / Total, **Review & send N** and **Fix everything I can**, the instruction box + suggestions, the plan to approve, then "What I found" grouped by rule (Fix / Ignore / Bring them in; per draft Fix / Ignore / Open). While it runs: the orb spins and "Checking every draft…".
- **Scroll fixed**: Billing's page doesn't scroll (`.bz-stage > *` don't shrink); `.bz.bm .bz-stage > .bag` now takes the room left, the grid row is `minmax(0, 1fr)` and the rail and the report scroll on their own. The setup card / KPI tiles / side column of v1 are gone (setup lives in Adjust).
- i18n: 33 strings and patterns (en/es).

### 2026-12-01 22:05 · Base · billing-flows: fix "(intermediate value).eq is not a function"
- `supabase/functions/billing-flows/index.ts`: `invoiceQuery()` is async and returned the Supabase query bare — a query is a thenable, so the async function RAN it and callers got `{data, error}`, not the query (`.eq` / `.in` undefined). It now returns `{ q }`; the 5 callers use `(await invoiceQuery(t)).q…` (agent_run data, the workflows cron run, `send`, `test`). This also broke "Send invoices" and the scheduled workflow runs. **Needs deploy.**

### 2026-12-01 18:25 · Base · numbers with dots between thousands, everywhere in Base (1.234,56 €)
- **`src/base/framework/numberFormat.ts` (new)**, imported first by `src/base/BaseApp.tsx`: `Intl.NumberFormat` and `Number#toLocaleString` are wrapped so every number Base formats uses one locale, **de-DE** (= the Spanish way, but also 1.000 with four digits, which es-ES leaves ungrouped): dot between thousands, comma for decimals, € after the amount (68.138 €, 468,75 €, 7,5 h). Whatever locale a page asked for ("en-GB", "en-US", "es-ES", none) is replaced; `notation: "compact"` keeps its own (68K). Dates untouched. Only the Base bundle loads it (BaseApp is lazy) — Enterprise is not affected. The money inputs (Catalog, Services, salary) already read "1.234,5".
- **Note for both chats:** in Base, don't rely on a formatted number's separators (don't parse toLocaleString output expecting commas).
- `supabase/functions/billing-flows/agent.ts`: the agent's report e-mail writes amounts the same way (de-DE). Invoice PDFs unchanged: Spanish invoices already 1.234,56 €; English ones keep €1,234.56.

### 2026-12-01 18:05 · Base · Billing › Agent: the setup wizard redrawn (rules grid, steppers, the app's own date and time pickers)
- `agent/AgentSetup.tsx`: **rules** step = a grid of cards (icon, own switch, "Always on" for Missing data), each rule's settings in a soft panel, one row each, with a **Stepper** (− value +, typed through NumInput, unit) instead of number inputs, and an own tick for yes/no; a top bar "N of 12 rules on · Turn all on". **Report** step = two blocks: recipients as chips (with "Add me"), and the schedule as 4 mode cards (When I ask / Once / Every week / Every month) with, per mode, the app's **DatePicker** (once, no past days), weekday chips (weekly) or a 1–28 grid (monthly), the app's **TimePicker** (15-min steps) and a "Next report …" line. No native date/time/number inputs left. `Stepper` exported.
- `agent/BillingAgent.tsx`: the "Within N %" of the deviation group uses the Stepper. `BillingAgent.css`: the new styles; the agent's wizard has a narrower summary column (hidden under 1240 px).
- `src/base/framework/DatePicker.tsx`: optional `minDate` (days before it disabled). Nothing changes for the pickers that don't pass it.
- i18n: 15 strings and patterns (en/es).

### 2026-12-01 15:40 · Base · Billing › Agent: the billing agent (setup, rules, report in the app and by e-mail, instructions)
- **SQL 177 (applied)** `src/base/sql/177_base_billing_agent.sql`: `base_billing_agent` (one per company: entity, blueprint, mailbox, report_to, rules jsonb, schedule jsonb, next_run_at, ignored jsonb, enabled) and `base_billing_agent_runs` (each report: summary + items), RLS tenant_isolation; function `base_billing_agent_due()` + pg_cron `base-billing-agent` every 10 min → billing-flows `agent_due` when an enabled agent's next_run_at has come. Additive only.
- **`supabase/functions/billing-flows/agent.ts` (new)**: the engine, plain rules, no AI — data, dates (future / due before / client's terms), client data on the invoice, deviation from the client's median (pct/history/min), max total, duplicates, work not invoiced, VAT vs the client's, vague lines, lines at 0, no workflow, no IBAN. Each finding: rule, code, level, params and a fix descriptor (bill_to, issue_date, due_days, vat, scale→target, add_work, describe). `reportHtml` = the styled e-mail (es/en by the default blueprint's language); `nextRun` for weekly / monthly / once.
- **`billing-flows/index.ts`**: `agentData` (drafts, lines, a year of past invoices, clients with their company's data, unbilled calendar entries, flows, entities, mailboxes), `agentRun` (stores the run, keeps the last 60, e-mails from the agent's mailbox to report_to), actions **agent_run** {email?} (JWT) and **agent_due** (cron key). **Needs deploy.**
- **`ai-gateway/index.ts`**: action **agent_command** (Haiku, cached brief, forced tool `plan`): an instruction → operations from a fixed list (fix / cap pct / ignore / set_vat / set_due_days / set_issue_date / rule / send, each with a scope). It only translates; the app plans and asks. **Needs deploy.**
- **`src/base/pages/billing/agent/`** (new): `agentApi.ts` (rules + meta, findings in words, `planOf` ops → steps, `applyFixes` on a Draft, schedule), `AgentSetup.tsx` (5-step Wizard: company / blueprint / workflows + mailbox / rules / report recipients + schedule; "New …" opens EntityWizard, BlueprintEditor, FlowWizard; picked company + blueprint become default), `BillingAgent.tsx` + `.css` (prefix `bag-`, `ags-`: intro, dark agent card with Run / Run & e-mail / settings and the instruction box, the plan to approve, KPIs, findings grouped by rule with Fix / Ignore / Bring them in (cap %), per-draft Fix / Ignore / Open, setup card, scheduled-runs switch, ignored count, reports history).
- `BillingPage.tsx`: view **agent** (5th tab, ?view=agent); its "Review & send" opens ReadyToSend with only its ready drafts and its mailbox (`sendIds`, `sendBox`). `ReadyToSend.tsx`: prop `defaultBox`. `flows/BillingFlows.tsx`: `BlueprintEditor` exported.
- i18n: the agent's strings and patterns (en/es).

### 2026-12-01 14:55 · Base · "Send invoices": the last AI review is kept; every text / date / VAT point comes with a fix
- **SQL 176 (applied)** `src/base/sql/176_base_invoice_reviews.sql`: new table `base_invoice_reviews` (invoice_id PK → invoices, tenant_id default current_tenant(), sig, verdict, findings jsonb, model, reviewed_at), RLS tenant_isolation. Additive only.
- `ReadyToSend.tsx`: on open, each draft's kept review is shown again when its fingerprint (`sigOf`: number, dates, VAT, notes, client, bill_to, lines) still matches — no AI call. "Review with AI" now sends only the drafts not read yet or changed ("Review N new with AI"); with none left it re-reads all. A Fix removes that point and re-signs the review on the new content (the rest stays); a draft changed some other way loses its review. Header tag "AI review · date time". New AI fixes applied: `issue_date`, `due_date` (kept as payment_days).
- `supabase/functions/ai-gateway/index.ts` (invoice_review): every finding about wording, dates or VAT must carry a fix (line / notes / vat / **issue_date / due_date**); only points about the amount itself (unusual total, price, possible duplicate) are left without one. Dates validated YYYY-MM-DD; empty notes allowed (placeholder removed); max_tokens 4500. **Needs deploy.**
- i18n: 3 strings + 3 patterns (en/es).

### 2026-12-01 14:30 · Base · "Send invoices": a new look — one working surface, the real PDF, the app's own mailbox menu
- `src/base/pages/billing/ReadyToSend.tsx` / `.css`: redrawn. White list on the left (sticky column names, soft status chips, "Recipient" column), the chosen invoice on a grey side panel on the right: the verdict in one line with Fix / Fix all, the numbered points (Rule / AI, a Fix link each), then **What the client gets** — From / To / Attached and **page 1 of the real PDF** (billing-flows `pdf` with `invoiceId` + the route's flow; drawn with pdf.js, redrawn after a fix; click = larger over the whole pop-up, with Download the PDF). A "N of M ready" bar in the header; the AI button with a gradient edge.
- The mailbox for invoices no workflow covers is no longer the browser's `<select>`: `MailPicker` (provider mark, e-mail, Gmail/Outlook/SMTP · name, check), opens upwards; Esc closes the menu (or the larger page) before the pop-up.
- i18n: 16 strings + 7 patterns (en/es). Nothing else changed (no SQL, no edge function).

### 2026-12-01 13:45 · Base · "Send invoices": the call in Billing's header, a full-width pop-up, the list like Billing's own
- files: src/base/pages/billing/{BillingPage.tsx, ReadyToSend.tsx, ReadyToSend.css}, i18n {en,es}.json
- The "N drafts waiting · Review & send all" bar above the To invoice list is gone: "Review & send [N]" is a dark pill in Billing's header (To invoice only, when there are drafts), before the Actions button.
- The pop-up takes the whole window (24 px margin). The list is drawn like Billing's lists: column names on the canvas (Client · Status · What to review · Goes to · Total), rows of 62 px in one white card; the client with its number in green and the date; the status as a stage-like pill (Ready / N to review / Blocked / E-mailed / Not sent); the first point (+N), the wand count and the AI dot; to / from; total and VAT. The chosen row has a green edge. The review pane stays on the right (500 px; 440 px and no "Goes to" column under 1 500 px).
- deploy: written to the Mac (md5 checked).

### 2026-12-01 13:20 · Base · "Send invoices": one review per invoice (rules + AI), how to fix each point, Fix / Fix all
- files: src/base/pages/billing/{readyCheck.ts, ReadyToSend.tsx, ReadyToSend.css, BillingPage.tsx}, supabase/functions/ai-gateway/index.ts, i18n {en,es}.json
- Asked by the user: per invoice, say what to review and how to fix it, and offer to fix it by itself; with AI, ONE answer (not rules + an AI box); an invoice with something to review is never in Ready.
- readyCheck: every issue has `how` (what to do) and, when the app can do it, `fix`: add the work left out (lines from the entries + entries linked), copy the client's e-mail / tax ID / address onto the invoice, date it today, due on the client's terms.
- ai-gateway invoice_review: findings [{ text (what + how, one sentence), fix? { type line | notes | vat, line, value } }] instead of points; only safe changes (a line's description, the notes, the VAT rate). Old `points` still read.
- Panel: list on the left (tick, client, the first point + N, a wand with how many can be fixed, an AI dot, total), the chosen invoice on the right: total, to / from, "What to review" — numbered, rule and AI points the same way, each with how to fix it, a Rule / AI tag and its Fix button — "Fix all N" for that invoice, its lines, Open the invoice, Include it in this send. Top: filters (All · Ready · To review · Blocked) counted on the unified review, "Rules + AI" when reviewed, "Fix all for me · N" (every fix on every invoice, one save per invoice, then one reload). Fixes save through the page's own `saveInvoice` (BillingPage `fixDraft` / `workLines`); the panel reloads that invoice's lines.
- deploy: front written to the Mac (md5 checked). **The user must deploy ai-gateway again.**

### 2026-12-01 12:40 · Base · "Send invoices": AI review fixed (was cut off) + a calmer list
- files: src/base/pages/billing/{ReadyToSend.tsx, ReadyToSend.css}, supabase/functions/ai-gateway/index.ts, i18n {en,es}.json
- "The AI gave no review": the first real call sent 25 drafts and the answer hit max_tokens (1 800 out of 1 800, logged in platform_ai_usage) so the tool call came back cut. Now the app sends 8 drafts per call, three calls at a time (the brief is cached), and ai-gateway takes ≤ 10 per call with max_tokens 3 000. Several calls → the batch line is the app's own count ("N make sense · N worth a look · N not like this"). One failed call doesn't lose the others.
- List: one line per invoice (58 px): tick, client + number · date, the first check (+N), an AI pill (OK / Look / Stop, the points on hover), where it goes, total and VAT %, a chevron. The chevron opens the details: its lines (desc, qty × price, amount, net · VAT, total) beside all the checks, the AI's box and "Open the invoice". A notice every draft has (e.g. no IBAN) is said once in an "On every invoice" strip, not on each row.
- deploy: front written to the Mac (md5 checked). **The user must deploy ai-gateway again.**

### 2026-12-01 12:05 · Base · "Send invoices": new look + "Check with AI" (ai-gateway invoice_review)
- files: src/base/pages/billing/{ReadyToSend.tsx, ReadyToSend.css}, supabase/functions/ai-gateway/index.ts, i18n {en,es}.json
- Look: white header with a dark pine icon, the drafts and total in one line; filters as one pill bar (All · Ready · To check · Blocked, coloured dots + counts) instead of three big tiles; rows with a coloured rail by level, the rules as icon lines (not chips), net + VAT under the total, an edit button; a foot with the mailbox picker, "Send N invoices [€ total]".
- "Check with AI" (header; off when the company has no AI or no allowance, with the reason): ai-gateway action `invoice_review` {invoices ≤ 25 [id, number, client, client_tax, issue, due, vat, net, total, lines [desc, qty, unit, price], notes, past [[date,total]], flags], lang, issuer}. Haiku 5.5 (`AI_MODEL_REVIEW` to change), a fixed accountant brief (line clarity, plausible qty / prices, Spanish VAT 21/10/4/0 and when 0 needs a reason, dates and period, placeholders / typos in notes, totals adding up) cached, forced tool `review` → {summary, invoices[{id, verdict ok|attention|stop, points ≤ 3}]}. ≈ 3–5k tokens in + ~1k out per batch ≈ $0.001. Metered as feature "invoice_review". The app shows the batch sentence on top and a box per invoice ("AI: makes sense / worth a look / don't send it like this" + the points, not translated); a "stop" unticks the invoice (it can be ticked back).
- deploy: front written to the Mac (md5 checked). **The user must deploy ai-gateway and billing-flows.**

### 2026-12-01 11:20 · Base · Billing › To invoice: "Send invoices" — every draft checked by rules, sent in one go
- files: src/base/pages/billing/{readyCheck.ts (new), ReadyToSend.tsx (new), ReadyToSend.css (new), BillingPage.tsx}, src/base/pages/billing/flows/flowsApi.ts (`sendDrafts`), supabase/functions/billing-flows/index.ts (action "send"), i18n {en,es}.json
- No AI: plain rules (readyCheck.ts). Each draft gets ready / to check / blocked:
  - blocked: no number or a duplicated number, no lines or total 0, due before issued, no / wrong billing e-mail, no client name, no mailbox to send from, the issuing company has no tax ID or address.
  - to check: lines at 0, dated in the future, client without tax ID / address, company without IBAN, total ≥ 2× or ≤ 0.5× the client's usual (median of its last 6 sent, needs 3), same total as another invoice of that client within 45 days, hours / shipments logged up to the invoice date that aren't on any invoice.
- To invoice shows a bar "N drafts waiting · € with tax — Review & send all". The panel: three counts (also filters), the list (ticked: ready; unticked with the reasons: to check; locked: blocked), where each goes and from which mailbox / workflow, Open (to fix it), a mailbox for drafts no workflow covers, "Send N invoices · €". Sent in batches of 8; each row turns E-mailed or shows the error; the page reloads.
- billing-flows "send" {ids ≤ 25, sender_account}: per draft, the first active billing-day / issued workflow whose clients include it (company, blueprint, e-mail, mailbox, PDF) — else the given mailbox (must be this company's) with the default company and blueprint. Skips non-drafts and ones already e-mailed. Sent → invoice "sent" (today) + entity stamped + a "invoice" step row in base_billing_flow_sends (so no workflow sends it again).
- deploy: front written to the Mac (md5 checked). **The user must deploy billing-flows** (`npx supabase functions deploy billing-flows --project-ref eloadnqjcrvdnvdcoqap`) — until then Send says the service isn't reachable / unknown action.

### 2026-12-01 10:45 · Base · Orbit / Billing / Growth: the same frame as Tasks (tighter, wider)
- files: src/base/pages/orbit/OrbitModern.css, src/base/pages/billing/BillingModern.css, src/base/pages/growth/campaigns/MarketingOverview.css, src/base/pages/billing/flows/BillingFlows.css
- Asked by the user, with Tasks as the model: 16 px over the bar, 20 px at the sides (was 2.6rem ≈ 42 px; Growth 32 px), 14 px from the bar to the page. Every Orbit tab alike: Clients' bar no longer sits higher (was 6 px from the top vs 14) and its switch no longer shifts 10 px left (`.ob-nav` margin −10 px) nor its search 4 px (gap 14 like the others). Billing's scroll areas (`.bz-scroll`, `.bz-time`, `.bf-scroll`) bleed by 20 px to match. Growth keeps its own look (no white bar), only its margins change.
- Also re-applied: the Workflows tables centred (09:35) — that write hadn't landed on the Mac (the copy tool read a stale file of the same name); the TIERS entry was right, the CSS wasn't there. From now on every deploy uses a new file name and the Mac's md5 is checked after writing.
- deploy: written to the Mac (front-end only), md5 checked.

### 2026-12-01 10:30 · Base · Undone: "one rhythm and the same bar" (10:25)
- files: src/base/pages/orbit/OrbitModern.css, src/base/pages/billing/BillingModern.css, src/base/pages/growth/campaigns/MarketingOverview.css
- The user didn't like it: the three files are back as they were before 10:25 (Orbit, Billing and Growth spacing and Growth's bar / background as before).
- deploy: written to the Mac (front-end only).

### 2026-12-01 10:25 · Base · Orbit / Growth / Billing: one rhythm and the same bar
- files: src/base/pages/orbit/OrbitModern.css, src/base/pages/billing/BillingModern.css, src/base/pages/growth/campaigns/MarketingOverview.css
- Asked by the user ("too much space between the toolbar and the page", "the background behind the bar isn't the same"). Every page now: the white bar 12 px from the top, 12 px to the content (was 6 / 10 / 14 px on top and 18–20 px under it, depending on the page / Orbit tab).
- Growth › Marketing: the bar is now the same white rounded bar as Orbit and Billing (76 px, radius 26, soft shadow), its controls in grey wells (#f1f4f2) instead of white pills, title 24 px; the page background is flat #f1f3f2 (the green / lime corner glows are gone) and the side margins are 2.6rem like the others.
- deploy: written to the Mac (front-end only).

### 2026-12-01 10:10 · Base · Orbit › Clients: list only (KPI cards back)
- files: src/base/pages/clients/ClientsPage.tsx
- The 10:00 change was a misunderstanding and is undone: the KPI cards are back.
- What the user meant: clients can't be shown as cards any more — always the list. `layout` starts as "list" (the stored `cl.view` is ignored) and the Cards / List switch in the bar is gone. The grid code stays unused.
- deploy: written to the Mac (front-end only).

### 2026-12-01 10:00 · Base · Orbit › Clients: no KPI cards
- files: src/base/pages/clients/ClientsPage.tsx
- Asked by the user: the figures strip over the clients is gone in Orbit (`noKpis={!!orbit}` on ClientList — the prop already existed). The list starts right under the bar, like All / Contacts / Companies. The KPI code and its saved prefs stay (one prop to bring it back).
- deploy: written to the Mac (front-end only).

### 2026-12-01 09:55 · Base · KPI cards: "Change this figure" takes the icon's place (ported from Enterprise) · Orbit figures aligned
- files: src/base/pages/clients/ClientsPage.css, src/base/pages/growth/campaigns/kpiStrip.css, src/base/pages/orbit/OrbitModern.css
- PORT of Enterprise 2026-11-30 15:30: the ⇄ button no longer squeezes in beside the icon. On hover the icon turns into the button in the same 32 px circle (white, lime on hover); touch screens show it always. Base strips: `.cx-kpi` (Clients / Orbit) and `.dkp-card` (kpiStrip: Marketing e-mail and others using it). Cards look as clean as Billing's.
- Orbit › Clients: the figures strip uses the bar's edges (42 px each side) instead of sticking out 6 px.
- deploy: written to the Mac (front-end only).

### 2026-12-01 09:35 · Base · Billing › Workflows: table columns centred
- files: src/base/pages/billing/flows/BillingFlows.css
- Workflows table and "Who gets what": every column after the first (heads and values) centred; status column wider (170 px) so "En pausa" doesn't wrap (badge nowrap); company mark + name and reminder chips centred as a block.
- deploy: written to the Mac (front-end only).

### 2026-12-01 09:15 · Base · Billing › Workflows / Blueprints / Issuing companies: overview redone (more professional)
- files: src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, PdfThumb.tsx (new)}, i18n {en,es}.json
- New `PdfThumb`: a blueprint's real first page (billing-flows PDF → pdf.js → JPEG), cached in memory + localStorage (`bf.thumbs.v1`, 24 kept, keyed by a hash of design + company), asked one at a time; the BpThumb sketch stands in while it's drawn. Class `.bf-pthumb` (`.bf-thumb` is the sketch's).
- Workflows tab: a strip of four figures (`Kpis`: active workflows, clients covered with a bar, sent · 30 days, failed · 30 days); the list is a table with column heads (Workflow · Clients · Sent by · What they get · Sent · Status): the mini invoice of each workflow, name + trigger, company + mailbox, blueprint / template, count, a status badge (Active / Paused / Draft) beside the switch; order arrows only on hover. "Who gets what": neutral rows, trigger icon by the workflow, "Sent by hand" as an amber pill, neutral reminder chips.
- Blueprints tab: cards with the real page on a soft "desk" (lifts on hover, "Edit"), name with its colour dot, layout · language · e-mail kind, "Used by n workflows".
- Issuing companies: cleaner card (tax ID, masked IBAN, address, billing e-mail, workflows) with a foot "Ready to invoice" or "Missing: …".
- Old classes `.bf-list .bf-row*`, `.bf-bpcard`, `.bf-entcard`, `.bf-grid` stay in the CSS (unused here now).
- deploy: written to the Mac (front-end only). The thumbnails call billing-flows once per blueprint + company, then come from the browser.

### 2026-11-30 17:15 · Base · Workflow review as plain text · AI pop-up: attached files fill their column
- files: src/base/pages/billing/flows/{Guided.tsx, Guided.css, BillingFlows.tsx, BillingFlows.css}, i18n {en,es}.json
- Workflow editor › Review: the sentence is plain text (no green chips or icons); each part still opens its step, underlined on hover; a missing mailbox shows in the warning colour.
- Improve with AI: once something is attached the drop zone goes away and the files fill the column (1: whole; 2: side by side; 3: the first tall + two stacked), each shown whole (contain) with its kind and name; the column still takes a drop. A small "Add your logo or a photo too" link while under 3.
- deploy: written to the Mac (front-end only).

### 2026-11-30 16:55 · Base · Billing › Workflows editor: the e-mail preview reads like the real e-mail
- files: src/base/pages/billing/flows/{Guided.tsx, Guided.css}, i18n {en,es}.json
- The live preview's e-mail no longer shows the fields as pills (asked by the user: they broke the text): subject and body are filled with the sample values (`sampleVars` + the first client's name via `fillSample`), plain text, `.notranslate`. The pills stay in the blueprint editor.
- Texts that came out half in English in Spanish: "101 clients" / "n without a billing e-mail" now one text each (were split JSX nodes); "To" → "To:" (was translated as "Hasta"); added "Save & switch on", "once reviewed".
- deploy: written to the Mac (front-end only).

### 2026-11-30 16:20 · Base · Billing › Workflows: the workflow editor redone — simpler, 4 steps, a live flow
- files: src/base/pages/billing/flows/{Guided.tsx, Guided.css}, i18n {en,es}.json (new texts)
- `Wizard` gains `top`: the steps as pills in the header instead of the left rail (only the workflow editor uses it; the company and blueprint editors are unchanged).
- `FlowWizard`: 7 steps → 4 — When & who (trigger tiles + days / send-now-or-review pills, then clients as All · Only some · All except pills with the picker) · From (issuing company + mailbox as compact cards, alias/cc behind a link) · Message (blueprint's e-mail or a Marketing template as pills, PDF with an on/off switch and the blueprint thumbnails) · Review (the workflow as one sentence whose parts jump to their step, plus 4 checks: mailbox, billing e-mails, company details, a workflow above taking everyone).
- Right panel: "Live preview" drawn as a small flow on a dotted canvas — When → Who (client logos) → From → the e-mail with its attachment; the nodes of the current step are outlined. Shown on every step, review included.
- `Choice` (the old big radio card) removed; its `.gw-ch` styles stay (unused by the flow editor). Edit mode opens on Review (index 3).
- deploy: written to the Mac (front-end only).

### 2026-11-30 15:55 · Base · Billing › Invoiced opened slowly: the left-aligned columns redone without the cost
- files: src/base/pages/billing/BillingPage.tsx, src/base/pages/billing/BillingModern.css
- Cause: the first version of `lefty` (15:40) wrapped every cell in two spans and measured every row on every render, column by column (write / read / write), with a ResizeObserver remade each time — and the rows use `content-visibility: auto`, so reading rows off screen forced them all to lay out. With ~160 invoices: ~1 s of main thread to open Invoiced (measured in the harness) vs ~0.16 s without.
- Now: no extra elements; after the rows change, one read pass (a Range over each cell of the head and the first 16 rows) and one write: a `<style>` scoped to the list (`data-lefty`, useId) giving each column `padding-left: (track − widest) / 2` and `justify-content: flex-start`. Same look (head and values share one left edge, measured equal), cost ≈ the list without it (~0.17 s for 160 rows in the dev harness).
- deploy: written to the Mac (front-end only).

### 2026-11-30 15:50 · Enterprise · Templates as a list only
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- Marketing › E-mail › Templates shows the list (template · preview line · used · edited · actions) instead of cards; Used and Edited centred, headers in the same style as Campaigns.
- deploy: written to the Mac · user to commit

### 2026-11-30 15:40 · Base · Billing › Invoiced / To invoice: columns centred as a block, values sharing one left edge
- files: src/base/pages/billing/BillingPage.tsx, src/base/pages/billing/BillingModern.css
- `BzList` gains `lefty` (with `center`): each column's head and values are wrapped in `.bz-cc`, measured after render (and on resize / fonts loaded) and given the widest one's width (`--cw-<key>`), so the block sits in the middle of its track and Number, dates, Total, Status… all start at the same x as their header. On for Invoiced and To invoice; Logged unchanged.
- deploy: written to the Mac (front-end only).

### 2026-11-30 15:40 · Enterprise · Campaigns list: columns centred
- files: src/components/pages/contacts/MarketingOverview.css
- Every column after the campaign's name is centred (headers and values: audience, status, figures, rates with a fixed-width bar, dates).
- deploy: written to the Mac · user to commit

### 2026-11-30 15:30 · Enterprise · KPI "Change this figure" takes the icon's place (every strip); Campaigns: list only, filters in the column headers
- files: src/components/pages/sales/sales/DealKpis.css, src/components/pages/clients/ClientsPage.css, src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- KPI strips (DealKpis .dk-* — Deals, Marketing; and .cx-kpi — Clients, Contracts, Projects, CS): the swap button no longer squeezes in beside the icon. On hover the icon turns into the button in the same 32px circle (white, ink arrows, lime on hover); only on cards that have the button (:has). Touch screens show the button all the time.
- Marketing › E-mail › Campaigns: the card view and the list/cards switch are gone (list only; Templates stay as cards, no switch). Every column header is the shared ColumnHead: sort plus filter (statuses / audiences / mailboxes as ticks, figures min–max, dates by period), counts per value; "Clear the filters" when nothing matches. Numeric columns a bit wider so their headers fit.
- tags: PORT? (Base has its own DealKpis.css / kpiStrip)
- deploy: written to the Mac · user to commit

### 2026-11-30 15:25 · Base · Billing › Invoiced: no "Void invoice"
- files: src/base/pages/billing/InvoiceModal.tsx
- The invoice pop-up no longer offers "Void invoice" for sent invoices (asked by the user). An invoice voided before still shows as Voided and can be restored; the "Void" state filter and the stats that leave voided ones out are unchanged.
- deploy: written to the Mac (front-end only).

### 2026-11-30 15:20 · Base · Billing: "To invoice" is the first tab (and opens by default)
- files: src/base/pages/billing/BillingPage.tsx
- Tabs now read To invoice · Invoiced · Logged · Workflows. With no ?view, Billing opens on To invoice; ?view=invoices (or invoiced) still opens Invoiced, the other links are unchanged.
- deploy: written to the Mac (front-end only).

### 2026-11-30 15:05 · Enterprise · Marketing bar: Workflows under E-mail, Ads its own section, sections on the left and search on the right
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- Sections: Overview · E-mail · Social · Ads · Landing. Ads (the wallet) left Social's drop-down and is its own section (no drop-down). E-mail's drop-down gains Workflows (MhTab "workflows"; count = workflows switched on); the old "Workflows" button on the Overview and its sessionStorage flag are gone. On that page the workflows list's back arrow is hidden (the drop-down takes you back); the editor keeps its own.
- Bar order: Marketing · the sections (left) · the page drop-down · the page's own drop-downs and switches · search pushed to the right · New … · Actions. Forms' status counts hide under 1560 px so the search keeps room.
- deploy: written to the Mac · user to commit

### 2026-11-30 15:10 · Base · AI blueprints: final review fixes
- files: supabase/functions/ai-gateway/index.ts, src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, PillField.tsx}, i18n {en,es,de,nl}.json (variable names)
- Checked live: ai-gateway v8 + billing-flows v10 deployed by the user; real tries on Sonnet 5.5 ≈ 10–11k tokens in, 2–3k out ≈ 0,04 € and 16–20 s; no errors in the logs.
- ai-gateway: every text of a proposal goes through `fixVars` — a misspelt variable is mapped to its real name ({{cliente}} → {{client}}, {{total}} → {{invoice_total}}, {{nombre}} → {{first_name}}…), an unknown one becomes a [bracket] to fill in (before, an unknown {{…}} printed as nothing). `mail_summary` now goes in their set-up; the brief says the title may carry a variable; notes limit aligned (700).
- Proposals' PDFs are asked once per design (`aiPdf` cache): the logs showed 8 billing-flows calls per try (double effects + re-renders) → 2.
- Attachments: picking 4+ files at once now says "Three files at most." (the count used a stale list).
- PillField: copy / cut keep the variables ({{key}} in the clipboard, so pasting gives pills again); an unknown variable shows as a red pill ("would print as nothing"); pill names follow the app's language (`t()` from the kernel i18n; contentEditable is already skipped by the translator).
- deploy: written to the Mac · **user redeploys ai-gateway** (front-end needs nothing).

### 2026-11-30 09:30 · Base · Improve with AI: a real "working" scene, and a proper large viewer for both proposals
- files: src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css}, i18n {en,es,de,nl}.json (13 texts)
- While it works (`AiBusy`, replaces the request view): their invoice / picture being scanned by a lime beam, particles flowing through a pulsing AI core into two invoice pages that draw themselves (header, parties, cards, rows, total; a pen moving over them), and on the right the steps ticking by on a timer (reading → layout, colours, type → texts with variables → e-mail → both proposals), a progress bar and the seconds.
- Large viewer (`AiViewer`, lifted to the pop-up): one full-screen panel with a switch between "Close to yours" / "A fresh take" (also ← →), the PDF page whole (sized to the screen height) beside the e-mail as a mail app shows it, the reason and the chips at the foot, "Use this one" top right, Esc closes. The cards hand their PDFs up (`onPdf`) so switching is instant. Old `.bpai-lb-*` styles removed.
- deploy: written to the Mac (front-end only).

### 2026-11-30 09:15 · Enterprise · Marketing always opens on the Overview
- files: src/components/pages/contacts/ContactExport.tsx
- The page no longer reopens the last tab it was left on (sessionStorage mk-tab): it starts on Overview every time. A campaign link (?campaign=) and the home page / calendar links (useHomeLink) still open their page directly; each section's tab still returns to the page last used in it.
- deploy: written to the Mac · user to commit

### 2026-11-30 09:05 · Enterprise · Lusha: its official logo
- files: src/components/api/lusha.ts, src/components/pages/companies/LushaEnrich.tsx + .css, src/components/pages/companies/CompaniesPage.tsx, src/components/pages/contacts/ContactsPage.tsx, src/components/pages/settings/integrations/Integrations.tsx + IntegrationsModern.css
- Lusha's own logo, as lusha.com serves it (LUSHA_LOGOS: Google's favicon service, then DuckDuckGo's; "Lu" if neither loads), on white: in Integrations (Logo gained `img`), the Lusha window's header and the "Enrich with Lusha" tile (LushaMark).
- tags: PORT? (if Base adopts Lusha)
- deploy: written to the Mac · user to commit

### 2026-11-30 09:10 · Base · Blueprint texts with variable pills (title too), drag & drop of logo / banner, AI fix for Sonnet ("tool_choice not supported")
- files: src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, PillField.tsx (new)}, supabase/functions/billing-flows/index.ts, supabase/functions/ai-gateway/index.ts, i18n {en,es,de,nl}.json (6 texts)
- `PillField`: a contentEditable text field that shows each {{key}} as a green pill with its name (value still plain text with {{key}}; typing "{{client}}" or pasting text with variables makes pills; Enter = new line in multi-line fields; the handle mimics an input so "insert a variable / ready-made text at the cursor" is unchanged). Used for Title, the note, How to pay, Legal text, the e-mail Subject and Message. CSS classes `.bpf` / `.bpf-v` (`.pf` is taken elsewhere in the app).
- Title takes variables ("Factura · {{client}}"): billing-flows fills them (`pdfVars`) and shrinks a long title to fit (`fitSize`).
- Look: drop a picture on the Logo row or on the banners; the editor stops the browser from opening a file dropped anywhere else; the AI pop-up takes a drop anywhere in it.
- ai-gateway: Sonnet 5.5 rejects a forced `tool_choice` ("type tool and any are not supported for this model") → `auto` for non-Haiku models, max_tokens 6000, and one follow-up asking for the tool call if the first answer has none.
- deploy: written to the Mac · **user redeploys billing-flows and ai-gateway via CLI**.

### 2026-11-30 08:55 · Enterprise · Lusha integration: Settings › Integrations › Lusha, "Enrich with Lusha" in the Contact and Company panels
- files: supabase/functions/lusha/index.ts (new, deployed), sql/170_lusha_provider.sql (new, applied), src/components/api/lusha.ts (new), src/components/pages/companies/LushaEnrich.tsx + .css (new), src/components/api/connectedAccounts.ts, src/components/pages/settings/integrations/Integrations.tsx + IntegrationsModern.css, src/components/pages/companies/CompaniesPage.tsx, src/components/pages/contacts/ContactsPage.tsx
- DB (170, applied): connected_accounts.provider may be 'lusha'. One Lusha API key per tenant (connected_accounts + connected_account_tokens; the function keeps only the newest), never returned to the browser.
- Edge function "lusha" (deployed by Enterprise, verify_jwt on): status {credits?} · connect {apiKey} (checked with GET /v3/account/usage) · disconnect · contact {email | linkedinUrl | first+last+company} (POST /v3/contacts/search-and-enrich) · company {domain | name} (POST /v3/companies/search-and-enrich). Answers are normalised (emails, phones, job title, LinkedIn, location; company domain, LinkedIn, location, size, industry, revenue, founded, description).
- Integrations: Lusha in Available/Connected ("Connected for the whole company" — connected by anyone), its panel: key form, credits left (bar), Check now / Use another key / Disconnect, a 3-step guide. connectedAccounts.ts: Provider/Service gain "lusha" (additive; providerReady true; addAccount refuses it).
- Contact and Company panels: when Lusha is connected, an "Enrich with Lusha" tile in the header opens LushaReview: Lusha's values next to yours, empty fields ticked, several e-mails/phones to pick from; "Bring in" fills the form (saved with the panel's Save as usual). Company extras (industry, size, revenue, founded, description) can be added under the notes.
- tags: DB · KERNEL? no (connectedAccounts.ts is shared, additive only) · PORT? (Base's contacts/companies panels could reuse src/components/api/lusha.ts + LushaEnrich.tsx)
- deploy: SQL applied · function deployed · written to the Mac · user to commit · user to paste the Lusha API key in Settings › Integrations › Lusha

### 2026-11-30 08:50 · Base · Improve with AI: two invoices AND two e-mails, "what it takes into account" can be switched off, plain rail button
- files: src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, flowsApi.ts}, supabase/functions/ai-gateway/index.ts, src/components/framework/i18n/{en,es,de,nl}.json (15 more Spanish texts)
- Rail button under the steps: just "Improve with AI" (pill with the gradient ring), no description.
- Each proposal shows Invoice | E-mail (the e-mail as a mail app shows it: from, to, subject, then the message with sample values; styled or plain). "Both, large" opens the PDF and the e-mail side by side with the facts and Use this one.
- "From your current blueprint it takes": chips Layout (+ picture/logo) · Colour · Typeface · Language · Texts · E-mail, each switchable, and a master switch. Only what's on is sent; the rest goes as `ignored`. All off + an invoice attached → both proposals reproduce that invoice with variables where values go (brief: "What of their blueprint to use"). With Layout off, "keep" doesn't keep their banner/logo.
- Styled e-mail: header in the band's colour (deep when the band is dark), total in the highlight when it's dark enough, else the header/main colour (`styledMailHtml` options head / hi; `mailLook(design)`); used by the editor's preview and save too.
- ai-gateway brief: each proposal is an invoice and its e-mail, designed to match; `Their set-up` + `Left out (choose freely)` lines; pay_style sent.
- deploy: written to the Mac · **user deploys ai-gateway via CLI** (and billing-flows if not yet).

### 2026-11-30 03:35 · Enterprise · Marketing header in the Clients / Deals look; Actions menu emptied; Actions highlight fixed everywhere
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css, src/components/framework/ActionsMenu.tsx
- Marketing's bar is now one white card like Clients, Deals and Companies: "Marketing" (28px Space Grotesk) · the page drop-down (a grey pill like Filters / Views, menu with icon circles) · the page's tools on grey, flat · the four sections as a grey track with a white pill (as Deals' List / Board), on the right · the dark Actions button. Every switch in the card (lists, forms, layouts, month/week) uses the white-pill look.
- Actions in Marketing: the nine "create" entries and Quick create are gone (each page has its own New … button); only the page's own action is left (Customize the overview / the wallet, Columns of the campaign list) — no button where there's none.
- ActionsMenu (shared — Base imports it too): the sliding highlight now sums offsetTop up to the menu; sections after the first are positioned, so the highlight sat on the wrong item for anything below the first section (Deals, Clients, Contacts… all affected). No API change.
- tags: PORT? (ActionsMenu fix applies to Base's pages that import it, nothing to port)
- deploy: written to the Mac · user to commit

### 2026-11-30 03:15 · Base · Blueprints v3: the finer look in the PDF, a "How to pay" box, formatted breakdowns, Sonnet for the agent, new layout styles, AI pop-up redone
- files: supabase/functions/billing-flows/{index.ts, fonts.ts (new: Poppins Regular/Bold, OFL)}, supabase/functions/ai-gateway/index.ts, src/base/api/ai.ts, src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, flowsApi.ts, flowsUi.tsx}, src/components/framework/i18n/{en,es,de,nl}.json (Base's blueprint / AI strings appended: 116 Spanish texts, de/nl null — fixes "Cierre to yours" & co. that the "Close {0}" pattern made)
- PdfDesign gains: `dark` (deep second colour), `accent2` (highlight), `band_fill` accent|dark, `summary` auto|none|strip|cards, `table_head` auto|line|tint|solid, `total_style` text|pill, `decor` none|circle, `pay_style` box|text, `font` + "geometric" (Poppins embedded with @pdf-lib/fontkit, subset). Defaults draw exactly as before except: the band shows "number · date", the band's logo sits on a white card, and **How to pay is a box beside the totals** (pay_style "text" = the old line).
- Notes are formatted: a line ending in ":" → bold heading, "• " lines (the breakdown lists) → accent bullets, the rest soft text; full width.
- Editor › Layout: six styles to start from (Classic, Colour band, Bold dark, Cards, Minimal, Editorial) drawn as SVG miniatures of the real settings + Fine-tune (top, band colour, circle, key figures, table head, total). Look › Colours: Main / Deep (auto) / Highlight (none); Typeface: Sans / Geometric / Serif. Texts: where How to pay goes. `BpThumb` is now an SVG drawn from the design (banner, band, cards, solid head, pill, pay box).
- Improve with AI: header button and rail card with a turning gradient ring + sheen; the pop-up has a dark hero header; files show "Your invoice · its style" (a PDF page) or "Picture · can go on it"; proposals are taller and open large (lightbox with the real PDF, facts, e-mail, Use this one).
- ai-gateway: model for blueprints → **Sonnet 5.5** (user's call; `AI_MODEL_BLUEPRINT` secret still overrides). Brief: the new tokens and how to read them off an attached invoice (dark header → band_fill dark…, cards, solid head, pill, geometric), "the request comes first" (keep logo / header, "like my invoice" → both copy it), variables in every text, the pay box and the notes format. Attachments go labelled `document` (a PDF page) or `picture W×H`; a document or a portrait picture can never be the banner/logo (checked on the server and in the app) — that was the broken proposal (their invoice used as the banner).
- deploy: written to the Mac · **user deploys billing-flows (index.ts + gallery.ts + fonts.ts) and ai-gateway via CLI**. No SQL.

### 2026-11-30 03:15 · Enterprise · Marketing bar: four sections with a drop-down each (E-mail · Social · Landing)
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css
- The bar's 8 tabs became 4: Overview · E-mail · Social · Landing. Beside them a drop-down (MkSubPick) picks the section's page: E-mail › Campaigns / Templates / Audiences; Social › Posts / Calendar / Wallet; Landing › Forms / Website. A section's tab returns to the page last used in it (sessionStorage mk-last-<section>). Internal tab keys are unchanged (email, audiences, social, calendar, ads, forms, website), so home links, Actions and deep links keep working.
- E-mail's Campaigns|Templates switch moved from the tools into the drop-down (EmailTab gets `view`). Social lost its own two-week board: its Calendar is the Marketing calendar (e-mails + posts, month/week, drag to move).
- Tab labels show from 1500 px wide (icons below), so the bar fits at 1280.
- tags: PORT? (Base has its own growth pages — likely n/a)
- deploy: written to the Mac · user to commit

### 2026-11-30 02:55 · Base · ai-gateway: the invoice design agent (a fixed, cached brief) + cache tokens metered at their price
- files: supabase/functions/ai-gateway/index.ts
- `blueprint_improve` now runs as a dedicated agent: a long fixed system brief (`AGENT`, ~2.3k tokens) with everything the job needs — what the app can draw (fonts, the three layouts, banners and heights, the logo card, where each text prints and its limits), the banner library with pairings by sector, the variables and how to use the list ones, Spanish invoice practice (RD 1619/2012 is printed by the app; Registro Mercantil footer, optional LIVA / Ley 3/2004 / RGPD lines, never invented data), how to read attachments (colour → accent, header style → layout, serif, sections, tone; logo → logo imgN, photo → banner imgN), the two proposals and a final checklist. The per-call message is only the company, their set-up, the attachments and the request.
- Prompt caching: the brief (and the tool before it) carries `cache_control: ephemeral` — Haiku 5.5 caches from 512 tokens; a repeat within 5 min ("Two more", another try) reads it at 0.1×. No Console agent needed: the agent is this prompt + tool, kept in our code (versioned, the key stays in Supabase).
- Metering: `platform_ai_usage.input_tokens` now counts cached tokens at what they cost (write 1.25×, read 0.1×) so the € per company stays true; the answer's `tokens` also returns cache_write / cache_read.
- deploy: written to the Mac · **user deploys ai-gateway via CLI** (with billing-flows).

### 2026-11-30 02:55 · Enterprise · Marketing: fixed lists back to dynamic, duplicate lists and workflows, "not on weekends" e-mail steps
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/AudiencesModern.css, src/components/pages/contacts/workflows/MkWorkflows.tsx, supabase/functions/marketing-hub/index.ts
- Lists: a fixed list has "Make dynamic" — its saved conditions show with the live count (a note says how many it has fixed vs. would match; no conditions = everyone, so it asks for some); "Save as dynamic" turns the same list (same id, so campaigns/workflows keep pointing at it) dynamic and drops its fixed members; "Keep it fixed" cancels. New Duplicate button (copy icon): "<name> (copy)", same conditions, and the same members for a fixed list.
- Workflows: Duplicate in the editor header → "<name> (copy)", a draft, switched off, same trigger/steps/sender.
- E-mail steps: "Not on weekends — if it falls on a Saturday or Sunday, send it the Monday after" (WfNode.weekdays). marketing-hub wfAdvance: an e-mail step with weekdays that is due on a Saturday/Sunday (Europe/Madrid) waits until the same time on Monday. Test sends ignore it.
- tags: PORT? (Base has no marketing module — likely n/a)
- deploy: written to the Mac · user to commit and to deploy marketing-hub (`npx supabase functions deploy marketing-hub --project-ref eloadnqjcrvdnvdcoqap`)

### 2026-11-30 02:30 · Base · Billing › blueprints with pictures (banner library + own banner + own logo), 7 example blueprints for Brazo, "Improve with AI" also under the steps, no credit info for the client
- files: src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, flowsApi.ts, flowsUi.tsx, Guided.tsx, gallery.ts (new), gallery/*.jpg (new, 7)}, supabase/functions/billing-flows/{index.ts, gallery.ts (new)}, supabase/functions/ai-gateway/index.ts
- PdfDesign gains `header_image` ("g:<key>" from the library, a data: URL of their own, or https), `header_h` (pt), `header_tone` (dark → white heading / light → dark heading), `header_key`, `logo_image` (this blueprint's own logo, else the company's). No new tables — it lives in `base_billing_blueprints.design`.
- Banner library: 7 original abstract banners made for Next (Aurora, Hills, Contour, Prism, Sunset, Linen, Gold), JPEG 1200×300. The same pictures live in the app (`flows/gallery/`) and in the function (`billing-flows/gallery.ts`, base64) — keep both in step if one changes.
- billing-flows (PDF): the banner is drawn cover-cropped across the top (clipped, never stretched); "Colour band" puts the heading on the picture; Classic / Minimal start under it and put the logo on a white rounded card across its lower edge. `imgOf()` reads g:/data:/https. `{{period}}` now prints "noviembre de 2026" / "November 2026" (PDF and e-mail).
- Editor › Look: Banner (None · the 7 · Your own upload), Height (Slim 90 / Medium 130 / Tall 180), Heading on it (White / Dark, band only), Logo (Upload / Replace / Use the company's). Picking a library banner also sets its matching colour. Uploads are shrunk in the browser (banner ≤1600 px JPEG, logo ≤640 px PNG keeping transparency). Blueprint cards / thumbnails show the banner and logo.
- "Improve with AI": also as a card under the E-mail step in the rail (the header pill stays). The client sees nothing about credits or cost any more (no "€ left", no "≈0,01 €"); over the limit / off → "AI isn't available right now." ai-gateway: proposals can pick `banner` (keep / none / a library key / imgN = an attached photo), `banner_h` and `logo` (keep / company / imgN = an attached logo); attachments are labelled img1..3 for it. The app turns an attachment into the banner or the logo.
- **DB data (asked by the user)**: 7 example blueprints for Brazo (tenant 076c824d…): Aurora · Consultoría, Colinas · Clásica, Topográfica · Proyectos, Prism · Tech (EN), Oro · Ejecutiva, Atardecer · Creativa, Lino · Minimal (EN) — each with a banner, a sample Brazo logo (own logo_image), texts with the breakdown variables and a plain or styled e-mail. Not default (Classic · ES still is).
- e-mail: pictures go on the PDF only (data: images don't show reliably in mail clients).
- deploy: written to the Mac. **The user deploys `billing-flows` (now index.ts + gallery.ts) and `ai-gateway` via CLI** — until then the PDF ignores the pictures and the AI doesn't pick banners. No SQL.
- SQL numbering note: there are two 168s (Base `src/base/sql/168_base_invoice_expected.sql`, Enterprise `sql/168_mk_campaign_template_close.sql`) and 169 is Base's (`169_base_ai_access.sql`) → next free is **170**.

### 2026-11-30 02:10 · Enterprise · Clients page: no project figures any more (projects have their own page)
- files: src/components/pages/clients/ClientsPage.tsx
- Client cards: the project services' tags, the "delivered %" ring and "projects value · x/y projects open" are gone. A card shows the products running, then Recurring €/yr (n products) · Contract (whole term) · Next renewal.
- Figures on top: the project ones (Open projects, Projects value, Total signed, Signed days, Delivered, Avg. day rate) left the catalogue; "Clients" says how many have running products; default = Clients · Recurring · Sales contracts · Renewals 90 days. Saved slots with removed figures fall back to the defaults.
- List columns / filters: the "Projects" group (services, consultants, projects, open, values, signed days, delivered) is gone; default columns = Products · Recurring · Contract · Renewal · Contacted · Tasks. Saved column sets keep what still exists (none left → defaults). Search hint: "client, city or product".
- tags: PORT? (Base has its own clients page)
- deploy: written to the Mac · user to commit

### 2026-11-30 01:55 · Enterprise · New deal: people show up in the Company drop-down
- files: src/components/pages/sales/sales/NewTracking.tsx
- Typing in New deal › Company now also finds contacts (global_search kinds company + contact; the full-directory mode filters the contacts it has), under "Contacts · adds them with their company". Picking a person puts them on the deal and, if no company is picked yet, takes their first company (company_contacts) as the deal's. Placeholder: "Type a company or a person…". Picking a company still lists its people first in Contacts.
- tags: PORT? (Base has its own new-deal form, if any)
- deploy: written to the Mac · user to commit

### 2026-11-30 01:25 · Enterprise · Deal: "Potential value" follows your own view (year 1 / all years), services shown beside it; deal lists count contracts
- files: src/components/pages/sales/trackings/TrackingDetail.tsx, src/components/pages/sales/trackings/DealModern.css, src/components/pages/sales/sales/salesApi.ts
- Deal header › Potential value showed the whole contract (totalPotential) whatever the viewer's revenue view. It now shows the figure in the viewer's view (default "Product · first year" = contracts' and products' year 1) and clicking it opens the same view picker as the calculator (FigurePick gained `trigger` / `footer`), with contracts' whole term, services (one-off) and "Total if won" underneath. The services' value sits beside the figure ("+ services" when the view leaves them out, "incl. services" when it counts them). The folded Price Calculator card also follows the view.
- Lists / board / home / reports: potentialTotalsFromRows now adds each deal's active contracts (tracking_contracts.first_year in the year-1 views, total in the whole-term ones) — before, a deal whose value was only a contract showed €0. New loadDealContractRows() read alongside sales_boot / loadPotentialTotals.
- tags: PORT? (Base imports the sales modules: salesApi totals)
- deploy: written to the Mac · user to commit

### 2026-11-30 — Base Billing › blueprint editor: "Improve with AI" (two proposals), the first feature through ai-gateway
- **Edge function `ai-gateway` v3 (DEPLOYED by Base)**: action `blueprint_improve` { current: { design, email_subject, mail_text }, company, instructions, files[] } → { observations, faithful, fresh, model, tokens }. Feature `invoice_blueprint` in `platform_ai_usage`. Built to cost as little as possible (asked by the user): **Haiku 5.5** by default (`AI_MODEL_BLUEPRINT` secret to change), a short fixed system line + compact brief (only the set-up fields that matter, no empties, texts capped), the tool schema terse, `max_tokens` 2500, ≤3 pictures. Both proposals are cleaned on the server (enums, #hex, lengths) so the app's PDF can always draw them. ≈ $0.001–0.002 a try.
- `src/base/api/ai.ts` (new): `aiStatus()`, `aiCall()`, `aiWhyNot()`, `aiFileOf()` — pictures shrunk to a ≤1200 px JPEG and a PDF turned into a JPEG of its first page in the browser before they travel (`PdfPaper.tsx` now exports `pdfjs()`).
- `pages/billing/flows/BillingFlows.tsx` + `.css` (`AiImprove`, `AiProposal`, `.bpai-*`): "Improve with AI" in the editor's header (dark pill, lime spark). The pop-up: what to change (+ ready-made asks), what it takes into account (layout, colour, font, language, texts, e-mail), drop zone for an invoice of yours / logo / brand pictures (up to 3, previews), the € left this month; "Make two proposals" → **Close to yours** and **A fresh take**, each with Claude's reason, the real PDF, colour / layout / font / language / e-mail chips and the e-mail with sample values; "Use this one" fills the editor (Save to keep), "Change the request", "Two more". Off / over the limit: the reason and the button disabled.

### 2026-11-30 01:10 · Enterprise · Marketing campaign report: which template was sent, each person's e-mail, one-line header, close campaigns
- files: src/components/pages/contacts/ContactExport.tsx, src/components/pages/contacts/MarketingOverview.css, sql/168_mk_campaign_template_close.sql
- DB (168, applied in Supabase): marketing_campaigns.template_id (uuid → mk_templates, on delete set null), template_name (text), closed_at (timestamptz). Old campaigns backfilled where the subject + body (or a single same-subject template) matched. Additive only.
- Composer remembers the template a campaign was started from (template_id/template_name on save). Report: header is one line (back · icon · name + status · facts · actions); first fact "Template: <name | Written here>" opens the e-mail; "From" and the date drop out on narrower screens.
- Recipients: the name opens that contact (/contacts with focusContactId, Back returns); a trailing button shows the e-mail that person got (their merge fields) and its template. Campaign URL param ?campaign=<id> (browser Back).
- Close / Reopen: closing stops queued sends of a running campaign (skipped "Closed", status cancelled) and sets closed_at; closed campaigns leave "All" and live under a new "Closed" filter; tracking polling stops for them.
- tags: DB · PORT? (Base has no marketing module — likely n/a)
- deploy: SQL applied in Supabase · written to the Mac · user to commit

### 2026-11-30 — AI for companies: switched on per company by the superadmin, with a monthly € limit (Base chat, asked by the user — touches SuperAdmin)
- **DB (applied)** `src/base/sql/169_base_ai_access.sql`: `ai_platform` (one row: € per $, Claude price list per model prefix — Anthropic's list prices Nov 2026, your monthly platform budget, default model), `ai_tenant_settings` (per company: `enabled` — **off by default, no row = off** — and `monthly_limit_eur`), `platform_ai_usage.cost_eur` (priced on insert by trigger `ai_usage_price` from `ai_platform`; old rows priced once), `ai_allowance()` (the signed-in user's company: allowed / reason off|limit / limit / used / left — this calendar month, Madrid time), `ai_month_spend()` (superadmin: every company with its switch, limit, € used, calls, tokens, last use), `ai_price_eur()`, `ai_month_start()`. RLS: superadmin all; a company reads its own settings row.
- **Edge function `ai-gateway` (new, DEPLOYED by Base, v1)** — source `supabase/functions/ai-gateway/index.ts`: `status` (allowance, has_key, model) and `test` (superadmin: a tiny Haiku call to check the key). The AI features of Base go through it from now on (first one next: Billing › Improve blueprint with AI): it checks `ai_allowance()` before every call and meters every attempt into `platform_ai_usage`.
- **Gate in the existing AI functions** (402 `{ error, code: "ai_off" | "ai_limit", allowance }` when the company may not use AI): `supabase/functions/site-ai/index.ts` (new home of Base's website builder source; `src/base/requests/site-ai.index.ts.txt` kept in step) and `supabase/functions/proposal-ai/index.ts` (Enterprise's — only the gate added after the key check). **NOT DEPLOYED yet**: the user deploys site-ai and proposal-ai (until then they keep working for every company).
- **SuperAdmin › AI** (new tab, `src/components/pages/superadmin/SuperAdminAI.tsx` + `.css`; `SuperAdminHome.tsx`: `Tab` + NAV entry + one render line): KPIs (spent this month vs your platform budget, companies with AI, calls, Claude connected / no key), "Connect Claude" steps when the key is missing, Test the connection, Companies (switch on/off — on with no limit starts at 10 € —, monthly limit in €, used this month with a meter that turns amber at 80 % and red at 100 %, calls, last used), Latest calls (company, feature, model, tokens, €), What a call costs (platform budget, $→€, default model, editable price list).
- Enterprise: nothing to do unless you want your AI features (proposal-ai) to show "AI isn't switched on for your company" nicely — the function already answers 402 with a readable `error`.
- SQL numbering: Base's 164 / 164b / 165 / 165b registered; Base's 166 renamed **168** (`168_base_invoice_expected.sql`, 166 and 167 are Enterprise's).

### 2026-11-30 00:55 · Enterprise · Contracts: renewal tied to the contract's length (or a set length); "Create contract" says what's missing; Tickets' Project list fixed
- files: src/components/pages/sales/extras/contractsApi.ts, ContractTermsForm.tsx, ContractView.tsx, salesReportEngine.ts (same folder), src/components/pages/settings/ContractTemplates.tsx, src/components/pages/homepage/shared/HomeTodo.tsx
- No SQL needed: 131_contracts.sql (contract_templates, tracking_contracts), 136 (contract_groups), 27 and 122 are all in; an insert into contract_templates as a normal user works. The "can't create" was the Create button greyed out while the name (in the window's header) is empty — it now stays on and, if the name is missing, says so and puts the cursor in the field.
- ContractConfig.renewWithTerm (in the JSON config, no column): on (default, and for older contracts) = each renewal is as long as the length the contract was signed for; off = it renews for `renew` (a set length). `renewTermOf()` gives the renewal length; contract figures (renewal date / amount), the contract view, the template card and the reports (renewYears) use it. Settings › Catalog › Contracts and a deal's contract: Renewal › "Renews for: Its own length | A set length".
- Tickets & Tasks: the Project picker / names were always empty — the directory asked for projects.name, a column projects doesn't have (400 on every load). Projects are now named "<client> · <service> · <kick-off month>".
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-30 — Base Billing › Workflows: blueprint editor wider; ready-made "How to pay" and legal texts
- `pages/billing/flows/BillingFlows.css`: the blueprint pop-up as wide as the screen allows (up to 1860×960; rail 210px, form and preview share the rest 1:1; icons-only rail under 1440px); the invoice preview fits the whole page by default (Page / Width toggle), the e-mail card up to 680px.
- `pages/billing/flows/BillingFlows.tsx`: Texts › How to pay and Footer get ready-made lines (`QUICK_PAY`: transfer, before the due date, direct debit, card or transfer; `QUICK_LEGAL`: company register, data protection, late payment, reverse charge, VAT exempt) — appended to what's there; a note that the footer prints up to 3 lines.
- `pages/billing/flows/flowsApi.ts`: `QUICK_PAY`, `QUICK_LEGAL` (ES / EN).

### 2026-11-30 — Base Billing › Workflows: the blueprint editor is a pop-up like the others
- `pages/billing/flows/BillingFlows.tsx`: `BlueprintEditor` now uses the shared `Wizard` card (as the issuing company / workflow pop-ups): steps rail with progress, the question in the middle (variables fixed under it), the dark side panel with **What the client gets** — Invoice (the real PDF as a page thumbnail; Full size opens it, PDF downloads it) / E-mail (the mail card, Example / Variables). Back / Next / Create in the footer. The old full-screen `Drawer` is gone (no other user).
- `pages/billing/flows/Guided.tsx`: `Wizard` takes `className` and `below` (a fixed area under the question's scroll).
- `pages/billing/flows/BillingFlows.css`: `.gw.is-bp` (1420×900, side 340–400px), `.bp-*` preview styles; the `.bf-bp2-*` full-screen styles removed.

### 2026-11-30 00:45 · Enterprise · Browser Back returns to the panel you were in (company, contact, deal, client, account, project, ticket)
- files: src/components/framework/urlPanel.ts (new), src/components/pages/companies/CompaniesPage.tsx, src/components/pages/contacts/ContactsPage.tsx, src/components/pages/sales/sales/SalesPage.tsx, src/components/pages/clients/ClientsPage.tsx, src/components/pages/projects/ProjectsPage.tsx, src/components/pages/homepage/shared/HomeTodo.tsx
- `useUrlPanel(param, id)` keeps what a page has open in its own address on the SAME history entry (history.replaceState, router state untouched): /companies?company=…, /contacts?contact=…, /sales?tracking=…, /clients?client=… (drops &contract/&products/&project when it closes), /success?account=…, /projects?project=…, /tickets?ticket=…&kind=task|inbox. Going on to another page leaves it there, so Back lands on that page with the panel open again; each page opens what its address asks for when it mounts (`urlParam`). Closing the panel takes it out. A reload keeps it open too. Nothing is written once the route has changed (a page still animating out never touches the next page's entry).
- The older history-state hand-over (panelCompanyId / panelContactId) is kept and now keeps the address's query; SalesPage's "?new=1" clean-up keeps the router's history.state (it was wiped with null).
- tags: PORT? (src/base has its own copies of these pages)
- deploy: written to the Mac · user to commit

### 2026-11-30 00:25 · Enterprise · Company panel › New contact: drop-down lists close by themselves
- files: src/components/pages/companies/CompaniesPage.tsx
- MultiChoice (multi-select custom fields, e.g. "Interested in") and RelPicker (the company's types): picking one now closes the list (it stayed open over the fields below — Street, Number, City — and the next click landed on an option); Tab or moving to another field closes it too; options and chip ✕ are out of the Tab order (Tab used to walk into the list, and typing then ticked options). Click or type to add another.
- PlaceInput (street / city look-up): a look-up that fails no longer leaves "Looking…" open under the field.
- tags: PORT? (src/base has its own companies page)
- deploy: written to the Mac · user to commit

### 2026-11-30 — Base Billing › Workflows: address autocomplete, the blueprint editor redone, styled e-mail, breakdown variables
- `pages/billing/flows/Guided.tsx` (issuing company, step Address): Companies' `AddressFields` (street / town suggestions, postal code → town and province); the entity keeps one `street` line (street + number + details joined; split back with `splitStreetNumber` on open). The flow wizard's mail preview shows a styled blueprint's written message.
- `pages/billing/flows/BillingFlows.tsx` + `.css` (`BlueprintEditor`, `.bf-bp2-*`): whole screen — steps rail (icons only < 1500px), the form (wider, scrolls on its own), the preview always on the right (the real PDF; for the e-mail an iframe with the sample invoice's values, or the variables as chips). Texts and E-mail have a **variable palette** (Invoice · Client · Your company · Services · Products · Everything) that inserts into the last field used, and **ready-made sentences** ("Explain the hours / the products / everything"). E-mail **Plain** or **Styled** (branded card in the accent colour, optional invoice-summary box): styled keeps the text in `design.mail_text` and saves the generated HTML (table layout, inline styles, `{{fields}}` left in) in `email_body`.
- `pages/billing/flows/flowsApi.ts`: `PdfDesign.mail_style / mail_text / mail_summary` (optional, in the design jsonb — no SQL); `VAR_GROUPS` (MAIL_VARS = its flat list), `QUICK_TEXTS`, `sampleVars`, `styledMailHtml`, `fillSample`.
- **Edge function `supabase/functions/billing-flows/index.ts`** (Base edit, Enterprise path untouched): new variables in the PDF texts and the e-mail — `hours_total, services, work_days, work_breakdown, units_total, products, shipped_dates, delivered_dates, products_breakdown, breakdown` (from `calendar_entries.invoice_id`: hours by service + days; shipments: sent / delivered), plus the same unified names in both (`issuer, issuer_email, issuer_phone, issuer_website, invoice_number, invoice_total, first_name, period`). Old names kept. Line breaks in values become `<br>` in HTML bodies. Invoices with nothing logged on them get them empty. **NOT DEPLOYED yet** — the user deploys: `npx supabase functions deploy billing-flows --project-ref eloadnqjcrvdnvdcoqap`.

### 2026-11-30 00:10 · Enterprise · Partners: only real partner types count (246 → 30); a partner side in the company panel
- files: src/components/pages/companies/CompaniesPage.tsx, src/components/pages/companies/companiesApi.ts, src/components/pages/companies/CrmModern.css, src/components/framework/LineCalcModal.tsx
- DB (data only, Konsolidator tenant): crm_options.is_partner switched OFF for "2. Potential Partner Portugal", "3. Potential Partner Spain", "4. Potential Partner Italy", "5. Pot Partners LATAM", "999. Lost - Partner", "Lost Partner" (77_partner_tag.sql had switched on every type called "…partner…"). Partner types now: Partner, 6. Partner Portugal, 7. Partner Spain, 9. Partner LATAM → 30 partners (were 246). Companies keep all their types; nothing deleted; reversible from Settings › Companies page.
- Everywhere partners show reads the same list (`partnerList()`: settings count, deal-line partner in the calculator, "Client or partner" on tickets / tasks, "…partner…" dropdown fields), so all follow.
- Company panel › Company information › Partner (new `PartnerBlock`): a partner shows what it usually takes on a deal line (% / €, `partner_rates` general rate — editable again; the calculator starts from it) and the deals where it is the partner on a line (`listPartnerDeals`); any other company gets "Brought by partner" (companies.partner_id, saved with the company; a deal line then suggests it).
- Calculator: a line whose partner is no longer typed as one shows that company's name ("· no longer a partner type"), not "Partner (no longer tagged)" (Excelia, typed "Lost Partner", is on deal lines).
- tags: DB / PORT? (src/base has its own companies page and LineCalcModal)
- deploy: written to the Mac · data change applied in Supabase · user to commit

### 2026-11-29 — Base Calendar → Outlook / Google: only the notes go in the event
- `api/outlookSync.ts` (`syncCalendarEntry`): no more details table (type of work, client, project, phase, tasks, role, billable, client people, contact, team, status) nor the older loose fields (`workType`, `client`, `project`, `phase`, `tasks` — the `outlook-sync` function builds the table from those when `details` is empty). The event carries the subject, time, attendees, location / Teams and the entry's optional **notes** only. Queries it no longer needs dropped.
- `api/calendarPush.ts` (`eventFor`, Google): the description is the optional notes only (no "Work · client", "Billable", "With:", "Logged in Next").
- Reason: an invited client could read how the entry was set up. Existing events change on their next sync (any edit of the entry). The `outlook-sync` function still adds its one-line footer "Synced from the CRM calendar" (shared function, left as is — Enterprise's call).

### 2026-11-29 23:40 · Enterprise · Calendar → Outlook / Google: the event carries only your notes (no summary of the entry)
- files: src/components/api/outlookSync.ts, src/components/api/calendarPush.ts, src/components/pages/sales/sales/salesApi.ts, src/components/pages/calendar/BookingModal.tsx
- `entryInvite()` no longer puts a details table (type of work, client, project, phase, tasks, role, billable, people, team…) in the event: details empty, and the legacy fields (workType / client / project / phase / tasks) empty too, since outlook-sync builds the same table from them when no details come. The body is the entry's notes only. Google: description = the notes only (no details, no "Teams link…" / "Logged in Next" lines; Next still finds its events by extendedProperties.nextEntry).
- Deal meetings (`syncMeetingToOutlook`): body = the meeting's note only (no Meeting / Deal / Client rows); the subject is sent explicitly, the same as outlook-sync used to make it.
- Booking window: the "In the calendar invite — tap to hide or show" chips are gone (calendar_entries.outlook_hide is no longer read or written; column kept).
- Outlook still adds its small grey "Synced from the CRM calendar" line (outlook-sync, not deployed here): it is how Next tells its own events from Outlook's.
- tags: PORT? (src/base has its own copies of the calendar / salesApi)
- deploy: written to the Mac · user to commit

### 2026-11-29 — Base Billing: company logos as big as in Orbit
- `pages/billing/BillingModern.css`: a logo's picture now fills ~78% of its circle (padding 11%, was 18%: 28px in a 36px mark, as Orbit's `.co-avatar.has-logo img`), Orbit's ring and soft shadow, 6px corners on the picture. Applies to every Billing logo (lists, cards, the opened row).

### 2026-11-29 23:30 · Enterprise · Tickets & Tasks: the "new task / ticket" e-mail redone for every mail app; its link opens the task itself
- files: src/components/pages/homepage/shared/HomeTodo.tsx, src/components/pages/homepage/shared/TicketsModern.css, src/components/routes/AppRoutes.tsx
- The notice e-mail (`ticketNoticeEmail`): head with charset / viewport / light colour scheme, a hidden preview line, tables with bgcolor, the font on every cell (Outlook for Windows fell back to Times), a "bulletproof" button (the coloured cell is the button) and the plain link under it ("Button not working? Open this link").
- The link: `ticketLink(id, isTask)` → `<live site>/tickets?ticket=<id>&kind=task|ticket` (was without kind; the WhatsApp notice uses it too). The Tickets page, when the linked one isn't in the list it loaded (resolved long ago, say), opens it by itself (TicketDrawerById); one that can't be read says so ("deleted, or not shared with you") instead of showing nothing.
- KERNEL (AppRoutes › LoginRoute, backwards compatible): when a session turns up while on /login, it now goes back to the page you were opening (np-return-to, as the sign-in already did) instead of always /home.
- tags: KERNEL / PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 — Base Billing: ticks centred for real; Logged opens right
- `pages/billing/BillingModern.css`: the tick sat top-left in its circle because `.bz-cl > span` (Billing.css) makes every span in the name cell a column flex — `.bz-cl > span.bz-check` is a grid again, svg centred (row and header).
- `pages/billing/BillingPage.tsx` (Logged): switching Products → Hours reset the grouping to "By person" without saving it, so a reload opened Hours grouped "by product" (a broken table until you switched modes). The stored grouping is now checked against the mode on open (`groupFits`), and the reset is saved. A stored header filter / sort on a column the mode doesn't have (e.g. Delivered) is ignored instead of applied.

### 2026-11-29 23:20 · Enterprise · Tickets & Tasks: pinned rows lead the whole list; the Inbox no longer downloads every e-mail body
- files: src/components/pages/homepage/shared/HomeTodo.tsx, src/components/pages/homepage/shared/TicketsModern.css
- List: a pinned row now goes to the very top of the list (highlighted, no heading of its own), not just the top of its due group — pinning one under "Later" / "No due date" looked like nothing happened. The board keeps them on top of their own column. A pin made while your saved pins are still loading is no longer overwritten when they arrive.
- Speed: the Inbox list was read with `select *` — 300+ e-mails with their HTML bodies, 12–24 MB per visit, read 2–3 times on every open. It now reads every column but `body_html`; an e-mail's body is read when you open it (`loadMailBody`, kept for the session; the preview text shows meanwhile). Segment / rule "body contains" tests on the Inbox list now look at the preview text only.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 — Base Billing lists in Orbit's look; the tick lives on the logo
- `pages/billing/BillingModern.css`: rows 58px, round marks 36px, names 14px (as Companies / Contacts). The row tick (round, lime when on) sits on the logo: it shows on hover, on picked rows and on every row while something is picked (the logo fades) — no column of its own. Header tick over the marks' column, the label in line with the names. Header labels never clip (whole words, arrows hang to the right).
- `pages/billing/BillingPage.tsx`: Invoiced and To invoice lists centred (head + cells), like Logged; BzList marks `has-check` / `is-picking`. The client/person split colours (`SEG`) are Next greens and limes only.

### 2026-11-29 23:10 · Enterprise · Tickets & Tasks: pinned ones stay in their own column / group, on top and highlighted
- files: src/components/pages/homepage/shared/HomeTodo.tsx, src/components/pages/homepage/shared/TicketsModern.css
- Replaces the separate "Pinned" group / row of 23:00: a pinned ticket or task now leads its own board column (stage) or list group (Overdue, Today…), newest pin first, and is highlighted — cards get a lime ring and wash with a "Pinned" pill in the corner, rows a lime wash with a lime left edge. Pin / unpin, the P key and the selection bar's Pin are unchanged.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 — Base Billing › Invoiced: picking several, and a bottom bar to act on them
- **DB (applied):** `sql/166_base_invoice_expected.sql` — `invoices.expected_date date` (nullable, additive): when the client said they'll pay.
- `pages/billing/billingApi.ts`: `Invoice.expected_date` (loaded); `markPaid(ids, date|null)` (sent → paid on a date; null: paid → back to sent), `setExpectedDate(ids, date|null)`.
- `pages/billing/BillingPage.tsx`: ticks pass the click — plain / ⌘ / ctrl toggles one, shift fills the range from the last one picked (taking that one's state); on a row ⌘ / ctrl / shift-click picks instead of opening. The lime "N selected · Export XML · Clear" strip is gone: the shared `BulkBar` (as in Contacts / Companies) with Export XML, Mark as paid (a date; "Clear it" = back to unpaid) and Expected payment (a date; "Clear it" = as due), only on the invoices it applies to (says how many were left). Due shows "expected 12 Jan" instead of "in Nd / Nd late" when set; new list field / column "Expected payment". No delete in the bar (on purpose).
- `pages/billing/BillingModern.css`: ticks centred (svg as a block, tick drawn in the middle), no text selection on shift-click, the "expected" pill.
- `pages/companies/CompaniesPage.tsx/.css` (shared): `BulkBar` takes an optional `note` (a figure after the count — Billing shows the amount) + `.bk-note`. Contacts / Companies unchanged.

### 2026-11-29 23:00 · Enterprise · Tickets & Tasks: pin tickets / tasks to the top
- files: src/components/pages/homepage/shared/HomeTodo.tsx, src/components/pages/homepage/shared/TicketsModern.css
- A pin on every row (shows on hover, stays when pinned), on every board card, in the selection bar (Pin / Unpin the picked ones) and the P key. Pinned ones (newest pin first) lead the list as a "Pinned" group, and ride in a "Pinned" row above the board's columns (each card shows its status; drag one onto a column to change it). Filters still apply.
- Pins are per person, kept in `profiles.prefs["desk.pins"]` (no SQL), shared live by every desk on the page (`desk-pins` event).
- tags: PORT? (src/base has its own HomeTodo copy)
- deploy: written to the Mac · user to commit

### 2026-11-29 22:50 · Enterprise · Tickets & Tasks: opens faster, and shows it is loading instead of zeros
- files: src/components/pages/homepage/shared/HomeTodo.tsx
- The counts, "Mine" and the empty state need to know who you are (the directory). Tickets usually arrived first, so the page showed "Tickets 0 · Tasks 0 · No conversations waiting on you" until the directory came. Now the desk keeps its loading state (skeleton rows, dots on the counts) until both have arrived; if the directory fails it falls back instead of loading forever.
- Faster: `loadTickets()` now shares one read among callers at the same moment (the page read every table twice on open) and keeps the last result (`ticketsNow()`), so the desk opens again at once and refreshes behind; the same for the directory (`directoryNow()`) and the Inbox (`inboxNow()`). All of it is cleared on sign-out. `loadDirectory()` asks for the session, the people/clients/projects and the search check all at once (was one round trip after another). The Inbox's sender → contact lookup uses an exact `in("email", …)` instead of one `ilike` per address (2.4 s → a quick read; addresses are stored lower case).
- tags: PORT? (src/base has its own HomeTodo copy)
- deploy: written to the Mac · user to commit

### 2026-11-29 — Base Billing › Logged: the opened row's table runs day 1 first
- `pages/billing/BillingPage.tsx` (TimeDetail): Entries now go oldest day first, the same way as the month chart beside it (a header's sort still overrides).

### 2026-11-29 — Base Billing › Logged: the opened row nearly full screen, the month top to bottom
- `pages/billing/BillingModals.css`: window `100vw-24px` × `100vh-24px`; body in three columns — figures + pickers (270–310px), the month (260–320px), Entries (rest, full height). The month is one row a day: day + weekday, a bar (invoiced green / to bill lime) that grows in on open (staggered), the amount; weeks split on Mondays, weekends hatched, today marked, hover tints, the picked day in ink. Narrower set of table columns between 1101–1440px.
- `pages/billing/BillingPage.tsx` (TimeDetail): the vertical month replaces the bars; hovering a day highlights its rows in the table and scrolls the first into view; hovering a row lights its day. Footer: busiest day, "Every day" when one is picked.

### 2026-11-29 22:40 · Enterprise · Customer success › Upsells: Pipeline / Matrix switch in the page header
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- The Pipeline / Matrix choice moved from the Upsell planning card to the page header (next to the title), as one sliding switch (`.csa-upv`); the card keeps only the "€…/yr open" figure.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 — Base Billing › Logged: the opened row filters from its column headers
- `pages/billing/BillingPage.tsx` (TimeDetail): the To bill / Invoiced and delivery segments, the filter chips and "Invoice these N" are gone (invoicing happens elsewhere). The table's headers (Day, Client/Person, Work/Product, Delivery, Invoice, Hours/Units) are `ColumnHead`s on a local FView: sort + filter like every list. Header filters count everywhere (figures, pickers, bars); a header sort orders the table flat. "Clear filters" in the table head when anything narrows it.
- `pages/billing/BillingModals.css`: segment / chips / invoice-bar styles removed; `body:has(.bzt3) .ch-menu { z-index: 3200 }` so the header menus open above the window; wider number column.

### 2026-11-29 22:30 · Enterprise · Customer success › sequences "On set dates"; "Send again" asks now / new timing / copy; saved audience always offered in step 1 — SQL 167
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css, src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/useClientsData.ts, sql/167_cs_start_dates.sql (new)
- **DB** SQL 167 (applied): cs_sequences.start_mode may be 'dates' (check widened). `cs_next_date(audience, from)` (07:00 UTC on each audience.dates "YYYY-MM-DD"; audience.dates_yearly default true repeats month/day yearly; 29 Feb → 28 Feb). Trigger `cs_runs_on_dates` (before insert/update on cs_sequence_runs): a client joining a 'dates' sequence or starting a new round (back to node 0) waits for the next date; none left → done. Trigger `cs_seq_dates_moved` (after update on cs_sequences): dates changed → waiting runs move. cs-engine unchanged (v12): the DB sets next_at. Tested in a rolled-back DO block.
- Editor › Timing: third option "On set dates" — add days with a date picker, chips (day · month), Every year switch, the next 4 sends listed; saved with repeat = true; "At the end" says it waits for the next date. Works with "Only once a client has gone quiet".
- Report › "Send again" (campaigns and sequences) opens a choice: Send it now (copy + the usual double confirm), Choose when it goes out (a recurring copy opened on the Timing step, campaigns preset to set dates), Just make a copy. New editor prop startStep.
- Step 1 "Use a saved audience" is always shown (disabled with a hint when none is saved).
- tags: DB · PORT?
- deploy: SQL applied in Supabase · written to the Mac · user to commit

### 2026-11-29 — Base Billing › Logged: the opened row redone (c)
- `pages/billing/BillingPage.tsx` (TimeDetail): Next colours only. Left: a pine hero (total + invoiced / to-bill meter), two tiles, and the pickers (`Picker`): every option listed while they fit; once they wouldn't (measured with a ResizeObserver), a multi-select dropdown with search. Client/person and service/product filters are now multi-select (Sets).
- Right: the month bars split invoiced (green) / to bill (lime) with a legend; one plain table (Day · Client/Person · Work/Product · Delivery · Invoice · Hours/Units), the day written once per group, vertical scroll only. Filter chips + "Invoice these N" in one bar.
- `pages/billing/BillingModals.css`: old bzt2 body styles replaced by `.bzt3-*` (header styles kept).

### 2026-11-29 22:05 · Enterprise · Customer success › E-mails: Audiences (saved, or made from a sent campaign) usable in campaigns; list columns centred — SQL 166
- files: src/components/pages/clients/CsAudiences.tsx (new), src/components/pages/clients/CsAudiences.css (new), src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css, src/components/pages/clients/ClientsPage.tsx, sql/166_cs_audiences.sql (new)
- **DB** SQL 166 `cs_audiences` (applied): id, tenant_id (set_tenant_id trigger, RLS tenant_all), name, description, kind 'rules' | 'people', rules jsonb (same shape as cs_sequences.audience), members jsonb [{client_id, email, name}], source_sequence_id → cs_sequences (set null), source_filter jsonb, created_by/at, updated_at. Additive only.
- E-mails › view menu › **Audiences**: cards (people / clients / saved), New audience by rule (priority, health, type, clients) with today's reach, Rename / Edit / Delete, "New campaign" to that audience.
- A sent campaign / sequence's report › **Create audience** (under To update): who = got it / opened / didn't open / clicked / didn't click / replied / didn't reply / automatic reply / didn't arrive (any / all), which e-mail of the flow, version, date range (of the action or of the send), clients, leave out "To update" addresses, save as these people or their whole clients; live list on the right; custom name.
- Campaign editor › step 1 (Audience): "Use a saved audience" drop-down — copied into the campaign's own audience (cs_sequences.audience gets audience_id / audience_name for the label; people lists become picked clients + every other address switched off, recipients "all"). cs-engine unchanged. Note: a person in a list whose address isn't among their client's contacts any more isn't sent to.
- Campaigns & sequences list: figures, From and their titles centred under each column.
- tags: DB · PORT?
- deploy: SQL applied in Supabase · written to the Mac · user to commit

### 2026-11-29 — Base Billing › Logged: the opened row is wider and full height
- `pages/billing/BillingPage.tsx` (TimeDetail): body split into `.bzt2-side` (figures 2×2, main figure + "% on an invoice" full width; By client/person card with facet chips) and `.bzt2-main` (month bars card + Day-by-day list card).
- `pages/billing/BillingModals.css`: modal `min(1440px, 100vw-40px)` × `100vh-40px`; side 300–340px + main 1fr; taller bars (`clamp(110px,16vh,170px)`); day list flows in 2 columns (380px min, `break-inside: avoid`) and scrolls inside its card; single column under 1100px.
- Hours and Products both. No DB, no Enterprise files.

### 2026-11-29 21:55 · Base · Billing › Logged › Products: delivered / on the way, and "Invoice these"
- **Products list**:
  - New **Delivered** column ("8 u of 16 u" with a bar: delivered green · on the way indigo · untracked grey). It is added after Units automatically in Products.
  - An optional **On the way** column (Columns).
  - Phases come from `shipments.entry_id` → status (`phaseOf`, api/shipmentsApi), loaded per month in batches of 200.
  - `TimeCtx.ship(e)`; `TimeRow.delivered/onWay`.
- **Opened row (products)**:
  - A second segment **Delivery: All / On the way / Delivered** (with amounts), combined with every other filter.
  - Each shipment has a badge (Delivered / On the way / Returned / No tracking). The third figure becomes "X delivered · Y not yet".
- **"Invoice these"** (hours too): when the shown, not-yet-invoiced entries all belong to one client and you have narrowed the list, a dark button makes a draft invoice from exactly those (`newInvoice(clientId, entries)` → the invoice editor). Example: only what was delivered and not billed.

### 2026-11-29 21:40 · Base · Billing › Logged: modern month pill + picker; the opened row (Time detail) rebuilt and fully interactive
- **Month** (`MonthPick` → `.bz-mp`):
  - A pill in the header: ‹ [calendar · Nov 2026] ›. The arrows move a month (never into the future). It turns lime when it isn't this month.
  - The picker is a white card: the year with arrows, months in a 4×3 grid (the current one has a dot, the picked one is green), and "This month" / "Last month".
  - The label hides below 1720px, and the arrows below 1440px. The old `.bz-cal` styles are no longer used.
- **Time detail** (`TimeDetail` → `.bzt2`, `BillingModals.css`), 1040px wide, columns that scroll on their own:
  - **Figures** (dark first tile; % invoiced with a bar) count only what's shown.
  - **The month as bars**: one per day, stacked by client/person colour. Click a bar to filter that day.
  - **Left**: By client / By person as rows with bars. Click one to filter; the others dim. Below it is a second cut as chips (new `facet` prop):
    - hours: By service (not in the service view);
    - products: By product, or By person in the product view.
  - **Right**: Day by day with an All / To bill / Invoiced segment (with amounts), lime chips for the active filters (× each, "Clear all"), and an empty state with "Clear them".
  - Every filter recomputes the others, so each list shows what's left to pick.

### 2026-11-29 21:20 · Enterprise · Customer success › E-mails: campaigns & sequences filtered from column headers; lit cards no longer cut
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- CsCampaignBoard: the column titles (Campaign / sequence · Sent · Opened · Clicked · Replied · From) are the standard ColumnHead menus (sort + filter: name, type, status; sent + last sent date; open / click %; replies; sender), in the list and as a header bar over the cards. "x of y · Clear" when filtered. Default order unchanged (what's going on first).
- Cards light up with a lime ring instead of lifting, and the grid has room around it, so hover is never clipped at the sides or top.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 21:15 · Base · Settings grouped as the menu (Orbit, Growth, Billing); "Auto · 1 Dec" moved to Settings › Billing
- **Billing header**: the "Auto · 1 Dec" button (When invoices are made) is gone. Actions › Automatic invoices now opens Settings › Billing (`navigate("/settings", { state: { settingsView: "billingpage" } })`). The modal and its state were removed from `BillingPage.tsx`.
- **`AutoInvoiceModal.tsx`**: new `embed` prop renders the same panel inline, without a window, and Save doesn't close it. It is wrapped in `.bzi-backdrop.is-embed` so its scoped styles still apply. New `AutoInvoiceSettings()` loads settings, unbilled work, clients and catalog itself. It now imports `Billing.css` and `BillingModals.css`.
- **Settings home › Pages**: one tile per menu page:
  - **Calendar**.
  - **Orbit**: opens its first page you can open — Companies · Contacts · Clients · Projects.
  - **Growth**: Customer success · Marketing.
  - **Billing** (new view `billingpage`): sections *Automatic invoices* (the embedded panel) and *Security* (the `management` page, since Billing in the menu is that page). `mgmtpage` (deep links / state) now opens `billingpage`.
- **The group's switch**: `SettingsHubCtx` (exported from `CompaniesPage.tsx`) lets SettingsShell show a pill under "‹ Settings" (ORBIT: Companies | Contacts | Clients | Projects; GROWTH: Customer success | Marketing). It lists only the pages you can open, and appears only when there are 2 or more.
- "Plan & billing" (Next's own subscription) is renamed **Plan & subscription** so it isn't confused with Billing.

### 2026-11-29 21:05 · Enterprise · Customer success › account Overview: the state editor, simple again
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Replaces 20:55's three blocks with four slim rows (40 px): Health as a tinted segmented pill + "Why?" drop-down on the same line (only when not Healthy), Note (only when not Healthy), Priority as a tinted segmented pill (click again to clear), Owners as small chips (primary in lime, star / remove) + a round "+". About half the height of 20:55.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 20:55 · Enterprise · Customer success › account Overview: the state editor redesigned
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Opening Health · Priority · Owners (Edit) now shows three soft blocks: Health as three described tiles (Healthy / Watch / At risk, tinted ring + check on the chosen one, "Updated …"), with "Why" as reason chips and a note line when it isn't Healthy; Priority as three cadence tiles (HIGH 30 d / MEDIUM 60 d / LOW 90 d, click again to clear); Owners as people cards (primary ringed in lime, "gets the tasks", star / remove on each) + "Add someone". Same functions as before (setHealth, setPri, makePrimary, toggleOwner).
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 20:50 · Base · Billing › Logged: group + Hours/Products in the header, centred columns, modern "By client" chart
- **Header** (`BillingPage.tsx`):
  - New `GroupPick`, a drop-down built on To invoice's `.bz-stp`: "One row per" By person / By client / By service (hours) or By product (products), with counts.
  - A sliding **Hours | Products** pill (`.bz-hp`).
  - The row of chips and the segment under the figures are gone, which frees vertical space.
  - Responsive: Filters and Views become icons below 1800px. The pill shows icons only below 1500px. Below 1440px the group shows just its icon and count, and the search is narrower.
- **List**:
  - `BzList` gets `center` (every column but the first centred, head and cell) and `colW` (per-list widths).
  - Logged uses both via `TIME_W`, so the heads no longer get cut ("Unida…", "V…").
  - Row icons (product / service) are centred in their circle: `.bz-cl > span` was a column flex.
- **"By client / By person" chart**:
  - A rounded stacked bar with 3px gaps and soft gradients, its length scaled against the biggest row.
  - Under it, the top two names with their figure, plus "+N".
  - The `SEG` palette is now one calmer family.
- Invoiced and To invoice lists are unchanged (they don't pass `center`).

### 2026-11-29 20:40 · Enterprise · Fix: "Last contact" read only the first 1000 contacts of the history (Customer success + Management home)
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/homepage/management/ManagementHome.tsx
- client_contacts_log has ~5.900 rows; a plain select returns only the API's first 1000, unordered, so many clients showed "Never" or an old date although their contacts (e.g. Bridge for Billions: campaign e-mails on 18 and 28 Nov) are in the table. New local allContactLogs(cols): reads newest first, page by page, until empty. Used for the CS accounts (last contact, history) and the Management home "last contact" list. No data changed.
- tags: PORT? (any Base page that reads client_contacts_log without a client filter has the same 1000-row cap)
- deploy: written to the Mac · user to commit

### 2026-11-29 20:30 · Base · Fix: "Delivered" loop · Companies › Contacts column centred · demo data for Billing › Logged › Products (165b, applied)
- **Fix (WorkModal)**: the "auto-tick the only shipment on its way" effect gave `setPicked` a new array every time. Because `clientWay` depends on `picked`, it looped ("Maximum update depth exceeded"). It now keeps the same array when the ticks don't change.
- **Companies list**: the Contacts column is a fixed 104–120px track. Its head and its count are centred, and the arrow hangs to the right of the count (`CompaniesPage.tsx/.css`).
- **Demo data `src/base/sql/165b_brazo_logged_demo.sql`** (Brazo only, ran once):
  - Every demo shipment got its calendar **Shipment** entry: by its owner, on the day it left, product × qty × price, and linked to its invoice. `shipments.entry_id` set.
  - Deliveries since 1 Sep got a calendar **Delivered** entry (`delivered_entry_id` set).
  - 6 new shipments on 23–28 Nov by different people, **not invoiced yet**. 4 are delivered (with a Delivered entry the next morning), 2 are on the way.
  - ~60% of the product invoices are marked `source = 'auto'`.
  - November now has 20 Shipment entries (14 invoiced) and 12 Delivered.

### 2026-11-29 20:15 · Enterprise · Customer success › Accounts list: "Last contact" centred
- files: src/components/pages/clients/CsModern.css
- The ring + text block has the same width on every row and sits centred under the column title, so the rings line up in one column whatever the text length.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 20:10 · Base · Product tracking: Calendar "Delivered", client › Tracking, Billing "Time" → "Logged" (SQL 165, applied)
- **SQL 165 `src/base/sql/165_base_shipment_entries.sql`** (additive, applied): `shipments.entry_id` (the calendar Shipment that sent it) and `shipments.delivered_entry_id` (the calendar entry that marked it delivered), plus indexes.
- **New `src/base/api/shipmentsApi.ts`**:
  - Phases for now: **Sent** (in_transit / out_for_delivery / exception / not sent yet), **Delivered**, and **Returned** (returned / cancelled).
  - `loadClientShipments`, `loadOnTheWay`, `syncSentFromEntry`, `dropSentForEntry`, `markDelivered`, `undoDelivered`.
- **Calendar › log** (`WorkModal.tsx/.css`):
  - A **Shipment** now also creates its shipment as Sent: number SHP-YYYY-NNNN, client address, default warehouse, a line, a timeline step, and a −qty stock move. Its last step has optional **Carrier** and **Tracking number**. Editing keeps the shipment in step; deleting the entry removes the shipment and its stock move.
  - New 4th option **Delivered** (teal; calendar kind `shipment_delivered`, 15 min; no Outlook/Google sync). Steps: What → Client (only clients with something on the way, with "n on the way") → Arrived. Arrived lets you tick the shipments, set the day/time, "Received by" and notes. Saving marks them Delivered (with a timeline step). Editing moves it; deleting puts them back to Sent.
  - The kind is `shipment_delivered`, not `delivery`: Enterprise already uses `delivery` for consulting work.
- **CalendarPage**: `isWorkKind` includes `shipment_delivered` (opens in WorkModal). Teal chip. It isn't counted in the hours stats.
- **Client workspace › Tracking** (new tab between Upsells and Folders; `ClientShipments.tsx/.css`):
  - Badge = shipments on the way. KPIs: on the way, delivered (+ last date), units sent.
  - Filter All / Sent / Delivered (/ Returned). Rows show the Sent ●━━● Delivered track with dates, ETA, or "Due" in red when late, plus the problem text.
  - Click a row for the timeline, address, serial numbers and who received it.
- **Billing**: the "Time" tab is now **"Logged"** (hours of services or products shipped). The toggle is Hours | **Products** (was Units). KPI/kicker say "Products shipped". ClientBilling says "more in Billing › Logged". The workspace Billing hint is "Invoices, hours and products".
- **Data (Brazo)**:
  - The 6 existing calendar Shipments (ERP Connector) got their shipment rows (delivered 2 days after).
  - The 2 demo shipments still in draft/ready went out today (in transit), so everything fits Sent / Delivered.

### 2026-11-29 19:50 · Enterprise · Customer success › Accounts: a lighter look for the account panel; "Last contact" in the list as a ring
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Side panel, no black blocks: the header is one soft lime-tinted block (white logo tile, white figure cards; the Last contact ring turns red when overdue), the open tab is lime, "what to do now" is a tinted card (warm when a call is due, mint when in touch) with Log a call (lime) + Task (white), the open Priority / Health segments are tinted (red / amber / blue) instead of black.
- List › Last contact (CsCadence, non-wide): a ring of how far into its cadence it is (green / amber / red; dashed grey for never) with who moved last inside, the time and "who → who" (or the cadence) underneath — instead of the thick red bar. The wide variant used elsewhere is unchanged.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 19:35 · Enterprise · Customer success › Accounts list: no scrollbar, the first row's ring has room under the titles
- files: src/components/pages/clients/CsModern.css
- The accounts list still scrolls but shows no scrollbar. The column titles bar sits flush at the top of the list (level with the side panel) with 10 px before the first row, and a lit / open row is drawn above its neighbours, so its lime ring is never covered.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 19:25 · Enterprise · Customer success › Accounts side panel: level with the list, nothing cut, no card behind the cards; state folds to one line; tabs close it
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- The panel starts level with the list's column titles and ends where the list ends (the old 54 px offset pushed its bottom out of view). The grey card behind everything is gone: header, tab bar and each card share the same left / right edges; the sections scroll inside the panel.
- Overview: Health · Priority · Owners is one summary line (pills) with Edit; it opens to the full editor (health + why, priority, owners) and folds back with Done.
- Switching to E-mails / Upsells from the page tabs (or the side nav) now closes the open account; before, the open account jumped into the old pop-up over that page.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 16:25 · Base · Orbit › Clients: "As of" button exactly as Enterprise
- Reverted the custom calendar-with-dial icon (the user didn't like it). Now it's Enterprise's markup and CSS 1:1: the plain calendar SVG, 18px ink, in a soft 46px pill. On another day it becomes the amber pill: the calendar in a white circle, "As of" over the day (`.cl-asof-t em/b`), and a round × that turns orange and rotates on hover.
- Base `DatePicker` has no `look="mod"`, so the picker keeps the Base look.

### 2026-11-29 16:15 · Enterprise · Customer success › Accounts: the top figures stay while an account is open; the panel fills its height
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Undid 16:05's folding of the KPI cards when the side panel opens: they always stay.
- The side panel's Overview stretches to the panel's bottom (the links grid grows), no empty band under it; on narrow panels the links are 3 columns and the Log a call / Task buttons stay on one line.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 16:10 · Base · Orbit › Clients: custom "As of" icon, cards that fit, no shade over the first row
- **"As of" button** (`ClientsPage.tsx` + `ClientsModern.css`): custom icon (calendar with a lime dial) in the 44px white pill like Filters/Views. Base had no CSS for it, so the stock SVG drew huge. When a day is picked: green pill "AS OF · date" + round ×.
- **Client cards**: the footer (ring + two squeezed columns + arrow) is replaced by two tiles. *Projects*: value, "x of y open", delivered bar + %. *Recurring/Products*: value /yr or contract value, n products. Amounts ≥ 10,000 are short (22K €, 1.3M €) with the full figure in the tooltip. Tags ellipsis. Grid is `minmax(min(100%, 280px), 1fr)`. Container query < 290px tightens the tiles. `ring()` removed (unused).
- **First row / card never under a shade**: `.cl-scroll` has 12px room on top and gets `is-scrolled-y` on scroll. The list header's fade (`.cx-tr.is-head::after`) and its 8px band only show once scrolled. Cards view gets a 26px top mask fade only once scrolled.
- **All / Contacts / Companies** (`OrbitModern.css`): the same soft fade under the column headers, only while scrolled (uses their existing `is-scrolled-y`).

### 2026-11-29 16:05 · Enterprise · Customer success › Accounts side panel: fits whole, level with the list, compact
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- While an account is open beside the list, the top figures fold away (animated), so the list and the panel get the height; the panel now starts level with the first account card and ends with the list.
- Panel header in two short lines (logo · name · health / priority / Open client, then the three figures), slim tabs, tighter overview (one-line "Due a call · 84 days…" with Log a call / Task, 44 px rows, the links as a 3-column grid). The Overview fits without scrolling at 1280–1913 × 900.
- Column titles of the accounts list are a glass bar (the old grey band didn't match the page behind).
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 15:45 · Enterprise · Customer success › Accounts: lit rows no longer cut, livelier side panel, a clean Overview, QBRs gone
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- List: the room for the hover / open ring is now inside the list (it reached 10 px outside the clipped body and got cut).
- Side panel: opens by making room (the list slides aside), the card springs in from the right and its header, tabs and blocks rise one after another; closing (×, Esc) plays it backwards before it goes (closeAcc + sideOut). Switching account replays the card.
- Overview rebuilt as three blocks: what to do now (due / in touch, with Log a call + Follow-up task), the state (Health — with "why" only when Watch / At risk —, Priority, Owners as rows of segmented pills), and one list linking to Products, Renewal, Upsells, E-mails, Contacts. The 5 mini cards and 4 action tiles are gone.
- QBRs removed from the account (section, overview card, the "QBRs planned" top figure and the QBR helpers). The qbrs table is untouched. Revenue stays as a section only when the client has movements.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 15:40 · Base · Physical products: stock + shipments (SQL 164, applied) and Brazo demo data (164b, applied)
- **SQL 164 `src/base/sql/164_base_shipments.sql`** (additive, applied to Next-management):
  - `products` + `ships`, `sku`, `weight_kg`, `size_cm`, `reorder_level`, `lead_time_days`.
  - New tables (tenant RLS + set_tenant_id): `warehouses`, `shipments` (number SHP-YYYY-NNNN, client / client_product / invoice / warehouse, status draft→ready→picked→in_transit→out_for_delivery→delivered | exception | returned | cancelled, carrier, service, tracking_number/url, ship_to jsonb, contact, packages, weight, shipping_cost vs shipping_charged, planned/shipped/eta/delivered, signed_by, issue, owner), `shipment_lines` (product, qty, serial_numbers[]), `shipment_events` (tracking timeline), `stock_moves` (+receipt/return, −shipment, ±adjustment).
  - View `product_stock` (security_invoker): on_hand / reserved (lines of draft·ready·picked shipments) / available per product and warehouse.
- **Demo data 164b (tenant Brazo only, ran once)**:
  - 5 Physical products with tiers: Brazo Edge Box (1,890 / pair 3,490), Brazo Scan Station (649), Brazo Board Display 55" (2,450 / installed 2,950), Brazo Welcome Kit (120), Scan Supplies Pack (39/month subscription, a pack every 3 months).
  - 2 warehouses (Madrid · Central default, Lisboa · Hub) and purchase receipts. Scan Station LIS and Supplies are at/under their reorder level on purpose.
  - 46 sales (`client_products` BRZ-P-001…046) and 46 invoices (2026-0083…0128, product line + shipping line; paid / sent / draft).
  - 51 shipments (SEUR, MRW, CTT Expresso, DB Schenker pallets, DHL Express to MX) with 288 tracking events. Statuses: delivered 42, in transit 3 (2 late vs ETA), out for delivery 1, ready 1, draft 1, 1 exception (address), 1 returned + its replacement. One delivered late (van breakdown).
- **No UI yet.** Next: a Shipments view (Billing or Orbit) with tracking timeline, stock card per product in Products & Services, and "Create shipment" from a sale. Enterprise doesn't read these tables.

### 2026-11-29 14:10 · Base · Profile photos everywhere (as Enterprise) + "Use my Gmail photo"
- **Settings › Your account**: the circle is now Enterprise's photo picker (click or drop a picture; cropped square, avatars bucket, SQL 158) with **Use my Gmail photo**, **Use my Outlook photo**, **Use my LinkedIn photo** and Remove (`AccountSettings.tsx/.css`).
- **Base-only `googleAvatar(uid)`** in `src/base/framework/avatars.tsx`: takes your connected Google account(s) (`listAccounts` → `accountToken`) → `openidconnect.googleapis.com/v1/userinfo` → `picture` (=s400-c); keeps a copy in the bucket via `uploadMyAvatar`, else saves Google's link to `profiles.avatar_url`. Also uses the Google sign-in photo (`user_metadata.avatar_url/picture`). If nothing is connected it opens Google's connect (openid profile only).
- `autoFill` (once a day): after the server's `profile-photo` `auto` (LinkedIn → Outlook), if you still have no photo, Base tries your Gmail one quietly.
- Photo instead of initials (`PicOr`) in: Dock (your avatar), SuperAdmin, Settings (UsersView, UserDetailModal, Organization ×6, OrgSteps, PageAccessModal ×7), Calendar (CalendarPage, BookingModal, HoursEditor, InvitesTray, SharedBookingView, TimeOffRequest, CalendarAccess), Clients (CsAvatar owners, ClientWorkspace, ClientTeam, ClientBilling workers, NewClientForm members), Billing person avatars (not companies), ReportShare, HomeTodo requester, Marketing (sender preview, LinkedIn "post as" you, social preview). Contacts/companies keep initials/logos.
- **§8 request → Enterprise**: please add a `google` source to the `profile-photo` function (action `google` and in `auto`, after Outlook) so photos fill server-side for everyone, not only for the person signed in. Base's browser-side `googleAvatar` can then call it.

### 2026-11-29 13:55 · Enterprise · Customer success › Accounts: an account opens in a side panel (half list / half panel); calmer rows, centred columns
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Accounts tab: clicking an account no longer opens the pop-up; the page splits — the list keeps Account / Health / Last contact, the panel on the right shows the same account view (header with figures, the sections as a pill bar, the cards). ↑ / ↓ in the list move the panel to the next account; × or Esc closes it. From E-mails and Upsells the pop-up stays as it was (accountModal(c, side) — same content, two frames).
- Rows: no lift on hover (it was cut at the edges), a lime ring and a short shadow that fits its room; the list has room on both sides. Every column's content is centred under its title (Last contact wasn't).
- Section "Automatic e-mails" in the account is now called "E-mails".
- tags: PORT? (Base's CS accounts, if it wants the side panel)
- deploy: written to the Mac · user to commit

### 2026-11-29 02:30 · Enterprise · Customer success: Activity filtered from its column headers (only the list scrolls); QBRs and Revenue pages removed
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- E-mails › Activity: the Everything / Sent / Failed / Skipped / Test pills are gone. Each column header (When, Client, E-mail, To, Status) opens a menu with its sort and its filter (time range; client name; subject/blueprint + which sequence; address; status incl. opened / clicked / replied, with counts). Active filters show as chips over the list with "Clear all". The page no longer scrolls: the header row stays and only the rows scroll. New local CsColHead (portal menu).
- Customer success tabs: QBRs and Revenue removed (tabs, their pages qbrTab / revenueTab, and /success/qbr|revenue deep links fall back to Accounts). The client pop-up keeps its own QBRs / Revenue sections and the KPI cards are unchanged. No data touched.
- tags: PORT? (if Base keeps QBR / Revenue tabs on its CS page, nothing changes there)
- deploy: written to the Mac · user to commit

### 2026-11-29 02:05 · Base · Growth › Customer success: only Accounts and Campaigns; campaigns use Marketing's templates; Enterprise's campaign board and report
- files: src/base/pages/clients/{ClientsPage.tsx, CsCampaigns.tsx + .css (new, Enterprise's as of 28 Nov), useClientsData.ts (CsMailLog + opens / clicks / variant)}, src/base/framework/JourneyRoad.tsx + .css (new, Enterprise's), src/base/pages/growth/campaigns/{MarketingHub.tsx, GrowthCs.css}
- The user: in Growth, Customer success is only the accounts overview (with its side panel) and launching campaigns with their records, as in Enterprise — no upsells, QBRs, revenue; no template making (templates are made in Growth › E-mail).
- Tabs: Accounts · Campaigns (names always shown — they overflowed the bar before). Accounts' figures are now about the accounts: Accounts, Needs contact, At risk, Contacted · 30 days, No owner (a click filters the list). The account panel and the quick views lose Upsells / QBRs / Revenue. Actions: New campaign, New sequence, Send what's due, E-mail templates (→ Growth › E-mail › Templates), Read Outlook, Follow-up tasks.
- Campaigns (CsFollowUps `simple`): Enterprise's CsCampaignBoard (figures of the last 30 days, a card per campaign / sequence, Everything / Campaigns / Sequences) and its CsCampaignReport (Overview, Journey road map, People, Clients, To update). New campaign / sequence open the same editor, but its e-mails are picked from Marketing's mk_templates ("mk:<id>"). On save each picked template gets a copy in cs_email_templates (design.mk_id / mk_at, html via renderCsEmail) — cs-engine sends from there unchanged — and the copy follows the template when it changes in Marketing (checked when Campaigns opens and on every save). Older CS blueprints still used by a sequence stay pickable. CsSequenceEditor gets `prepare` (what's picked → what's saved).
- Not tested: a real send (the harness has no engine) — the first one should be checked in the inbox.
- tags: none (no SQL; uses cs_* tables and mk_templates as they are; reads contact_mail_issues / mail_previews from Enterprise's SQL 163, applied)
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-29 02:10 · Enterprise · Customer success › Priorities & cadence redone; Blueprint folders keep their count after a click
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Priorities & cadence (E-mails › view menu): a top card with where everyone stands now (in touch / to contact now / never contacted + one bar), one tile per priority (High / Medium / Low / No priority) with a −/+ stepper on its days (saves at once), its client count and a meter of how many are due; then "One number for every client" and "Follow-up tasks" side by side. Same settings and functions as before (saveSettings, applyAll, clearAll, onRunTasks).
- Blueprint folder rail: the count no longer disappears while the clicked folder keeps focus (old ClientsPage.css hid it on :focus-within); it only fades for the ⋯ button while hovering a folder that has one.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 01:55 · Enterprise · Customer success › blueprint editor: one-line header, the preview as a slide-in add-on, nicer panels
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Header is one line: name (folder under it) · the 4 steps (only the open one shows its detail) · Preview toggle · test · delete · back · save · next · close.
- The preview is off at first; "Preview" in the header slides it in from the right (and × hides it). Its own top line picks the client and the contact; From / To / Subject fold into one line (subject · to …) and open on click.
- Fields rail is now a short list per group with what each field becomes for the client (e.g. Client — Datisa); "Its look" cards have headings (The top of the e-mail / A button / How it ends); Files and Versions are narrower and calmer.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-29 01:40 · Enterprise · Customer success › blueprint editor: fields beside the text, the e-mail fits the preview, no footer
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- The footer is gone: name · folder · Send me a test · Delete · Close on the first header line; the steps · Back · Save · Next on the second. The step's title and explanation are one quiet line.
- "Insert a field" is a sticky rail to the right of the subject / message (and of the sign-off / footer in "Its look"), so a field is one click away anywhere in a long e-mail. The message toolbar stays stuck on top while you scroll.
- Preview: "Preview as" client + person on one line, a compact envelope, and the e-mail drawn at its own width and scaled to the panel (iframe now sandbox="allow-same-origin" to measure it, still no scripts), so wide designed e-mails are never cut or scrolled sideways. Wide tables / images in the editor are held to its width.
- tags: PORT? (Base's clients page, if it wants the same editor)
- deploy: written to the Mac · user to commit

### 2026-11-29 01:05 · Enterprise · Customer success › E-mails: a step-by-step blueprint editor, a modern Blueprints page and a modern "what to show" menu
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Blueprint editor (CsTemplateEditor) is now a 4-step stepper on the campaign editor's light shell (cs6 classes + bp7-*): Write it → Its look → Files → Versions, with Back / Save / Next. The e-mail preview is always on the right (sample client + person, envelope, the whole e-mail scrolling inside); the left column scrolls on its own. Same data and save logic as before.
- Blueprints page: white folder card (dark pill = open folder, lime count), white header with "in use / not used yet" and a "New blueprint" button, neutral dotted previews, quiet chips (lime = used in sequences), a lighter "New blueprint" tile.
- CsDrop gained optional `group`, `tile`, `short` per item and `menuW` / `menuClass`; the E-mails "what to show" menu shows Everything / Campaigns / Sequences as three count tiles and Blueprints / Activity / Cadence as rows. The trigger shows the open view's icon. Other CsDrop menus unchanged.
- tags: PORT? (src/base has its own clients page — take it if Base wants the stepper editor)
- deploy: written to the Mac · user to commit

### 2026-11-29 00:55 · Base · Growth: Marketing and Customer success on one page — a "Customer success" button next to Workflows (step 1)
- files: src/base/pages/clients/ClientsPage.tsx (CustomerSuccessPage gets `embed`), src/base/pages/growth/campaigns/{MarketingHub.tsx, GrowthCs.css (new)}
- The user's plan: one page for growth — e-mail campaigns serve both outside marketing and Customer success. Step 1 (this): on Growth's Overview, next to Workflows, a "Customer success" button (only with access to the Customer success page) opens Base's Customer success inside Growth: figures (ARR, NRR, expansion, churn, renewals 90 d) and the Accounts list — each client's owners (or "No owner"), priority, health, last contact against its cadence (Never / N d ago, the bar), renewal and ARR; a click opens the account's panel (health, priority, contact log, owners, automatic e-mails, products, upsells, QBRs). Its tabs (Accounts · Automatic e-mails · Upsells · QBRs · Revenue), the owner pick and its Actions go into Growth's bar; Growth's own Actions step aside while it shows. Old /success and /health links (→ /growth?s=customers) open it.
- `CustomerSuccessPage({ embed: { bar } })`: no own header — csNav / csTools / csActions (the header's pieces, unchanged) are portalled into `embed.bar`; without `embed` it's the page as before (no route uses it on its own today).
- GrowthCs.css: Growth's look on it (no dark hero band; figures as the home's — first pine, second lime, the rest white; tabs a white track with names and the lime pill; rows white with a lime ring; grey wells for search / sort; mint initials).
- Next (step 2, the user's "emailing"): Customer success's automatic e-mails into Growth › E-mail with the campaigns.
- tags: none (no DB; same tables as before: client_cs_owners, client_contacts_log, cs_* …). IDEA→ENT: Enterprise has Marketing and Customer success as two pages.
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-29 00:45 · Enterprise · Customer success: the open tab's pill is a pill again
- files: src/components/pages/clients/CsModern.css
- The white pill under the open tab kept the old `border-radius: 50%` from the icon-only circle, so with a name it drew an oval; now `999px`.
- deploy: written to the Mac; user to commit

### 2026-11-29 00:40 · Enterprise · Customer success: every tab says its name on wide screens
- files: src/components/pages/clients/CsModern.css
- From 1800px wide the tabs read "Accounts · E-mails · Upsells · QBRs · Revenue" (icon + name, the white pill measured under the open one); 1440–1799px: the open one with its name, the rest icons; below: icons. No hover tips.
- tags: PORT?
- deploy: written to the Mac; user to commit

### 2026-11-29 00:35 · Base · Billing › To invoice: the stage (Everything · Proposed automatic / manual · To bill) is a drop-down in the header
- files: src/base/pages/billing/{BillingPage.tsx, BillingModern.css}
- The row of stage chips under the figures is gone (more height for the list): a drop-down after the search shows the stage with its colour dot and count; its menu lists each one with a line on what it is, the count and a check; lime when a stage other than Everything is picked. The "23 of 23 items · Sorted by" chips stay as on Invoiced.
- To fit the bar: on To invoice the search is narrower (wider while typing); "Auto · 1 Dec" folds to its dot under 1600px; under 1360px Views is its icon and the paddings tighten (checked at 1280 / 1440 / 1680).
- tags: none
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-29 00:20 · Base · Orbit & Billing: view switches always show their names; Enterprise's 23 Nov look (white header bar, grey wells, lime tabs, mint initials, lime figure)
- files: src/base/pages/orbit/{OrbitSwitch.tsx, OrbitModern.css}, src/base/pages/billing/{BillingPage.tsx, BillingModern.css}
- The view switches (Orbit: All · Contacts · Companies · Clients; Billing: Invoiced · To invoice · Time · Workflows) no longer fold to icons: every view shows its icon and name, always (the hover intent is gone; To invoice's count sits after the name).
- Look, as Enterprise's CrmModern / ClientsModern / management BillingModern (23 Nov): the header is one white 26px bar, 76px tall, with search / Filters / Views / counts / cards-list as 48px grey wells inside it (no shadows; Filters lime when on); the switch a grey track with the current view a lime pill in ink (also Workflows · Blueprints · Issuing companies; "New workflow" an ink pill); initials in the mint circle (lime on hover); the second figure fresh lime with ink text (Clients' "Open projects", Billing's "Overdue"); ticks round and lime.
- Billing › Workflows: nothing wraps in the bar — with its own tabs there, "Auto · 1 Dec" folds to its dot (≤1500px also the tab counts hide), and under 1360px "New workflow" is its + only.
- New rules appended at the end of OrbitModern.css / BillingModern.css (marked 2026-11-28); some need !important against ClientsModern.css's own !important header rules.
- tags: none
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-28 23:55 · Enterprise · Customer success: blueprints redrawn and opened with one click; a campaign's e-mail opens from its step; no tips, no sideways scroll
- files: src/components/pages/clients/ClientsPage.tsx, CsModern.css, CsCampaigns.tsx, CsCampaigns.css, CsFlow.tsx, CsFlow.css
- Blueprints: the whole card (or row) opens the blueprint — no more Edit button; the card shows the e-mail as a sheet of paper on a soft background of its colour, an "Open" badge and the copy / delete / move buttons on hover. The list keeps the same row with the colour swatch.
- Campaigns / sequences: a draft's card opens its editor (a sent one its report, as before). In the editor, each e-mail step's subject is a button: "Open the e-mail" opens its blueprint over the editor (`CsFlowEditor` takes `onEditTemplate`; the blueprint editor now renders after the sequence editor).
- The tabs and the cards/list switch lose their hover tips; hovering rows no longer slides them sideways, and the E-mails panels clip sideways overflow (no horizontal scrollbar on hover).
- tags: PORT? (src/components/pages/clients/* exists in Base)
- deploy: written to the Mac; user to commit

### 2026-11-29 00:05 · Base · Calendar: faster loading, and Enterprise's 23 Nov look (livelier entries, header figures as rings, cutoff ring, bell popover)
- files: src/base/pages/calendar/{CalendarPage.tsx, CalendarModern.css, InvitesTray.css}
- Faster: the calendar read ~14 things one after another, all again on every month change or colleague added, and every `entry_actuals` row of the company each time. Now the company's lists (clients, projects + services, roles, work types, billing periods, invoices, billing settings, holidays, my series) are read once, all at the same time (again only after a save, reloadKey); for the weeks on screen the entries, targets and vacations are read at the same time, then only the actual hours of those entries (`.in("entry_id", …)` in groups of 200, at once). Answers that arrive after you've moved on are dropped. The working-hours lookup reads its two tables together.
- Look (Enterprise f8c31be, CalendarModern.css / InvitesTray.css appended as-is): entries with a stronger tint and soft gradient, 4px edge, coloured title / time, hover lift in their colour (Outlook / Google ones too); the Week / Month switch with icons and the lime slider; the bell's popover as one white surface with bigger rows.
- Header figures in Enterprise's form (StatRing): ring + label + value — "On clients · Xh in all" with the ring filled by the share of hours on clients (Base has no day targets); the billing cutoff is a ring that empties as it comes closer (amber ≤ 7 days, red ≤ 3 with a ping), the days slide out on hover / focus.
- tags: none (no DB)
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-28 23:40 · Enterprise · Customer success: narrower search, the open tab shows its name, E-mails as cards or a list
- files: src/components/pages/clients/ClientsPage.tsx, CsModern.css, CsCampaigns.tsx, CsCampaigns.css
- Header: the search is narrower (Accounts ~300px, E-mails ~280px, shorter placeholders); the open tab shows its icon and name (≥1440px wide) with the white pill measured under it and sliding to the next one; below that, icons with their tip as before.
- E-mails: one switch in the header (cards ↔ list, the knob slides, remembered on this browser as `cs-fu-layout`) for campaigns / sequences and for blueprints. The list: one row per campaign / sequence with its figures in columns (sent, opened, clicked, replied with thin bars, from · next) and its buttons; blueprints as rows with a small swatch of the e-mail, name, subject, tags and buttons. `CsCampaignBoard` takes `layout`.
- tags: PORT? (src/components/pages/clients/* exists in Base)
- deploy: written to the Mac; user to commit

### 2026-11-28 23:35 · Base · Tasks: a clear loading state until the tasks are in (no empty list first)
- files: src/base/pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}
- The desk showed "Nothing on your plate" for a moment: the tasks came back before the people (who "me" is), so "Mine" was empty until both were in. The desk now waits for both (`dirDone`: the people loaded or failed) before showing the list or the board — until then the loading rows / columns, and "Mine ···" instead of a 0.
- The loading state was white on the white list (looked empty): rows and cards now on a soft grey, darker shimmer, the "Loading tasks…" pill in mint with a bigger spinner (a BASE block at the end of TicketsModern.css; IDEA→ENT: Enterprise has the same race and the same pale skeleton).
- tags: none
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-28 23:50 · Base · Tasks: Enterprise's task desk as of today (loading, board picking, Archived, calendar to-do panel, photos)
- files: src/base/pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css (Enterprise's, unchanged otherwise)}, src/base/framework/avatars.tsx, src/base/api/appUrl.ts (new: Base's copy of Enterprise's publicOrigin), src/base/pages/calendar/{CalendarPage.tsx, CalendarTodo.css (new, Enterprise's)}
- Everything Enterprise changed in HomeTodo.tsx / TicketsModern.css / avatars.tsx since c21ca04 (the version Base's desk was ported from on 23 Nov), applied to Base's copy (patch; the hunks on Enterprise-only parts adapted). In short:
  - A real loading state: rows (or board columns) shaped like the real ones, shimmering, "Loading tasks…" — no empty list flashing "Nothing on your plate" while loading.
  - Board: tick a card (or a whole column) to pick it, Shift-click picks the run, then drag or delete them together.
  - Quick filters › Archived: the put-away tasks, with a way to delete them from there.
  - Links in task e-mails / notices open the live site even when sent from a local copy (publicOrigin).
  - Profile photos: anyone without a photo gets theirs from LinkedIn or Outlook (once a day, edge function `profile-photo` action `auto`, Enterprise's); `outlookAvatar()` available.
  - Calendar › To-do panel: the home desk's look (CalendarTodo.css), and widened (half the screen) it is the Tasks page itself, with shrink / open-the-page buttons in its header.
- BASE rules kept (TASKS_ONLY): no tickets, inbox, mail or client-scoped desk (`scope` prop kept but always null).
- tags: none (no DB). Uses Enterprise's edge function profile-photo (already deployed).
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-28 23:20 · Enterprise · CS report: a simple Overview
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- Overview is now three things: one card with where the campaign is today (phase, "Day N of M", what's next — it opens the Journey) and the four figures (sent · opened · clicked · replied, big, with a bar each); the activity chart; "At a glance": up to five plain lines (who wrote back, who opened, who hasn't yet, the best version, contacts to update, e-mails that couldn't go out, automatic replies left out), each one opens its tab.
- Gone from Overview: the five tiles, the time line (it's on the Journey), the versions card and "Most engaged clients" (they're in Versions / Clients). The header's figures hide on Overview (the card has them).
- deploy: written to the Mac; user to commit

### 2026-11-28 23:20 · Base · Home: the rest of Enterprise's home (report cards, two by two, photos in "whose figures")
- files: src/base/pages/homepage/{HomePage.tsx, HomePage.css, shared/WhoPick.tsx, reports/HomeReports.tsx + .css (new, Enterprise's, pointed at Base's own pages/reports: ReportsHome.compute, ReportsPage fromSaved/TEMPLATES, ReportCharts, reportsEngine)}
- Compared with Enterprise's home as of today: the look, the loading/arrival animation, the cards and the customisation were already the same (ported 22 Nov). What Base still lacked, now ported:
  - Reports as cards: "Add to your home" › Reports lists your saved reports, those shared with you and the ready-made ones; each goes on the board as a card showing one of its charts, its figures or its first rows (switch in the card's bar / size menu), as many as you like; a click opens it in Reports (?report=). Only with access to Reports.
  - Two by two on narrower screens (< 980 px wide board; < 760 one under the other): the board places the cards itself, the saved layout stays for wide screens; while adjusting it says "widen the window to move and resize".
  - Profile photos in the "whose figures" picker (WhoPick).
- Not ported (not in Base): deals / sales cards, projects, Enterprise-only notifications (projects, report shares, hand-overs), the invite "what do you bill" step, the deal page's free placement. The sign-in screen and its animation are the shared kernel, so Base already has Enterprise's.
- tags: none (no DB; reads sales_reports like Base's Reports page)
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-28 23:05 · Enterprise · CS report: a quiet figures strip in the header, a slimmer Journey top, a road and a line that react to the mouse
- files: src/components/pages/clients/CsCampaigns.tsx, CsCampaigns.css, src/components/framework/JourneyRoad.tsx, JourneyRoad.css
- Header figures (sent · opened · replied): one light strip with dividers and a thin bar under the shares, instead of the dark and grey pills.
- Journey top: just where it is today (phase, "Day N of M", days to go) on the left and the time line beside it; the reply / tasks pills are gone; "Find a client" moved over the client list on the right.
- The time line: the step under the mouse lifts, the others step back, and a card tells what happens that day (each step, its path, sent / replied, who's waiting).
- JourneyRoad (CS Journey and Marketing › Workflows): the stop under the mouse lifts with a glow and a card ("34 got here · 69% of all · 12 stopped here · click to see them"), the road up to it lights up and the rest steps back; the client cards lift too.
- tags: PORT? (JourneyRoad is Enterprise-only today)
- deploy: written to the Mac; user to commit

### 2026-11-28 22:50 · Enterprise · Customer success report: a lower header, lower Overview cards, a clean "where we are" line
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- The report's header is lower (smaller mark, title, tags and buttons) and so are the Overview's cards.
- Where the campaign is today, rebuilt (`clockOf` + `ClockLine`): every step on the line with room for its label (labels take turns above / below the track and never run into each other), the path as a small tag (Replied / Opened / No open), sent and replied counts on steps that went out, the next step marked on the line (date, when, how many clients), "Today" on the track. Overview: one card; Journey: one slim card with the search, "Day N of M", the reply and task pills, and the line (the per-round chips are gone: their numbers are on the line).
- deploy: written to the Mac; user to commit

### 2026-11-28 22:50 · Base · Sign-in always lands on Home
- files: src/base/BaseApp.tsx
- After signing in, the kernel sign-in sends you back to the page you were on when the session ended (`takeReturnTo` in LoginPage.tsx `launch()`), so you could land on Billing, Tasks… instead of Home. Base now checks the sign-in's "just signed in" mark (`next:just-signed-in`, cleared by Home when it opens): if it's fresh and you're not on /home, it goes to /home first. Opening a link or a bookmark while already signed in still opens that page; /w/<slug> sites are left alone.
- Enterprise has the same behaviour: request in §8 (kernel fix in LoginPage).
- tags: none (no DB). IDEA→ENT / KERNEL request §8.
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-28 22:30 · Enterprise · Customer success report: where the campaign is today, read the replies, Back returns to the report
- files: src/components/pages/clients/CsCampaigns.tsx, CsCampaigns.css, ClientsPage.tsx, supabase/functions/mail-signals/index.ts, sql/163_cs_mail_signals.sql (+ `mail_previews`)
- A campaign's report shows where it is today (Overview on top, Journey in one row): the phase (going out / waiting to see who replies / finished), "Day 5 of 7 · 2 days to go · ends around …", what's next (step, date, how many clients) and every step on a time line with its planned date and the date it really went out, with a "Today" marker. Worked out from the flow (`flowDays`) and the runs still in it.
- People › Replied is a button: a pane shows what the client wrote after that e-mail (`client_contacts_log` in rows, first lines from `mail_previews`), the whole e-mail from the mailbox (mail-signals action `message`: the synced ticket mailbox first, else Outlook by internetMessageId; shown in a sandboxed frame). Automatic replies are marked.
- A client opened from the report (Clients, People, Journey, To update…) opens the client pop-up; the browser's Back — or closing the pop-up — opens the report again on the same view (history entry + sessionStorage `cs-rep-back`).
- tags: DB (163: + `mail_previews`, applied 2026-11-28 23:50)
- deploy: mail-signals v2 deployed; written to the Mac; user to commit
- note: this entry also puts back the Enterprise entries of 2026-11-26 16:50 → 2026-11-27 13:10, which were missing from this file (it was rewritten on 2026-11-27 15:30 from an older copy).

### 2026-11-27 13:10 · Enterprise · Customer success: automatic replies don't count, and contacts that left / bounced
- files: sql/163_cs_mail_signals.sql (new), supabase/functions/mail-signals/index.ts (new), src/components/pages/clients/CsCampaigns.tsx, CsCampaigns.css
- An automatic reply (out of office, autoresponder, "Rechazado (ausente)", in the usual languages; by headers, Outlook's message class and subject) is no longer a reply nor an open: `cs_mark_replies` leaves it out, so a sequence doesn't take its "replied" branch on it; replies that were only automatic are taken back (`cs_email_log.auto_reply_at` keeps when it came).
- New edge function `mail-signals` (hourly at :03 via `mail_signals_due()`, before the CS run at :07; action `check` from the report): reads the same mailboxes as cs-engine + the synced ticket mailboxes, writes `mail_signals`; `cs_apply_mail_signals()` marks `client_contacts_log.auto_kind`, `cs_email_log.bounced_at` (and `marketing_sends.bounced_at`), and opens one `contact_mail_issues` row per address: left the company (with the new person when the answer names one) / address doesn't exist / couldn't be delivered.
- A campaign's report has a new side tab under Versions, "To update": the list, what their mailbox said, and Update the contact (contacts + the client's own list), Remove the contact (with a confirm) or Leave it. People shows "Auto-reply" and "Bounced".
- Marketing replies (wfScanReplies in marketing-hub) still count automatic replies: not changed here.
- tags: DB (163: new columns on client_contacts_log / cs_email_log, tables mail_signals, mail_signal_sync, contact_mail_issues, pg_cron mail-signals-hourly)
- deploy: mail-signals deployed (v1); SQL 163 applied 2026-11-28 23:50; written to the Mac; user to commit

### 2026-11-27 12:30 · Enterprise · JourneyRoad: one animated road map for CS reports and Marketing workflows
- files: src/components/framework/JourneyRoad.tsx + .css (new), src/components/pages/contacts/workflows/WfJourney.tsx (new), src/components/pages/contacts/workflows/MkWorkflows.tsx/.css, src/components/pages/clients/CsCampaigns.tsx/.css
- framework/JourneyRoad: a journey as a road — stops on a winding road that narrows with the people who go on, a share chip between stops, the people who stopped at each stop (avatars, "+N", a ring for a task), a fork into lanes (a workflow's wait & check) that can join again after. Animation: the road draws segment after segment at an even pace, each stop pops in as the road reaches it, the dashes then flow towards the goal, a light runs the road once, the goal pulses and its flag waves (reduced motion: none). A focus lights the road up to where someone got.
- CS › an e-mail's report › Journey now uses it (same data as 11:50).
- Marketing › Workflows › a workflow: "Steps | Journey" switch over the canvas. Journey (the settings column steps aside): Started → each step → wait & check → the three lanes (replied / opened, no reply / didn't open) with their steps and who finished there → the steps after the check → Finished; who is at each step now, e-mails' open / reply figures, "Find someone"; a click lists the people under the map. Runs are read with id, name, e-mail, updated_at now.
- tags: PORT? (src/base has neither)
- deploy: written to the Mac; user to commit

### 2026-11-27 11:50 · Enterprise · Customer success report: Journey is a road map
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- Journey (replaces the target of 11:25): a winding road left to right with stops — Sent to → Got it → Opened → Clicked → Replied (a flag) — drawn to the real size. The road narrows with the clients that go on, a chip between stops gives the share that went on, each stop shows how many reached it, and on the outer side of the curve stand the clients who stopped there (avatars, "+N", a coloured ring when they have a task). "Find a client" lights the road up to where it got and dims the rest. The list on the right (tabs per stop) and one client's road (e-mails in order, tasks with who has them) stay; the facts stay in the top bar.
- tags: PORT? (src/base, if it has the CS e-mail reports)
- deploy: written to the Mac; user to commit

### 2026-11-27 11:25 · Enterprise · Customer success report: the Journey target made readable
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- The target's discs are as big as their share of clients (area ∝ clients up to that ring; Replied in the middle with its count and %), empty rings are left out, and each client is a small dot packed in as few lanes as hold them (measured against the real size, nothing overlaps); hover a dot for its name, how many e-mails it took and its task. A task shows as a coloured ring round the dot.
- The clients are read on the right: tabs per ring (Replied / Clicked / Opened / Didn't open) with a readable list (name, "replied after N e-mails", who has its task and whether they picked it up, its road as dots); a click opens the client's road. The facts (e-mails to a reply, each round, tasks) sit in the top bar.
- tags: PORT? (src/base, if it has the CS e-mail reports)
- deploy: written to the Mac; user to commit

### 2026-11-27 11:00 · Enterprise · Customer success report: Journey is a target, each client a bubble
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- Journey (replaces the stage strip + rows of 10:40): concentric rings — Replied in the middle, then Clicked, Opened, Didn't open (and Couldn't go out when any). Each client is a bubble on the ring where it ended, with a badge (how many e-mails it took to reply, or how many it got) and a dot for its task (done / accepted / not picked up / late). Rings and bubbles are clickable: the side panel lists a ring's clients, or shows one client's road (each e-mail in order with its result and date, its tasks with who has them and whether they picked them up, "replied after N e-mails"). By default the panel shows how it went: e-mails before a reply on average, each round (1st, 2nd e-mail…) with how many got it and replied, and the tasks. "Find a client" lights its bubble and dims the rest.
- tags: PORT? (src/base, if it has the CS e-mail reports)
- deploy: written to the Mac; user to commit

### 2026-11-27 10:40 · Enterprise · Customer success report: full height everywhere; Journey shows each client's path, rounds and tasks
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- Every view fills the pop-up's height (no gap under the last card): lists end at the edge, the Overview's Activity chart grows.
- Journey: the stages as one clickable strip (a click lists the clients that ended there), facts per round (1st e-mail, 2nd e-mail… how many clients got it and replied to it), how many e-mails it takes on average before a client writes back, the tasks the steps made (accepted / done / not picked up), and one row per client: where it ended, its path (each e-mail in order with its result), "until the reply" (first e-mail / N e-mails / no reply yet) and its tasks with who has them and whether they picked them up. Columns sort and filter (ColumnHead).
- Tasks are read from tracking_tasks where external_ref starts with "cs-seq:<sequence id>:" (what cs-engine writes); "accepted" = status no longer todo or progress > 0.
- tags: PORT? (src/base, if it has the CS e-mail reports)
- deploy: written to the Mac; user to commit

### 2026-11-27 10:15 · Enterprise · Customer success report: actions in the header, real lists, a Journey map
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css
- Header holds Export / Settings / Send again (the page title row is gone; the KPI chips step aside under 1500 px).
- People, Clients and Versions are lists like every other page: the card fills the pop-up, only the rows scroll, a sticky head whose columns sort and filter with the shared ColumnHead (framework/ColumnHead + applyView from CompaniesPage), plus a search. Clients is a list now (ended at, sent, opened, clicked, replied, last activity).
- New Journey view: the stages left to right (Got it → Opened → Clicked → Replied, plus "Couldn't go out"), how many clients reached each, the share that went on, and the clients that ended in each; for a sequence also its steps (flowOf: e-mails, waits with their three lanes, tasks, end) with how many got each and who is there now. "Find a client" lights it up where it ended and which steps it passed.
- tags: PORT? (src/base, if it has the CS e-mail reports)
- deploy: written to the Mac; user to commit

### 2026-11-27 09:55 · Enterprise · Customer success: the campaign report is built like the client pop-up; tabs as on Projects
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css, src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Report (CsCampaignReport) now uses the client pop-up's own shell and classes (cw-backdrop / cw-head with tags and KPI chips / cw-side menu with the sliding ink / cw-tabhead / cw-snap tiles / cw-box cards with cw-sh heads): wide, a side menu Overview · People · Clients · Versions (or E-mails), the mail-filter switch and "Updated" in the side foot, Export / Settings / Send again in the page head. Overview: 5 tiles (Sent, Opened, Clicked, Replied, Clients reached), Activity beside Versions, Most engaged clients. Same data and export.
- CS tabs: as on Projects — icons on a grey track, a white circle springs to the open one, the icon tilts under the pointer and its name shows in a small tip below; no label expansion any more.
- tags: PORT? (src/base, if it has the CS e-mail reports)
- deploy: written to the Mac; user to commit

### 2026-11-26 16:50 · Enterprise · Customer success: a calmer campaign / sequence report; tabs open as one panel
- files: src/components/pages/clients/CsCampaigns.tsx, src/components/pages/clients/CsCampaigns.css, src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Report (CsCampaignReport): a slim white header (name, kind chip, sent date · audience · from on one line; update, export, settings as round icons, Send again in lime) and three views — Overview / People / Clients. Overview: one hero strip (Sent in pine, then Opened / Clicked / Replied as % with a bar and the count), Activity (opens + replies by time) beside one comparison (by version, else by e-mail, the best one ringed in lime), and the most engaged clients. People: filter pills + search + the table. Clients: every client as a tile. The mail-filter note is now a small switch by the view tabs. Nothing is shown twice any more (the four cards + the funnel are gone). Same data and export; CmpRow removed.
- CS tabs: the selector keeps its folded room in the header and opens over it as one lifted white panel with every name (nothing else in the header moves or shrinks any more).
- tags: PORT? (src/base, if it has the CS e-mail reports)
- deploy: written to the Mac; user to commit

### 2026-11-26 16:30 · Enterprise · Customer success: the sequence / campaign editor rebuilt; tabs open together
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Sequence / campaign editor (CsSequenceEditor): a light header (lime icon, big name, saved chip, One-time / Recurring, On, ⋯, ×), the steps across the top as pills (the open one ink with a lime number, done ones a lime check), each step on the canvas with its own title + lead + "Explain this step", white round cards with lime-ringed choices, Back / Next (or Save / Send) in a footer, who gets it on the right (pine summary card, pill tabs and search). The old left rail with its long texts is gone. Same data, same autosave and tour (new class cs6; CsFlow cards restyled inside it).
- CS tabs: hovering the selector opens every tab's name at once (not only the hovered one).
- tags: PORT? (src/base, if it has the CS e-mail editor)
- deploy: written to the Mac; user to commit

### 2026-11-26 16:10 · Enterprise · Customer success: tabs fold to icons, one calm look for every menu, slimmer Quick actions
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- Tabs (Accounts / E-mails / Upsells / Renewals / Revenue): icons only at every width; the hovered (or keyboard-focused) tab opens its name; the open one is a lime pill (no sliding pill, no labels at ≥1700 px).
- Menus on the CS page: open buttons are a lifted white (no green rings, no black state), menus are white round-22 cards with the same entrance, neutral hover, a soft lime row + lime check for the chosen item. Covers the CS drop-downs, Whose accounts, and the shared Filters / Views panels (scoped with a `csa-body` class on <body> while the page is open, so Companies / Contacts keep theirs).
- Quick actions menu: dropped Create (sequence, blueprint), Data (export) and Run now (send, check mail, tasks); only Setup is left (Columns, Freeze). Their code (mail scan state) went with them.
- tags: PORT? (src/base clients page, if it has the CS tabs)
- deploy: written to the Mac; user to commit

### 2026-11-26 15:50 · Enterprise · Tickets / Tasks: a real loading state (no empty lists while loading)
- files: src/components/pages/homepage/shared/HomeTodo.tsx, src/components/pages/homepage/shared/TicketsModern.css
- While the desk loads (Tickets page, its Tickets / Tasks / Inbox, the client pop-up's Tickets, the Home widget): a "Loading tickets… / tasks… / your inbox…" pill with a spinner over shimmering rows shaped like the real ones (or board columns with cards in Board layout — before, the board showed empty columns). The section counts and the Mine/All count show three bouncing dots instead of 0 until the data is in. New DeskLoading component.
- tags: PORT? (src/base has its own tickets desk if it was ported)
- deploy: written to the Mac; user to commit

### 2026-11-26 13:45 · Enterprise · Customer success › E-mails: one header line like Accounts, same KPI cards, search
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css, src/components/pages/clients/CsCampaigns.tsx
- E-mails now has the same single header line as Accounts: search (campaigns / blueprints / activity) · a "what to show" menu (All e-mails, Only campaigns, Only sequences, Blueprints, Activity, Cadence — with counts) · Send what's due (icon below 1560px) · New ▾ (campaign, sequence, blueprint) · the page tabs. The second header row, the Everything/Campaigns/Sequences pills and the old tab strip are gone. New CsDrop menu button (menu rendered on <body>).
- The e-mail figures use the Accounts KPI cards (cx-kpi csa-kpi, same grid: pine, lime, then white): Sent, Opened, Clicked, Replied, Running. CsCampaignBoard takes `search` and `hideKinds`.
- tags: PORT? (if Base has the customer success e-mails)
- deploy: written to the Mac; user to commit

### 2026-11-26 11:40 · Enterprise · Superadmin: glass redesign — sidebar + Overview
- files: src/components/pages/superadmin/SuperAdminHome.tsx, src/components/pages/superadmin/SuperAdminGlass.css (new)
- The console gets a frosted canvas with slow colour blooms, and a dark-glass sidebar where every page has its own colour tile (it lights up with a glow when open, tilts on hover). Shell root class `sa-glass` (styles scoped to `.sa.sa-mod.sa-glass`).
- Overview: glass header bar; six glowing widgets (monthly cost, cost per user / margin, companies, users, database, files) with rings / mini-bars; glass cards; activity bars with gloss; "Where the money goes" as a tilted 3D ring; new "Platform pulse" line (all companies, gradient + glow) and a "Companies" list with each one's sparkline and share (click → the company); vivid colours for the bar lists.
- The other superadmin pages keep their layout for now (they sit on the new canvas + sidebar); next passes will restyle them.
- tags: — (superadmin is Enterprise-only)
- deploy: written to the Mac; user to commit

### 2026-11-26 10:50 · Enterprise · Customer success › E-mails: tabs and buttons in the header, one figures bar
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css
- On the E-mails tab the panel's own views (Campaigns · Blueprints · Activity · Cadence) and its buttons (Send what's due, New campaign, New sequence / New blueprint) now sit in the page header, on a second row of the white bar (portal into a header slot). The "Your Outlook: …" line is gone (a warning shows only when Outlook isn't connected or lacks mail permission). The portfolio KPI bar (ARR, NRR…) and the owner picker are hidden on this tab, so the e-mail figures are the only ones.
- tags: PORT? (if Base has the customer success e-mails)
- deploy: written to the Mac; user to commit

### 2026-11-26 10:30 · Enterprise · Deals › contract calculator: one step at a time, plain summary
- files: src/components/pages/sales/extras/ContractModal.tsx, src/components/pages/sales/extras/ContractModern.css, src/components/pages/sales/extras/ContractTermsForm.tsx
- The contract pop-up of a deal (Deal price widget › a contract) is now a wizard: a stepper on top (Products · Length · Dates · Payment · Discounts · Terms, each showing what it's set to, click to jump), the step's question in plain words ("How long do they commit?"…), only that step's fields, Back / Next: <step> at the bottom (the last one saves). Right: total, a Summary where each line is a step (click to go there) plus list → increments → discounts → total, the contract years; Timeline, Payment plan and "Compare every option" fold away.
- ContractTermsForm: exports StepsProvider + StepsCtx so a page can drive the steps itself (ContractSteps / Sec unchanged for Settings › contract templates).
- tags: PORT? (if Base has a contract pop-up)
- deploy: written to the Mac; user to commit

### 2026-11-26 09:50 · Enterprise · Profile photos from Outlook (when there's no LinkedIn)
- files: supabase/functions/profile-photo/index.ts, src/components/framework/avatars.tsx, src/components/pages/settings/AccountSettings.tsx, src/components/pages/settings/AccountSettings.css
- profile-photo edge function (deployed, v2): new actions "outlook" (your Microsoft 365 photo via Graph /me/photo — User.Read is enough; token from outlook_tokens or a Microsoft connected account, refreshed when expired) and "auto" (everyone of your company with NO photo yet gets one from what they connected: LinkedIn first, else Outlook; never replaces an existing photo; up to 15 people per call). "linkedin" works as before.
- avatars.tsx: outlookAvatar(uid); after the photos load, autoFill() asks "auto" at most once a day per browser. Settings › Your account: "Use my Outlook photo" next to "Use my LinkedIn photo".
- tags: PORT? (Base's account page could add the Outlook button; the automatic fill already covers Base users of the same company when an Enterprise user opens the app)
- deploy: edge function deployed in Supabase; front end written to the Mac; user to commit

### 2026-11-25 00:20 · Enterprise · Deals › contract calculator: rebuilt like the deal calculator
- files: src/components/pages/sales/extras/ContractModal.tsx, src/components/pages/sales/extras/ContractModern.css (new)
- The contract pop-up on a deal is now two floating panels, like the product/service calculator: left, the contract step by step (white cards, one colour per step, numbered tiles that turn into a check, black "Continue" pill with a lime arrow, softer product cards); right, a pine "Live result": the total (with Year 1, the discount and the invoices as chips), how a year is built (one bar segment per product + fee, then list → increments → discounts → total), every contract year as columns (list behind, net in front), the timeline, every option and the payment plan on dark, and Cancel / Save contract (lime) at the bottom. "Remove from the deal" moved to the header.
- Only ContractModal changed its markup; ContractSummary (used elsewhere) is untouched. All new styles are scoped to `.ctm.ctm2`.
- tags: PORT? (if Base has a contract pop-up)
- deploy: written to the Mac; user to commit

### 2026-11-24 23:50 · Enterprise · Login: logo centred on top of the sign-in card, better hovers
- files: src/components/login/LoginPage.css
- The Next Management logo now sits centred above the sign-in form (cube on top, name and "by Next Finance" under it); the kicker, heading and lede are centred under it (also on forgot / reset / notices).
- Hovers: fields lift a hair and their icon turns green; "Sign in" floods with lime out of its disc (label turns ink, the disc turns ink with a lime arrow); "Create an account" fills with mint from the middle; the eye button springs. Launch animation unchanged.
- tags: KERNEL (LoginPage is shared by both apps; CSS only, nothing in its API changed)
- deploy: written to the Mac; user to commit

### 2026-11-24 06:30 · Enterprise · Settings: three columns — You, Your company, Pages
- files: src/components/pages/settings/SettingsPage.tsx, src/components/pages/settings/SettingsModern.css
- The Settings landing is now one white header bar (title, one line, search) and three columns side by side: You (Interface, Integrations, Your account) · Your company (Organization, Products & Services, Pipelines, Proposal, Tasks, APIs) · Pages. Each column has its own icon, sub-line and a count (n/total while searching); the page doesn't scroll, each column's list of cards does, with a soft fade at the bottom. Every card is the same size in every column (icon, name, one or two lines, figures). Under 1100px wide the columns stack and the page scrolls.
- Search keeps the three columns ("Nothing here matches …" in an empty one).
- tags: PORT? (src/base/pages/settings has its own landing)
- deploy: written to the Mac; user to commit

### 2026-11-24 06:20 · Enterprise · Reports: modern look, new palette, 3D charts
- files: src/components/pages/sales/extras/ReportCharts.tsx, src/components/pages/sales/extras/ReportsModern.css
- ReportCharts: new PALETTE (emerald, lime, aqua, indigo, amber, rose, pine…; also used by HomeReports/ReportsHome), bars/columns carry their colour as `--c`, the donut draws its ring's thickness underneath (hidden unless a parent sets `--rc-3d: inline`, so the homepage widgets look as before).
- ReportsModern (.rp.rp-mod only): header as one white bar with the views in a grey track and a lime pill; 3D columns (top + side faces, floor shadow; stacked/grouped too), a tilted donut with a rim, glossy bars, glowing lines, funnel with a sheen, pine tooltip; figures: first pine, second lime, rest grey/white.
- tags: PORT? (src/base/pages/reports has its own ReportsModern.css / chart copy)
- deploy: written to the Mac; user to commit

### 2026-11-24 06:10 · Enterprise · Billing › Licenses: licence billing, period by period
- files: src/components/pages/management/ManagementPage.tsx, NEW LicenseBilling.tsx, NEW LicenseBilling.css; NEW sql/162_license_bills.sql
- Billing: a Services / Licenses switch in the header. Services = the billing as it was. Licenses (LicenseBilling.tsx) works out every billing period of each recurring client_products line (its contract year's price incl. increases and partner cut ÷ periods a year, from its start; stops at the term end unless it auto-renews): To bill (next 30 days and up to a month late, Billed → number + date, Paid, Skip, Undo), Next 12 months (bars per month + the periods), Renewals (12 months, auto or needs signing, next invoice), Billed (history). Figures: recurring a year, to bill in 30 days, billed this year (and waiting to be paid), renewals in 90 days. Search in the header.
- DB: sql/162_license_bills.sql — `license_bills` (one row per billed licence period: client_product_id, period_start, amount, status to_bill/sent/paid/skipped, number, issued_on, sent_at, paid_at; tenant RLS). NOT applied yet (the Supabase tool asked for a confirmation nobody answered at night): until it is, the page works everything out and shows a banner instead of saving. Base doesn't use it.
- §7: 161 and 162 added to the table; next free 163 (written with the previous package).
- tags: DB, PORT? (Billing licences)
- deploy: written to the Mac; SQL 162 to apply in Supabase; user to commit

### 2026-11-24 05:40 · Enterprise · Management: Team, Backlog, Bonus, Incoming and Department in the modern look
- files: src/components/pages/management/ManagementPage.tsx (root gets .mg-mod; imports MgmtModern.css), NEW src/components/pages/management/MgmtModern.css
- As Billing / Clients: grey canvas instead of the dark band; the header one white bar (title in ink, the tabs a grey track with the lime pill, Week/Month/… a grey track with a white pill, grey wells, the gear a pine circle; the back arrow is gone like on Billing; under 1500px the period wraps below the tabs). The figures are cards: the first pine, the second lime, the rest white (the band's --on/--glass tokens turned to ink per card). Lists and toolbars white cards with the lime hover ring; the Department folder room sits under the header.
- tags: PORT? (src/base/pages/management if it has the same tabs)
- deploy: written to the Mac; user to commit

### 2026-11-24 05:10 · Enterprise · Marketing: Social with real logos and posts; Website (AI) and Wallet tabs
- files: src/components/pages/contacts/ContactExport.tsx, MarketingOverview.css; src/components/pages/settings/integrations/brandIcons.ts (+ threads); NEW src/components/pages/contacts/website/{WebsiteTab.tsx, SiteRender.tsx, SiteRender.css, siteTypes.ts, sectionFields.ts, siteApi.ts, Website.css}, NEW src/components/pages/contacts/ads/{AdsTab.tsx, AdsTab.css}
- Social: every network shows its real mark (Simple Icons paths in brandIcons; Instagram gradient, TikTok/X/Threads black, YouTube red) wherever NetBadge is used. A row of cards per network (views, published, coming, engagement; click to filter) and a Posts / Calendar switch: Posts shows each post as it will look (account, networks, text, picture or link card) with its results (views, likes, comments, shares, clicks) or Publish; Calendar is the two-week board as before. The network Select is gone (the cards filter).
- Website and Wallet tabs: copies of Base's growth/website (AI builder; tables base_sites / base_site_versions, edge function site-ai — already in the shared DB) and growth/campaigns/AdsTab. The Wallet is a MOCK in localStorage "next-ads-ent-v1" that starts with 25.000 € funded and 22.500 € split across 7 Google / LinkedIn / Meta / TikTok campaigns. Actions › Website, Ads wallet, Customize the wallet.
- tags: PORT? (Social logos + posts view → src/base/pages/growth/campaigns/MarketingHub.tsx)
- deploy: written to the Mac; user to commit

### 2026-11-24 04:55 · Enterprise · Customer success (b): account pop-up like Projects, tick-on-hover, own figures, photos
- files: src/components/pages/clients/ClientsPage.tsx, src/components/pages/clients/CsModern.css (the "csa-" block rewritten); ClientsPage.tsx now also imports ../projects/ProjectsPage.css + ProjectsModern.css (for the .pjd pop-up frame)
- The account opens in the project pop-up's frame (.pjd: white header with chips and figures — last contact as the ring card, next renewal, ARR — a menu on the left, white cards): Overview (five summary cards, quick actions, health, priority, owners) · Contact · Automatic e-mails · Products · Upsells · QBRs · Revenue. Portalled to <body>; the upsell editor goes over it.
- List: no tick column — the logo turns into a tick on hover (as in Companies / Contacts), the header tick selects all, and the shared BulkBar (look "mod") acts on the picked accounts: add owner, priority, health, follow-ups, export. Column names sit right over the middle of their column (sort arrow at the side); the columns share the width evenly.
- Figures on top are each person's (pref csKpiSlots, up to 6 of 12: ARR, NRR, expansion, churn, renewals 90 d, accounts, needs contact, contacted 30 d, at risk, open upsells, QBRs planned, no owner): sliders button at the end, ⇄ on a card to swap or remove it.
- Profile photos: CsAvatar shows the person's photo (framework/avatars PicOr) everywhere on the page — owner picker, owners column, the account's owners.
- tags: PORT? (src/base/pages/clients/ClientsPage.tsx)
- deploy: written to the Mac; user to commit

### 2026-11-24 02:10 · Enterprise · Customer success: standard header, Clients-style list, account drawer
- files: src/components/pages/clients/ClientsPage.tsx (CustomerSuccessPage, new CsOwnerPick), src/components/pages/clients/CsModern.css (new "csa-" block at the end)
- Header like the other lists: search + Filters + Views (the shared FilterBar) in the header on Accounts; the owner pick is a round face (the team / me / a person) with a menu of people and their account counts; the five tabs are a grey track with the lime pill (labels from 1700px); the Actions menu follows the usual groups (Create · Data · Setup · Run now) with shortcuts, and gains Export (accounts to Excel) and Columns.
- Accounts list: the Clients rows (cx-table / cx-tr white pills), solid sticky column names (nothing shows through), sort + filter from each header (ColumnHead), columns dragged to reorder or chosen in Columns (pref csColumns). The Sort select and the chip row are gone: the old quick filters are now starting saved views (pref csSavedViews: Needs contact, At risk, Renewing in 90 days, Open upsell, High priority, No owner); filters are remembered per browser (cs-accounts-view). With no sort, "what needs you" still comes first.
- The account opens in a drawer over the page (no more squeezed list): green header with logo, health / priority chips and three figures, then Overview (quick actions, health, priority, owners) · Contact (rhythm, log, history) · E-mails · Business (products & renewals, upsells, QBRs, revenue). Same data and actions as before.
- tags: PORT? (src/base/pages/clients/ClientsPage.tsx has the same Customer success page)
- deploy: written to the Mac; user to commit

### 2026-11-24 01:45 · Enterprise · Deals › Funnel: pipeline in the header, fits the page, clearer drawing
- files: src/components/pages/sales/sales/SalesFunnel.tsx, SalesFunnel.css, SalesPage.tsx, SalesModern.css
- The pipeline picker (a Select, with each pipeline's number of deals) and Deals / Value moved into the Deals header next to Views (SalesPage owns them; funnelPipelineOf picks the first pipeline with deals in view). The figures row above the funnel (entered / open / won / win rate / lost) is gone.
- The funnel fills the space under the figures without page scroll (.sl-scroll.is-funnel; stages share the height, 48px minimum): each stage is a rounded bar (width by the square root of the deals that got that far, never wider than the stage before, so small stages stay readable next to a big first one), joined to the next by a soft band that carries the share that went on and how many didn't (−N). Left: stage and its share of the deals that entered; right: there now. A click on a stage opens its deals in a side panel (scrolls on its own). Animations kept (bars open from the centre, numbers count up, a light sweeps down now and then).
- Header: under 1560px the view switch shows icons only in Funnel too; the switch's pill now follows the active tab by index (--vi) instead of assuming the last one.
- deploy: written to the Mac / user to commit

### 2026-11-24 01:30 · Enterprise · Deals › Funnel: redrawn and animated
- files: src/components/pages/sales/sales/SalesFunnel.tsx, src/components/pages/sales/sales/SalesFunnel.css
- Each stage is now an SVG band that narrows into the next (rounded corners, pine → lime with a soft vertical gradient; Won a lime pill with a glow), with a light that sweeps down the funnel every few seconds. On opening (and on a new pipeline or Deals / Value): the bands unfold from the centre one after another, the stage names slide in with a thin bar of their share of the deals that entered, numbers count up, the "% went on" pills (coloured arrow by how good the rate is) and "there now" fade in after them; the figures on top pop in, the win rate has a small ring that fills. Hover lifts a band with a shadow; the picked stage glows lime and its deals pop in below, cards lifting on hover. Respects reduced motion.
- deploy: written to the Mac / user to commit

### 2026-11-24 01:15 · Enterprise · Deals: a new Funnel view (List · Board · Funnel · Forecast)
- files: src/components/pages/sales/sales/SalesFunnel.tsx (+ .css, new), src/components/pages/sales/sales/SalesPage.tsx
- One pipeline as a funnel (pipeline tabs when there are several; Deals / Value switch). Each stage's bar is as wide as the deals that got that far — the furthest stage each deal entered, from tracking_phase_events plus its current phase; a won deal went through all of them — tapering into the next, pine → lime, with the share that went on between stages and how many didn't get past the stage before; the last step is Won. Right: how many are in that stage now and their value. Top: entered · open · won · win rate · lost. A click on a stage lists the deals in it now (open one with a click). Uses the page's filters (shown), visiblePipelines and phaseEvents — no new reads.
- The Funnel tab follows the list's permission (perms.views.list); /sales/funnel opens it. Funnel sits before Forecast so Forecast stays the last tab.
- deploy: written to the Mac / user to commit

### 2026-11-24 01:00 · Enterprise · Deal page: the "Calculator" card is now "Price Calculator"
- files: src/components/pages/sales/trackings/TrackingDetail.tsx
- The card's title and its name in the page layout list. Text only.
- deploy: written to the Mac / user to commit

### 2026-11-24 00:55 · Enterprise · Handoff (Client → Contract → Handoff) in the modern look
- files: src/components/pages/sales/trackings/HandoffModern.css (new), HandoffClientForm.tsx, HandoffConfirmServices.tsx (each imports it after its own CSS)
- CSS only, scoped to the handoff's three panels (.hc / .dct / .hx). The dark green header becomes a white header card (title in ink, eyebrow with a lime dot, no glow); the steps are a grey track with the current step as a white pill and done steps with a lime tick; totals as grey pills; the main button in pine, ghost buttons grey, round close. Sections are white cards with the shared lift and round mint icons; every input / picker / date box is grey and turns white with a lime ring (white inside grey tiles and cards); switches and ticks are lime; segmented choices are grey tracks with a white pill; contract lines, contacts, service cards, products, notes and tasks are soft grey cards without borders or coloured edges; add buttons are grey pills (no dashed boxes); the summary column's figures are white cards, the total stays pine. Checked at 1280 and 1440.
- tags: PORT? (only if Base shows the handoff)
- deploy: written to the Mac / user to commit

### 2026-11-24 00:40 · Enterprise · Handoff: each deal line can be invoiced to its own company and contact (DB 161)
- files: src/components/pages/sales/trackings/BillToPicker.tsx (+ .css, new), HandoffClientForm.tsx, HandoffConfirmServices.tsx, TrackingDetail.tsx, src/components/pages/sales/sales/salesApi.ts, src/components/pages/clients/ClientWorkspace.tsx, SignedContractView.tsx, src/components/pages/management/IncomingConvertModal.tsx, sql/161_line_bill_to.sql (new)
- DB: sql/161_line_bill_to.sql — `bill_to jsonb` on client_products and tracking_potential_services ({company_id, name, legal_name, vat, address, contact_name, contact_email}; null = the client). Additive. Applied in Supabase.
- Handoff "Bill to" on every line (products in the contract step, services in the confirm step) is now BillToPicker: Company (the client by default, or any company — searched from companies_light, its legal name / VAT / address read from the company) + Contact (the client's contacts, or the picked company's people). The note under it shows who the invoice goes to and warns when that company has no VAT.
- Saved: products → client_products.bill_to (+ billing_contact_name/email from the picked contact); services → tracking_potential_services.bill_to (SERVICE_COLS gains bill_to) and the handoff package's service carries billTo (label) + billToEntity. Management's "convert to project" puts that company's legal name / VAT / address / billing contact on the project when all the package's services go to the same company, so Billing invoices it. Client page: "Bill to" shows the company · contact (and its VAT); the signed contract's Billing person shows the company.
- tags: DB · PORT? (Base has its own handoff only if it ports it; nothing it reads changed)
- §7: used 161 → next free 162.
- deploy: written to the Mac / 161 applied in Supabase / user to commit

### 2026-11-24 00:20 · Enterprise · Deal page header: one slim line (98px → 66px), client logo, status as an icon
- files: src/components/pages/sales/trackings/TrackingDetail.tsx, src/components/pages/sales/trackings/DealModern.css
- TrackingDetail: the letter avatar is now CompanyLogo (CompaniesPage export, logo from the company's website, else the initial); with a company it is a button that opens it in Companies and shows the company's name on hover. The second line (status badge, company chip with its links menu, contact names) is gone: the status is a round icon after the title (Active lime, Won amber, Lost red, On hold grey) whose name shows on hover and whose click opens a small menu of the four states (same rules as the Actions menu: Won / Lost need a win / loss phase; it calls applyStatus); "Edit anyway" (won deals) and the product name sit on the same line. The company's links stay in the Contacts card.
- DealModern.css (block Z6): smaller title (21px), the figures as 46px pills on the header's line down to 1100px (they dropped to a second line under 1360px), 38px back button, 42px actions button; the rename pencil shows only while pointing at the title. Checked at 1100 / 1280 / 1440 / 1913.
- tags: PORT? (src/base has its own TrackingDetail header)
- deploy: written to the Mac / user to commit

### 2026-11-24 00:05 · Enterprise · Deal page: the task / meeting / note composer redone as one compact writing surface
- files: src/components/pages/sales/trackings/DealModern.css
- Block (Z5) rewritten (the grey-card version of 23:50 looked heavy and, in a short Activity slot, scrolled inside the card). Now: one white surface with a hairline edge (lime while you write in it); the title and the details are plain text on it, no boxes; a thin rule, then a compact toolbar — priority as four small pills (the picked one in its colour), Quick / Process and Teams / Call / In person as small grey tracks with a white pill, date and time (and the meeting's start → end · duration) as grey pills sized to their text, and Add task / Schedule at the right end of the toolbar; a small × at the top right closes it. The task form went from ~330px to ~180px tall. The note composer uses the same surface with Add inside it. Checked at 1100 and 1440.
- deploy: written to the Mac / user to commit

### 2026-11-23 23:50 · Enterprise · Deal page: the task and meeting composer as one modern card
- files: src/components/pages/sales/trackings/DealModern.css
- A closing block (Z5), CSS only. The task and meeting forms in Activity sit in one grey card with white boxes; the title is a bigger first line; priorities are a white track (the picked one in its colour: Urgent red, High orange, Normal ink, Low grey); Quick / Process and Teams / Call / In person are white tracks with the picked one in lime; due date and time, and the meeting's date · start → end · duration, are pills on one line (they wrap on narrow panels); Cancel and Add task / Schedule sit together at the bottom right instead of a full-width button with Cancel under the card. The note composer is unchanged. Checked at 1100 and 1440.
- deploy: written to the Mac / user to commit

### 2026-11-23 23:35 · Enterprise · Deal page: every input box in one style (Activity forms, pickers, calculator lines)
- files: src/components/pages/sales/trackings/DealModern.css
- A closing block (Z4), CSS only. Text boxes, note / task / meeting editors, date and time pickers and selects: grey at rest, a touch darker on hover, white with one lime ring while you type or pick (the meeting name had a teal border, a teal halo and a lime outline at once; the ring was cut at the top by the panel). Inside grey cards the boxes stay white. Quick / Process and Teams / Call / In person are a grey track with a white pill; unpicked priorities grey, Normal / Low picked in ink; Add task / Schedule in pine (grey while disabled); an opened calculator line: plain receipt, soft drop zone, grey "Add". The keyboard ring from Z3 no longer stacks on these boxes.
- Activity head: Note / Task / Meeting slimmer (84px each) and the line under "Activity" may take two lines, so it isn't cut ("Nothing lo…").
- deploy: written to the Mac / user to commit

### 2026-11-23 23:20 · Enterprise · Deal page cards: hover, press and keyboard focus in one lime language
- files: src/components/pages/sales/trackings/DealModern.css
- A closing block (Z3), CSS only. Tasks, notes, contacts, calculator lines and contract templates lift 1px, turn white with a lime edge on hover and settle when pressed; keyboard focus is a lime ring that follows each shape (it was a squared teal outline on the calculator lines). The task check previews in lime; the small edit / remove buttons are round grey (lime to edit, red to remove); no orange glow on "High"; no dark edge on the left of calculator lines, their tools as grey pills; the proposal "+" in a lime circle; the drop zone tints lime on hover.
- deploy: written to the Mac / user to commit

### 2026-11-23 23:05 · Enterprise · Deals list: column heads exactly centred over their values
- files: src/components/pages/sales/sales/SalesModern.css
- The heads of the value columns (Potential value / Expected close, Close chance) were pinned to the right of a narrower box; every head but Deal now spans its whole column and is centred, the sort arrow sits outside the label so the words are on the column's centre, and the head row takes the list's 2px inset so heads and cells line up to the pixel (checked at 1280 and 1913). CSS only.
- deploy: written to the Mac / user to commit

### 2026-11-23 22:50 · Enterprise · Deals › Forecast: switches in the header, months folded, modern look
- files: src/components/pages/sales/sales/SalesForecast.tsx, SalesPage.tsx, SalesModern.css
- The forecast's switches (Month / Day, Full value / Weighted) and "Today" (jump to today) moved from the toolbar above the timeline into the Deals header, next to Views; the toolbar and the colour legend are gone, so the timeline is the only thing that scrolls and has the room. The forecast always opens by month at full value (SalesPage owns the state and resets it on entering Forecast; SalesForecast takes group / valueMode / jumpSignal props, its onGroupChange / onValueModeChange props are gone — SalesPage was the only user).
- Month view: a month with several deals starts folded to its total (count, sum, bar); clicking the month opens its deals, again folds them. A month with one deal shows it.
- Look (SalesModern.css block Z3): white month cards with the shared lift, round month nodes (pine; current month lime; past grey), lime bars, soft rows, white day cards without the red edge (overdue shows on the date and the ring), lime "Today" pill, grey pills for "show more" and the undated chips. Under 1560px the view switch keeps its icons only while in Forecast, under 1360px "Today" is an icon, so the header stays on one line (checked at 1280 / 1440 / 1913).
- deploy: written to the Mac / user to commit

### 2026-11-23 22:35 · Enterprise · New deals start with no product and no value; filter panel height in every browser; 135 auto-valued deals cleared
- files: src/components/pages/sales/sales/NewTracking.tsx, src/components/pages/clients/ClientsPage.tsx, src/components/pages/companies/CompaniesPage.css
- New deal drawer: the Products step is gone (the last step is "Details", or "Review" when the company has no deal fields) and createTracking gets no products, so a new deal has no product and no value; both are set by hand on the deal's calculator. Before, a picked product was seeded with its catalogue's first tier price (10.000 € for Konsolidator License).
- Clients › new upsell / cross-sell deal: the product you pick goes in with price 0 (no catalogue price). Renewal deals (the contract's price) and upsell → deal (the value typed on the upsell) are unchanged.
- Filter panel (FilterBar, used by Deals, Companies, Contacts, Clients, Projects): the panel clips and its body sizes from its content (flex 1 1 auto, min-height 0), so with 3+ filters it scrolls inside the panel in any browser (Safari included) and "Add a filter" stays reachable.
- DB data (no schema change): Konsolidator tenant, the 135 deals created in the app (not imported) whose value was exactly 10.000 €: their product line price set to 0 and trackings.product_price to null. The deals, products, notes and everything else are kept; the 49 imported 10.000 € deals were not touched.
- tags: DB (data only) · PORT? src/base/pages/sales/sales/NewTracking.tsx seeds the same tier price
- deploy: written to the Mac / data changed in Supabase / user to commit

### 2026-11-23 22:20 · Enterprise · Deal page panels (Activity, Contacts, Close probability, Calculator, Proposals, Documents) in the modern look
- files: src/components/pages/sales/trackings/DealModern.css
- A closing block (Z2), CSS only, scoped to the deal page. Tasks, notes, contacts, probability fields and calculator groups are soft grey cards without borders that turn white on hover; round lime checks, round mint avatars and timeline dots; the history filters are a grey track with a white active pill; priority and due dates are plain pills; the template card, empty proposal box and drop zone lose their dashed or coloured borders; the calculator total sits in the shared pine.
- Header: the company is a grey chip and the people follow in one line that shortens with an ellipsis (they used to wrap inside the chip).
- tags: PORT? (only if Base shows the deal page)
- deploy: written to the Mac / user to commit

### 2026-11-23 22:05 · Enterprise · Deal page (tracker) in the pop-ups' modern look
- files: src/components/pages/sales/trackings/DealModern.css
- A closing block (Z), CSS only.
  - Header: the header is one white card (26px radius, the shared lift) with a grey back button, mint round initials, a 28px name that shortens with "…", a grey chip for the company and the dark actions button.
  - Figures: grey tiles with the label above the value; Potential value is pine, and Close chance has a lime icon.
- The phase flow uses the shared pine and a sentence-case "of the way".
- Every card (Activity, Contacts, Close probability, Calculator, Proposals, Documents) gets the shared lift, a mint round icon and a 17px title. Collapse buttons are grey, "History" and the calculator group labels are sentence case, and the composer and "New" buttons are grey pills.
- At ≤1300px the figures wrap under the name (an existing rule).
- tags: PORT? (src/base deal page if it uses DealModern.css)
- deploy: written to the Mac · user to commit

### 2026-11-23 21:50 · Enterprise · Deals overview in line with Clients / Companies / Contacts / Projects
- files: src/components/pages/sales/sales/SalesModern.css
- A closing block (Z), CSS only.
  - Header: the "Deals" title is back (28px Space Grotesk) in a white header card (24/36px margins, 76px, 26px radius). Search, Filters and Views are grey 46px pills inside it.
  - View switch: List / Board / Forecast is a grey track with a white pill, replacing the green one.
  - Actions button: dark green with the lime grid, with no hop on hover.
  - Figures: pine → lime → white with the Projects radius, lift and type.
  - List: plain sentence-case column heads; rows with the Projects shadow and a lime ring on hover; mint initials for companies without a logo.
- Board and Forecast keep their own controls; they only inherit the header and figures.
- tags: PORT? (src/base has a deals page if it reuses SalesModern.css)
- deploy: written to the Mac · user to commit

### 2026-11-23 12:20 · Enterprise · Folders explorer list: the first row is no longer cut by the column heads
- files: src/components/pages/clients/ClientExplorer.css
- The list pulls itself up over the area's 14px padding (margin -14px), but its sticky heads used `top: 0`. They therefore sat 14px lower and covered the top of the first row. The heads now use `top: -14px`, and the first row gets a 6px gap. The old `:first-of-type` rule never matched, because it hit the head.
- deploy: written to the Mac · user to commit

### 2026-11-23 12:15 · Enterprise · Folders explorer: no second item count under folder cards
- files: src/components/pages/clients/ClientExplorer.tsx
- Card view: a folder's card no longer repeats "N items" under its name, because the count badge on the icon already shows it. Files keep their size · date, and search results keep their location. The list view is unchanged. This applies to both the client pop-up and the project pop-up, which share the explorer.
- deploy: written to the Mac · user to commit

### 2026-11-23 12:10 · Enterprise · Edit project: the days / € fields show the unit beside the number
- files: src/components/pages/clients/ProjectFormModern.css
- The modern .pf-input padding had dropped the room for the unit, so "d" and "€" sat on top of the numbers (Plan & team phase days, Pricing days and price). Unit fields now keep 30–34px on the right, hide the number spinners, and use tabular figures. Phase days are 104px wide, bold and right-aligned, and the unit turns green on focus.
- deploy: written to the Mac · user to commit

### 2026-11-23 12:00 · Enterprise · Project pop-up wider with richer pages; Edit project / New client form modernised
- files: src/components/pages/projects/{ProjectsView.tsx, ProjectsModern.css}, src/components/pages/clients/{NewClientForm.tsx, ProjectFormModern.css (new)}
- Project pop-up: the same size as the client's (min(1760px, 97.2vw) × 96vh).
  - Overview: one card with a big delivered ring (done, plus booked in lime), four figures (Sold in pine; Done, Booked, Left) and the bar. Then tiles, then a Roles card whose roles sit in a grid.
  - Phases: a strip of phase steps on top (number, name, bar, done/planned; the current one lime), then the phases as cards in a grid.
  - Team: people are cards in a grid.
- NewClientForm (Edit project and New client) now uses the client pop-up's look via the new ProjectFormModern.css:
  - Header: a white header card with mint initials, chips, grey figures and a pine Value.
  - Tabs: a grey track with a white pill (lime numbers).
  - Cards and fields: white cards, grey borderless inputs/selects/dates with a lime focus, soft empty states, ink buttons that turn lime.
  - Quote and footer: a pine quote, and a white footer card with an ink Save.
- Fix: the "Plan & team" tab crashed when a team member had no name (initials/hue now accept null).
- tags: PORT? (src/base copies of NewClientForm / projects)
- deploy: written to the Mac · user to commit

### 2026-11-23 11:40 · Enterprise · Project pop-up: one tab at a time, with Tasks and Emails
- files: src/components/pages/projects/{ProjectsView.tsx, ProjectsModern.css}, src/components/pages/clients/ClientWorkspace.tsx
- ProjectDrawer no longer scrolls one long page with a scroll-spy. Each menu item is a tab (Overview, Phases, Team, Recent activity, Billing, Tasks, Emails, Folders, Details & contacts). Each tab opens at the top under a head (white icon circle, title, hint) as in the client pop-up, and slides in.
- Overview adds tiles that open the other tabs: Phase, Team, Last activity, Tasks, Billing.
- Tasks: a new ProjectTasks list for the client's to-do (client_tasks, the same rows as the client pop-up's "Client" tasks). You can add a task with a due date, tick it done, and filter by Open / Overdue / Done / All. The menu shows the open count.
- Emails: the client pop-up's own ClientMail, embedded in a neutralised `.cw-backdrop.pjd-embed > .cw` wrapper so all its styles apply. ClientWorkspace now exports `ClientMail` and `Person`; the people are the project's contacts.
- Billing's first figure is pine.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-23 11:20 · Enterprise · One scrollbar everywhere; the project pop-up joins the client pop-up's family (with Folders)
- files: src/components/pages/clients/{ClientsModern.css, ClientWorkspaceModern.css, ClientExplorer.tsx}, src/components/pages/companies/CrmModern.css, src/components/pages/projects/{ProjectsView.tsx, ProjectsModern.css}
- Scrollbars: the Clients list, Companies, Contacts and the client pop-up now use Projects' scrollbar (8px graphite thumb, rgba(17,24,21,.16–.18), no track), with both scrollbar-color and ::-webkit-scrollbar set.
- Project pop-up (ProjectDrawer):
  - Header: a white card like the client pop-up's, with mint initials, a 28px name and chips (status, service with its blueprint, phase, activity, "Open client" in ink).
  - Figures on the right: "Delivered" is a pine card with a lime progress ring (it replaces the dark 100% disc), then Done and Value (hidden under 1300px).
  - Menu: a white card; the current item is lime-tinted with a lime icon.
  - Sections: mint section icons and a pine first figure.
  - The menu's jump to a section no longer scrolls ~100px too far (it measured offsetTop against the dialog).
- New "Folders" section: the client's directory in the same ClientExplorer as the client pop-up. ClientExplorer now reads the tenant from the client when tenantId is null.
- tags: PORT? (client folders / projects in src/base)
- deploy: written to the Mac · user to commit

### 2026-11-23 10:55 · Enterprise · Projects: no Columns button in the bar; the actions button behaves as on Clients
- files: src/components/pages/projects/{ProjectsView.tsx, ProjectsModern.css}
- The header's "Columns" button (list view) is gone. Columns stays in the actions menu (Setup › Columns, key F).
- The actions button no longer turns lime and tilts on hover or while open. It stays dark green with the lime grid and lifts its shadow, the same as Clients / Companies / Contacts, so its menu opens from the same spot.
- Opening a project from the list or the canvas still opens its pop-up in the test harness at 1440 and 1600 wide. A report that it no longer opens in the user's app could not be reproduced (the browser pane is not signed in).
- deploy: written to the Mac · user to commit

### 2026-11-23 10:45 · Enterprise · Projects › Canvas: the service pick is a drop-down right of Views
- files: src/components/pages/projects/{ProjectsView.tsx, ProjectsModern.css}
- The row of service pills above the board is gone. In Canvas view, a drop-down sits in the header right after Views. It looks like the Views pill, with a dark cube icon, the service name, the project count and a chevron. Its menu floats from the body and lists each service with its blueprint and count; the chosen one is lime. ProjectCanvas gets a `pickSlot` prop (a span in the tools).
- The board now starts right under the figures, so it gets more height. "Reading the time logged…" floats at the board's top right.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-23 10:35 · Enterprise · Projects › Canvas: one service at a time, no page scroll
- files: src/components/pages/projects/{ProjectsView.tsx, ProjectsModern.css}
- ProjectCanvas no longer stacks one lane per service. A row of pills at the top picks the service whose phases you see (name, project count; the pick is remembered in localStorage pj.canvas.svc), and its blueprint shows on the right.
- The board fills the rest of the page and never scrolls vertically: each phase column scrolls on its own, and the board scrolls or pans sideways when there are many phases. The lane header that was half hidden under the figures' fade is gone, and so is that fade.
- tags: PORT? (src/base projects, if it has the canvas)
- deploy: written to the Mac · user to commit

### 2026-11-23 10:20 · Enterprise · Projects looks like Clients (header, switch, figures, list); Clients' list fixed
- files: src/components/pages/projects/ProjectsModern.css, src/components/pages/clients/{ClientsPage.tsx, ClientsModern.css}
- Projects: a closing block (Z) gives it Clients' look: the #f1f3f2 canvas, the header bar (24/36px margins, 76px, 28px title), the List/Canvas switch, the dark action button with the lime grid and the figure cards. The list now matches Clients: no white sheet, white 20px-radius rows on the canvas, sentence-case column heads and mint initials. In the canvas view the lanes are a shade darker than the page, with white cards and mint initials.
- Clients › list: the client column is wider (minmax 240px, 2.2fr), so the name and status fit. Tag columns (Services…) start at the left and fade out instead of being cut on both sides. Tighter gaps under 1360px, and no horizontal scroll at 1280.
- Companies / Contacts already share that list look (white rows, mint initials, same heads); no change.
- tags: PORT? (src/base projects/clients pages)
- deploy: written to the Mac · user to commit

### 2026-11-23 10:00 · Enterprise · Clients › Contracts: a group's window is wider and cleaner
- files: src/components/pages/clients/{ContractsBoard.tsx, ContractsBoard.css}
- GroupView / MergeDialog: the window is 1280px wide (it was 1080). Each contract is a card with real columns: a number (a lime star for the main one), the name with "Main" and its products plus the signing day, the term with a progress bar, the status, the yearly value and the actions.
- "Make main" / "Take out" stay hidden until the row is hovered or focused (always shown on touch), so they no longer run into the amounts. The main row is white with a lime ring.
- tags: PORT? (src/base has its own ContractsBoard)
- deploy: written to the Mac · user to commit

### 2026-11-23 09:50 · Enterprise · Contract windows and the client's Contracts tab open with everything folded
- files: src/components/pages/sales/extras/{ContractView.tsx, ContractTerms.css}, src/components/pages/clients/{SignedContractView.tsx, ClientWorkspace.tsx}
- ViewSec starts folded (open defaults to false). The localStorage memory from 09:45 is gone, so every window opens as a summary: the hero plus one row per section. Edit forms stay always open (fold={false}).
- SignedContractView: every product starts folded, and "Open all" hides while Products is folded.
- Client pop-up › Contracts: every contract card starts folded. A link that focuses a contract still opens that one.
- tags: PORT?
- deploy: written to the Mac · user to commit

### 2026-11-23 09:45 · Enterprise · Clients › Contracts: the contract windows fold (sections and products)
- files: src/components/pages/sales/extras/{ContractView.tsx, ContractTerms.css}, src/components/pages/clients/SignedContractView.tsx
- ViewSec (shared by ContractView, SignedContractView and the group/merge windows) folds. Click its head or the chevron; the animation uses grid rows 0fr→1fr. Each section's folded state is remembered on this computer (localStorage ctv.fold.<title>). New props: fold (false = always open, used by the edit forms), open (the default) and id.
- SignedContractView: each product is one row (initial, name, terms, amount, chevron) until opened. Open shows its price facts, year chips and lines; the open product turns white with a lime initial. One product starts open, several start folded, and "Open all / Fold all" sits in the section head.
- Lower hero cards (136px), tighter sections, table rows, side facts and footer, and a lime hover on folded cards.
- tags: PORT? (src/base has its own copies of ContractView / SignedContractView / ContractTerms.css)
- deploy: written to the Mac · user to commit

### 2026-11-23 09:30 · Enterprise · Client pop-up › Contracts: contract cards fold, the page uses less height
- files: src/components/pages/clients/{ClientWorkspace.tsx, ClientWorkspaceModern.css}
- Every contract is a card that folds (state kOpen; only the first is open by default, and a link that focuses a contract opens that one). A shut card is one row: the name and its terms, the status, a small term bar with "Ends / Renews <date>" (amber when ending soon, grey when ended), and the contract value or net to us. Click the row or the chevron to open it. The animation uses grid rows 0fr→1fr.
- The tab head shows the count ("12 contracts · 2 of 2 products running") with "Expand all / Collapse all" and "Open in Contracts" beside it, so the separate bar is gone. The open icon turns lime. The hero cards, the money boxes and the year rows are lower. With 12 contracts the page went from ~7,700px to ~2,000px tall.
- tags: PORT? (if Base shows a client's contracts)
- deploy: written to the Mac · user to commit

### 2026-11-23 09:15 · Enterprise · Files show the real app logos (Excel, Word, PowerPoint, PDF, Outlook…)
- files: src/components/framework/FileLogo.tsx (new), src/components/pages/clients/{ClientExplorer.tsx, ClientExplorer.css}
- New framework/FileLogo.tsx: `<FileLogo name mime size />` and `fileLogoKey(name, mime)`. They map extensions and mime types to real logos: Excel (xls/xlsx/csv), Word, PowerPoint (also key), PDF, Outlook (eml/msg/ics), OneNote, Access, image, video, audio, zip, text, markdown, json, html, Photoshop, Sketch and font. The SVGs are inlined from vscode-icons (MIT, @iconify-json/vscode-icons 1.2.100), so nothing loads from the network.
- The client explorer uses the logos in cards and in the list. Image thumbnails still win over the logo, and types without a logo keep the generic page with its badge.
- tags: PORT? (FileLogo is generic; Base may use it for any file list)
- deploy: written to the Mac · user to commit

### 2026-11-23 09:05 · Enterprise · Client pop-up › Folders: no header, more room for files
- files: src/components/pages/clients/{ClientExplorer.tsx, ClientExplorer.css, ClientWorkspace.tsx, ClientWorkspaceModern.css}
- The "Folders" title and its explanation are gone from above the explorer. The name now sits at the start of the explorer's bar (new props title / hint / extra on ClientExplorer). The explanation is the title's tooltip, and "Bring N proposals" moved into the bar.
- The status line is now the footer of the folder card, and the Folders body has an 18px bottom padding, so the explorer runs down to the sidebar's last card. That gives about 100px more height for files. When the bar is narrow (container ≤1120px), Templates and New folder show only their icons.
- tags: PORT? (if Base reuses the explorer)
- deploy: written to the Mac · user to commit

### 2026-11-23 08:50 · Enterprise · Client pop-up › Folders is a full file explorer
- files: src/components/pages/clients/{ClientExplorer.tsx (new), ClientExplorer.css (new), ClientWorkspace.tsx, ClientWorkspaceModern.css}
- The client's Folders tab now uses ClientExplorer instead of the old box list. It has back/forward/up, clickable breadcrumbs, a folder tree on the left (hidden on narrow widths), search across the whole directory, a Cards/List switch with sortable columns, folder and file icons with type badges and image thumbnails, and a status line.
- Multi-select with ⌘/Ctrl, Shift and a drag box. Drag onto folders, the tree or the breadcrumbs to move (hold Alt to copy). Right-click an item for Open, Rename, Cut, Copy, Paste into, Duplicate, Note, Download and Delete; right-click the background for New folder, Upload, Paste, Select all, view and sort. Shortcuts: ⌘C/X/V/D/A, F2, Delete, ⇧⌘N, ⌘↑/↓ and the arrow keys.
- Same tables as before (client_folders.parent_id, client_files.folder_id, storage bucket); no schema change. Copying files copies the storage objects. The old default export ClientDirectory is left in place, unused.
- tags: PORT? (src/base clients folders, if Base shows a client directory)
- deploy: written to the Mac · user to commit

### 2026-11-23 08:35 · Enterprise · Folder templates: fold folders (and Collapse all / Expand all)
- files: src/components/pages/clients/{ClientDirectory.tsx, ClientDirectory.css}
- A chevron before every folder that has something inside hides / shows its insides; the count badge turns dark while folded. "Collapse all" / "Expand all" beside "Client directory". Folded folders are remembered per template on this computer (localStorage fte.fold.<template id>).
- Shift-click runs only through the folders shown; adding inside a folded folder (+ or Tab) opens it; dragging onto a folded folder opens it after a moment so you can drop deeper. Picked rows keep their lime look on hover.
- tags: none
- deploy: written to the Mac / user to commit

### 2026-11-23 08:25 · Enterprise · Folder templates: Enter keeps the name (no new folder below)
- files: src/components/pages/clients/ClientDirectory.tsx
- Typing a folder's name, Enter (or Esc) now just keeps it and leaves the field; it no longer adds another folder underneath. New folders come from "Add a folder" / "Add a subfolder", the + on a row, Tab (one inside) or "New folder with these". Hint text updated.
- tags: none
- deploy: written to the Mac / user to commit

### 2026-11-23 08:20 · Enterprise · Settings › Clients › Folder templates: work on the tree like a folder repository
- files: src/components/pages/clients/{ClientDirectory.tsx (FolderTemplatesEditor), ClientDirectory.css}
- Pick folders: click a row (outside its name), ⌘/Ctrl-click to add or take one, Shift-click for a run, ⌘/Ctrl-A for all; Esc unpicks. Picked rows turn lime; a dark bar at the bottom says how many and offers "New folder with these" (⌘/Ctrl-G: a new folder where the first one was, the picked ones inside, its name ready to type), Pick all, Remove (Delete).
- Drag (by the row / its grip): the picked folders travel together (a dark ghost "Name + N more"); drop in the middle of a folder = inside it, near its top / bottom edge = before / after it (green line), on "Client directory" = top level. A folder can't go into itself or its own subfolders; a picked folder inside another picked one moves along with it.
- Every move / group / remove has one step of Undo (toast with Undo, or ⌘/Ctrl-Z), and saves itself like the rest. Rows show how many folders are inside; the editor's tree in the new look.
- tags: PORT? (Base has folder templates in its own settings, if it wants the same)
- deploy: written to the Mac / user to commit

### 2026-11-23 08:05 · Enterprise · Client pop-up › Tickets is the Tickets page's own desk, on that client
- files: src/components/pages/homepage/shared/HomeTodo.tsx (TicketDesk: new prop `scope`), src/components/pages/clients/{ClientWorkspace.tsx, ClientWorkspaceModern.css}
- TicketDesk `scope={{ clientId, companyId, name }}`: loads only that client's tickets (loadClientTickets: by client or its company, resolved ones too), starts on "All" and on tickets; no Inbox / Tasks sections, no "whose" switch, no mail reading or sync (keys I / S off); new tickets (button, N, board "+") come with the client and company; the title shows the client's name above "Tickets". Everything else is the page's: list ⇄ board, column heads that sort / filter, quick filters, search, saved columns, the ticket opening beside the list (full panel below 1500px), bulk actions, the ticket sheet.
- ClientTickets (the old simple list + quick add + drawer) replaced by `<div className="tkp-page is-panel cw-tkp"><TicketDesk page scope=… /></div>`; the body is fixed-height on Tickets (like Emails / Folders) so the desk scrolls inside.
- tags: PORT? (Base has no client tickets — none)
- deploy: written to the Mac / user to commit

### 2026-11-23 07:50 · Enterprise · Client pop-up: a Cross-sells page, the same as Upsells with the Cross-sell pipelines
- files: src/components/pages/clients/{ClientWorkspace.tsx, ClientsPage.tsx}
- New menu entry "Cross-sells" (after Upsells, crossed-arrows icon): ClientUpsells with motion="cross_sell" — only the client's client_upsells with motion cross_sell, its figures, and "New cross-sell", which offers only pipelines marked Cross-sell (pipelines.expansion_kind, SQL 129) and makes the deal there the same way. Upsells now shows only motion upsell (rows without it count as upsell). ClientUpsells/NewUpsellDeal take motion / kind; texts follow ("upsell" / "cross-sell").
- tags: PORT? (Base Customer success)
- deploy: written to the Mac / user to commit. To use it: Settings › Pipelines › "NextReporting CrossSell Pipeline" → switch "Cross-sell" on.

### 2026-11-23 07:40 · Enterprise · Upsells for real: "New upsell" makes a deal in an upsell pipeline (SQL 129 applied)
- files: src/components/pages/clients/{ClientsPage.tsx, ClientWorkspaceModern.css}; sql/129_expansion_pipelines.sql now applied in Supabase
- **DB** SQL 129 `expansion_pipelines` (written 2026-11, never run) applied 2026-11-23 via apply_migration and tested in a rolled-back DO block (a deal in a pipeline marked upsell for a client's company → its client_upsells row, value from tracking_products). Adds `pipelines.expansion_kind` (upsell / cross_sell), `client_upsells.motion` and the triggers that keep a deal and its upsell as one (the deal leads: status, name, value, owner). Base: additive; nothing changes for Base until a Base pipeline gets expansion_kind.
- Client pop-up › Upsells: "New upsell" is a tile the size of the figures (ink, lime + circle, turns lime on hover). It opens a 2-step window: 1) pick a pipeline — only those marked Upsell in Settings › Pipelines (none → how to mark one, with a link); 2) deal name (prefilled "Client · Product") and the product (searchable catalog, first tier price). "Create the deal" makes the deal for the client's company in the pipeline's first sales phase, you as owner (createTracking + setTrackingOwner); the upsell appears through the trigger; "Open the deal" goes to Sales. The empty state opens the same window. Editing an existing upsell keeps the old editor.
- tags: DB. PORT? (Base Customer success upsells, if it wants deals behind them)
- deploy: SQL applied in Supabase; app files written to the Mac / user to commit. To use it: Settings › Pipelines › open "Konsolidator Upsell Pipeline" → switch "Upsell" on (that also links the deals already in it to the clients' upsells).

### 2026-11-23 07:25 · Enterprise · Client pop-up: page switches as a view transition, a gliding menu pill, every page in the same look
- files: src/components/pages/clients/{ClientWorkspace.tsx, ClientWorkspaceModern.css}
- Switching pages (menu, header figures) runs document.startViewTransition on the body only (view-transition-name cw-body; header and menu stay put): the old page lifts away and blurs out (0.2s), the new one rises in (0.5s), direction-aware (down the menu from below, up from above); its cards settle in one after another. Without view transitions or with reduced motion: the old single rise. html[data-cw-vt] scopes the CSS to this switch only.
- The menu's selection is one lime-tinted pill (cw-side-ink, back on) that glides with a spring to the page you pick; the icon pops.
- Same look on every page: Tickets / Emails / Folders titles like the others (white icon circle, 26px title); every green-gradient button (New upsell, Add a mail rule, Upload, Open ticket…) is an ink pill that turns lime; Tickets' Open / Resolved / All a grey track with a white pill; empty states and the new-ticket bar as white cards; Upsells' figures pine / lime / white; Deals' card with a lift and lime ring on hover, grey wells inside.
- tags: PORT? (Base's client pop-up)
- deploy: written to the Mac / user to commit

### 2026-11-23 07:10 · Enterprise · Client pop-up: menu and content on the header's grid, nothing cut when scrolling
- files: src/components/pages/clients/ClientWorkspaceModern.css
- Replaces 07:00's centring (it left wide empty gutters on both sides): the menu now starts under the header's left edge and the content ends under its right edge, 20px between them; the tab content uses the full width (no max-width). What scrolls up fades out under the header (22px mask) instead of being cut.
- tags: PORT? (Base's client pop-up)
- deploy: written to the Mac / user to commit

### 2026-11-23 07:00 · Enterprise · Client pop-up: header apart from the content, the menu beside it, both centred
- files: src/components/pages/clients/{ClientWorkspaceModern.css, ClientWorkspace.tsx}
- The header is its own white bar (26px, like every page's header) with air under it; its tags and figures become grey wells (Signed stays pine), the × a grey circle.
- The menu is a white card right beside the content; menu + content are centred together in the window (wide windows no longer leave a big gap between them). The gutters belong to the menu's left and the body's right, so scrolling still works anywhere on the right. Emails / Tickets / Folders keep their wider column (1400px). The open page is a lime-tinted pill; the menu items lost their tooltip (it covered the counts).
- tags: PORT? (Base's client pop-up, if it shares this look)
- deploy: written to the Mac / user to commit

### 2026-11-23 06:45 · Enterprise · Billing redesigned: new look, an invoice sheet with its status, and Base's Workflows · Blueprints · Issuing companies
- files: src/components/pages/management/{BillingPanel.tsx, ManagementPage.tsx, BillingModern.css (new)}, src/components/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, Guided.tsx, Guided.css, PdfPaper.tsx, flowsApi.ts, flowsUi.tsx (copies of Base's src/base/pages/billing/flows as of 22 Nov, adapted), flowsTypes.ts, FlowLogo.tsx (new)}, supabase/functions/billing-flows/index.ts (new: adopted from src/base/requests/billing-flows.index.ts.txt)
- Look (/billing only; Management's tabs untouched): grey canvas; the header one white bar — title, a lime pill Invoices · Workflows · Blueprints · Issuing companies, the month and Saved days as grey wells, the gear as an ink circle. The figures as the home's (pine Outstanding, lime Collected, white Awaiting / Overdue / Cutoff with tinted icons). Controls one white sticky bar: To bill · Sent · Paid · History and Delivered · Scheduled · Both as grey tracks with a white pill, search, one "Filters" pill (sort, company, type in a small card), Excel. Invoices as white cards (mint initials, lime ring on hover).
- The invoice sheet: clicking any row (to bill, sent, paid) opens it instead of expanding inline. Status tab: a track Work logged → Billing cutoff → Sent → Due (in N days / N days late) → Paid; "the entries now add up to…" with Fix; E-mails (what the workflows sent for it, what's coming: invoice mail / reminder before due / overdue reminder with dates, from which workflow; "Get it ready" for invoices sent before workflows; no billing e-mail warning; "Set up a workflow" when none); Activity (status changes + e-mails, failures in red); Billed to. Breakdown tab: the bill's lines, who's responsible and its entries — each entry has "Bill in ‹month›" (moves its billing — it replaces dragging entries between rows, which went with the inline expansion). Footer: Adjust, Invoice PDF, Unsend, Mark as sent / Mark paid / Undo payment. Rows keep only the PDF and Mark paid; Unsend and Fix moved into the sheet.
- Workflows / Blueprints / Issuing companies: Base's guided editors (workflow wizard, company wizard, blueprint stepper, setup checklist, who-gets-what, latest e-mails) in Enterprise on the same tables (SQL 156, tenant-scoped). Enterprise differences: no "On the billing day" trigger (no auto invoices) — new workflows start on "When an invoice is sent"; the first issuing company starts from Billing's invoice details (issuer, VAT, IBAN…); "New …" sits in the header.
- Stamping: Mark as sent now also writes what the workflows need onto the invoice — client_id, bill_to (legal name, VAT, address, all billing e-mails of the project, contact), number (the PDF's, else the next free one), issue_date, tax_rate — and its lines in invoice_lines (one per role: days × rate). Older sent invoices get it from the sheet's "Get it ready".
- Edge function billing-flows (v2, source now supabase/functions/billing-flows/index.ts): for tenants.plan = 'enterprise' it also takes project invoices, but only stamped ones (bill_to not empty); Base companies behave exactly as in v1 (project_id is null, all invoices). Same actions (due/run/pdf/test), same cron.
- tags: KERNEL? no. DB: none (uses SQL 156's tables + invoices/invoice_lines columns that exist). PORT? the invoice sheet idea (status track + e-mails) could suit Base's invoice pop-up. Base: billing-flows is now kept in supabase/functions/billing-flows — edit it there (or ask) so the Enterprise path isn't lost.
- deploy: app files written to the Mac / user to commit; user to deploy the edge function: `npx supabase functions deploy billing-flows --project-ref eloadnqjcrvdnvdcoqap`

### 2026-11-23 06:30 · Enterprise · Clients: cards/list beside the calendar; the client pop-up in the new look, one motion per tab, tabs that don't reload
- files: src/components/pages/clients/{ClientsModern.css, ClientWorkspace.tsx, ClientWorkspaceModern.css, ClientsPage.tsx}
- Clients header: the cards / list switch moved to the right, beside the calendar; the search sits after the title (up to 440px).
- Pop-up, "double reload": the page slid in and then each block animated again (and again when the data landed after the skeleton). Now one short rise per tab, the data simply fades in. Tickets, Emails (ClientWorkspace) and Upsells (ClientsPage) keep what they last read per client (TK_CACHE, MAIL_CACHE, UPSELL_CACHE): coming back shows it at once and refreshes quietly instead of a loader every time.
- Look: the open tab a white pill with its icon in a lime circle; figures as on the home (deep pine with drifting light, lime, white with tinted icons), also the contract's main figure; buttons ink pills (lime on hover); switches a grey track with the chosen one white; the client's initials in mint.
- Projects: each project its own white card (lime ring on hover); opened, its figures are a row of grey tiles and the roles a full-width table under them, Delete / Edit as pills; the total a white bar (was a dark band).
- tags: PORT? src/base clients pop-up if Base has it
- deploy: written to the Mac; user to commit

### 2026-11-23 06:15 · Enterprise · Clients / Contracts header: search right after the title, one 10px gap everywhere; the tabs keep their names; first list row not faded
- files: src/components/pages/clients/ClientsModern.css
- Header: the title no longer stretches (it left a hole before the search) — the search sits right after it; every control (search, Filters, Views, cards/list, as-of, Clients / Contracts, Actions) 10px apart (the tabs and Actions had -10px margins and touched their neighbours).
- Clients / Contracts: after a click, leaving the switch folded the names away (the old dark-header rule: focus-within → collapse) — they now always stay; the pill slides with a soft spring.
- Lists (clients and contracts): the column names' fade no longer covers the first row; the sticky header keeps a solid band.
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-23 06:05 · Enterprise · Filters / Views one button everywhere, a modern date picker and "as of" pill on Clients, a livelier Actions menu
- files: src/components/framework/{ActionsMenu.css, DatePicker.tsx, DatePicker.css}, src/components/pages/clients/{ClientsPage.tsx, ClientsModern.css}, src/components/pages/companies/CrmModern.css
- Filters / Views: identical on Clients, Companies and Contacts (46px grey well, 13.5px, green 16px icon, ink text; lime with an ink count when filters are on) — Clients had pale mint icons.
- DatePicker gets `look="mod"` (KERNEL-free, framework; old look unchanged elsewhere): white 26px card, no pine band, round days, the chosen one lime, today ringed in ink, "Today" an ink pill; opens with a soft scale + unblur. Clients' "as of" calendar uses it.
- "As of" on Clients: once a day is picked the button becomes one amber pill (calendar in a white circle, "As of" over the date, × inside) — before, the label spilled under the bar and the × floated; the title never shrinks, the search gives way, and under 1360px Clients / Contracts keep only their icons while a day is picked.
- ActionsMenu (every page): the card grows out of the button's corner with a soft spring and unblurs, rows slide in one after another, icons pop, section lines draw; closing folds it back; the button's four dots gather into an ×.
- tags: PORT? src/base ActionsMenu / DatePicker if Base copied them
- deploy: written to the Mac; user to commit

### 2026-11-23 05:50 · Enterprise · Clients & Contracts in the new look (header bar, home figures, mint initials)
- files: src/components/pages/clients/ClientsModern.css
- Header: a white 26px bar (as on Tickets and the CRM lists) with search / Filters / Views / layout / as-of as grey wells; Filters lime when filters are on; cards/list toggle a white circle on the grey track; Clients / Contracts a lime pill (was the green gradient); Actions the pine circle.
- Figures as on the home: the first deep pine with mint and lime light drifting in it, the second fresh lime (ink text, ink bar, a sheen on hover), the white ones with their icon in its own tint (aqua, violet, sky); they lift on hover, the icons spring.
- Cards (clients and contracts): the companies' initials in the CRM's mint circle (lime on hover; a logo in a white circle); a lime ring on hover; running contracts' bar emerald; the contract selection bar the ink dock.
- Nothing cut on a card: client names, where / what, contract names and their products take up to two lines; the card's arrow gave its room to the figures (the whole card opens the client).
- tags: PORT? src/base clients if Base has the same list
- deploy: written to the Mac; user to commit

### 2026-11-23 05:35 · Enterprise · Filters: the panel scrolls with any number of filters (Deals, Clients, Companies, Contacts, Projects, Contracts)
- files: src/components/pages/companies/{CompaniesPage.tsx, CompaniesPage.css} (FilterBar is shared by every list page)
- Bug: the panel's body is a flex column; with several filters its children (rows with value lists, the field picker) shrank instead of the body scrolling — the picker collapsed to 2px and rows overlapped, so nothing more could be picked. Now every child keeps its height (flex-shrink 0) and the body scrolls; the panel's height is capped to the space under its button (never past the screen), header and footer stay put.
- Adding a filter: the field picker and the new row scroll into view at the bottom.
- tags: PORT? src/base if Base copied FilterBar
- deploy: written to the Mac; user to commit

### 2026-11-23 05:20 · Enterprise · Company / contact pop-up: every detail in the header is a direct link, nothing cut
- files: src/components/pages/companies/{CompaniesPage.tsx, CrmModern.css}, src/components/pages/contacts/ContactsPage.tsx
- New helpers (CompaniesPage.tsx): outlookHref (Outlook on the web, new message to), teamsCallHref (Teams call, users=4:<number>), mapsHref (Google Maps search).
- Header links: "In sales" opens the deal (/sales?tracking=…) when there's one, else the Deals section (StatusPills `onSales`); website opens the site; e-mail opens Outlook; mobile / telephone call from Teams; location opens Google Maps with the full address; "N people" opens the person when there's one, else the Contacts section. All open in a new tab, the name on hover says what happens.
- The header chips read in full (max 440px instead of 230: "In sales · Konsolidator New Sales Pipeline"); the detail pills may use the whole row.
- tags: PORT? src/base companies / contacts drawers if Base has them
- deploy: written to the Mac; user to commit

### 2026-11-23 05:05 · Enterprise · Pop-up warning: one smooth scroll to the field, only its box pulses
- files: src/components/pages/companies/{CompaniesPage.tsx, CrmModern.css}
- dwFlashField now scrolls the panel once, straight to the field (centred; instant when it's far) instead of the section scroll followed by a second scroll; only the box you type in / pick from gets a soft amber ring that breathes twice — no label colour, no section-head fallback (when no field matches, it just goes to the section). No focus any more (an address box would open its map).
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-23 04:55 · Enterprise · Pop-up warning: the field you pick pulses; no "CRM" chip in the Types column
- files: src/components/pages/companies/{CompaniesPage.tsx, CrmModern.css}
- Picking a field in the warning triangle's list goes to its section and the field itself pulses three times in amber (its label turns amber) and gets the cursor (dwFlashField: finds the .dw-f by its label; falls back to the section head).
- TypeChips (the Types column on Companies and Contacts): "CRM" no longer shows — every row is in the CRM; a row with no other type shows "—". The contact pop-up's header drops the inherited "CRM" tag too. The Type filter still offers CRM.
- tags: PORT? src/base companies / contacts if Base shows the CRM chip
- deploy: written to the Mac; user to commit

### 2026-11-23 04:40 · Enterprise · Company / contact pop-up: pine header back, details as one row of slim pills; no warning text in the footer
- files: src/components/pages/companies/{CompaniesPage.tsx, CrmModern.css}, src/components/pages/contacts/ContactsPage.tsx
- The header is pine again (the user preferred it), laid out better: avatar · name · types on top with the warning triangle and × on the right; under a hairline the details as one row of slim 40px pills (icon + value, the name on hover) that wrap — none is squeezed out any more (the company's "2 people" showed again).
- The warning triangle's list now also closes on a click anywhere outside (the listener runs in the capture phase; the pop-up stops mousedowns from bubbling).
- Footer: only the trash can, Cancel and Save; the note shows just "Saved ✓" or an error — what's missing lives in the triangle.
- tags: PORT? src/base companies / contacts drawers if Base has them
- deploy: written to the Mac; user to commit

### 2026-11-23 04:25 · Enterprise · Company / contact pop-up: white header, a warning triangle for what's missing, Delete as a trash can
- files: src/components/pages/companies/{CompaniesPage.tsx, CrmModern.css}, src/components/pages/contacts/ContactsPage.tsx
- DwAlerts (new, CompaniesPage.tsx): what's still required as an amber triangle with its count beside the ×; pointing at it or a click opens a card listing the fields, each goes to its section (contacts: info / address / companies; companies: company). Replaces the contact's "To fill in" tile; the footer note just says how many are empty.
- DwDelete (new): Delete is a trash-can circle; the first click turns it into a red "Delete permanently?" pill with a × to keep it (no browser confirm any more), it calms down after 6 s.
- Look: the header is white (no pine band) — avatar in the list's mint circle, eyebrow with a lime dot, details as grey wells, × a grey circle; the open section's icon lime; footer buttons 46px pills.
- tags: PORT? src/base companies / contacts drawers if Base has them
- deploy: written to the Mac; user to commit

### 2026-11-23 04:10 · Enterprise · Companies & Contacts: the multi-select bar, its menus and Merge in the modern look
- files: src/components/pages/companies/{CompaniesPage.tsx, CrmModern.css}, src/components/pages/contacts/ContactsPage.tsx
- BulkBar gets `look="mod"` (Companies & Contacts pass it; Deals keeps its bar): the home's ink dock — the count in a lime circle, "Select all" a soft pill, each action a 42px pill with its icon in lime, the open one lime, a white round ×; red "Sure?" for deletes.
- Its menus (Add to company, Assign to, Add a type, Part of a group, More…): white 22px cards, the title with a lime count chip, a grey search pill with its icon, 42px rows; people and companies show their initials in the list's mint circle (BulkAction `avatars`); More lists each action with its icon in a circle, Delete in red; the last button's menus open to the left so they never leave the screen.
- Row ticks: round, lime when picked.
- Merge (MergeModal): a white 28px card, lime icon circle, the record that stays in lime, every value a pill (the chosen one white with a lime ring and an ink dot), Cancel / Merge as pills (Merge in ink).
- tags: PORT? src/base companies / contacts if Base has the bar
- deploy: written to the Mac; user to commit

### 2026-11-23 03:55 · Enterprise · Companies & Contacts: one avatar style, the header as a white bar with more room
- files: src/components/pages/companies/CrmModern.css (used by both pages)
- Avatars: people now use the companies' circle — mint with the initial in green (was pine with lime) — in the Contacts list, under a company's row, in the pop-ups' people lists and pickers; a company's logo sits in a white circle with a hairline.
- Header: a white 26px bar (as on Tickets) aligned with the rows, 76px tall; search / Filters / Views / count are grey wells inside it (no shadows), Actions the pine circle; page padding 24px 32px and 26px between the bar and the list — identical on both pages (same row height, 72px, on both).
- The people count + chevron on a company row is one pill, no longer cut by its cell when opened.
- tags: PORT? src/base companies / contacts if Base has the same lists
- deploy: written to the Mac; user to commit

### 2026-11-23 03:40 · Enterprise · Calendar To-do panel: the home's desk look, and widened it is the Tickets page
- files: src/components/pages/calendar/{CalendarPage.tsx, CalendarTodo.css (new)}, src/components/pages/homepage/shared/HomeTodo.tsx
- The panel's desk had none of the home's modern desk rules (they live in HomeModern.css / ConsultancyHome.css, scoped to .home, loaded only with the home): the search button and the "Open" view picker showed as bare browser buttons. CalendarTodo.css mirrors every desk rule of those two files (.tk- / .tm- / .tkc- / .tdx- / .hs-due) for `.cv-todo` with the same specificity (`html .home.home.home` → `html .cal-mod.cal-mod .cv-todo`, `.home.is-cons` → `.cal-mod .cv-todo`) plus their colour variables, and gives the panel the home's white 28px card. When the home's desk changes, regenerate that block the same way.
- Widened (half the screen) the panel no longer shows the old "Task desk" layout (tk-full): it is the Tickets page itself (TicketDesk page, in a `.tkp-page.is-panel`), header in two lines (title · Inbox/Tickets/Tasks · actions · back / full page, then whose · filters · layout · search · new); an open task takes the whole panel. body.tkp-on while it shows so its pop-ups get the page's look.
- HomeTodo.tsx: the page header shows onShrink / onExpand buttons when given (only the calendar passes them; /tickets unchanged).
- tags: PORT? src/base calendar to-do panel if Base has the same
- deploy: written to the Mac; user to commit

### 2026-11-23 03:25 · Enterprise · Calendar: Outlook / Google entries get the same hover and entrance as your own
- files: src/components/pages/calendar/CalendarModern.css
- Outside entries (.cal-ol) now float in one after another like CRM entries, lift 2px on hover / focus and come to the front, with a ring and a shadow in their source colour (Outlook blue, Google red), a 4px edge, the same tinted gradient and 12.5px titles. Tentative stays striped, free stays dashed; both lift too. All-day tags and month chips from Outlook / Google get the same hover as yours.
- tags: PORT? src/base/pages/calendar (CalendarModern.css)
- deploy: written to the Mac; user to commit

### 2026-11-23 03:10 · Enterprise · Calendar header redone (switch, line picker, figures, cutoff) and a readable bell popover
- files: src/components/pages/calendar/{CalendarPage.tsx, CalendarModern.css, InvitesTray.css}
- Header: 72px bar, every pill 48px. Week / Month: icons + label, a lime slider (home palette) instead of the green gradient; icons only under 1380px, the "Calendar" title hides under 1520px so nothing clips at 1280/1440.
- The billing-line picker is a labelled control ("Counting · All billable", icon or the role's colour dot); its popover has a heading, 14.5px rows and a check on the chosen line.
- Each figure is ring + label + value (StatRing, new in CalendarPage.tsx): "Booked 1.38 d" with plan/confirmed on the ring when there's a target, "Revenue 450 €" in amber; the old bars and "confirmed" text moved to the tooltip.
- Cutoff: a 38px tinted badge (ring + 14px lock); hover / focus shows a small card under it ("Billing cutoff · 7 days · Nov 30") instead of widening the capsule.
- Bell popover: 448px wide, 20px title, 15px body, 40px avatars, 14px time chips, 46px Accept / Decline, bigger empty state and replies.
- tags: PORT? src/base/pages/calendar (same header + InvitesTray)
- deploy: written to the Mac; user to commit

### 2026-11-23 02:45 · Enterprise · Calendar: livelier colours, the cutoff as a ring (days on hover), notifications without cards inside the card
- files: src/components/pages/calendar/{CalendarPage.tsx, CalendarModern.css, InvitesTray.css}
- Entry colours: readableBg() no longer darkens the work-type colour (it was made for white text); it brightens it instead — more saturation, lifted out of the muddy range (mustard → amber, dark red → bright red), hue kept, greys untouched. Entries: a slightly stronger tint with a soft gradient, a 4px bar, coloured title/time; month chips the same. The small check / flag on an entry sits on a deepened version so white still reads.
- The "7d to cutoff" text in the header is now a small ring (empties as the cutoff comes closer, amber ≤ 7 days, red ≤ 3 with a ping) with a lock in it; hover / focus slides out "7 days to cutoff · Nov 30".
- The bell's popover is one white surface: invitations and replies are rows with dividers, the empty state is plain — no white cards on a grey panel.
- tags: PORT? src/base/pages/calendar has the same header / InvitesTray if Base wants it
- deploy: written to the Mac; user to commit

### 2026-11-23 02:25 · Enterprise · Tickets board: pick several cards, a whole column, drag or delete them together
- files: src/components/pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}
- Board view (Tickets page, tickets and tasks): ⌘/Ctrl-click picks a card (or drops it), Shift-click picks the run up to it in its column, the round tick on a card picks it, the box in a column's head picks / unpicks the whole column. Picked cards turn lime; the usual bulk bar shows (Stage, Owner, Priority, Done, Delete).
- Dragging a picked card moves every picked one to the column you drop on (the drag shows "N tasks"). The bulk set now comes from every item in view on the board (Done cards included), not only the list's open ones.
- tags: none
- deploy: written to the Mac; user to commit

### 2026-11-23 02:05 · Enterprise · Tickets: white section switch, Quick filters › Archived (+ delete them), e-mail links open the live site
- files: src/components/pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}, src/components/pages/contacts/forms/formsKit.tsx, src/components/api/appUrl.ts (new)
- Tickets page: the Inbox / Tickets / Tasks switch is a white pill on the soft track (the picked part keeps its lime icon) instead of a black block — like the home card and the other pages.
- Quick filters gain "Archived" (stage closed; it looks past the Status column's "still open" start). With it on, the filter bar offers "Delete all N" → selects them and asks the usual delete question (only what you created can be deleted).
- Links inside e-mails used window.location.origin, so a ticket / task notice sent from a local copy said "http://localhost…". New publicOrigin() (api/appUrl.ts): VITE_PUBLIC_URL if set, else the live https://nextcrm.atebiz.com when running on localhost, else the current origin. Used by the ticket / task notice (and its preview) and by marketing form links (formUrl, emailBlock).
- tags: PORT? src/base has its own formsKit (growth/campaigns/forms/formsKit.tsx) with the same localhost link.
- deploy: written to the Mac; user to commit

### 2026-11-23 01:50 · Enterprise · Sign-in: the form side is one clean white surface; calmer button hover
- files: src/components/login/{LoginPage.tsx, LoginPage.css}
- The form no longer floats in a second card: the whole screen is one white surface (a whisper of the aurora in the corner), the story panel inset on the left, the form centred on the right — brand top-left, kicker, larger "Welcome back", soft grey fields (white on hover/focus), the ink pill, "New to Next?" + outlined "Create an account", and a footer row (© · "Trouble signing in? Ask your administrator.").
- Sign-in hover: no more lime flood (it left a dark sliver); the pill gets a lime rim, the disc grows a hair and glows, the arrow goes round.
- "Next Management" / "Next" are marked translate="no" so Chrome's page translation stops turning them into "Siguiente Gestión".
- tags: KERNEL (LoginPage shared; exports unchanged). PORT? none.
- deploy: written to the Mac; user to commit

### 2026-11-23 01:35 · Enterprise · Sign-in: 2D story made of product cards, the form in a proper card
- files: src/components/login/{LoginPage.tsx, LoginPage.css, LoginStory.tsx, LoginStory.css}; loginWorld.ts and the three / @types/three packages are dropped (user removes them in the commit)
- The 3D world is gone. LoginStory now tells the 7 steps with the product's own cards, in 2D (HTML/CSS + SVG strokes), on a 640×460 stage scaled to the panel: Contact (inbox → contact card, call booked), Deal (pipeline, the deal moves to Won), Contract (agreement signed by both, project created), Kick-off (route on a map with a plane, boarding pass, team), Project (Gantt fills, today moves, hours, team), Billing (invoice Sent → Paid, payment toast, cash bars), Renewal (health gauge 92, renewed +18%, client card). Cards build up one by one and fold away on the next step; each step has its own sky tint.
- Form side: the brand, kicker "Sign in", Welcome back, white bordered fields, the ink pill, a divider "New to Next?" and an outlined "Create an account" now sit in one white card centred on the aurora (legal line below). Mobile: just that card.
- tags: KERNEL (LoginPage shared; exports unchanged; Base's sign-in gets it too). PORT? none.
- deploy: written to the Mac; user to commit (and npm uninstall three @types/three, rm loginWorld.ts)

### 2026-11-23 01:30 · Base · Billing › Workflows: everything guided, step by step
- files: src/base/pages/billing/flows/{BillingFlows.tsx, BillingFlows.css, Guided.tsx (new), Guided.css (new), flowsUi.tsx (new: the shared icons, marks, thumbnails split out of BillingFlows.tsx)}
- New workflow / edit workflow: a centred wizard instead of the side drawer. Steps on the left (each shows what was chosen, any can be reopened), one question in the middle, "what the client gets" on the right (live e-mail with sender, recipient, subject, text and the PDF attachment). 7 steps: When (tiles + days chips + a timeline Issued → Reminder → Due; billing day: send straight away vs after review) → Which clients (All / Only / Except, client list with logos, how many covered, clients without billing e-mail, warning when a workflow above already takes everyone) → Issued by (company cards with what's missing; "Add a company" opens the company wizard on top and selects it) → Sent from (mailbox cards; alias + cc under "More options"; empty state pointing to Settings › Integrations) → The e-mail (blueprint's vs Marketing templates, searchable) → The PDF (attach toggle, blueprint cards with thumbnails, see the PDF) → Review (clickable summary, Send me a test / Save as draft / Save & switch on, Run now, Delete). Next is blocked with a reason when a step isn't done. Empty name → an automatic one ("Billing day · all clients"). Existing workflows open on Review.
- Issuing companies: a 5-step wizard (Who it is → Address → Getting paid → Brand → Review) with the top of the invoice drawn as you type; checks: NIF/CIF/VAT shape, IBAN mod-97 (and formatted in groups of 4), e-mail, logo link that actually loads.
- Blueprints: the Design / Texts / E-mail tabs became a numbered stepper Layout → Look (colour, typeface, language) → Texts → E-mail, with Back / Next at the bottom of the panel and Create / Save on the last step; live PDF preview kept.
- Workflows tab: a "Getting started" checklist (company → mailbox → blueprint (optional) → first workflow, progress bar, the next one highlighted) replaces the old empty state, and stays as a slim card above the list until all is done.
- tags: none (no DB / edge function change; same flowsApi). PORT? IDEA→ENT if Enterprise wants guided workflow editors.
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-23 00:35 · Enterprise · Sign-in 3D story restyled as an architect's model
- files: src/components/login/loginWorld.ts
- New art direction: matte white clay, dark glass, gold only for money, one lime light (bloom) for what flows. Architect's scale figures and lollipop trees instead of cartoon people; modern buildings (slabs + glass ribbons + fins), a classical bank, a lattice crane, an airliner with a light contrail.
- The worlds rise out of a round plinth and sink back into it (clipping plane at the table top) in a wave from the centre, while a ring of light sweeps the table; each world has its own backdrop gradient (rendered in the canvas). No overshoot/bounce anywhere.
- Rendering: EffectComposer (MSAA 4×) + UnrealBloom (threshold 2 → only the lime light glows) + OutputPass (Neutral tone mapping); soft PCF shadows; drops to pixel ratio 1.25 if the machine can't keep ~38 fps.
- tags: KERNEL (sign-in page, shared; nothing else changed). PORT? none.
- deploy: written to the Mac; user to commit

### 2026-11-23 00:30 · Base · Tasks: Enterprise's whole task desk (page, home card, task sheet, new-task walk) — tasks only
- files: src/base/pages/homepage/shared/{HomeTodo.tsx (now Enterprise's, adapted), HomeShared.css (Enterprise's), TicketsModern.css (new, Enterprise's), MailSignatures.tsx/.css (new, needed by the sheet), TasksModern.css (deleted)}, src/base/framework/{avatars.tsx/.css (new copy of Enterprise's), MentionInput.tsx/.css (Enterprise's: @S2 steps, photos)}, src/base/api/outlookSync.ts (+ findOutlookSignatures, MailSyncResult.unknown)
- Base's own Tasks look (tkp2 board, guided 3-step new task, TasksModern.css) replaced by Enterprise's as of 22 Nov: the Tasks page (one-line head, Mine ▾ / Quick filters, list ⇄ board, column heads that sort and filter, columns window, saved views), the task opening next to the list in the modern sheet (status · priority · owner · due pills, Mark done, Description / Steps S1… with files / Comments + History, Details side), the new-task walk (For · Details · Who & when · Description · Steps · Review, Review in two columns, "Send a notice"), the compact home card, profile photos instead of initials, @S2 mentions of steps.
- Base rules kept (TASKS_ONLY in HomeTodo.tsx): no Tickets / Inbox / mail (no kind switch, no sections nav, no mail rules, mailboxes or sync — no mail calls at all, keys I / S off), no "All" tab, no deals (no Deal field, no deal suggestions, trackings never read), links go to /tasks.
- tags: none (no DB change; uses Enterprise's SQL 157-159 already applied: ticket_files, avatars).
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-22 23:40 · Enterprise · Sign-in story in 3D: seven worlds on one island that morphs
- files: src/components/login/LoginStory.tsx, src/components/login/LoginStory.css, src/components/login/loginWorld.ts (new), package.json + package-lock.json (three@0.187.0, @types/three dev)
- The story panel is now a real 3D scene (three.js, loaded lazily — the form never waits; no WebGL → just the gradient). One floating island, seven environments that fold away and grow out of it while the island turns and changes colour: Contact (envelope opens, letter rises, paper planes), Deal (pipeline board, cards hop Lead → Proposal → Won, € coin), Contract (pen signs, stamp, confetti), Kick-off (airport, travellers, plane takes off and loops), Project (crane builds the floors, progress pill), Billing (card taps the terminal, invoice prints, coins rain into stacks), Renewal (tree grows in the pot, renewal loop). Each world has its own sky tint. Poses are pure functions of the scene's age, so a world replays identically.
- package.json gained "three" (dependency) and "@types/three" (devDependency); npm also filled in missing pdfjs-dist / @napi-rs/canvas entries in package-lock.json.
- tags: KERNEL (LoginPage is shared; LoginStory/three load only on the sign-in page; Base gets it too). PORT? none.
- deploy: written to the Mac; user to commit

### 2026-11-22 23:50 · Base · Home: Enterprise's 20 Nov look and loading (palette, cards that react, cube loading, cards that land, compact Tasks card)
- files: src/base/pages/homepage/{HomePage.tsx, HomeModern.css, shared/HomeTodo.tsx}
- Ported from Enterprise's HomePage.tsx / HomeModern.css (changes since 0509e56, i.e. the 05:15 → 10:25 home entries): toned palette (emerald / mint / aqua / sky / violet highlights, deep-emerald dark cards, fresh lime), cards lifted off the canvas and reacting on hover in their colour; loading = only the cube with its ring flying out of the rail's Home icon and back, then the figures and cards land in a wave, each card fills in under a gloss, numbers count up, rings draw, bars grow (all off with reduced motion); calendar strip's today as a circle, lime day fill; no 2px page scroll.
- Tasks card on the home (Base is tasks-only): a "Tasks" title on top; one line under it with whose (icons) · a magnifier that opens the filter (also "/") · "Open ▾" (Show: Open / Blocked / Done + Sort by in one menu); the old filter row is gone from the narrow card.
- Not ported: Enterprise's "Billing ›" tooltip wording and PicOr avatars on the team card (kernel avatars not in Base's import list), the Inbox segment and DeskFloat sheet (Enterprise's tickets desk).
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-22 21:55 · Enterprise · Sign-in: full screen, a scene per step, better hovers
- files: src/components/login/LoginPage.css, src/components/login/LoginStory.tsx, src/components/login/LoginStory.css
- The sign-in now fills the whole screen (story panel left, form right; below 940px still the single card).
- LoginStory: a camera travels through the little city (CSS transform transitions) and every step has its own scene — Contact: signal waves + e-mails flying + the client typing; Deal: a paper plane carries the proposal, the client's windows light up, € tag; Contract: the sheet floats up, gets signed, seal + confetti; Kick-off: the team with bags at the door, the plane takes off with a trail; Project: four task bars grow out of the ground with ticks; Billing: invoices out of the bank kiosk, coins home into a growing pile; Renewal: the client grows a floor, an orbit and sparkles. One line of copy per step. Motion paths are CSS offset-path.
- Form hovers: the lime disc floods the Sign-in pill (label turns ink, arrow loops), fields lift to white, the toggle knob stretches, links underline left-to-right and leave to the right.
- tags: KERNEL (LoginPage shared, exports unchanged; Base gets it too). PORT? none.
- deploy: written to the Mac; user to commit

### 2026-11-22 21:30 · Enterprise · Sign-in redesigned: premium card, the whole process animated, the cube small
- files: src/components/login/LoginPage.tsx, src/components/login/LoginPage.css, src/components/login/LoginStory.tsx (new), src/components/login/LoginStory.css (new)
- The sign-in page is a glass card on a light aurora background (the website's look: Bricolage Grotesque headings, Inter body, mono eyebrows, ink pill button with a lime disc). Left half: LoginStory, an isometric animated world (offices, the client's building, partner, people walking, planes, coins) that plays the 7 steps "Contact → Deal → Contract → Kick-off → Project → Billing → Renewal" (auto-advance, click a step to jump, pauses on hover). Right half: the form — the brand cube is now small (74px) next to the wordmark.
- Kept: Keep me signed in, Forgot password, Create an account, the new-password flow, the launch (cube flies into the green iris). Removed the constellation, chips, letters, tilt and ripples. Below 940px only the card shows.
- tags: KERNEL (LoginPage is shared — exports and props unchanged; the Base app's sign-in gets the new look too). PORT? none.
- deploy: written to the Mac; user to commit

### 2026-11-20 14:45 · Enterprise · Billing is its own page (/billing), out of Management
- files: src/components/framework/{Dock.tsx, pageAccess.tsx, homeLink.ts}, src/components/routes/EnterpriseRoutes.tsx, src/components/pages/management/{ManagementPage.tsx, BillingPanel.tsx}, src/components/pages/homepage/{management/ManagementHome.tsx, consultancy/ConsultancyHome.tsx}, src/components/pages/projects/ProjectsView.tsx, i18n {en,es,de,nl}
- The sidebar has "Billing" (/billing, its own receipt icon, right after Management — a saved order gets it inserted there). The page is ManagementPage with only="billing": the same data, cutoffs, Saved days and gear, titled "Billing", no tab strip. Management keeps Team · Backlog · Bonus · Incoming · Department (no Billing tab).
- Access is unchanged: Billing shows for whoever has the Management page and the panel management.billing (none/own/all, Settings › Page access or Management › Security); Management shows when one of its other tabs is open to them. Route /billing sits behind PageRoute page="management".
- Old links keep working: goToSection / openFromHome map "/management" + "billing/…" to "/billing" (sectionPath in pageAccess) — home cards (Outstanding bills, Money at a glance…), search; BillingPanel listens for its phase on /billing. Texts "Open Management › Billing › Sent" → "Open Billing › Sent".
- tags: PORT? (if Base has Billing inside a Management page)
- deploy: written to the Mac / user to commit

### 2026-11-20 12:10 · Enterprise · Marketing workflows: "Test it" — every e-mail to one address, seconds apart
- files: src/components/pages/contacts/workflows/MkWorkflows.tsx / .css, supabase/functions/marketing-hub/index.ts (new action wf_test; to deploy), src/components/framework/i18n/{en,es,de,nl}.json
- The workflow editor's side has a "Test it" box: an address (yours by default), the seconds between e-mails (10 by default) and, when the flow has a check, which lane to follow (didn't open / opened / replied). "Send N test e-mails" sends the e-mail steps along that path as they are in the editor (saved or not), from the chosen sender, gap seconds apart instead of the days set (2 minutes at most in all) — with the same threading (RE:, quotes, headers) as for real; the person's fields come from the contact with that address, else from you. Tasks and checks don't run; nothing is tracked, counted or logged. The box lists each e-mail sent or its error.
- tags: none (Enterprise only)
- deploy: app files written to the Mac / user to commit and to deploy marketing-hub (`npx supabase functions deploy marketing-hub --project-ref eloadnqjcrvdnvdcoqap`)

### 2026-11-20 11:55 · Enterprise · Marketing workflows: a follow-up e-mail in the same thread
- files: src/components/pages/contacts/workflows/MkWorkflows.tsx / .css, supabase/functions/marketing-hub/index.ts (deployed), src/components/framework/i18n/{en,es,de,nl}.json
- An e-mail step (not the first) can be "Send as a reply to the previous e-mail" (node `thread: true`). The engine then sends it as "RE: <subject of the e-mail that started the thread>", with In-Reply-To / References to the earlier ones and Outlook's Thread-Topic / Thread-Index, and the earlier e-mails of that run quoted below (Outlook-style From / Sent / To / Subject, in Spanish when the e-mail is). Every workflow e-mail now goes out with its own Message-ID `<send id@sender domain>` (stored in marketing_sends.message_id — SMTP used to store a word of the server's answer) and a Thread-Index, so later replies thread with it in Outlook and Gmail. Gmail: the real Message-ID is read back after sending. Outlook-API senders (Graph sendMail) can't set those headers: they get the RE: subject and the quote only. First e-mails sent before this change have no stored Message-ID: their follow-ups thread by subject only.
- tags: none (Enterprise only)
- deploy: app files written to the Mac / user to commit and to deploy marketing-hub (`npx supabase functions deploy marketing-hub --project-ref eloadnqjcrvdnvdcoqap`)

### 2026-11-20 10:35 · Enterprise · Calendar › log work: closed projects can be picked too
- files: src/components/pages/calendar/BookingModal.tsx, src/components/pages/calendar/BookingModern.css, src/components/framework/i18n/{en,es,de,nl}.json
- Logging client work listed only open projects, so the 13 clients whose projects are all closed (Grupo SSG, Grupo CPS, AMC, A3, Auray…) showed "No open projects" though they have projects. Now the client list says "N closed projects" for them (or "No projects yet"), and after picking a client its closed projects are listed under the open ones under "Closed projects", tagged Closed and selectable (support after go-live, wrap-up hours). Finalize-a-project still offers only open ones.
- tags: PORT? (if Base's calendar booking filters closed projects too)
- deploy: written to the Mac / user to commit

### 2026-11-20 10:25 · Enterprise · Home: colours toned down to between muted and vivid
- files: src/components/pages/homepage/HomeModern.css (the "vivid" block replaced)
- The vivid version was too much. Now in between: the canvas clean with the aurora barely there; the dark figure and the backlog a deep emerald (#0e6747 → #073b29) with softer mint/lime light; a fresh lime (#c3ef5c, figure #d6f87e → #b4e64c); the palette a step brighter than before (emerald #00b277, mint #58e6b4, aqua #4cd6e7, sky #6694f8, violet #9573f8); icon circles an 18% tint of each card's colour.
- tags: PORT? (home look)
- deploy: written to the Mac / user to commit

### 2026-11-20 10:20 · Enterprise · Home: vivid colours
- files: src/components/pages/homepage/HomeModern.css (a "vivid" block at the end)
- The home looked muted (a green-grey wash on the canvas, a near-black green, a soft lime, pastel-grey icon circles). Now: a clean #eef0ef canvas with the website's aurora (lime, aqua, violet) faint along the top; the dark figure and the backlog in emerald (#0f8a5c → #064e35) with brighter mint/lime light; an electric lime (#c6f250, figure #e0fd78 → #b8ec3c); brighter palette (emerald #00b97a, mint #4fe3ad, aqua #3fd3e6, sky #5b8cff, violet #8f6bff); icon circles a 28% tint of each card's colour.
- tags: PORT? (home look)
- deploy: written to the Mac / user to commit

### 2026-11-20 10:10 · Enterprise · Home visit: only the cube, no green curtain
- files: src/components/pages/homepage/HomePage.tsx, src/components/pages/homepage/HomeModern.css
- On a visit (not right after signing in) the welcome no longer covers the screen: no deep-green background, no steps. Only the cube with its ring (in the site's greens) flies out of the rail's Home icon to the middle of the page (right of the rail), the ring fills as the data comes in, then it flies back into the icon while the cards land in their wave. Clicks pass through. After signing in it stays as before (full screen). The cube's centre for the flight is measured per case.
- tags: PORT? (homepage loading)
- deploy: written to the Mac / user to commit

### 2026-11-20 10:00 · Enterprise · Home: the sign-in's welcome on every visit, cards that land; calendar today circle; no 2px scroll
- files: src/components/pages/homepage/HomePage.tsx, src/components/pages/homepage/HomeModern.css
- Loading: every visit to Home now plays the sign-in welcome (useBoot mode "arrive" always, unless reduced motion), at a brisker pace when not just signed in (`visit`): the deep screen fades in, the cube flies out of the rail's Home icon (measured on mount), the steps tick with the data, then it flies back into the icon. The in-page placeholders are no longer used except with reduced motion. As the screen closes the board lands: figures and cards rise with a tilt and a spring in a wave (`is-welcome`, hm-card-in / hm-fig-in, paused while held), each card's content cascades in under the gloss (`is-filling` 3.4s), numbers count up after the cards (revealBoard(root, 380)). Page overflow clipped while cards rise.
- Calendar strip: today's number was an oval (squeezed by the day's height) — now a 34px circle in ink; the day fill and its wave the same lime (the wave was mint); today's dot ink with a lime pulse.
- Board height used 22px for the page's bottom padding (it is 24) → a 2px page scroll; now read from the page's style.
- tags: PORT? (homepage loading / calendar strip, if Base wants it)
- deploy: written to the Mac / user to commit

### 2026-11-20 09:50 · Enterprise · Marketing › Workflows: the cards' figures read every row
- files: src/components/pages/contacts/workflows/MkWorkflows.tsx
- The list read all mk_workflow_runs and all workflow marketing_sends in one request (`.range(0, 49999)`), but the API returns at most 1000 rows, so with 2,274 runs / 2,179 sends some workflows showed too few or none (SF_Campaña_Outbound_Nov_2026: "61 in progress · 0 e-mails" while it had 142 runs and 142 e-mails sent, 89 opened). Now read 1000 at a time in id order (`pageAll`). The engine itself was fine: everyone in the dynamic list got the first e-mail and the next step is due.
- tags: PORT? (if Base shows workflow figures the same way)
- deploy: written to the Mac / user to commit

### 2026-11-20 09:40 · Enterprise · Projects in the home's look (list and canvas)
- files: src/components/pages/projects/ProjectsModern.css (a "v3" block at the end)
- Same look as Customer success: the grey canvas; one white header bar (search, Filters, Views, Columns as soft pills inside it; List / Canvas a soft pill with the open one ink and a lime icon; the actions launcher a lime circle); the figures as their own cards (the first Next's deep green with drifting mint/lime light, the second lime with a sheen, the rest white with icons in aqua / violet / sky / emerald) that lift and glow in their colour; the list and the canvas in one white 28px panel with soft rows that turn white and nudge under the pointer; avatars and progress in Next's greens (lime for booked days), status open in mint; canvas lanes with a deep-green icon, soft columns, white cards that lift. Short rise as things come in; reduced motion respected. The project pop-up is unchanged.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-11-20 09:30 · Enterprise · Customer success in the home's look, every tab
- files: src/components/pages/clients/ClientsPage.tsx (CustomerSuccessPage root gets `cl-mod cs-mod`, imports CsModern.css), src/components/pages/clients/CsModern.css (new)
- Accounts, Automatic e-mails, Upsells, QBRs and Revenue: the grey canvas; a white header bar (title, the five tabs as one soft pill — the open one ink with its name and a lime icon, the others show their names on hover — the owner pick as a soft pill, the lime Actions button); the five figures as their own cards (ARR in Next's deep green with drifting mint/lime light, NRR in the site's lime with a sheen, the rest white with icons tinted aqua / violet / sky), lifting and glowing in their colour on hover; white 28px panels with the home's layered shadow; soft rows that slide and turn white on hover; lime for chosen chips / switches / main buttons, soft pills for the rest; a short rise as the header, figures and each tab come in. Reduced motion respected. Builds on ClientsModern.css (cl-mod), overridden where the home differs.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-11-20 09:05 · Enterprise · Home loading, prettier: a wave of placeholders, a gloss, numbers that count up
- files: src/components/pages/homepage/HomePage.tsx (revealBoard + countUpText), src/components/pages/homepage/HomeModern.css (loading block rewritten)
- Loading: the placeholders pop into place in a wave (board order, a springy rise) and a soft white light with a touch of lime and mint passes over them.
- Fill-in: a gloss crosses each card as it fills; inside a card the heading comes first, then each part a beat later; the figures fade in over their white placeholder; the big numbers (figures, card totals) count up from 0 with an ease-out, rings draw from empty, thin % bars grow from the left — done with the Web Animations API / text on the DOM, never fighting React (a value React changes meanwhile is left alone; the text ends exactly as React wrote it). All off for reduced motion.
- tags: PORT? (Base home)
- deploy: written to the Mac / user to commit

### 2026-11-20 08:55 · Enterprise · Home loading redone: placeholders in place, then the cards fill in
- files: src/components/pages/homepage/HomePage.tsx, src/components/pages/homepage/HomeModern.css (last block)
- On a normal visit the in-page loader (cube, ring, steps over a grid of ghost boxes) is gone. The board is drawn at once: every card and figure in its place as a white placeholder with a few grey lines and a soft shimmer. When the data is in (same "settled" detection as before), each card's content rises in, figures first, then the cards in board order (45 ms apart); a figure keeps a white card under it while it fades in. The figures wait too, so their numbers no longer jump (0h → 4h → 5h, 16,010 € → 37,110 €) while they load.
- Fixed: the backlog card showed during loading (its glow animation had replaced the paused entrance); the old card entrance no longer replays after loading. Classes: .home.is-paged / .is-loading / .is-filling (2 s). After signing in ("arrive") the cube's welcome is unchanged.
- tags: PORT? (Base's home loader)
- deploy: written to the Mac / user to commit

### 2026-11-20 05:45 · Enterprise · Partners: a ticket / task can be for a partner (first step), and partner types work reliably
- files: src/components/pages/homepage/shared/HomeTodo.tsx, src/components/pages/companies/companiesApi.ts, CompaniesPage.tsx, CrmModern.css, framework/i18n/{en,es,de,nl}.json
- Tickets / tasks: the walk now starts with "For — Who is it for?" (Details is step 2). Its first field is "Client or partner": the clients and the partners (companies with a partner type) in one searchable list, each marked Client / Partner · its type; a partner is kept as the ticket's company. The same field heads "Linked to" on an open ticket. Review shows "For" first.
- Partner types (Settings › Companies page › What a company can be): renaming / removing a type used to read all 17k companies and could stop half-way silently — the companies left on the old name lost the type (it's no longer on the list). Now only the companies with that type are read (array contains, by the database) and an error is shown instead of a half job; "in use" counts are a database count. partnerList asks the database by the partner types (overlap) instead of reading every company — faster in the calculator, the partner field, tickets and the Settings count (which no longer waits for every company).
- Company panel › "What it is to you": partner types are marked "partner" in the list.
- DATA (tenant 11f85bbc…): 6 companies still carried the old names "Partner Portugal" / "Partner Latam" (left behind by an interrupted rename) → moved to "6. Partner Portugal" / "9. Partner LATAM".
- tags: DB (data fix only, no schema)
- deploy: written to the Mac / data fixed in Supabase / user to commit

### 2026-11-20 05:30 · Enterprise · Home: the site's palette as highlights, dark green back, cards that react; the desk card's tickets / tasks / e-mails open in the modern sheet
- files: src/components/pages/homepage/HomeModern.css (last block rewritten), src/components/pages/homepage/shared/HomeTodo.tsx, TicketsModern.css (v23), framework/i18n/{en,es,de,nl}.json
- Palette: the black of 05:15 is gone — dark cards are Next's deep green again, with mint + lime light drifting slowly inside (backlog, booked figure). Highlights from the landing page: lime #beeb65, emerald #00ab76, mint, aqua #59d8e6, sky #6f9cf2, violet #9b7bf2 — each card has its colour (calendar sky, desk lime, team violet, bills aqua, pipeline emerald…) for its icon circle and its hover glow.
- Motion: cards rise 4px and glow in their colour on hover (uses `translate`, so the entrance animation isn't disturbed; off while adjusting the board), their icon springs; figures lift + scale, the lime one gets a sheen; rows slide a touch; the date dot pulses. All off for reduced motion.
- Desk card: no settings gear. A ticket / task opened from the card, the guided walk for a new one and an e-mail all open in the Tickets page's modern sheet floating over the home (new `DeskFloat`, also used by the global search's TicketDrawerById) instead of the old side drawer / window. The old in-card "compose" form no longer opens: the add line adds on Enter; "+" with nothing typed opens the guided walk; a small expand button (once you type) opens it with the title filled in.
- tags: PORT? (Base's home could take the palette block)
- deploy: written to the Mac / user to commit

### 2026-11-20 05:15 · Enterprise · Home in the website's palette, cards lifted off the canvas
- files: src/components/pages/homepage/HomeModern.css (last block)
- Colours from the Next Management landing page: ink #0d0d0d, lime #beeb65 (black text on it), emerald #007c56 / #00ab76. The dark figure and the backlog card are the site's black with an emerald glow in the corner; every lime pill / button takes the site's lime.
- The cards (board panels, figures, header bar) get a layered shadow (--hm-lift, stronger on hover) so they stand off the canvas; the canvas and the side rail are unchanged.
- tags: PORT? (Base's HomeModern.css could take the same variables)
- deploy: written to the Mac / user to commit

### 2026-11-20 05:10 · Enterprise · Home look rolled back to before the "glass" tries
- files: src/components/pages/homepage/HomePage.tsx (no longer imports HomeGlass.css), src/components/framework/AppLayout.css (Sidebar v5 removed — back to v4), src/components/pages/homepage/HomeGlass.css (emptied, unused: `git rm` it)
- The user didn't like either glass version: the home and the side rail look exactly as before 04:55. The compact desk card (Inbox | Tickets | Tasks, one-line rows, the scrollbar fix in HomeModern.css) stays.
- deploy: written to the Mac / user to commit

### 2026-11-20 05:05 · Enterprise · Home 2nd go: solid white raised cards, livelier colours; the side rail back against the edge, brighter
- files: src/components/pages/homepage/HomeGlass.css, src/components/framework/AppLayout.css (Sidebar v5)
- The see-through cards are gone: cards are hard white again with relief (bright top edge, hairline, a close + a long shadow, lift on hover). The figure cards as vivid emerald and neon lime, the backlog as deep emerald with a lime hero tile; lime is a touch brighter on the home (#d3fb3f). The drifting background stays.
- The rail is back where it was (full height, against the edge, opaque), in a brighter emerald with a mint light on top and a lime glow at the foot, whiter icons, a lime ring round the white pill — on every page.
- tags: PORT? (Base's rail / home could take the same colours)
- deploy: written to the Mac / user to commit

### 2026-11-20 04:55 · Enterprise · Home: the desk card tighter (Inbox | Tickets | Tasks), and a first "glass" look with a living background
- files: src/components/pages/homepage/shared/HomeTodo.tsx, pages/homepage/HomeModern.css, pages/homepage/HomeGlass.css (new), pages/homepage/HomePage.tsx (imports HomeGlass.css), framework/i18n/{en,es,de,nl}.json
- Desk card on the home: Inbox is its own segment on top (Inbox | Tickets | Tasks; the open one shows its name); whose (icons) + a magnifier (opens the filter) + "Open ▾" (Show: Open / Blocked / Done and Sort by, in one menu) on one line; rows are one line until hovered (then they open up); the Inbox's rows match. Room around the list so a hovered row isn't cut; the list's scrollbar was clipped by .tk-body (1px sliver) — now the same rounded thumb as every card. Narrow card (≤400px): no gear, no "late" pill (the Overdue group shows it).
- HomeGlass.css (only while the home is shown, via :root:has(.home.is-board)): slowly drifting lime / mint / sea-green light on .app-shell::before/::after (still for reduced motion); cards as see-through white with a bright rim and two-layer shadows; the pine / lime figures and the backlog card as tinted glass; the side rail floats inset as dark glass (backdrop blur). Board cards have no backdrop blur on purpose (perf over a moving background). Delete the import to undo.
- tags: PORT? (Base's home could take HomeGlass.css as is)
- deploy: written to the Mac / user to commit

### 2026-11-20 04:40 · Enterprise · Settings › Tickets gets Mailboxes, Team mail rules and Response times; the Inbox's window keeps My rules + Inbox segments
- files: src/components/pages/homepage/shared/HomeTodo.tsx, TicketsModern.css (v22), pages/settings/SettingsPage.tsx, pages/companies/CompaniesPage.tsx (SettingsShell `navKey` + DW_ICON inbox/filter), framework/i18n/{en,es,de,nl}.json
- Settings › Tickets has three new sections: Mailboxes, Team rules, Response times (the SLA hours per priority). They are the desk's own panels (new export `DeskSettingsPanel` in HomeTodo, lazy-loaded; `DeskSettings` got an `embed` mode without the window).
- The Inbox's "Rules" window now only holds what's yours: My rules (with your own-inbox switch right there) and Inbox segments, plus a link "Team rules & mailboxes →" to Settings. The Inbox's Mailboxes button / "no mailbox" banner / sync dot go to Settings › Tickets › Mailboxes. "Make a rule from this e-mail" now drafts one of your own rules.
- SettingsShell: optional `navKey` — a deep link "settings/<navKey>/<section>" (goToSection) scrolls to that section. Backwards compatible. PORT? if Base's SettingsShell copy wants deep links.
- tags: PORT? (SettingsShell navKey)
- deploy: written to the Mac / user to commit

### 2026-11-20 04:40 · Base · Growth › Website: the AI website builder — SQL 160, edge function site-ai
- files: new `src/base/pages/growth/website/{WebsiteTab.tsx, Website.css, SiteRender.tsx, SiteRender.css, SitePublic.tsx, siteApi.ts, siteTypes.ts, sectionFields.ts}`, new `src/base/sql/160_base_sites.sql`, new `src/base/requests/site-ai.index.ts.txt`; `growth/campaigns/MarketingHub.tsx` (tab "Website" after Forms + Actions › Website), `BaseApp.tsx` (`/w/:slug/*` → SitePublic).
- Growth › Website: a short brief (name, what you do, offer, audience, tone, look, pages, language, address) → "Create with AI" writes the whole site (theme, nav, footer, pages → sections: hero, features, services, about, steps, stats, testimonials, pricing, faq, gallery, logos, cta, contact, text) or "Start from a template". Editor: live preview drawn at real desktop / tablet / phone width and scaled to fit (click a section to pick it), left panel Sections (reorder, duplicate, remove, add, every field incl. picture upload to `site-assets`, contact section can embed a Growth form) · Look (brand, logo, 6 colours, fonts, corners, top bar, footer, socials) · Pages; right panel "Change it with AI" (chat; with a section picked the request is about it; each change has Undo); autosave; History (every AI change / publish / restore, bring any back); full-screen preview; Publish / Publish changes / Live; Settings: address (slug, unique, checked live), SEO (title, description with counters, keywords, language, share picture, Google preview), take offline, delete, and "Soon": own domain, SEO budget.
- The AI never invents reviews, client names, figures or awards: it leaves [placeholders], highlighted in yellow in the editor.
- **DB** SQL 160 (additive): applied 2026-11-20 05:10 (tables, RLS, public_site for anon, bucket + 4 policies checked). Edge function `site-ai` (verify_jwt, ANTHROPIC_API_KEY, optional SITE_AI_MODEL, meters `platform_ai_usage` feature "website") — deployed v1 by Base.
- tags: DB, **KERNEL request** (§8: public `/w/:slug` route + subdomains, `VITE_SITES_DOMAIN`).
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-20 04:20 · Enterprise · Inbox segments: your own slices of the Inbox, switched on from the header
- files: src/components/pages/homepage/shared/HomeTodo.tsx, TicketsModern.css (v21), framework/i18n/{en,es,de,nl}.json
- Mail rules gets a fourth tab, "Inbox segments" (between My rules and Mailboxes). A segment = name + colour + conditions on anything in an e-mail: sender addresses / domains (one-click chips for the Inbox's most frequent sender domains), sender contains, contacts, mailbox, To/Cc contains, subject, text, client it's filed under, received today / 7 / 30 days, only with attachments; match all or any. Live preview of the e-mails that fit; "Save & show".
- The Inbox header has a segment drop-down ("All mail" ▾ → your segments with counts, New segment, Edit segments); a segment on shows only its e-mails, tinted in its colour, with an × to go back to all mail. On a laptop (≤1366px) Rules / Mailboxes in the Inbox head become round icons to make room.
- Stored per user in profiles.prefs ("inboxSegments", no SQL); the active segment is remembered in localStorage (tkp.inboxSeg). Matching is client-side (segmentMatches).
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-11-20 04:05 · Enterprise · "Send a notice": app logos and photos instead of chips
- files: src/components/pages/homepage/shared/HomeTodo.tsx, TicketsModern.css (v20), framework/i18n/{en,es,de,nl}.json
- The Review step's notice card now shows people as their photo (lime tick when picked) and channels as the apps' own logos — Next (the cube, always on), Outlook, Gmail, WhatsApp, IONOS — greyed out when off, ink ring + lime tick when on. Logos reuse the brand paths in settings/integrations/brandIcons.ts; the Next cube is NextCube from login/LoginPage.
- tags: none (Enterprise only)
- deploy: written to the Mac / user to commit

### 2026-11-20 03:55 · Enterprise · New ticket / task: Review in two columns, and "Send a notice" by e-mail / WhatsApp
- files: pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}, framework/i18n ×4
- Review (last step of the walk) lays the answers out in two columns (the name across both), compact rows — no scrolling at 1280+.
- "Send a notice" at the bottom of Review: To = the owner and the watchers (not you; each a chip, on by default); By = In Next (always — the existing alert triggers) plus your connected channels, any or all: your Outlook (outlook-sync mail_send), Gmail / extra Outlook / IONOS mailboxes from Settings › Integrations (marketing-hub mail_send) and WhatsApp numbers (connected-accounts wa_send, to the person's profile phone; WhatsApp may ask for a template outside its 24 h window). The channel choice is remembered on this computer (`tkNotifyCh`). The button reads "Create & notify N".
- The e-mail (`ticketNoticeEmail`): Next's look — ink header with a lime "New task · #106" tag, "Inder Boedhoe assigned you a task", the title, priority / due / what it's for, the context, the steps (S1, S2…) and a lime "Open the task in Next →" link to /tickets?ticket=<id>. "Preview" shows it before sending. One personal message per person per channel, sent right after it's created; if any fails it says which and keeps an "Open the task" button.
- deploy: written to the Mac / user to commit

### 2026-11-20 03:55 · Base · Deals and contracts out of the Base tier completely
- removed (whole folders/files): `pages/sales/**` (Deals page, deal detail, handoff, proposals, deal import/export, sales roles, contract editor/views), `pages/homepage/sales/**`, `pages/clients/{ContractsBoard.tsx/.css, SignedContractView.tsx, contractRows.ts, contractGroups.ts}`, `pages/settings/{PipelinePage, PipelineLibrary, ProposalTemplateEditor}` (+css), `settings/{pipelineApi, pipelineTemplates}.ts`, orphan `settings/CatalogPage.tsx` (its CSS stays, BaseCatalog uses it), `framework/LineCalcModal`, `api/dealPhaseIndex.ts`.
- generic pieces moved out of `pages/sales`: `framework/MultiFilter.tsx/.css` (was SalesMultiFilter), `framework/periods.ts` (PERIODS / inPeriod), `api/workApi.ts` (tasks, task templates/settings, assignees, `saveClientProducts`, `lineEnd`, `allRows` — tables unchanged, tasks still in `tracking_tasks`), `contacts/importCore.ts` + `importKit.tsx/.css` (the spreadsheet-import kit Contacts › Import uses), `companies/partnerField.ts` + `customFields.css`, `clients/ViewHero.tsx/.css` (the products hero cards), `growth/campaigns/kpiStrip.css`.
- app: no Deals in the dock, routes (`/sales` → `/home`), Actions › New deal, page access, Orbit "contracts" view, Settings (pipelines, proposals, deal fields). Clients: no Deals tab, no Contracts board/tab ("Products" tab = the signed products), notes and tasks client-only, no handoffs/upsell→deal, renewals no longer make deals. Companies/Contacts: no deals section, no "In sales"/pipeline filters (Client status = Client / Not a client), merge texts without deals. Home: no sales department/cards, no deal search or deal links on tasks. Growth/Marketing: no deal fields/conditions/"deals that count", forms can't create deals. Reports: no Deal or Contract (agreement) sources, links or templates; a saved report on deals opens as a companies report. Outlook meeting sync no longer reads `trackings`.
- tags: none (no DB change; deal tables untouched, Enterprise unaffected).
- deploy: written to the Mac, device tsc 0 errors / committed locally (user pushes)

### 2026-11-20 03:40 · Enterprise · Your photo everywhere your initials were; your LinkedIn (and its photo) on your account — SQL 159, edge function profile-photo
- files: framework/{avatars.tsx, avatars.css, MentionInput.tsx, SuperAdmin.tsx}, settings/{AccountSettings.tsx, AccountSettings.css, MailAccess.tsx, PageAccessModal.tsx}, calendar/{CalendarPage, SalesCalendar, BookingModal, HoursEditor, InvitesTray, SharedBookingView}.tsx, homepage/{shared/HomeTodo, sales/SalesHome, consultancy/ConsultancyHome}.tsx, management/{BacklogPanel, BillingAdjustModal, BillingPanel, BonusPanel, HandoffAlertsSettings, IncomingConvertModal, ManagementPage, MgmtSecurityModal, SavedDaysModal}.tsx, projects/ProjectsView.tsx, sales/{sales/NewTracking, sales/SalesForecast, extras/AccessStudio, extras/ContractModal, extras/ContractView, extras/DealImport, extras/DealTransfers, extras/ReportShare, extras/SalesRolesModal, trackings/HandoverConfirm, trackings/TrackingDetail}.tsx, clients/ClientWorkspace.tsx, i18n ×4; new sql/159_profile_linkedin.sql, new supabase/functions/profile-photo/index.ts
- Every circle with a team member's initials (calendar people / invitees / booking, home pages, management, projects, sales, settings, mentions…) now shows their photo when they have one: `<PicOr id | name>` wraps the initials; `avatars.tsx` also knows photos by full name and e-mail for places that only have a name.
- **DB** SQL 159: `profiles.linkedin_url` (additive) — applied. Settings › Your account: a LinkedIn field, and "Use my LinkedIn photo": the first time it opens Sign In with LinkedIn (existing connected-accounts flow, openid profile only); the new edge function `profile-photo` (deployed, verify_jwt) reads /v2/userinfo's picture with that sign-in's token, stores it in `avatars` and sets profiles.avatar_url. (LinkedIn doesn't let apps read a photo from a profile link.)
- tags: DB, PORT? (Base avatars — same as the 03:20 entry)
- deploy: written to the Mac / SQL 159 applied / profile-photo deployed / user to commit

### 2026-11-20 03:20 · Enterprise · Profile photos instead of initials — SQL 158
- files: new framework/avatars.tsx + avatars.css, new sql/158_profile_photos.sql; framework/Dock.tsx, settings/{AccountSettings.tsx, AccountSettings.css, UsersView.tsx, UserDetailModal.tsx, Organization.tsx}, calendar/TimeOffRequest.tsx, homepage/shared/{HomeTodo.tsx, WhoPick.tsx}, i18n ×4
- **DB** SQL 158: `profiles.avatar_url text` (additive) + public bucket `avatars` (5 MB, jpeg/png/webp); each person adds / changes / removes only their own folder `<user id>/…` — applied in Supabase.
- Settings › Your account: click or drop a picture on your circle (or "Add a photo" / "Change photo" / "Remove"); it's cropped to a centred square, 400 px JPEG, and replaces your initials everywhere.
- `framework/avatars.tsx`: one cache of who has a photo (`loadAvatars`, `avatarUrl`, `useAvatars`, `<Pic>`, `<PicOr id>` — photo, else the initials it wraps). Used in the dock's account circle, tickets / tasks people (HomeTodo `Avatar`), WhoPick, Settings › Users and user detail, the org chart, time-off requests.
- tags: DB, PORT? (Base: src/base/framework/AppLayout.tsx account circle and src/base/pages/settings/AccountSettings.tsx could use framework/avatars.tsx the same way — the column and bucket are shared)
- deploy: written to the Mac / SQL 158 applied in Supabase / user to commit

### 2026-11-20 03:05 · Enterprise · Tickets / tasks: steps numbered S1…, pictures & files dropped on them, @S2 in comments, a Files folder — SQL 157
- files: pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}, framework/{MentionInput.tsx, MentionInput.css}, framework/i18n/{en,es,de,nl}.json, new sql/157_ticket_files.sql
- **DB** SQL 157 `ticket_files` (task_id → tracking_tasks cascade, update_id → tracking_task_updates set null, storage_path, name, mime, size_bytes, uploaded_by, tenant_id default current_tenant(); RLS: read within the company on tasks you can see, add / change / remove your own) + private bucket `ticket-files` (50 MB a file; objects under `<tenant>/<task>/…`, read / write / delete inside your own company's folder, like tracking-files) — applied in Supabase.
- Steps show their number (S1, S2…) on the left. In a comment, "@S2" (the @ picker lists the steps once you type "@S") points at that step — stored by the step's id, so the chip keeps the step's current number; click it to go to the step. A step that comments point at shows a dark badge with how many; click to go to the newest.
- Drop pictures or files anywhere on an open ticket / task (or paste them, or the clip button): they wait as thumbnails above the box you write in, and go with that comment (a comment can be only files). In the thread they show as thumbnails (click → viewer with previous / next and "Go to the comment") and file chips. Replying by e-mail: the files are kept on the ticket, not e-mailed.
- Details › at the bottom, a "Files" folder with every picture and file on it (your own can be removed).
- KERNEL-ish: `MentionInput` (shared framework, not the kernel list) gets an optional `kind: "step"` and `hint` — additive; people mentions behave as before. PORT? not needed (src/base has its own copies).
- deploy: written to the Mac / SQL 157 applied in Supabase / user to commit

### 2026-11-20 02:58 · Enterprise · New ticket / task walk: the name on top, a flat form
- files: pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}, framework/i18n/{en,es,de,nl}.json
- The name (title) now sits at the top of the walk, under "New ticket", big like an open ticket's title, and is focused when it opens; step 3 becomes "Who & when" (priority, owner, due, watchers). Every step can be visited; Create asks for the name (amber line under it on Review).
- No boxes inside boxes: white page, each step a plain form — label left, field right, a hairline between rows; the requester as the same rows (Name, E-mail, CRM contact). Description one roomy field; steps without a frame; Review the same rows.
- deploy: written to the Mac / user to commit

### 2026-11-20 02:45 · Enterprise · New ticket / task: a guided walk, step by step
- files: pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}, framework/i18n/{en,es,de,nl}.json
- Creating a ticket or task (Tickets page and the home drawer) is now a 6-step walk in `TicketDrawer`: Details (type, team, channel, tags, requester) → Link to (client, company, deal, project) → What & who (title — the only required field —, priority, owner, due, watchers) → Description → Steps → Review (every answer on a line, click to go back to it) → Create; the created one then opens.
- A stepper on top fills as you go; click any step to jump (past "What & who" only once there's a title). Steps you passed without filling in get an amber dot so nothing is forgotten. Back / Next below; "Create now" from step 4 on.
- The fields are the same blocks as the open ticket's side panel and head (`detailsBlock`, `requesterBlock`, `linksBlock`, `titleBlock`, `stripBlock`), so nothing behaves differently.
- deploy: written to the Mac / user to commit

### 2026-11-20 02:41 · Enterprise · Tickets page: mail set-up out of the Actions menu
- files: pages/homepage/shared/HomeTodo.tsx
- Actions menu on the Tickets page keeps Quick create, New ticket / task and Columns; E-mail rules, Mailboxes and Service levels are out of it (they stay where they were: the Inbox head and the desk's settings).
- deploy: written to the Mac / user to commit

### 2026-11-20 02:40 · Enterprise · Tickets page: columns you order and hide, an Actions menu
- files: pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}, framework/i18n/{en,es,de,nl}.json
- Ticket and task lists: drag a column heading onto another to move it (clicking it still sorts / filters). Actions › Columns opens a window to reorder, hide and bring back columns, or reset; the title always stays. Saved per tickets / tasks in localStorage `tkp.cols.ticket|task`. The grid is built from that order at the list's measured width (`tklTemplate`, same steps as before: on a narrow list some columns still step aside).
- Head: the CRM's Actions menu (ink circle, lime dots) with Quick create (deal, contact, company), New ticket / task, Columns, E-mail rules, Mailboxes, Service levels. Up to 1366px wide "New ticket" shows as its round "+" to make room.
- deploy: written to the Mac / user to commit

### 2026-11-20 02:12 · Enterprise · Tickets page: Inbox, Tickets and Tasks change over smoothly
- files: pages/homepage/shared/{HomeTodo.tsx, TicketsModern.css}
- Switching section (and list / board) no longer blinks: new `SectionSwap` keeps the section you leave for a moment and slides it out while the next one slides in from the side you went to. The leaving one is the same element, so it keeps its scroll. Rows no longer fade in one by one in a section that came in this way.
- Head: a dark pill slides under the section you pick; the title keeps its width; the other pieces glide to their new places (FLIP on `[data-flip]`) and new ones fade in. Respects reduced motion.
- No in-between frame with the wrong filters: switching kind resets the quick / stage / type filters in the same render, and the column-head filters for the new kind are read before the first frame (they used to arrive one render later).
- deploy: written to the Mac / user to commit

### 2026-11-19 17:05 · Enterprise · Projects: ink & lime look, figures you choose, columns you choose and drag
- files: pages/projects/{ProjectsView.tsx, ProjectsPage.tsx, ProjectsModern.css}, framework/i18n/{en,es,de,nl}.json
- Look: the Projects page and the project pop-up move from the green CRM style to the ink & lime of Tickets / home (shared `--m-*` variables redefined for `.pj-page` and `.pjd`; first figure card ink with a lime icon, the rest white; ink bars with lime for what is booked; status pills lime / amber / grey; ink avatars with lime initials).
- Figures on top are now chosen per user like on Clients: up to 6 cards from 12 figures (Projects, Sold, Delivered, Contract value, Value delivered, Still to plan, Booked ahead, Over budget, On hold, Ending in 30 days, Kicked off this month, Average value), each card can switch between two figures; saved in `profiles.prefs.projectKpiSlots`.
- List columns: the user picks and orders them (Dates, Kick-off, End, Signed on, Service, Consultants, Roles, Delivered, Sold, Done, Booked, Left, Value, Status) — drag a column header to move it, or use the new Columns window (tools bar button, and Actions › Columns); saved in `profiles.prefs.projectColumns`. Clicking a header still sorts / filters by that column. Many columns scroll sideways with the project column fixed on the left. New filter fields: Days done, Days booked, Signed on.
- tags: none (Projects is Enterprise-only)
- deploy: written to the Mac / user to commit

### 2026-11-19 13:25 · Enterprise · Tickets: the requester is found in the CRM, or added to it
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- Requester › CRM contact: the picker reads "Search the CRM's contacts…" (it searches the whole CRM, as before). When the requester isn't linked, their e-mail is looked up (loaded contacts, then `global_search`): a match shows "⚡ {name} is in your CRM — link"; no match shows "+ Add {name} to the CRM", which creates the contact (`saveContact`: first / last name from the requester's name, their e-mail, the ticket's company if set) and links it.
- deploy: written to the Mac / user to commit

### 2026-11-19 13:20 · Enterprise · Tickets: the requester as a card
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- details panel › Requester: a card with initials, name and e-mail (pen to change them: Name / E-mail fields stacked, full width; shown straight away when there's no requester); under it "CRM contact" (green dot) or "Not a CRM contact yet" with a "Link a contact…" picker (picking one fills name and e-mail, as before). Replaces the bare "Pick a contact…" line and the two squeezed inputs.
- deploy: written to the Mac / user to commit

### 2026-11-19 13:15 · Enterprise · Tickets: service level and time in each stage, redone
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- service level (details panel): one white card per target — label and "Target 8h" on top, what's left / late by / met / missed in large type with a round status icon (lime ok, amber soon, red late), a thin rounded bar of time used.
- time in each stage: a rounded timeline, then one line per stage with its total (a stage visited twice is added up, stages under a minute left out), the current one with a lime "Now". Opened / Updated as a soft two-line card.
- deploy: written to the Mac / user to commit

### 2026-11-19 12:55 · Enterprise · Tickets: type / team / tags suggested from history, a menu of used tags, e-mail → task
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- `suggestFields(t, history, dir, types)`: compares the open ticket / task with the earlier ones (same requester e-mail / contact and same company / client / deal / project weigh most, then the e-mail domain — not public ones — then title + description words, rarer words weigh more like TF-IDF, newer ones a bit more, other category ×0.6); the 30 closest vote; type / team suggested when ≥40 % of them agree, up to 3 tags at ≥25 %. Fallbacks: a type named in the text, the owner's department. Runs in the browser; the drawer loads all tickets when it wasn't given them.
- Details panel: ⚡ pills (lime) next to Type / Team and under Tags fill the field in one click (tooltip: "Like N similar ones"); "⚡ Fill in N" in the Details heading applies them all; the Details button shows a lime dot when the panel is closed and there's something to fill in.
- Tags: focusing the field opens "Tags you've used" (by how often, filtered as you type, ↑↓ Enter, "Create #…" for a new one).
- Inbox: "Create task" (beside Create ticket in the open e-mail, a ✓ action on the row) files the e-mail as a task (category task, e-mail linked) and opens it under Tasks. In a half-width e-mail the secondary buttons (Ignore, Make a rule, Add to ticket) become icon-only so the row stays on one line.
- TicketDrawer's folding-state variable renamed `folds` (it shadowed the module's `fold()`).
- deploy: written to the Mac / user to commit

### 2026-11-19 12:40 · Enterprise · Tickets: the signature preview looks like the signature
- files: homepage/shared/TicketsModern.css
- under the reply, the chosen signature shows exactly as it goes out, on a soft grey card (no fading, no 60px cap that squashed photos out of shape; pictures keep their own size and shape), up to ~170px tall.
- deploy: written to the Mac / user to commit

### 2026-11-19 12:35 · Enterprise · Tickets board: the floating sheet uses the screen
- files: homepage/shared/TicketsModern.css
- the sheet a board card opens in now takes the whole window but a 20–24px margin (max 1760px wide, full height) instead of 1180 × 860.
- deploy: written to the Mac / user to commit

### 2026-11-19 12:30 · Enterprise · Tickets page: on the board a ticket / task opens as the list's sheet
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css
- board view: opening a card no longer uses the old drawer pop-up; it shows the same inline sheet as the list (head, facts strip, folding sections, Details panel, the box to write in) in a centred floating card (`.tkp2-float`, max 1180 × 860, backdrop click / Esc / × closes).
- `Pop` (status / priority / owner / … menus) lines up with the button's left edge when there's no room to its left (it used to stick to the screen edge).
- deploy: written to the Mac / user to commit

### 2026-11-19 12:25 · Enterprise · Tickets page: an e-mail opens half and half beside the Inbox; a clearer filter mark in the headings
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css
- Inbox: opening an e-mail always splits the page in two (list | e-mail, 50 / 50), sliding open like tickets. Its full-width button is now its own (`mailWide`, reset when the e-mail closes) instead of the tickets' remembered full width, which had made e-mails open over the whole page.
- a heading that filters shows a lime round badge with an ink funnel (the old ink badge with a 22 %-opacity funnel was hard to see).
- deploy: written to the Mac / user to commit

### 2026-11-19 12:20 · Enterprise · Tickets page: list columns centred
- files: homepage/shared/TicketsModern.css
- every heading and value is centred in its column (ID, Type, Status, Priority, SLA / Steps, Linked to, Owner, the tick and the checkbox); the title and the due date stay left-aligned. In a centred heading the sort arrows / funnel hang just right of the name so the name itself is centred.
- deploy: written to the Mac / user to commit

### 2026-11-19 12:15 · Enterprise · Tickets page: the column headers are the filters; no filter bar; list / board next to the search
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- the bar under the header (Open / Waiting / Done, priority, type, sort, saved views, list / board) is gone on the page. The list's headers are the CRM's `ColumnHead` menus (sort A→Z / Z→A, tick values, ranges, dates): ID, Ticket / Task, Type (new column), Status, Priority, Due, Steps (tasks), Linked to, Owner; SLA is a plain heading. The header view is remembered per tickets / tasks (localStorage `tkp.head.ticket|task`); it starts with Status = the open stages (tick Resolved / Closed to see those). With a header sort the day groups step aside. Filters / sort run in HomeTodo (`headHit`, `applyHead`): CompaniesPage's `applyView` isn't imported (it would pull that page in).
- list / board switch moved into the page header, left of the search. Narrow lists keep title · due · owner; the header's arrows show only on hover / when sorted or filtered. Column menus get the page's white pop-up look.
- the home card's ticket list is unchanged (its bar and filters stay).
- deploy: written to the Mac / user to commit

### 2026-11-19 12:00 · Enterprise · Tickets: replies say "[Ticket T-1042]" in the subject
- files: homepage/shared/HomeTodo.tsx, supabase/functions/outlook-sync/index.ts
- a reply by e-mail from a ticket now ends its subject with "[Ticket T-1042]" (was "[T-1042]") so clients understand it; an older "[T-…]" / "[Ticket T-…]" already in the subject is replaced, never doubled. `cleanSubject` and the rules window's help text follow.
- outlook-sync `REF_RE` accepts both "[Ticket T-1042]" and "[T-1042]" to send replies back to their ticket. **Not deployed** (same pending deploy as 11:25): until then client replies still find their ticket through the Outlook conversation, not through the subject.
- deploy: written to the Mac / edge function for the user to deploy / user to commit

### 2026-11-19 11:55 · Enterprise · Tickets page: the open panel really grows and shrinks (replaces the 11:45 view transitions); the box to write in lines up
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- the 11:45 snapshot cross-fades (View Transitions, `morph()`) are gone. New `SlidePane` (HomeTodo.tsx): the list and the right-hand panel share a flex row; the panel's width animates 0 → 58% when a ticket / task / e-mail opens, back to 0 when it closes (its content stays until it's gone), and to 100% for full width and back, while the list gives way (and fades aside in full width). While moving the sheet keeps a minimum width and is clipped, so it is revealed from its edge instead of squashing. ≤1100px screens: the panel takes the page, as before. Rules aimed at `.tkp2-pane > .td.is-inline` now go through the new `.tkp2-slide-in` wrapper.
- box to write in: the reply textarea starts as one line (rows 1 on the page), centred with the note / reply switch and the send button; shorter placeholders on the page, never wrapping (ellipsis); no scrollbar in the box.
- deploy: written to the Mac / user to commit

### 2026-11-19 11:45 · Enterprise · Tickets page: opening, closing and half ↔ full width move smoothly
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css
- TicketDesk (page only): opening a ticket / task / e-mail beside the list, closing it, and the full-width button go through `morph()` → `document.startViewTransition` + `flushSync` (setOpenId / setCreating / setPreview / setWide wrapped; changes in the same moment share one move; skipped on the board, with reduced motion, or where the browser lacks it). `html[data-tkp-move=open|wide]` while it runs.
- CSS: `.tkp2-main` / `.tkp2-pane` are view-transition names tkp-list / tkp-sheet: they glide and resize (0.5s), pictures pinned top-left (never stretched), old out then new in (no double layouts), the sheet stays a white card while it resizes, slides in from the right on open and out on close; the list steps aside / comes back for full width. The pane's own entrance animation is off where view transitions exist; switching ticket is a soft fade.
- deploy: written to the Mac / user to commit

### 2026-11-19 11:30 · Enterprise · Tickets page: the sheet's work area scrolls without a visible bar
- files: homepage/shared/TicketsModern.css
- description / steps / conversation still scroll (wheel, trackpad, keys) but the scrollbar is hidden (scrollbar-width: none + ::-webkit-scrollbar). The 11:25 package missed it.
- deploy: written to the Mac / user to commit

### 2026-11-19 11:25 · Enterprise · Tickets page: note / reply box redone, replies laid out like an e-mail, e-mail signatures (from Outlook), cleaner steps
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, shared/MailSignatures.tsx + .css (new), api/outlookSync.ts, supabase/functions/outlook-sync/index.ts, sql/156_mail_signatures.sql (new), framework/i18n/{en,es,de,nl}.json
- box to write in: Internal note / Reply to requester is one switch (the side on is tinted: amber = team only, blue = requester); send button lime (comment) / ink (note) / blue (e-mail); focus ring in the same colour.
- replying: the old blue bar became an envelope — To (name + address) · Cc (only when asked for, its own line) · From (shared mailboxes) · Subject · Signature, labels in one column; an "E-mail" switch on the To line (off = logged on the ticket only). Shows while you write.
- **DB** SQL 156 `mail_signatures` (id, user_id, name, html, is_default; one default per person; RLS own rows) — applied in Supabase. Signatures window (MailSignatures.tsx): paste one (formatting + pictures kept, cleaned: no scripts / styles / handlers), write one, set the default, or "Bring from Outlook". The reply ends with the chosen signature (default unless you pick another or none), previewed under the text.
- outlook-sync: new action `mail_signatures` (reads the last 30 Sent Items, takes the block Outlook marks as signature: `<div id="Signature">`, `_MailAutoSig`, mobile signature; its cid: pictures come back as data: URIs); `mail_send` now turns data: images into inline attachments (mail apps block data: images). Same params otherwise. **Not deployed** (the Mac copy also carries the earlier undeployed changes): `npx supabase functions deploy outlook-sync --project-ref eloadnqjcrvdnvdcoqap`. Until then "Bring from Outlook" says so; pasted signatures work.
- steps: white list, round ticks (lime when done, green ring when yours), a quiet line between steps, assign / remove / drag on hover, ink meter.
- deploy: written to the Mac / SQL applied / edge function for the user to deploy / user to commit

### 2026-11-19 10:50 · Enterprise · Tickets page: a tidier head on an open ticket / task, and a shadow under it
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- head: kind pill · number · type · SLA · title on the first line; Details / full width / more sit in one soft tray (wrapper .td-tools, display: contents outside the page), the close button beside it. The facts (status, priority, owner, due, watchers) are one soft strip with dividers (wrapper .tdx-strip, display: contents elsewhere); next step (Resolve / Accept) on the right.
- narrow sheet (head ≤980px): owner shows as its face, "Add people" as a +, chevrons go, so facts and the next step share one line; ≤640px Resolve / Done is just its tick (with a tooltip).
- the open sheet (and the open e-mail in the Inbox) now has a soft shadow so it stands off the grey page.
- deploy: written to the Mac / user to commit

### 2026-11-19 10:45 · Enterprise · Tickets page: the list in columns, sections that fold, a details panel that slides
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, framework/i18n/{en,es,de,nl}.json
- list view (tickets and tasks) is now a table: a header row (ID, Due and Priority sort when clicked) and one column per fact — status, priority, due, SLA (tickets) / steps (tasks), linked to, owner; the day groups stay. A container query drops columns as the list narrows; beside an open ticket it keeps title (status · number · link under it), due and owner. The home card's list is unchanged.
- inside a ticket / task: Description, Steps and Conversation fold away (chevron or click the heading), with a one-line summary while folded; which ones are folded is remembered per computer (localStorage "ticketFold").
- details panel: the toggle is now a labelled "Details" pill. It slides in (width animation) as a column on a wide sheet and as a floating card over the work on a narrow one (≤940px), so it no longer drops below everything. Kind pill (Ticket / Task), head divider, grey body, the box to write in floating white at the bottom; empty facts ("Add a date", "Add people") no longer have a double border.
- deploy: written to the Mac / user to commit

### 2026-11-19 10:40 · Base · Home: Enterprise's home improvements of 18–19 Nov ported
- Ported by 3-way merge (Enterprise HEAD → Enterprise working copy, onto Base). Files: `homepage/HomePage.tsx`, `HomeModern.css`, `consultancy/ConsultancyHome.tsx` + `.css`, `management/ManagementHome.tsx` + `.css`, `sales/SalesHome.tsx` + `.css`; new `sales/StagePick.tsx` + `.css`, `shared/AiAssistant.tsx` + `.css`, `shared/WhoPick.tsx` + `.css`, `framework/homeLink.ts` (copy of Enterprise's); receivers in `sales/sales/SalesPage.tsx` + `SalesModern.css` ("From your home" chip) and `growth/campaigns/MarketingHub.tsx` (tab / campaign / post / list; path `/growth`).
- What Base gets: search in the header next to the bell (quiet at rest, grows when clicked); one custom scrollbar on every card; card heads one line that adapt to the card's width (container queries, the name never a sliver); "whose figures" per card and per header figure (Just you · Your department · Everyone · Choose people…, chevron on hover); Pipeline by stage with its own pipeline + chosen stages (StagePick, kept in the card's cfg — BoardItem.cfg, HomeSlot.cfg/setCfg added); every card / value opens its page with the same filters (Deals with conditions or the exact deals as a "From your home" chip; Growth on the right tab / campaign / post / list); consultancy figures on the real billing month (billing_periods cutoffs) and bills by their due date, Outstanding bills card; AI assistant card (preview, in the library); adjusting in the modern look (ink dock, lime Done, library with departments as a drop-down).
- Not ported: the Tickets page / Inbox changes in `shared/HomeTodo.tsx` + `TicketsModern.css` (Base has no ticketing; its Tasks page keeps TasksModern.css); Enterprise's report cards, two-by-two layout and InviteBillAsk (Enterprise-only). Management links go to `/management`, which Base doesn't have (as before).
- deploy: written to the Mac / committed locally / user to push

### 2026-11-19 09:55 · Enterprise · Tickets page: slimmer header, sections as cards, a box that stays slim, modern pop-ups
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css
- page header as tall as the bar under it (52px: 40px controls, smaller section switch), a pill like the bar.
- inside a ticket / task: Description, Steps and Conversation are three white cards on grey, each heading with its own round icon (lines · lime checklist · blue speech bubble).
- the box to write in stays one slim line while typing and grows only with more lines (max ~7); To / From / Subject show above it only while replying by e-mail.
- the page's pop-ups restyled: TicketsPage adds body.tkp-on while mounted, so the portalled .tk-pop (status, priority, owner, watchers…) and .dp-pop (DatePicker) get the modern look there only — white, round, lime selection, ink calendar header. Labels left-aligned (the flag/dot no longer stretches).
- deploy: written to the Mac / user to commit

### 2026-11-19 09:35 · Enterprise · Tickets page: a ticket / task sheet that gives its height to the work
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, i18n ×4
- head (page only, .tkp-page .td.is-inline): ref · type · SLA · title · buttons on one line when there's room (the title drops under them when the sheet is narrow — container query on .td-head), then the facts as one row of pills (status, priority, owner, due, watchers) with Resolve / Accept at its end; no labels, no boxes. "Ticket" and "E-mail" chips hidden there (the page says it).
- the details column (type, requester, links, service level, time per stage) is hidden by default; a panel button in the head shows it (remembered, localStorage "ticketSide"). A new ticket / task always shows it.
- the box to write in is one line at rest (Internal note / Reply · text · send) and opens up on focus or once there's text.
- with the details hidden the sheet keeps work-scrolls / box-at-the-bottom even when narrow (the old ≤860px container rule turned the body into one scroll that pushed the box off screen).
- deploy: written to the Mac / user to commit

### 2026-11-19 09:20 · Base · Billing › Blueprints: editor almost full screen, one header line, bigger invoice
- `flows/BillingFlows.tsx` (Drawer: footer optional, eyebrow optional; BlueprintEditor), `flows/BillingFlows.css`.
- The drawer takes the whole width (up to 1720px). One header line: name (pill input) · Design / Texts / E-mail · Used by · Default · delete · Cancel · Save · close — no eyebrow, no footer, no preview header.
- Settings column 370px; the preview gets the rest. Over the preview: whose details it uses, **Fit width** (default, the invoice large, scroll down) / **Whole page**, and PDF download.
- deploy: written to the Mac / committed locally / user to push

### 2026-11-19 09:05 · Base · Billing › Blueprints: editor redone — Design · Texts · E-mail, the PDF shown as paper
- `flows/BillingFlows.tsx` (BlueprintEditor), `flows/BillingFlows.css`, new `flows/PdfPaper.tsx`, `flows/flowsApi.ts` (`pdfOf` also returns the bytes).
- Settings in three tabs instead of one long form: **Design** (layout, colour + hex, typeface "Aa" tiles, language), **Texts** (title; logo / due date / contact as switch rows; note, how to pay, footer), **E-mail** (subject, message, field chips — the right side then shows the e-mail as the client reads it, with the PDF attached).
- Preview: pdf.js draws the PDF as white pages on a soft stage (no browser PDF viewer, no grey frame or scrollbars); the whole page fits the height; the last version stays while the next is made; "Download PDF". Subtitle says whose details it uses.
- Workflow editor: "Attach the invoice as a PDF" is a switch row.
- deploy: written to the Mac / committed locally / user to push

### 2026-11-19 09:05 · Enterprise · Tickets page: whose + quick filters as header drop-downs; full width for an open ticket / task / e-mail; e-mail cards fixed
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, i18n ×4
- Tickets / Tasks: "Mine · Team · Unassigned · All" and the quick filters (Overdue, Due today, Waiting for a first reply, Past their SLA, No owner) are two drop-downs in the header, next to Inbox · Tickets · Tasks (custom lists with counts; the quick-filter button takes the filter's colour once one is picked). The bar under the header is one line: Open/Waiting/Done | priority, type, sort, saved views, list/board.
- an open ticket or task (and an e-mail in the Inbox) has a full-width button in its head: the list steps aside and it takes the whole page; the same button brings the list back. Remembered (localStorage "ticketsWide").
- fix: e-mails in a ticket's conversation were squeezed into a sliver once Management had been opened — ManagementPage.css has its own global ".tm-card" (a 5-column grid). The desk's cards (.tm-card.is-in / .is-out) now reset that. (Management's class names should be scoped some day.)
- deploy: written to the Mac / user to commit

### 2026-11-19 08:45 · Enterprise · Tickets page: no Service levels button
- files: homepage/shared/HomeTodo.tsx
- the ⚡ Service levels button is gone from the Tickets header (user's ask). The SLA window (DeskSettings start "sla") still exists in code but nothing opens it now — SLAs keep working with what's saved; to edit them it needs a new home (e.g. Settings › Tasks), pending the user's choice.
- deploy: written to the Mac / user to commit

### 2026-11-19 08:40 · Enterprise · Tickets page: plain titles; mail rules / mailboxes / service levels windows in the modern look
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, i18n ×4
- the page's header: just "Inbox" / "Tickets" / "Tasks" (no "E-mail to sort / Conversations / Work to do" line).
- DeskSettings split: the mail window (Inbox's Rules / Mailboxes; the desk card's gear) is Team rules · My rules · Mailboxes only; Service levels is its own window, opened from a ⚡ button in the Tickets header (start: "sla").
- both windows and the rule editor ("Make a rule" from an e-mail) restyled under .ts.is-desk (Settings › Tasks also uses .ts and is untouched): white header with a lime round icon and a title that says where you are (Mail rules / Mailboxes / New rule / Edit rule / Service levels), ink pill tabs, white cards on grey, When/Then pills, ink switches, grey pill fields with a lime focus ring, ink-filled action choice, Cancel / Create rule kept at the bottom while the rule scrolls.
- deploy: written to the Mac / user to commit

### 2026-11-19 07:50 · Enterprise · Inbox: the sender's company logo instead of the person's initials
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css
- every e-mail (rows, the open e-mail; the Tickets page and the home's desk card) shows the company's logo when we know the company: the mail's client (useClientSite), else a company in the CRM whose website is the sender's domain (exact: altia.es ≠ novaltia.es; mail.acme.com → acme.com). Free mail (gmail, outlook…) and our own mailboxes' domains keep the person's initials. Lookups batched per domain, once per session.
- logos sit on a rounded white tile; people stay round.
- PORT? Base inbox, if it shows senders.
- deploy: written to the Mac / user to commit

### 2026-11-19 07:35 · Base · Billing › Workflows: tabs and "New …" up in the page header
- `flows/BillingFlows.tsx` (props `slotL` / `slotR`, portals), `flows/BillingFlows.css` (`.bz-slot` display: contents + tokens), `BillingPage.tsx` (two header slots shown only on the Workflows view): the Workflows · Blueprints · Issuing companies tabs sit next to the view switch; "New workflow / blueprint / company" sits top right next to Automatic invoices and Actions.
- deploy: written to the Mac / committed locally / user to push

### 2026-11-19 07:30 · Enterprise · Tickets page: e-mail rows no longer squashed in a full inbox
- files: homepage/shared/TicketsModern.css
- fix: with many e-mails (or tickets) the list squeezed every row to a sliver, lines on top of each other — the rows' overflow:hidden (for the hover bar) had dropped their minimum height inside the flex list. Rows now keep their height (flex: none) and the list scrolls. Checked with 45 e-mails at 1280 / 1440 / 1913.
- deploy: written to the Mac / user to commit

### 2026-11-19 03:10 · Base · Billing › Workflows: send each invoice with its own company, mailbox, e-mail and PDF
- New 4th view in Billing's switch, **Workflows** (also Actions › Workflows; `?view=workflows`). Three parts: **Workflows**, **Blueprints**, **Issuing companies**. Files: `src/base/pages/billing/flows/` (`BillingFlows.tsx`, `BillingFlows.css`, `flowsApi.ts`), `BillingPage.tsx` (view + Actions item).
- A workflow = when (on the billing day · when an invoice is sent · N days before it's due · N days overdue) + which clients (all / only these / all except these) + issuing company + mailbox (connected Gmail / Outlook / SMTP, optional "send as" alias, cc) + e-mail (a Marketing template from `mk_templates`, its unsubscribe footer stripped, or the blueprint's own e-mail) + the invoice PDF from a blueprint. Checked top to bottom (reorder ↑↓): per invoice and step the first that fits sends it. Billing day: send the cutoff's drafts straight away (marked sent) or only once someone marks them sent. Editor: "Send me a test", "Run now", "Preview the PDF". Below the list: **Who gets what** (each client → workflow, company, mailbox, reminders) and **Latest e-mails**.
- Blueprints: layout (Classic / Colour band / Minimal), colour, ES/EN, sans/serif, title, logo / due date / contact on-off, note, how to pay (`{{iban}}`), footer, plus the default e-mail (subject + message with field chips). Live preview = the same PDF the client gets (rendered by the edge function).
- **DB** `src/base/sql/156_base_billing_flows.sql` (additive): `base_billing_entities`, `base_billing_blueprints`, `base_billing_flows`, `base_billing_flow_sends` (one sent mail per invoice + step), `invoices.entity_id`, `base_billing_flows_due()` + pg_cron `base-billing-flows` (hourly :17). **Applied in Supabase 2026-11-19 07:24** (cron `base-billing-flows` 17 * * * *).
- **Edge function `billing-flows` — DEPLOYED by Base (v1)**, source `src/base/requests/billing-flows.index.ts.txt`. Actions `due` (cron, x-cs-cron), `run`, `pdf`, `test`. PDF with pdf-lib; mail with the PDF attached via Gmail API / Graph sendMail / SMTP; same secrets as marketing-hub. Enterprise: adopt the source into `supabase/functions/billing-flows/` when convenient.
- deploy: written to the Mac / committed locally / user to push

### 2026-11-19 02:25 · Enterprise · Tickets page: smaller e-mail rows, a livelier hover, a plainer header
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css
- Inbox rows in two lines (who · mailbox · when / subject + the start of the text), smaller avatar and buttons.
- hover on every row (e-mail, ticket, task): the row turns white, a lime bar grows on its left (ink on the open one), the avatar / round box pops, the e-mail's buttons slide in one after the other — all inside the row, nothing cut. The buttons show on hover or keyboard focus only (not on the row you clicked).
- Tickets / Tasks header: no "N open on your desk…" line, no shortcuts or settings buttons (the settings — rules, mailboxes, SLAs — open from the Inbox's Rules / Mailboxes; "?" still shows the shortcuts). One header height for the three parts.
- deploy: written to the Mac / user to commit

### 2026-11-19 02:10 · Enterprise · Tickets page: Inbox header tidied, hover fixed on every row
- files: homepage/shared/HomeTodo.tsx, shared/TicketsModern.css, i18n ×4
- Inbox: no bar under the header and no "N e-mails waiting" line (more room for the list). Up top: a check while mail is up to date (spinner while reading); the reload button only shows when mail isn't up to date (last read failed / too long ago). Rules and Mailboxes are buttons in the header; the settings gear and the shortcuts button stay on Tickets / Tasks only. The reload button is gone from Tickets.
- hover: rows no longer lift or draw their ring outside themselves (it was cut by the scrolling list); the Inbox row's buttons sit in their own room on the right (the date hides, the text ends earlier) instead of over the text.
- deploy: written to the Mac / user to commit

### 2026-11-19 01:55 · Base · Ads: platform dropdown in the bar; money buttons on the campaigns list
- `campaigns/AdsTab.tsx` + `.css`: the page bar only holds `PfMenu`, a dropdown (All platforms / Google Ads / LinkedIn Ads / Meta Ads / TikTok Ads, with logos and how many campaigns each has or "Not connected"). "Customize" is only in Actions (Customize Ads). "Add funds" and "New ad campaign" are two buttons on the right of the "Ad campaigns" header; the chosen platform shows there as a chip with ×.

### 2026-11-19 01:45 · Base · Marketing › Ads: no sample data, a customizable board, the campaigns always below
- `campaigns/AdsTab.tsx` rewritten. No "Preview" chip and no sample figures: everything starts at 0 and what you do is kept in this browser (localStorage `next-ads-v1`: wallet, auto top-up, connected platforms, campaigns, wallet movements) — still not wired to payments or to the ad platforms.
- The top is a board like the Overview (`HomeBoard` + `AD_KIT`, its own `AdLibrary`, the `hb-dock` edit bar, `mo-*` card styles; saved per person as pref "mkAds", 8 rows sharing the height above the list). Figures: in the wallet, given to campaigns, spent, left in campaigns, leads, cost per lead, clicks, a day, running. Cards: Wallet (balance, auto top-up, add funds, send to a campaign), Platforms (connect / given / spent), Where the money goes, Wallet movements, Running low (top up), Best cost per lead, Quick actions. Default: six figures + Platforms + Quick actions. "Customize" in the bar and Actions › Customize Ads (`adsEdit` in `MarketingHub.tsx`).
- Always at the bottom: "Ad campaigns" (448px — six rows at least; scrolls inside after that): status filter (All · Live · Paused · Draft), the platform chip from the bar, columns campaign · status · budget from the wallet (left, bar, running low) · spent · clicks · leads · per lead · Budget + pause / resume (drafts: delete, money back to the wallet). Empty state with Add funds / New ad campaign.
- Side panels: Add funds (no fake card), Campaign budget (wallet ↔ campaign, empty-wallet shortcut), New ad campaign (connect the platform inline; launch needs money in the wallet, else save as a draft).

### 2026-11-19 01:55 · Enterprise · Tickets page: modern look, Inbox · Tickets · Tasks as three separate parts
- files: homepage/shared/HomeTodo.tsx, new shared/TicketsModern.css, i18n ×4
- /tickets in the home's modern look (grey canvas, white header bar and panels with 28px corners, grey rows, ink + lime): one big switch Inbox · Tickets · Tasks with counts; the Inbox is no longer a tab inside Tickets. Each part has its own head and bar: Inbox → mail status, mailboxes, Rules / Mailboxes, "Read mail now"; Tickets / Tasks → whose (Mine · Team · Unassigned · All) + Open/Waiting/Done, filters, views, list/board on one line, the quick filters under it.
- the Inbox opens an e-mail beside the list (MailPreview `inline`) instead of a window; creating a ticket from it opens the ticket there. ?kind=inbox opens the page on the Inbox (TicketsPage → TicketDesk startInbox); the home desk's expand goes there from its Inbox tab. "I" switches to the Inbox from Tasks too.
- styles only under .tkp-page: the home's desk card and the full window keep their look.
- PORT? if Base has a tickets page.
- deploy: written to the Mac / user to commit

### 2026-11-19 01:20 · Base · Marketing › Ads tab (mockup) + Forms only as a list
- New `campaigns/AdsTab.tsx` + `AdsTab.css`, a tab "Ads" after Social (`MhTab` "ads", `ADS_ICO`; `MarketingHub.tsx` BASE spots: import, tab entry, bar `is-on`, body branch). A MOCKUP: sample figures, local state only, nothing charged or saved; a "Preview" chip in the bar says so.
  - One wallet pays every ad platform: balance, "covers about N days" at the running campaigns' daily spend, auto top-up switch, Add funds (side panel: amount with − / + and chips, card ending 4242, wallet after).
  - Figures: given to campaigns (spent / left bar), leads from ads (+ cost per lead), running campaigns (+ € a day).
  - Platforms: Google Ads, LinkedIn Ads, Meta Ads, TikTok Ads (real logos from `brandIcons.ts`) — given / spent per platform, or Connect; the bar filters the list by platform (logo buttons).
  - Campaigns list: platform, goal, € a day, status, budget from the wallet (+ spent bar, "running low"), spent, clicks, leads, per lead; "Budget" opens a side panel to move money wallet → campaign or back (pick the campaign, amount, before → after for both, days of ads left); pause / resume. "New ad campaign": platform, name, goal, € a day at most, money from the wallet to start; launch or save as draft.
- Forms (`forms/MarketingForms.tsx`, BASE spot): no cards / list switch — always the list.

### 2026-11-19 01:25 · Enterprise · Home: AI assistant card (preview), adjusting in the modern look, the library's departments as a drop-down
- files: homepage/HomePage.tsx, HomeModern.css, new shared/AiAssistant.tsx + .css, i18n ×4
- new card "AI assistant" (Everyone, in the library, not on any default board): greets you with your day (hours booked + next meeting, open tickets, open tasks — real figures, each opens its page), suggestions and an Ask box that answers it's a preview; "Expand" opens its dashboard (the conversation + the automatic reports it will make: Monday briefing, billing forecast, pipeline health, client pulse — "Coming soon"). Not switched on: AiChat's ask() is the one place to call the assistant later.
- adjusting the home: ink dock with lime accents (Add cards, Header With figures / One line, Reset, Cancel, Done), lime Done in the header, a quiet "Add a figure" tile, white pill bars / ink outlines on the cards. Scoped to the home (.hb-dock.is-home, .hb-lib.is-home): the deal page and the marketing overview keep theirs.
- "Add to your home": restyled; the departments are a drop-down (with a search once there are more than 7) next to Everything · Cards · Figures, instead of one chip per department.
- PORT? Base has the same home board (src/base/pages/homepage) — the card / dock / library look can be ported if wanted.
- deploy: written to the Mac / user to commit

### 2026-11-19 01:00 · Base · Post editor: three columns so the preview is never cut
- `SocialOne.css` only. On a laptop the right column (calendar + time + auto-publish + "Post as") pushed the preview under the edge. The side panel's grid is now three columns, each its own height: Write (text, picture + link, results) · Preview (scrolls inside if long) · When & publishing (`.pe-side` is `display: contents`; `.pe-when` / `.pe-pv` placed by grid areas). The calendar / preview "expand" buttons are hidden there (no need). Below 1180px: one column, in that order.
- Picture link and "Link to share" each on their own line (were cut); results per network: logo + post link on top, the five figures under them.

### 2026-11-19 00:50 · Base · Post editor (side panel): wider, two columns, networks as logos
- `PostEditor` (BASE spots): the network picker in the header is round logo toggles (`NetLogo`, name on hover; off = grey); the text tabs, preview tabs and results rows show logos too.
- `SocialOne.css`: the panel is 1240px wide (was 860) with two columns again — text, picture and results on the left; When, publishing and the preview on the right (the expand buttons widen the right column to 600px); the header is one line. One column below 1180px. Results: one tidy grid row per network (logo · post link · five figure boxes) — "Clicks" used to drop to its own line.

### 2026-11-19 00:55 · Enterprise · Home: "whose figures" per card (a chevron on hover), not one picker for the whole home
- files: homepage/HomePage.tsx, HomeModern.css, shared/WhoPick.tsx + .css, consultancy/ConsultancyHome.tsx + .css, sales/SalesHome.tsx, i18n ×4
- the header picker of 00:45 is gone; each consultancy / sales card and header figure has its own choice (Just you · Your department · Everyone · Choose people…), opened by a small chevron in its head (in a figure's top-right corner) that only shows while the card is pointed at. Kept with the board: BoardItem.cfg.who for cards, BoardState.figCfg[key].who for figures. Cards showing the same people are worked out together (one load per choice).
- deploy: written to the Mac / user to commit

### 2026-11-19 00:45 · Enterprise · Home: "whose figures" picker (just you / your department / everyone / chosen people); search next to the bell; client logos in Clients gone quiet
- files: new homepage/shared/WhoPick.tsx + .css; homepage/HomePage.tsx, HomeModern.css, consultancy/ConsultancyHome.tsx, sales/SalesHome.tsx, management/ManagementHome.tsx + .css, i18n ×4
- whose figures: a quiet pill in the header (only for someone who may see more than their own) — Just you · Your department · Everyone · Choose people… (a checklist with search). Kept in profiles.prefs `homeWho`. Consultancy cards and figures (backlog, team, bills, billed, days, bonus…) and Sales cards and figures (pipeline, closing, attention, team, won…) show those people, cut to what the person may see (Management › Team access; sales leads). Links to Deals then carry the exact deals ("Chosen people's deals · …").
- search: right before the bell, as tall as it (46px), growing to the left when clicked.
- Clients gone quiet: each client with its real logo (from its company's website) instead of a dot.
- tags: PORT? (Base Home: the picker could serve its cards too)
- deploy: written to the Mac / user to commit

### 2026-11-19 00:35 · Base · E-mail: campaigns and templates only as a list
- `EmailTab` (BASE spot): the list / cards switch (`.em-lay`) is gone and `lay` is always "list"; the saved "mkEmailLayout" preference is no longer read or written.

### 2026-11-19 00:30 · Base · Social strip: a big "+" on days with room; networks as their logos
- `SocialTab` strip: a day that isn't past and has fewer than 3 things gets a big dashed "+" filling the rest of its box (`.msc-sd-plus`, lime on hover) — one click opens the new post on that day; the small corner "+" shows only on full days.
- New `NetLogo` (real logo from `brandIcons.ts` in the brand colour; the letter badge for Threads, which has none): the network filter is "All" + round logo buttons (no names; the name on hover), and the strip items show the logo.
- Styles in `campaigns/SocialOne.css`.

### 2026-11-19 00:30 · Enterprise · Home: a quieter search at rest; one custom scrollbar on every card
- files: homepage/HomeModern.css only
- search: at rest just the magnifier and "Search" (no outline, no fill, no shortcut); on hover a soft grey fill, darker text and the ⌘K hint; clicked: the full search bar as before.
- scrollbars: every scrolling list in every card (calendar, desk, bills, deals, funnels, management widgets, reports…) and the search results use one custom bar: a slim rounded grey thumb on a clear track, darker on hover, green while dragged; light on the dark backlog card. The system's and each card's own (thin / hidden) are overridden; sideways strips (tabs, chips) keep no bar. Firefox: thin + the same colour.
- deploy: written to the Mac / user to commit

### 2026-11-19 00:20 · Base · E-mail › Audiences: the switch slides there too
- `EmailTab` rendered Audiences in a fragment, so the portal holding the Campaigns · Templates · Audiences switch moved to another parent and the switch remounted (its pill jumped). It now sits in the same `div.mkx-page.em` (+ `em-audv`) as the other views: the pill slides, and the lists fade in (`SocialOne.css`).

### 2026-11-19 00:10 · Base · Growth › Audiences moves inside E-mail
- `campaigns/MarketingHub.tsx` (BASE spots): no Audiences tab — Growth's tabs are Overview · E-mail · Social · Forms. `EmailTab`'s switch is Campaigns · Templates · Audiences (`mk-email-view` = "audiences" renders `AudiencesTab`, which brings its own Lists | Do not contact, search and New list after the switch; E-mail's own status / search / layout / New e-mail hide there).
- Anything asking for "audiences" (`x.go("audiences")` from Overview figures and cards, the composer's "New list", Actions › Audience list, a stored `mk-tab=audiences`) opens E-mail › Audiences (`setTab` maps it, `audTick` in the body key makes it switch even when E-mail is already showing).

### 2026-11-19 00:20 · Enterprise · Home header: a search bar
- files: homepage/HomePage.tsx (GlobalSearch in the header, between the greeting and the bell; hidden while adjusting), homepage/HomeModern.css (a soft pill in the white bar, white with a green ring when open)
- discreet at rest (a 240px outlined pill saying "Search"), a soft fill on hover, and a real search bar once clicked (up to 580px, white, green ring, the full placeholder) — it grows from the middle.
- the same search as the rail's palette (clients, deals, companies, contacts, projects, tickets, people, pages, "add a task / log a ticket"); ⌘K or / focuses it on Home (the rail leaves ⌘K to it).
- tags: PORT? (Base Home's header)
- deploy: written to the Mac / user to commit

### 2026-11-19 00:15 · Enterprise · Home consultancy cards on the billing month; bills by their due date; per-project payment terms; a new Outstanding bills card
- files: homepage/consultancy/ConsultancyHome.tsx + .css, homepage/management/ManagementHome.tsx, management/ManagementPage.tsx, management/BillingPanel.tsx, i18n ×4
- billing month: Team performance and the consultancy figures (billed, days, planned, on target, day rate, bonus) used a hard-coded 22nd cutoff; now this month's billing period with the cutoffs set in Management (billing_periods, else billing_settings.default_cutoff_day), counted exactly as Management › Team (moved entries by their billing_period, the rest by date in the window; hourly projects bill but don't add days).
- bills: as Management › Billing › Sent — sent (sent date reached), not paid by the end of the month, net amount, all of them (was status ≠ paid incl. drafts, gross, top 40). Lateness = days past the invoice's own due date (was "months since its period"); "Bills over a month old" → "Overdue bills". Money at a glance: outstanding / overdue / invoiced the same way.
- payment terms: Billing now sets an invoice's due date from the project's own term (projects.payment_days, "Days to pay from invoice" on the client's project), else the company default; counted from the invoice date on the PDF when there is one (was always the company default from today).
- Outstanding bills card: a bar with where the money sits (not due · late · 30+ days late, with amounts), each bill a tile with its month and number, a thin line for how far through its payment term it is, the amount and "Due in N days" / "N days late". Team performance unchanged.
- tags: PORT? (Base Home's consultancy cards, if they have the 22nd cutoff too)
- deploy: written to the Mac / user to commit

### 2026-11-18 23:59 · Base · Growth › Social and Calendar in one; posts open in a side panel
- Base's own change on top of Enterprise's Marketing page (`campaigns/MarketingHub.tsx`, marked `BASE`; styles in the new `campaigns/SocialOne.css`, so Enterprise's CSS files stay plain copies).
- No Calendar tab in Growth any more (`MkTabs`); `setTab("calendar")` and a stored `mk-tab=calendar` lead to Social. `CalendarTab` stays for the Calendar page's Marketing switch (`only="calendar"`).
- `SocialTab`: on top, the calendar as a strip — two weeks, posts (network colour, time) and e-mails (sent / scheduled); pick a day → the list shows that day's posts with "New post this day"; "+" on a day; drag a card or a strip item onto a day to plan it (`savePostRow`). Under it the view pills (All · Scheduled · Drafts & ideas · Published, default All) and network pills (All networks + the networks in use), then the post cards. The side column (Channels, This month, Ideas without a date) is gone: Channels is a button in the bar (opens `ChannelsDialog`), ideas are under Drafts & ideas.
- `PostEditor` opens as a side panel on the right (`.pe-bg.is-side`, 860px, one column: text, then When + Preview side by side); "Plan posts with AI" too (`MhModal cls="is-side"` → `.mkh-modal-bg.is-side`).
- When re-copying Enterprise's file: re-apply these `BASE` spots in `SocialTab`, `MkTabs`, `setTab`, `PostEditor` (`is-side`), `AiSeries` (`cls`), `MhModal` (bg class), and the `SocialOne.css` import.

### 2026-11-18 23:45 · Enterprise · Home cards: the head is one 42px line on every card (as Base's Home)
- files: src/components/pages/homepage/HomeModern.css only (Base's 23:20 block, ported).
- each card measures itself (container query on `.hb-card.is-panel`): under 680px the figure's small text goes, under 380px the link is just its arrow, under 300px the icon steps aside; the name keeps at least ~5 letters or leaves the line (never a sliver), the number stays whole.
- every card head (`.cz-head` — sales, consultancy, marketing, report cards; `.hw-head` — company pipeline, clients gone quiet, team bonus; `.mw-head` Management) is one line: icon · name (16px) · figure right after it (22px, its small text 12.5px) · buttons on the right. Was a small label, then the figure on its own row. Narrow cards: the name takes at most half the line (…), the small text gives way, the number stays whole; the switch / link never wraps.
- deploy: written to the Mac / user to commit

### 2026-11-18 23:50 · Base · Growth = Enterprise's Marketing page, as it is (full port)
- The user asked to bring Enterprise's whole Marketing page into Growth, replacing what was there.
- `src/base/pages/growth/GrowthPage.tsx` now only renders `<MarketingPage />` (Overview · E-mail · Social · Calendar · Audiences · Forms, Workflows from the Overview). The old Growth shell and its previews (Overview with the AI studio, Ads, Website, Customers, Follow-ups, the brand switch) are gone; `GrowthPage.css` and `GrowthModern.css` deleted. `/success`, `/health` (→ `/growth?s=customers`) now land on Marketing.
- `campaigns/MarketingHub.tsx` = Enterprise `pages/contacts/ContactExport.tsx` as of 23:15 with imports pointed at Base's copies (framework, sales, settings, companies, reports/reportsEngine for `inPeriod`/`PERIODS`, `./kpiStrip` for DealKpis, `./brandIcons`). Base's own earlier additions in this file are dropped (Write-with-AI card `MhAiCard`, `AutoText`, Growth `embedded`/`tabsSlot`/`actSlot`, folding tabs…). Kept / re-applied for the Calendar page only: `MarketingPage({ only: "calendar", barSlot, calNav })` — no header, tab forced, its tools in the Calendar's bar, the composer opens in place, `mk-open` links ignored there; `HubCtx.calNav` + `MkCalNav`; `CalendarTab` follows `calNav` (view/anchor, "See the week" → `onWeek`, keyed grid `.mkc-in`); `MkNewMenu` adds "Plan posts with AI" when `calNav` is set. Search `BASE` in the file for these spots when re-copying Enterprise's file later.
- New / replaced copies of Enterprise's: `campaigns/workflows/MkWorkflows.tsx` + `.css` (Workflows; uses Base `clients/CsFlow`), `campaigns/forms/*` (form actions, `FormsModern.css`), `campaigns/exportCatalog.ts` (deal-phase conditions; Base `contacts/exportCatalog.ts` untouched), `campaigns/mkListSync.ts`, `src/base/api/dealPhaseIndex.ts`, CSS `MarketingHub.css` (= `ContactExport.css`), `MarketingOverview.css`, `AudiencesModern.css`, `MarketingCalendar.css` (+ `.mkn-ico.is-ai`).
- `calendar/CalendarPage.tsx`: `<MarketingPage only="calendar" barSlot calNav />` (no `embedded`).
- Uses Enterprise's tables (mk_workflows 149, mk_forms 135/147, list engine 153–155) — already applied on the shared project.

### 2026-11-18 23:30 · Enterprise · Home: every card (and every value in it) opens its page with the same filters
- files: new src/components/framework/homeLink.ts; homepage/HomePage.tsx (a card's own link first; Marketing cards), homepage/sales/SalesHome.tsx + .css, homepage/consultancy/ConsultancyHome.tsx + .css, homepage/management/ManagementHome.tsx + .css, sales/sales/SalesPage.tsx + SalesModern.css, management/ManagementPage.tsx, BacklogPanel.tsx, BillingPanel.tsx, contacts/ContactExport.tsx (MarketingPage, AudiencesTab)
- how: openFromHome(nav, path, data[, section]) opens the page and hands it `data` once it is on screen (useHomeLink(path, apply)); a board card registers its own click with setCardLink(slot.id, fn) (the card's pipeline / stages / tab go along), else the CardDef `go` as before.
- Deals: Pipeline by stage → the board of that pipeline with those stages (one stage row: just it), status Active; About to close / Need attention / the sales figures → Deals with Status / Pipeline / Stage / Owner / Started / Won-lost-on conditions as chips, plus, where conditions can't say it exactly (a rep's own deals, "need attention", close dates as the home reads them), the exact deals behind the figure as a "From your home" chip (× drops it). Team rows → that rep's open deals. Management's pipeline widget: all active deals, a stage row → that stage.
- Management: Backlog's biggest projects → Backlog filtered to the client; Team people → Team with that person open; outstanding bills → Billing › Sent filtered to the client; Money at a glance: outstanding → Billing › Sent, invoiced → Billing › History, backlog → Backlog, bonus → Bonus; Team bonus → Bonus; Clients gone quiet → that client.
- Marketing: figures → E-mail / Calendar / Audiences (unsubscribes → Unsubscribed); a campaign → that campaign; a post → Social with the post open; a list → Audiences on that list.
- tags: PORT? (Base Home cards could use homeLink.ts the same way: src/components/framework/homeLink.ts)
- deploy: written to the Mac / user to commit

### 2026-11-18 23:20 · Base · Home cards: the head is one 42px line on every card
- `HomeModern.css` only. Every card head (`.cz-head` — sales, consultancy, marketing cards; `.hw-head` — management pipeline / gone quiet; `.mw-head` Management) is now one line like "Next 5 working days": icon · name (16px, ink) · figure right after it (22px, unit in 12.5px) · buttons on the right. Was 51–74px (small label, then a 34–38px figure on its own row) — 10–32px more for every card's content.
- Narrow cards: the name takes at most half the line (…), the figure gets the rest and only its small text gives way (…); the number stays whole. The switch / link never drops to a second line.
- tags: PORT? (Enterprise's home has the same heads: `.cz-head`, `.hw-head`)

### 2026-11-18 23:05 · Base · Home: Enterprise's Actions menu, calendar card and no page scrollbar (port)
- Ports Enterprise's 08:55 / 09:05 / 09:15 / 11:00 Home entries (all tagged PORT?).
- `src/base/framework/ActionsMenu.css` = Enterprise's (`ActionsMenu.tsx` was already identical): white card, icons in grey circles with a hint of their tone, soft grey pill under the pointer, the active item pine with a lime icon and lime shortcut chip, plain "Quick create" / "Home" headings, no keyboard footer, short ease in. Replaces Base's "Next look v2" block.
- `shared/HomeCalendar.tsx` = Enterprise's (supabase import path kept for Base): the head is one line (icon, "Next 5 working days", 5 days | Month) — no "Your calendar" eyebrow, no ring / booked / free row; hovering a day shows the floating day preview (`DayPeek`, portal) instead of the dark tooltip. `.hcp` styles appended to `shared/HomeShared.css`.
- `HomeModern.css`: Enterprise's add-on block appended — per-figure and per-card icons, rings that read on white, management cards (`.mw` / `.hw`), backlog card as the pine one (was white on white), card heads as a grid, `.hs-cal-head`, the header Actions button as a 46px lime circle (no sliding label, no shine; dots spread on hover, pine when open), and the home page scrolls without a scrollbar (`html:has(.home .chx-hero)`).

### 2026-11-18 19:55 · Enterprise · Marketing › dynamic lists worked out on the server (the list engine in SQL) — SQL 155
- files: new sql/155_mk_list_engine.sql; pages/contacts/mkListSync.ts (rewritten: asks the server), pages/contacts/ContactExport.tsx (mkDynamicListPeople removed; saving a dynamic list asks the server to sync it and compares the app's result with the server's), workflows/MkWorkflows.tsx (note text), framework/AppLayout.tsx (back to how it was before 154: no <MkDynamicSync/>), i18n ×4
- what: the MkEngine rules (condPasses / contactMatches / condReady, exportCatalog fields, deal value maths, last contacted, periods in Madrid time, phase history, same company / same deal grouping) now also run in the database: `mk_list_ids(tenant, entity, definition)`, `mk_list_people(...)`. Checked against the saved member counts of every real dynamic list (50/53 exact, the other 3 only differ by contacts created after the list was saved).
- workflows: pg_cron 'marketing-dynamic-lists' (every 5 min) runs `mk_dyn_sync_all()` → each dynamic list that starts an active workflow is worked out on the server and whoever came in starts it (no browser needed any more). RPCs `mk_dyn_sync_now(list)` (the app on save / switch-on), `mk_list_check(list, ids[])` (app vs server, differences kept in new table `mk_list_parity`); `mk_sync_dynamic_list` (154) now just asks the server.
- tags: DB
- checked on live data: all 55 dynamic lists match their saved counts (51 exact, 3 only differ by contacts created after the list was saved, 1 had a stale saved count of 0); the 2 lists that start workflows give exactly the people the app had enrolled (60 / 1018); cron runs take ~10 s. mk_touch went from 65 s to 0.5 s (logged contacts matched by a join on the name) and last-contact / deal-value lookups use one jsonb map per run.
- deploy: written to the Mac / SQL 154 + 155 applied in Supabase (cron marketing-dynamic-lists every 5 min) / user to commit

### 2026-11-18 15:40 · Enterprise · Marketing › Workflows "Joins a list" works with dynamic lists (and starts again when someone comes back) — SQL 154
- files: new sql/154_mk_workflow_dynamic_lists.sql, new src/components/pages/contacts/mkListSync.ts; ContactExport.tsx (useMkEngine → makeMkEngine, new export mkDynamicListPeople; saving a dynamic list syncs it), workflows/MkWorkflows.tsx (dynamic lists can be picked; switching on syncs the list first), framework/AppLayout.tsx (<MkDynamicSync/> inside PageAccessProvider: people who can open Marketing run syncDynamicLists every 5 min, the lease makes it once per 15 min per company), i18n ×4
- how: dynamic lists are rules worked out in the app (MkEngine), so the app reads the dynamic lists that start an active workflow and hands who's in each to mk_sync_dynamic_list; the DB keeps mk_dynamic_members and starts the workflows for whoever came in (source list:<list>:<contact>[:<n>] — coming back starts again). First read of a list = nobody "comes in" (only backfill workflows take the people already in it). A CRM that couldn't be read (0 contacts / companies) is never synced.
- limit: it runs while someone who can open Marketing has Next open (no server-side evaluator of list rules yet).
- tags: DB
- deploy: written to the Mac / SQL 154 NOT applied yet (Supabase asked for confirmation and it was cancelled) / user to commit

### 2026-11-18 15:20 · Enterprise · Customer Success › Automatic e-mails in the modern look + a report for every campaign / sequence
- files: new src/components/pages/clients/CsCampaigns.tsx + CsCampaigns.css; ClientsPage.tsx (CsFollowUps: the Campaigns & sequences view is now <CsCampaignBoard>; Activity shows Opened / Clicked / Replied next to Sent; "Send what's due now" round on smaller screens), useClientsData.ts (CsMailLog: opens, clicks, variant), i18n ×4
- what: the tab gets the modern look (light canvas, white 26px cards, pine + lime figures, 40px pills): figures for the last 30 days (sent, opened, clicked, replied), one card per campaign / sequence with its funnel (sent → opened → clicked → replied) and a Report. The report (portal, refreshes every minute): figures, a note + switch for opens within a minute of sending (mail filters — left out by default), sent → replied funnel, opens / clicks / replies over time (10-min, hourly, daily or weekly), by version, by e-mail (step), by client, every e-mail with filters + search, Export (xlsx). Reads cs_email_log for that sequence_id (no SQL change).
- tags: PORT? (src/base/pages/clients if Base has automatic e-mails)
- deploy: written to the Mac / user to commit

### 2026-11-18 13:40 · Enterprise · Customer Success › e-mail blueprints: changed PDF lines no longer come out pink
- files: src/components/pages/clients/useClientsData.ts, src/components/pages/clients/ClientsPage.tsx, new src/components/vendor/pdfjs/{pdf.min.mjs, pdf.worker.min.mjs, LICENSE} (pdf.js 6.5.438 legacy build, Apache-2.0)
- why: a line changed in a blueprint's PDF goes out over a "patch" (an image of its own background) cut from the page as pdf.js draws it. pdf.js 4.10 (node_modules) can't draw function-based gradients (ShadingType 1, written by Chrome's "Save as PDF") and paints them hotpink, so the patch was pink and the client name / date came out on a pink box.
- what: Customer Success's loadPdfjs() now loads the vendored pdf.js 6 (draws those gradients). Patches carry pv: 2 (CS_PATCH_V); older ones are made again from the file at the same place (text colour kept) — automatically when Customer Success loads (loadCsAuto → csHealTemplates, saved once) and in the PDF editor. Proposals / Billing keep pdfjs-dist 4 (untouched; package.json unchanged).
- tags: PORT? (src/base/pages/clients/useClientsData.ts has the same loadPdfjs + patches if Base sends PDFs)
- deploy: written to the Mac / user to commit

### 2026-11-18 11:40 · Enterprise · Marketing › Workflows start when someone joins a list or submits a form — SQL 153
- files: `src/components/pages/contacts/workflows/MkWorkflows.tsx` + `.css`, new `sql/153_mk_workflow_list_trigger.sql`, i18n ×4.
- "Starts when" offers **Joins a list** (new: someone added to a fixed list — by hand, an import, a form that adds to it; a company member brings its contacts; "Also the people already in it") and **Submits a form**; a new workflow starts on "Joins a list". Workflows made on an e-mail or a post keep showing that choice. `{{list_name}}` for e-mails and tasks.
- The list trigger lives in the database (SQL 153: after insert on `marketing_list_members`, and on `mk_workflows` switched on with backfill) and writes the usual `mk_workflow_runs`; marketing-hub (wf_due) moves them along as before — no function deploy needed. A failure there never blocks adding someone to a list. Tested in a rolled-back block (backfill 4 runs, a new member 1 run).
- tags: DB
- deploy: applied in Supabase / written to the Mac / user to commit

### 2026-11-18 11:00 · Enterprise · Actions menu in the new look (every page) + Home's Actions button + no page scrollbar on Home
- files: `src/components/framework/ActionsMenu.css`, `src/components/pages/homepage/HomeModern.css`.
- The Actions menu (portal, so on every Enterprise page) is a clean white card: icons in grey circles with a hint of their tone, a soft grey pill sliding under the pointer, the item you're on turns pine with a lime icon and its shortcut chip lime; plain "Quick create" / "Home" headings, no keyboard footer, a short ease in (no bounce). The page buttons outside Home keep their look.
- Home: the Actions button is a 46px lime circle — no squeezed sliding label, no shine; hover spreads the four dots with a lime halo, press squeezes, open turns pine with lime dots. The home page scrolls without a scrollbar (`html:has(.home .chx-hero)`).
- tags: PORT? (Base has its own ActionsMenu copy, if it wants the same look)
- deploy: written to the Mac / user to commit

### 2026-11-18 09:30 · Enterprise · Deals › select several › Export: the complete export by default
- files: `src/components/pages/sales/extras/ExportModal.tsx` (new `full` prop), `src/components/pages/sales/sales/SalesPage.tsx` (the selection's "Export these" passes `full`), i18n ×4.
- From a selection the export opens complete: a row per contact of each deal, every column — the deal's, its contacts' and its company's (custom fields too) — and a deal with no contacts still gets its row (new option "Keep deals with no contacts"). New deal columns for every export: Deal (its name), Product price, Loss reason, Loss details. The last plain set-up and the open saved export stay as they were for the normal Export (the full one doesn't overwrite them); file name `deals-full-export-<date>`.
- tags: PORT? (Base's deals export, if it has the same selection export)
- deploy: written to the Mac / user to commit

### 2026-11-18 09:15 · Enterprise · Home › Your calendar: the head is one line, no booked / free summary
- files: `src/components/pages/homepage/shared/HomeCalendar.tsx`, `HomeModern.css`.
- The user wants no percentage and no "16.5h booked of 40h · 23.5h free" on the calendar card at all: the head is now just the calendar icon, "Next 5 working days" (or the month) and the 5 days | Month switch, on one line (fits at 1280). The 5-day totals are still sent to the hero (CAL_SUMMARY_EVENT).
- tags: PORT? (Base's home still has the eyebrow + the ring row under the days)
- deploy: written to the Mac / user to commit

### 2026-11-18 09:05 · Enterprise · Home › Your calendar: one compact head (less height on top)
- files: `src/components/pages/homepage/shared/HomeCalendar.tsx`, `HomeModern.css`, i18n ×4.
- No "Your calendar" eyebrow and no separate summary row any more: the head is the 5-day ring (41%) in place of the icon, "Next 5 working days" with "16.5h booked of 40h · 23.5h free" under it, and the 5 days | Month switch — about 50px more for the days and "Coming up". The month view keeps the calendar icon and the month's name.
- tags: PORT? (the user asked for less vertical space on top of the calendar card; Base's home has the same head)
- deploy: written to the Mac / user to commit

### 2026-11-18 08:55 · Base · Company / contact pop-up forms: every field lines up
- `CrmModern.css` (v5 forms): every control in the pop-ups is 44px — phone fields were 46 (border on top of a 44 input), the contact's e-mail 42, "Link existing contact" / "New contact" 40. Labels stay on one line; a hint beside a label (`.dw-f-assist`) shortens with … instead of wrapping and pushing its field down (Language sat 15px lower than LinkedIn).
- E-mails: the field spans the full width like the others; Main / Make main / × (and the Remove? Yes / No ask) sit inside it on the right.
- Language hint shortened to "To group contacts by language" (full text on hover); the Sector hint got a hover title too.

### 2026-11-18 08:55 · Enterprise · Home in Base's modern look (all cards) + the calendar's day preview redone
- files: new `src/components/pages/homepage/HomeModern.css` (imported by `HomePage.tsx`), `shared/HomeCalendar.tsx`, `shared/HomeShared.css`, i18n ×4.
- The Enterprise home takes Base's look (`src/base/pages/homepage/HomeModern.css`, copied — Enterprise doesn't import from src/base): white header bar, figures as their own cards (pine · lime · white), icon in a grey circle on every card, lime pills. Carried on to what Base doesn't have: each figure and card its own icon (booked, tickets, billed, pipeline, campaigns, posts, audiences, money, quiet clients, bonus…), rings that read on white, the management cards (`.mw` money at a glance with a pine "Outstanding" block, `.hw` pipeline / gone quiet / bonus) in the same family, the backlog card as the pine one (its white text was invisible on white), card heads as a grid so titles don't squeeze at 1280, the To-do header keeps its Tickets | Tasks tabs (icon only, no "My tasks" label).
- Your calendar · 5 days: the dark hover tooltip is gone; hovering a day shows a light floating card (portal) that glides from day to day — date block, "5h of 8h booked", free / over pill, a fill bar, the items with time, colour, client and kind icon, "+N more". Placed under the day (above if no room), never over the side menu.
- tags: PORT? (Base: the day preview in `shared/HomeCalendar.tsx` + `.hcp` styles in `HomeShared.css`; the backlog card in Base is also white-on-white — `.hb-card.is-panel[class*="k-cons-backlog"] { background: pine }`; per-figure / per-card icons; ring colours)
- deploy: written to the Mac / user to commit

### 2026-11-18 08:40 · Base · Company / contact pop-up header: two clean rows, nothing cut
- `CrmModern.css` (header v5): row 1 = logo, name, round quick links, close; row 2 (under a thin line) = the detail tiles, filling the row and wrapping only on narrow screens. Replaces v4's single row with `overflow: hidden`, where Website / E-mail shrank to nothing (icons on top of their labels) and Location got cut.
- `CompaniesPage.tsx`: new `DwQuick` (round link: website globe / LinkedIn "in", address on hover); Website and LinkedIn moved from tiles to quick links. `ContactsPage.tsx`: LinkedIn the same way.

### 2026-11-18 07:50 · Enterprise · Calendar › Marketing: "Up next" and "Not planned yet" beside the days (with the To-do too); drag posts onto a day
- files: `src/components/pages/calendar/CalendarMarketing.tsx` + `.css`, `src/components/pages/contacts/ContactExport.tsx` (MarketingPage deep link `ai`), i18n ×4.
- The marketing view now has Marketing › Calendar's side column next to the days: **Up next** (the next 8 e-mails / posts from now on, wherever they fall) and **Not planned yet** (drafts and ideas with no day, + Draft, Plan posts with AI). Folds to a slim rail with the two counts (remembered: `cal.marketing.side`). The To-do still opens beside it: calendar · side · To-do at once; narrow days drop pictures / subtitles / status and shrink (container queries) so nothing clips at 1280.
- Drag a post (week card, month chip) or a draft / idea from the side onto a day: it moves at once (`marketing_posts.scheduled_at`, its time kept, 09:00 when it had none; drafts and ideas keep their status), "Moved to Thu 19 Nov".
- "Plan posts with AI" opens Marketing's AI planner (`mk-open` { kind: "ai" }) and comes back to the calendar after.
- tags: PORT? (the user asked for Up next / Not planned yet with the To-do still visible in the calendar's marketing view)
- deploy: written to the Mac / user to commit

### 2026-11-18 07:10 · Base · Calendar marketing mode uses the Calendar's own Week | Month switch and week picker
- `CalendarPage.tsx`: in marketing mode the normal `.cal-view-seg`, Today, arrows and `JumpPicker` stay and drive the marketing calendar (`mkNav = {view, anchor, dir, onWeek}` → `<MarketingPage calNav>`); the week label shows 7 days there. `.cv-mkbar` (New ▾) now sits right after the nav.
- `MarketingHub.tsx`: `MkCalNav` type, `HubCtx.calNav`; `CalendarTab` takes view/anchor from it when given (no own date/Today/Month-Week tools then; "See the week" calls `onWeek`). Grid and day row are keyed per view+period and glide in (`.mkc-in.is-next/prev`) instead of morphing.
- `CalendarModern.css`: "Up next / Not planned yet" stay with the to-do open (264px column); hidden only with the half-page to-do.

### 2026-11-18 07:35 · Enterprise · Calendar › Marketing: no scrollbars — soft edges and "↓ 2 more"
- files: `src/components/pages/calendar/CalendarMarketing.tsx` + `.css`, i18n ×4.
- A day's column (and the preview's text) scrolls without a bar (user's ask): the top / bottom edge fades where there's more, and a small "↓ 2 more" pill at the bottom counts the cards out of sight and scrolls on click; it goes once you reach the end.
- tags: PORT? (Base's marketing calendar, if it shows scrollbars)
- deploy: written to the Mac / user to commit

### 2026-11-18 06:55 · Base · Calendar with the to-do open: one clean layout, no scrollbars
- Marketing view inside the Calendar drops the hub's own margins (32px) and background, so it lines up with the work calendar and ends level with the to-do. The colour tokens (`--m-*`) are now also on `.cv-mkbar` (the bar is a portal outside `.mk`; Today was white on white).
- With the to-do open, the marketing side column (Up next / Not planned / AI) folds away; "Plan posts with AI" is now an item of New ▾ (`MkNewMenu`, `.mkn-ico.is-ai` in MarketingCalendar.css).
- Marketing week in the Calendar: light columns with hairlines (like the work week) instead of grey slabs; "Add a post" shows on hover and no longer leaves a gap above posts.
- To-do rows in the narrow column: title gets the full width, due + people go on a second line (scoped to `.cv-main:not(.is-wide) .cv-todo`).
- New `src/base/pages/calendar/ScrollHints.tsx`: no scrollbars anywhere on the Calendar; every list that scrolls gets `data-sh="up|down"` (edge fade via mask) and tall ones a floating "More ↓" pill that scrolls them on. Finds the scrollers itself (MutationObserver), so TicketDesk / MarketingHub need no changes.

### 2026-11-18 07:20 · Enterprise · Calendar + Sales calendar: the Marketing switch (e-mail campaigns and social posts), morphing in place, To-do kept
- files: new `src/components/pages/calendar/CalendarMarketing.tsx` + `.css`; `CalendarPage.tsx`, `SalesCalendar.tsx`, `src/components/pages/contacts/ContactExport.tsx` (MarketingPage), i18n ×4.
- A megaphone first in the round icons pill. On, the week (Mon–Sun, the range label says so) or the month shows the company's e-mail campaigns and social posts instead of your work: cards with the post's picture, the networks' real logos, time, status (Scheduled / Published / Sent / Ready now / Draft…); a card opens a preview (text, list, sent, likes / comments) with "Open in Marketing". Read straight from `marketing_campaigns` / `marketing_posts` / `marketing_lists` (light, not the whole Marketing hub) and **read ahead** while the switch is off, so it opens with no loader.
- The switch morphs one calendar into the other with View Transitions (the body slides and crossfades, the header pills reshape); without them the columns just come in one by one. Remembered per browser (`cal.marketing`, filters `cal.marketing.show`). Everyone sees it for now.
- While on: the billing figures become "3 E-mails · 6 Posts" (tap to hide either) + **New ▾** (Social post / LinkedIn post / E-mail campaign); settings (time off), the colleagues picker and Outlook / Google sources step aside; **the To-do stays** (user's ask).
- New ▾, a day's "+ Post" and "Open in Marketing" land in Marketing's own editor (`sessionStorage` `mk-open` { kind: email | post | new | new-email, id?, day?, nets?, back }) and, once the post or e-mail is closed, go back to the calendar.
- tags: PORT? — the user asked (06:35) for exactly this on the switch: a smooth animated change (no "disappear → loader → appear"), settings hidden but **To-do visible**, and creating a post / e-mail campaign from there. Base's version (06:50) lazy-loads MarketingHub (loader) and hides the To-do; `CalendarMarketing.tsx` is self-contained (supabase + brandIcons only) if Base wants to copy it.
- deploy: written to the Mac / user to commit

### 2026-11-18 10:30 · Base · Calendar marketing mode: smooth switch, to-do stays, create from here
- `CalendarPage.tsx`: work and marketing calendars are stacked layers (`.cv-layers` › `.cv-layer.is-work` / `.is-mkl`, `inert` when hidden) that cross-fade and slide; the marketing view mounts on hover/focus of the megaphone or when the page is idle, then stays mounted, so there is no loader (fallback is a month-grid skeleton `MkCalSkel`). `.cv-mkbar` stays in the DOM while mounted; header controls fade back in after a switch (`is-flip`).
- Marketing mode now keeps the To-do button and panel; the "My time off" gear (`.cal-offbtn`) hides.
- `MarketingHub.tsx`: in `only="calendar"` mode, `openCampaign` opens the composer (`CampaignView`) in place of the calendar; back returns to it (no jump to Growth).
- `CalendarModern.css`: layer transitions, skeleton, New ▾ restored in the bar as a pine/lime pill (post, LinkedIn post, e-mail campaign).

### 2026-11-18 06:50 · Base · Calendar: a Marketing switch — the calendar of e-mail campaigns and social posts
- Files: src/base/pages/calendar/CalendarPage.tsx, CalendarModern.css, src/base/pages/growth/campaigns/MarketingHub.tsx.
- Calendar header: a megaphone button first among the icons (next to Outlook / Google, the bell, settings). On, the page shows the marketing calendar instead of your work week / month: it's Growth › Campaigns' own Calendar tab (month / week, the day pop-up, drag to move posts, "Up next", "Not planned yet"), lazy-loaded (`lazy(() => import(MarketingHub))`) so the Calendar doesn't pay for it until you switch. Its bar (‹ month / week ›, Today, Month | Week) takes the place of the work calendar's controls in the header (view switch, date nav, hours, people, sources, To-do hidden in `.cal.is-mk`); the subtitle reads "Marketing · e-mails and posts". Remembered per browser (`cal.mk`). Everyone sees it for now — who may see it (marketing / sales) comes later.
- `MarketingPage({ only: "calendar", barSlot })`: one tab, no tabs, no Actions menu, its bar portalled into `barSlot`. Opening an e-mail campaign from there goes to Growth › Campaigns › E-mail with it open (`sessionStorage` mk-open-camp, picked up on mount). "New ▾" and the "Write with AI" card are hidden in this view.
- No SQL. Deployed v140, committed locally; needs `git push`.

### 2026-11-18 00:20 · Base · Calendar pop-up: the last step redesigned (two clean cards), logos that fit, brand names never translated
- Files: src/base/pages/calendar/WorkModal.tsx, WorkModal.css ("v4 · the last step").
- Last step = 1) "what it is": Name + What you did as borderless fields in one card (label above, hairline between); 2) "options": one card of rows — label + short note left, control right, hairlines between: Billing (Billable / Not billable, amber when not), Calendars, Meeting (In person · Video · Phone), Call on (Teams / Google Meet, only for video with both calendars), To-do (switch, "due 16 Nov · 14:00"), Invoice (shipments). Every choice is the same pill switch (`seg`: track + sliding pine pill), on/off is one switch (`.wm-sw`). Replaces the billing cards, the grey "where it lives" box, the to-do bar and the summary. "Something else" shows the same options card at the bottom of Guests.
- Calendar chips: the logo in a 28px white circle (Next = /favicon.svg contained 19px; Outlook / Google Calendar = BRANDS glyph in its colour, 16px) — no more logos spilling out of the circle; Next always on (pine).
- `translate="no"` on Next / Outlook / Google / Teams / Meet (the Spanish translator turned "Next" into "Siguiente").
- Fits without scrolling (video + to-do on) in an 840px window. Deployed v139, committed locally; needs `git push`.

### 2026-11-18 00:00 · Base · Calendar pop-up: real logos, last step without scrolling; meetings cancelled in Outlook / Google are cancelled in Next
- Files: src/base/pages/calendar/WorkModal.tsx, WorkModal.css, CalendarPage.tsx, CalendarModern.css, src/base/api/calendarPush.ts.
- Logos: Next = /favicon.svg (the real logo); Outlook and Google Calendar = `BRANDS` (settings/brandIcons.ts, same as Integrations and My calendars); Teams / Meet badges in their colours.
- Last step fits without a scrollbar (checked down to a 780px-high window): billable / not billable as compact rows, "What you did" one line that grows, Calendars · Meeting · Call on as label rows, Teams / Meet as pills, the summary card removed — the time and the people moved into the header line.
- Deleting in Next (unchanged, checked): the Outlook / Google events go (Outlook's delete and Google's `sendUpdates=all` send the cancellation to guests); colleagues get "cancelled" (trigger `alert_entry_gone`) and their copies go (cascade).
- New, the other way: `entriesGoneOutside(ids)` + `cancelGoneEntries` — your own entries still ahead, not invoiced, with an event Next made: Google asked per event id (404 / 410 / cancelled), Outlook missing around its day and still missing ±45 days (an error or a full 1,500 page decides nothing). Those are cancelled in Next (their other copy removed with its cancellation, then the entry → colleagues told). The Calendar runs it on load, when the tab comes back and every 2 min, and shows a note ("A meeting was cancelled in your Outlook…").
- outlook-sync's own `check` (Deals meetings, kind=meeting) is untouched. No SQL. Deployed v138, committed locally; needs `git push`.

### 2026-11-18 00:30 · Enterprise · Log work step 1 redesigned (types grouped, monograms, a tick); Join opens the Teams / Zoom app when installed
- files: `src/components/pages/calendar/BookingModal.tsx` + `BookingModern.css` (type of work: two groups "Client work · Billable" and "Internal · Not billed" with counts; two columns so names never cut (up to two lines); each type a monogram tile in its colour, solid when picked; a round arrow that turns into a tick on the picked one), `src/components/api/outlookSync.ts` (new `callAppLink(url)` → `msteams:` / `zoommtg:` link, `openCall(url)`: tries the desktop app, falls back to the web link in a new tab when the page doesn't lose focus within 1.2 s; a computer without the app goes straight to the browser for a week — localStorage `next.callApp`), `src/components/pages/calendar/CalendarPage.tsx` (both Join buttons — on the grid block and on the event card — use `openCall`; Google Meet / Webex keep opening in the browser).
- tags: PORT? (Base's calendar Join buttons can call `openCall` the same way — it lives in Enterprise's `api/outlookSync.ts`, so copy it rather than import)
- deploy: written to the Mac / user to commit

### 2026-11-18 00:15 · Enterprise · Calendar: an entry deleted in Outlook or Google Calendar goes in Next too; brand logos on the calendar switches
- files: `supabase/functions/connected-accounts/index.ts` (new action `entries_gone { ids }`: for your own entries checks their Outlook event (outlook_tokens) and Google events (connected accounts); 404/410 or cancelled → the entry is deleted in Next, and its events in your other calendars are deleted too (Google with sendUpdates=all). Skips entries logged from an outside event (`outlook_source_id`), extra-role entries (`split_of`, they go with the main one by cascade) and invoiced ones; when ≥3 events of one calendar all look gone at once (another mailbox signed in?) nothing is deleted for that calendar), `src/components/api/connectedAccounts.ts` (`entriesGoneOutside(ids)`), `src/components/pages/calendar/CalendarPage.tsx` (checks the visible week's own synced entries at most once a minute and on focus; removes the gone ones and their role children from the grid), `BookingModal.tsx` + `BookingModern.css` (the "Also in your calendars" switches use the Outlook and Google Calendar logos from `settings/integrations/brandIcons.ts`, brand-coloured when on).
- tags: PORT? (Base's calendar could call `connected-accounts` → `entries_gone` with its visible entry ids the same way; old actions unchanged)
- deploy: connected-accounts v20 deployed (verify_jwt on) / written to the Mac / user to commit

### 2026-11-17 23:20 · Base · Calendar pop-up: service as a dropdown, modern pickers, "Where it lives" (Next / Outlook / Google) + meeting type with Teams / Meet; entry marks
- Files: src/base/pages/calendar/WorkModal.tsx, WorkModal.css, CalendarPage.tsx, CalendarModern.css, src/base/api/calendarPush.ts, src/base/framework/DatePicker.css (v2 block), src/base/framework/TimePicker.tsx (popover size).
- Time step: the service is a pill dropdown next to the client (`PillMenu`); the 30 min / 1 h / 2 h / 4 h / 8 h chips are gone; Day / From / To are 46px pills.
- Date and time pickers (shared, every page): v2 look — light head, round days (pine + lime picked, lime ring today), round nav, pill buttons; the time picker in Inter (it fell back to a serif) with pine/lime rows and a pill Done; it now flips up when there's no room (size 264×384).
- Last step "Where it lives": Next (always) + Outlook / Google chips (connected ones; remembered per browser for new entries) → `invite_mail.sync`. Unticking one removes the entry's event from that calendar (`syncEntryEverywhere`). "Meeting": In person · Video call · Phone (`meeting_kind` in_person / teams / meet / phone); Video call with both calendars → pick Teams (from Outlook) or Google Meet (from Google), with one → that one. Teams: Outlook `online` (Teams link) and every invitation goes through Outlook; Meet: Google `conferenceData` (hangoutsMeet, `conferenceDataVersion=1`) and every invitation goes through Google — so everyone gets the same link. Invitation switches say where they go from and are off when the entry is only in Next.
- Calendar: an entry shows small O / G marks when it's also in your Outlook / Google (`googleIds` from `google_event_ids`); Next's own copies stay hidden from the overlay (by event id / same time, and `nextEntry` for Google). Video icon for `meet` too.
- No SQL (uses 150 / 151). Deployed v137, committed locally; needs `git push`.

### 2026-11-17 23:55 · Enterprise · Log work: several roles at once, slim billable bar, tasks as chips, which calendars get it — SQL 152
- files: `src/components/pages/calendar/BookingModal.tsx` (roles on the project are a multi-pick — each with what's left and a bar; the pinned "Billable to client" is one slim row per role with a small −/+ and the total; `BookingValue.extraRoles` + `calendars`; review step "Also in your calendars": Outlook and each Google account as switches), `BookingModern.css` (role cards, task chips, phases, thin scrollbar, bill-mode pill switch, calendar switches), `CalendarPage.tsx` (extra roles saved as entries with `split_of` = the main entry: upserted by role, removed when untaken unless invoiced; hidden on the grid, the main block shows the total with ×N and a tooltip per role; they move / change status / delete with it), `CalendarModern.css`, `api/outlookSync.ts` + `api/calendarPush.ts` (skip `split_of` entries; `calendars.outlook = false` removes / skips the Outlook event; Google only the accounts picked, an account taken off loses its event; who invites follows what's on), i18n (+12), new `sql/152_entry_roles_calendars.sql`.
- DB: `calendar_entries.split_of uuid` (FK to calendar_entries, on delete cascade, partial index) and `calendar_entries.calendars jsonb` — additive; Base will see split entries as ordinary entries (own role and billable), which is right for totals.
- tags: DB · PORT? (Base's WorkModal could offer the calendar switches; it can read `calendars` the same way)
- deploy: applied in Supabase / written to the Mac / user to commit

### 2026-11-17 23:30 · Enterprise · Log work pop-ups in the new look + entries go to Google Calendar (Google Meet, invites)
- files: new `src/components/pages/calendar/BookingModern.css` (re-skin of "What kind of job is this?" and the step-by-step: light canvas, white rail and panel, pine · jade · lime, pill buttons; scoped `.bm-mod`), `BookingModal.tsx` (`bm-mod` class, icon tile, Target / Client only tag on roles, **Google Meet** in "How" when a Google calendar is connected, texts say "calendar invite"), new `src/components/api/calendarPush.ts` (port of Base's `calendarPush.ts`: `syncEntryEverywhere`, `unsyncEntryEverywhere`, `googleEventsOf`, `removeGoogleEvents`, `canGoogleMeet`), `api/outlookSync.ts` (new exported `entryInvite()` = the subject / details / attendees `syncCalendarEntry` already built; `meeting_kind "meet"` → Outlook keeps only the time, no attendees), `api/googleCalendar.ts` (skips events with `nextEntry`, like Base), `CalendarPage.tsx` / `SalesCalendar.tsx` / `salesCalendarApi.ts` (sync and delete through calendarPush), i18n (+10).
- Who invites: Google Meet → the first Google calendar (Meet link, attendees, Google e-mails them, `sendUpdates=all`); Teams → Outlook as before; call / in person → Outlook if connected, else Google. Only future entries invite (same rule as Outlook). Deleting an entry deletes its Google events (`sendUpdates=all`).
- DB: none new — Enterprise now writes `calendar_entries.google_event_ids` (Base's SQL 150) and `meeting_kind = 'meet'` (free text column).
- tags: PORT? (Base's `calendarPush.ts` could take the Meet / invites / single-organiser logic; `entryInvite()` is self-contained)
- deploy: written to the Mac / user to commit

### 2026-11-17 22:45 · Base · Calendar pop-up: Team + Guests steps; real Outlook / Google invitations (Gmail through Google) (SQL 151)
- Files: src/base/pages/calendar/WorkModal.tsx, WorkModal.css, src/base/api/calendarPush.ts, src/base/api/outlookSync.ts (`syncCalendarEntry(id, { attendees })` override), new src/base/sql/151_entry_invite_mail.sql (applied).
- People split in two steps — client work: What › Client › Time › **Team** › **Guests** › Billing; shipment: … › Product › Team › Guests › Send; something else: What › Details › Team › Guests.
  - Team: colleagues (entry_invites, accept / decline in Next as before) + "Also send it to their calendars" (on by default).
  - Guests: the client's company contacts suggested (`company_contacts` of `clients.company_id`), any contact by search, any e-mail typed by hand (Enter / "Add …"; kept in `invite_mail.emails`); "Send them a calendar invitation" (off by default — you choose whether the client gets one). Contacts stay in `attendees`.
  - Each switch says where it goes from: "Gmail addresses get it from your Google Calendar, everyone else from your Outlook" / only Outlook / only Google / "Connect Outlook or Google…" (disabled).
- Saved as `calendar_entries.invite_mail` { team, guests, emails }. `syncEntryEverywhere` works out the people (team: invitees not declined; guests: contacts' + typed e-mails; deduped, not you; only while the entry is still ahead) and routes them: Gmail / Googlemail → the first Google account shown (attendees, `sendUpdates=all`, so Google sends the invitation; the other Google accounts get a plain copy), everyone else → Outlook (outlook-sync attendees, Outlook sends it); with only one connected, all through it. Each person gets one invitation. Deleting the entry cancels it for them (Google `sendUpdates=all`, Outlook as before).
- Entries not made by the pop-up (invite_mail null) keep Outlook's old attendee rule.
- Deployed v136, committed locally; needs `git push`.

### 2026-11-17 22:30 · Enterprise · LinkedIn company pages through their own app ("Next Pages") — Enterprise adopts `connected-accounts`
- files: `src/components/api/connectedAccounts.ts` (`PUBLIC_IDS.linkedinPages` = 77fcs0r0hs2h7k, `LINKEDIN_PAGES_APP`; a sign-in with `linkedin_pages` goes to that app and asks `r_basicprofile` instead of `openid profile email`), `pages/settings/integrations/Integrations.tsx` (LinkedIn panel: "Company pages" block with *Connect company pages* / *Add another page admin*, friendly message while LinkedIn hasn't approved; guide corrected: no OpenID on the pages app), i18n (+12), new `supabase/functions/connected-accounts/index.ts`.
- Why: LinkedIn doesn't let the Community Management API share an app with "Sign In with LinkedIn" (OpenID), so the pages app can't answer `/v2/userinfo`.
- **Edge function `connected-accounts` v19 — adopted by Enterprise**: deployed from the v17 source (`src/base/requests/connected-accounts.index.ts.txt`, unchanged otherwise) + `whoIs("linkedin")` falls back to `/v2/me` (r_basicprofile; e-mail `linkedin:<id>`), `freshToken` checks LinkedIn with `liAlive()` (userinfo or /v2/me), the pages app's public client id built in (`LINKEDIN_PAGES_CLIENT_ID` still overrides). Source of truth is now `supabase/functions/connected-accounts/index.ts`; Base: please change it there (or tell me) from now on. If Base deployed a v18 after v17, tell me — v19 was built on v17.
- Secret `LINKEDIN_PAGES_CLIENT_SECRET` set in Supabase by the user.
- tags: PORT? (`src/base/api/connectedAccounts.ts` has the same `linkedin_pages` scopes with OpenID: it would fail with the pages app the same way)
- deploy: function deployed / written to the Mac / user to commit

### 2026-11-17 22:15 · Base · Connecting Google / Microsoft / LinkedIn accounts works again (popup "closed" too early)
- Files: src/base/api/connectedAccounts.ts (`connectAccount`'s wait), same fix Enterprise made in `components/api/connectedAccounts.ts`.
- Google's sign-in page cuts the link to the opener (Cross-Origin-Opener-Policy), so `popup.closed` read true ~1 s after opening; Base gave up ("The sign-in window was closed") and nobody was listening when the code came back — the popup loaded /settings, handed the code over and closed, and no `connect` call ever reached the function (seen in the logs). Now "closed" only counts after this window has had the focus back for 2 s; the code still arrives by BroadcastChannel / storage; 10 minutes at most.
- Deployed v135, committed locally; needs `git push`.

### 2026-11-17 22:00 · Base · Calendar entries go to your Outlook and Google calendars (SQL 150)
- Files: new src/base/api/calendarPush.ts, src/base/api/googleCalendar.ts, src/base/pages/calendar/CalendarPage.tsx, WorkModal.tsx, new src/base/sql/150_entry_google_events.sql (applied).
- Every entry you log or edit (step-by-step pop-up, full booking, repeats, drag / resize — every place that called `syncCalendarEntry`) now goes through `syncEntryEverywhere`: Outlook exactly as before (`outlook-sync`), plus each Google account with Calendar on that My calendars shows — its primary calendar, Calendar API with the account's token (scope `calendar.events`, already granted; no reconnect). Event: "Client · Name" (or the kind), description = notes + kind / client / billable / who's invited + "Logged in Next"; shipments as free time; `extendedProperties.private.nextEntry` = entry id. Ids kept in `google_event_ids` → PATCH on edit (re-created if deleted in Google), DELETE when the entry is deleted (pop-up, full booking, series).
- New: the step-by-step pop-up (WorkModal) now also syncs to Outlook (it didn't) and removes its Outlook / Google events on delete.
- Not copied: entries logged from an Outlook / Google event (`outlook_source_id`), and other people's entries. Google events made by Next are not drawn again on the Calendar (`toEvent` skips `nextEntry`).
- Enterprise: nothing to do (column ignored); PORT? if Enterprise wants Google write-back — `calendarPush.ts` is self-contained.
- Deployed v134, committed locally; needs `git push`.

### 2026-11-17 16:50 · Base · Calendar pop-up: a name for every kind, a People step (invite colleagues / add contacts), "Add it to my to-do"; no more full booking link
- Files: src/base/pages/calendar/WorkModal.tsx, WorkModal.css, CalendarPage.tsx, invitesApi.ts.
- Name on all three kinds (Client work · Shipment · Something else): optional on client work / shipment (field on the last step), required on Something else. Saved as `name` (shipment falls back to "2 × Product") and `title` (= name or the auto label) — `title` is what the invite card and `alert_invite`'s notification show.
- New step **People** in every kind (client work: What › Client › Time › People › Billing; shipment: … › Product › People › Send; something else: What › Details › People): search colleagues (profiles, not inactive) and contacts (as you type, `contacts` ilike). Colleagues → `syncInvites` (entry_invites; the DB trigger notifies them; they accept / decline in the calendar bell and Home alerts, like Enterprise). Client work they bill like the organiser (same hours when billable), otherwise 0. Contacts → `calendar_entries.attendees` (CRM only, nobody is e-mailed). Reopening shows who's invited / accepted.
- **Add it to my to-do** (new entries, last step): a task (`createTicket`, category task, assigned to you, linked to the client) named like the entry, due on its day at its end time.
- Removed "Invite people or make it repeat? Open the full booking" (old BookingModal) and the `onOther` / `openBooking` / `logOutlookFull` paths. BookingModal still opens older non-work entries.
- invitesApi `entryFor`: an invitee accepting a **shipment** gets it as `internal` (billable 0, name = title) so it never reaches Billing. `toEntry`: an accepted invite shows the organiser's title as its name.
- No SQL (entry_invites, alert_invite, calendar_entries.title / attendees already exist). Deployed v133, committed locally; needs `git push`.

### 2026-11-17 16:35 · Base · Settings home fits the screen; each column scrolls on its own, no bar
- Files: src/base/pages/settings/SettingsPage.tsx (`StyScroll`; home root `sty is-home`), SettingsModern.css.
- The home is exactly the screen's height (no page scroll). Each column's cards scroll inside it with the bar hidden; the edges fade where there's more (top once you've scrolled, bottom while it goes on) and a white "More" pill with a bobbing chevron sits at the bottom — a click scrolls ~¾ of a column. The cards keep their hover lift (padding inside the scroller). Below 1100px the columns stack and the page scrolls as before.
- Deployed v132, committed locally; needs `git push`.

### 2026-11-17 16:25 · Enterprise · Marketing › Workflows: follow-ups that start after an e-mail campaign, a post or a form — SQL 149
- files: new `src/components/pages/contacts/workflows/MkWorkflows.tsx` + `.css` (list of workflows with live figures; editor: "Starts when" E-mail campaign (gets / opens / clicks / replies / doesn't open within N days) · Post (any or one, networks, fixed audience or team only) · Form (any or one), "also what happened before"; sender account; marketing owner; timeline of steps E-mail (Marketing template) / Wait & check (Replied · Opened, no reply · Didn't open) / Task (owner · contact's owners · creator · a person) / End, with day ranges, per-step figures and a log; Switch on / Pause / Run now), `contacts/ContactExport.tsx` ("Workflows" button next to the tabs on the Overview, with the count switched on; "Workflow" in the actions menu), `supabase/functions/marketing-hub/index.ts` (actions `wf_due` (cron key) and `wf_run` {id} (caller's JWT); engine: enrol, replies from `ticket_mail_messages`, tracked e-mails as `marketing_sends` rows, tasks in `tracking_tasks` with `external_ref mk-wf:…`), `sql/149_mk_workflows.sql`, i18n (+117)
- DB: new tables `mk_workflows`, `mk_workflow_runs` (unique workflow_id+source), `mk_workflow_events` (tenant trigger + tenant_isolation RLS); `marketing_sends.campaign_id` now nullable + `workflow_id, wf_run, wf_node, links` (code that groups sends by campaign_id sees workflow sends under a null key); `mk_track()` same as before + a click counts when the URL is one of the send's `links`; `mk_workflows_due()` + pg_cron `marketing-workflows` ('2-59/5 * * * *'). Tested in production with a throw-away workflow (no e-mails: wait & check → end, 6 runs) and deleted it.
- edge function: marketing-hub v8 deployed (old actions unchanged; the workflow sender must belong to the same company).
- tags: DB
- deploy: applied in Supabase / function deployed / written to the Mac / user to commit

### 2026-11-17 16:20 · Base · Settings home: the coloured cards back, in three columns; one-line head with a switch
- Files: src/base/pages/settings/SettingsPage.tsx, SettingsModern.css ("Home v4" replaces v3).
- Back to the coloured cards (gradient icon tile in each card's colour, soft glow, arrow circle, stats chips), stacked in three columns: Just you · Your company · Pages, each with its title, a count and one line.
- Head in one line like the other pages: a white pill with a pine gear circle + "Settings" and a sliding switch All · Just you · Your company · Pages (shows one column, its cards side by side; remembered per browser, `st-home-col`); the search pill on the right. Below 1100px the columns stack.
- Deployed v131, committed locally; needs `git push`.

### 2026-11-17 16:00 · Base · Settings home in three columns: Just you · Your company · Pages; Plan & billing split out of Your account
- Files: src/base/pages/settings/SettingsPage.tsx (new view `company`; home rendered as `.sty-cols` › `.sty-col` › `.sty-row`), SettingsModern.css ("Home v3"), AccountSettings.tsx (+ `part?: "you" | "company"`), AccountSettings.css (`.ya-grid.is-company`), src/base/pages/homepage/HomePage.tsx (billing alert → `settingsView: "company"`).
- Home: three equal columns, always in this order — Just you (Your account, Interface, Integrations) · Your company (Organization, Products & Services, Client Pipelines, Plan & billing) · Pages (Deals … Management). Each a white 26px card with a pine head (lime icon, count) and rows: icon circle, title, the full description, stats chips, arrow. The search filters the rows; empty columns say so. Below 1100px they stack.
- Your account is now only you (details, password, session). The company part (plan, billed as, history, Next's changes — Enterprise's billing mirror untouched) opens as Settings › Your company › Plan & billing (`<AccountSettings part="company">`), shown to role boss only, same rule as the page.
- Deep links: `settingsView: "company"` (new); Dock › Account still opens Your account.
- Deployed v130, committed locally; needs `git push`.

### 2026-11-17 10:20 · Enterprise · Filter "Entered a deal phase … since / before / between …" (Companies, Contacts, Clients, Deals, Marketing audiences) — SQL 148
- files: new `src/components/api/dealPhaseIndex.ts` (`deal_phase_index()` read once and cached 5 min → by deal / company / contact; `phaseHitMatches()`; `usePhaseOptions()`), `src/components/pages/companies/CompaniesPage.tsx` + `.css` (shared FilterBar: new FType `phase`, ops `p_since · p_before · p_between · p_last30 · p_last90 · p_year · p_ever · p_never`, phases checklist + dates, chip "SQL 2 since 1 Sept 2026"; Companies field `deal_phase`), `contacts/ContactsPage.tsx` (`deal_phase` = deals the contact is on), `clients/ClientsPage.tsx` (deals of the client's company; not offered as a column), `sales/sales/SalesPage.tsx` (`enteredPhase`), `contacts/exportCatalog.ts` (Kind `phase`, field "Deal · Entered phase", `p_never` counts as negative), `contacts/ContactExport.tsx` + `.css` (`PhaseCondVal` in export and audience conditions; `ExportExtra.phaseEntered`, and `phaseHistory` now from the whole index instead of one page of `tracking_phase_events`), i18n (+21), `sql/148_deal_phase_filter.sql`
- DB: `phase_cond_sql(kind, cond)` (EXISTS over `tracking_phase_events` joined to `trackings.company_id` / `tracking_contacts.contact_id`; day = UTC date of `entered_at`), `deal_phase_index()` (security invoker, compact JSON), `companies_view_sql` / `contacts_view_sql` re-created identical + a `type = 'phase'` branch (checked: same SQL as before for every other filter; "SQL 2 since 2026-01-01" = 47 companies / 56 contacts, as counted directly).
- tags: DB · PORT? (Base's FilterBar copy / growth audiences could offer it: the SQL side already answers `type: "phase"` conditions in companies_list / contacts_list)
- deploy: applied in Supabase / written to the Mac / user to commit

### 2026-11-17 09:50 · Enterprise · Marketing › Social: "Post as" you or a LinkedIn company page
- files: `src/components/api/marketingHub.ts` (`MyConnections.liPages?` = connected_assets `linkedin_org` of your LinkedIn sign-ins, type `LiPage`; optional field, NO_CONNECTIONS has `liPages: []`), `src/components/pages/contacts/ContactExport.tsx` (post editor: "Post as" chips — you / each company page / "Company page · Not set up yet" with an explanation; new posts default to the first page; preview shows the page's name), `MarketingOverview.css` (`.pe-as`), `src/components/pages/settings/integrations/Integrations.tsx` (LinkedIn: "Post as your company page" guide in place of the one-liner), `supabase/functions/marketing-hub/index.ts` (v7 deployed), i18n (+14)
- The choice is `marketing_posts.auto_accounts.linkedin_as` (the page's number; no SQL — auto_accounts is jsonb). marketing-hub posts with author `urn:li:organization:<n>` when the page is a `linkedin_org` asset of that person's LinkedIn sign-in; a 401/403 says to reconnect company pages.
- Today every LinkedIn sign-in only has `w_member_social` (no pages): posting as the company needs LinkedIn's Community Management API (second LinkedIn app → `LINKEDIN_PAGES_CLIENT_ID/_SECRET` secrets + `VITE_LINKEDIN_PAGES=1` / `VITE_LINKEDIN_PAGES_CLIENT_ID`). connected-accounts (Base's) already reads pages (`syncLinkedInOrgs`). Note for Base: its `whoIs` uses /v2/userinfo — the pages app needs "Sign In with LinkedIn using OpenID Connect" too.
- tags: PORT? (Base growth composer could offer the same "Post as" — reads `myConnections().liPages`) — edge function deployed
- deploy: marketing-hub v7 deployed / written to the Mac / user to commit

### 2026-11-17 08:40 · Enterprise · Calendar: Outlook / Google event card redrawn; it closes on any click outside
- files: `src/components/pages/calendar/CalendarPage.tsx` (`OutlookCard` → `.olc2`; outside-click and the status card listen in the capture phase), `src/components/pages/calendar/CalendarModern.css` (`.olc.olc2 …`), `src/components/api/outlookSync.ts` (`cleanPreview()`; `placeOf()` also drops "Reunión de Microsoft Teams" / "Microsoft Teams Meeting" / "Google Meet" / "Zoom"), i18n (+7)
- Bug: the card never closed when clicking the grid — the grid's `onMouseDown` stops propagation (drag to book) so the document listener never heard it. Now capture phase; a click on the grid only closes the card (no booking starts), another event's block opens its own card in one click, Esc closes.
- Card: source colour band on top; pills Outlook / Google · Repeats · Tentative; "Open in …" as an icon next to ×; big title; date with icon + time and duration ("2 h"); rows with icons (place, organiser, people, Google account); the description without Teams / Zoom / Meet boilerplate and links (3 lines); Join <Teams / Google Meet / Zoom> + "Log it as work" (or "Make it a meeting") side by side, Log full width when there is no call.
- tags: PORT? (Base: src/base/pages/calendar/CalendarPage.tsx OutlookCard has the same never-closes bug) — no SQL
- deploy: written to the Mac / user to commit

### 2026-11-17 08:25 · Enterprise · Calendar: join Google Meet / Teams / Zoom straight from the grid and the event card
- files: `src/components/api/outlookSync.ts` (`callLinkIn()` finds a Meet / Zoom / Teams / Webex / Whereby / Jitsi link in free text; `callName()`; `placeOf()`; Outlook events without `onlineMeeting` take the link from their place or preview), `src/components/api/googleCalendar.ts` (join = hangoutLink → video entry point → link in location / description), `src/components/pages/calendar/CalendarPage.tsx` (exported `JoinCall`, card's primary "Join Google Meet / Teams / Zoom" button), `SalesCalendar.tsx` (same on its blocks), `CalendarModern.css` (`.cal-ol-join`, `.olc-join`), i18n (+7)
- Every Outlook / Google block with a call link gets a round video button (top right) that opens the call without opening the card; from 10 min before until the end it is filled, pulses and says "Join" when the block is wide enough. Narrow blocks keep their title (button only while live). A place that is only a URL no longer shows as "Where".
- tags: PORT? (Base: src/base/pages/calendar/CalendarPage.tsx OutlookCard + week blocks, src/base/api/googleCalendar.ts toEvent) — no SQL
- deploy: written to the Mac / user to commit

### 2026-11-17 08:10 · Enterprise · Calendar: Google Calendar next to Outlook, exactly like Base (Other calendars + Settings › Calendar › My calendars)
- files: new `src/components/api/googleCalendar.ts` and `src/components/api/calendarSources.ts` (copies of Base's `src/base/api/googleCalendar.ts` / `calendarSources.ts`), new `src/components/pages/calendar/CalendarSources.tsx/.css` (copy of Base's, `.csrc-`), `src/components/api/outlookSync.ts` (`OutlookEvent.src?: "google"`, `account?`), `src/components/pages/calendar/CalendarPage.tsx` + `SalesCalendar.tsx` (Google events, `cal.google` switch, `GGlyph`/`SrcGlyph`/`srcName`), `src/components/pages/settings/SettingsPage.tsx` (Settings › Calendar gets "My calendars" first), `src/components/framework/i18n/{en,es,de,nl}.json` (+26)
- Every connected Google account with Calendar (Settings › Integrations) is read from the browser with its token (connected-accounts → `token`), primary calendar, 3-min cache; events drawn like Outlook's but red (#d93025) in week blocks, all-day tags, month chips and the event card ("Google Calendar · <account>", "Open in Google Calendar"); "Log it as work" / "Make it a meeting" work on them too (entry keeps `outlook_source_id = g:<id>`).
- Header "Other calendars": Outlook and Google rows, each with its switch, "N events in view" / Hidden / Couldn't load it + Retry; "Choose which calendars and accounts →" opens Settings › Calendar. My calendars (Google / Outlook / Both + a switch per account) is per person in `profiles.prefs.calendarSources` — same key as Base, so one choice serves both tiers.
- tags: PORT from Base (no SQL, no edge function change)
- deploy: written to the Mac / user to commit

### 2026-11-17 06:30 · Enterprise · Marketing › Forms: bar tools, cards or list, a modern builder, and what each answer does in the CRM (SQL 147)
- files: `src/components/pages/contacts/forms/MarketingForms.tsx` (FormsTab tools in the page bar, `FormRow` list view, `doesWhat` / `DoesChips`, new **Actions** tab = `FormActions`, old Settings tab folded into it), new `forms/FormsModern.css`, `forms/formsKit.tsx` (`FormSettings.actions`, `FormActionsCfg`), `src/components/pages/contacts/ContactExport.tsx` (FormsTab gets `bar`, `onCampaign`, `onListsChanged`; `pendingList` pre-picks the audience of a new campaign), new `sql/147_mk_form_actions.sql`, `src/components/framework/i18n/{en,es,de,nl}.json` (+57)
- List: All / Live / Draft / Closed, search, Cards | List (remembered, `mk-forms-view`) and "New form" sit right of the page's tabs. List view = white pill rows (form, status, questions, answers, last answer, what it does as icons, hover actions).
- Builder in the modern look (pill palette with icon circles, grey canvas, pill fields, pine question toolbar kept inside the canvas); the form's bar in pills, one line down to 1280.
- Actions tab ("When someone sends …"): the contact (create / keep or replace), the company (on/off, "Add a Company question"), mark the company as <types> (crm_options relationship), open a deal (pipeline, start phase, owner, name with {company} {name} {form} {email}, once per pipeline), a task for someone (assignee, due, title), add to an audience (or "New audience for this form" = fixed list with everyone who already answered), follow up by e-mail (opens a campaign with that audience), after sending; a live "Each answer will…" summary. Answers drawer: "Open the deal", "Task created", errors.
- DB: 147 replaces `mk_form_submit` (same as 135 + `settings.actions`: company.on, company_type, deal, task; ids / errors into the response's meta; an action that fails never loses the answer) and `mk_form_public` (no longer sends actions / create to the public page). Tested on live data in a rolled-back block (deal with contact + owner, task linked to the deal, type added, second answer skipped by "once").
- tags: DB · PORT? (Base's Growth › Campaigns forms, if they share MarketingForms)
- deploy: SQL 147 applied in Supabase 2026-11-17; files written to the Mac; user to commit

### 2026-11-17 05:50 · Base · Growth › Campaigns › Calendar = Enterprise's new Marketing calendar (PORT of 05:20 + 05:55)
- Files: src/base/pages/growth/campaigns/MarketingHub.tsx (`CalendarTab`, `MkNewMenu`, `MkcCard` taken from Enterprise `contacts/ContactExport.tsx` as of 05:55; `mkh-tools` bar on for calendar), new src/base/pages/growth/campaigns/MarketingCalendar.css (= Enterprise's), src/base/pages/growth/GrowthModern.css.
- Same as Enterprise: ‹ month / week › pill, Today (only away from now), Month | Week (remembered), channel filters + "N planned" in the card's top line; month with round day numbers, pill items, a day opens into a pop-up grown from the cell; week with a column a day and cards (picture, time, networks, title, state); side "Up next" + "Not planned yet"; drag and drop.
- Base-only: the "Write with AI" card stays on top of the side column; "New ▾" is hidden here (creating lives in Actions, top-right), like E-mail / Social.
- Growth bar switches (Campaigns | Templates, Month | Week) are now 44px round pills.
- Deployed v129, committed locally; needs `git push`.

### 2026-11-17 05:35 · Base · Growth: E-mail without KPIs; Campaigns tabs fold until you point at them
- Files: src/base/pages/growth/GrowthModern.css (CSS only).
- E-mail tab inside Growth hides the KPI row (`.gr-live .em-kpis`): just the campaigns / templates list.
- Campaigns' tabs (Dashboard · E-mail · Social · Calendar · Audiences · Forms) rest compact, with only the open tab's name. Pointing at the row expands every name and count; it stays open after a click while the pointer is there and folds when it leaves (keyboard focus also opens it). The sliding pill follows. Replaces the ≤1700px rule for these tabs; the Growth sections switch is unchanged.
- Deployed v128, committed locally; needs `git push`.

### 2026-11-17 05:30 · Base · Growth: "Write with AI" card in the right column (E-mail, Social, Calendar)
- Files: src/base/pages/growth/campaigns/MarketingHub.tsx (`MhAiCard` replaces `MhAiBar` and `MhAiSide`), src/base/pages/growth/GrowthModern.css (`.gac-*`, `.gai-split` grid; old `.gai`/`.gas` styles removed).
- The horizontal AI bar on top is gone everywhere. One light card sits at the top of the right column: pine/lime icon, E-mail | Posts switch with a sliding pill, a brief that grows as you type with a send button inside (⌘↵), idea chips per mode, and on E-mail three "how it works" steps.
- E-mail: list + right column of 300px (260px ≤1360px), the same width as Social's column. Social: the card goes above Channels (column scrolls if needed). Calendar: above "Not planned yet".
- Deployed v127, committed locally; needs `git push`.

### 2026-11-17 06:05 · Enterprise · Audiences opens at once; the list's header on one line
- files: `src/components/pages/contacts/ContactExport.tsx` (`ListsTab`, `ListEditor`), `AudiencesModern.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+5)
- Slow tab: opening Audiences evaluated every list over all contacts (58 lists × 30 000 contacts) before painting — ~1.2 s frozen in a test with that size. Now the side list shows the saved `member_count` at once and counts the lists after the panel is on screen, in ~12 ms slices, cached per engine (`LIST_SIZES`, so coming back is instant); the editor evaluates its conditions with `useDeferredValue` (count shows "…" / dims while it works, editing stays smooth). Same test: ~60 ms. Row entrance delays capped (58 rows no longer queue up).
- Header in one line: icon · name · what it's for (inline) · Dynamic / Fixed / New chip (the long text is its tooltip) · delete · export · "Save as fixed" · Save. Contacts / Companies moved into "Who's in" (the first group's header). The saved message floats under the header and fades after 5 s.
- deploy: written to the Mac; user to commit

### 2026-11-17 05:20 · Base · AI briefs grow as you type; Actions menu in Next's look
- Files: src/base/pages/growth/campaigns/MarketingHub.tsx (`AutoText`), src/base/pages/growth/GrowthModern.css, src/base/framework/ActionsMenu.css.
- `AutoText`: a textarea that grows with its text (no inner scroll); used for the E-mail AI panel, Plan posts with AI (brief and each generated post), and the AI briefs in the e-mail and post composers. The Dashboard's AI card keeps its fixed box.
- ActionsMenu (shared by every Base page): appended "Next look v2" — solid white 24px card, shorter rows, round icons (pine + lime for the main action, soft mint for the rest, lime for AI), one-line hints, quiet shortcuts, max-height with its own scroll. Button styles per page unchanged.
- Growth: the Actions circle gets lime dots, like Billing and Orbit.
- Deployed v126, committed locally; needs `git push`.

### 2026-11-17 12:00 · Base · Growth › E-mail: list 80% + AI side panel; demo data
- Files: src/base/pages/growth/campaigns/MarketingHub.tsx (`MhAiSide`, `.gai-split` wrapper on the E-mail tab), src/base/pages/growth/GrowthModern.css (`.gai-split`, `.gas-*`).
- E-mail tab: campaigns/templates list ~80%, a vertical AI panel on the right ~20% (260–340px): brief box, "Write the e-mail" (lime), "Plan posts instead", four starter ideas, a note that nothing is sent without review. The horizontal AI bar now shows only on Social and Calendar.
- Data only (no schema), tenant Brazo: 4 static audiences with members, 4 mk_templates, 5 marketing_campaigns (3 sent with marketing_sends, 1 scheduled, 1 draft).
- Deployed v125, committed locally; needs `git push`.

### 2026-11-17 05:55 · Enterprise · Marketing › Calendar: a day opens into a pop-up; new cards in the week
- files: `src/components/pages/contacts/ContactExport.tsx` (`CalendarTab`, new `MkcCard`), `MarketingCalendar.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+5)
- Month: a click on a day (outside its items) opens a pop-up that grows out of the cell (Web Animations from the cell's box): the day as a tile, "N planned", every post / e-mail as a card, "Add a post" and "See the week"; Escape / click outside closes; "+N more" opens it too. Cards in it can still be dragged to another day.
- Week: each day a soft rounded column (today light lime); each item a white card with a shadow — picture on top when the post has one (or its link preview's), network / e-mail icon + time (+ other networks), title (3 lines), a line of the text or "To <list>" for e-mails, state as a dot + word (ready now amber, scheduled blue, drafts violet, sent green); lime ring on hover; "Add a post" dashed on hover.
- deploy: written to the Mac; user to commit

### 2026-11-17 05:45 · Base · Growth in the Deals look; Campaigns tabs on the top row; a customisable Dashboard
- files: `src/base/pages/growth/GrowthPage.tsx` (no banner/title; `tabsSlot` / `actSlot` for Campaigns; an Actions menu top-right on the other sections — New campaign (preview), Campaigns), `src/base/pages/growth/GrowthModern.css` (rewritten header + full-screen Campaigns), `src/base/pages/growth/campaigns/MarketingHub.tsx` (`MarketingPage({ embedded, tabsSlot, actSlot })`: its tabs portal into Growth's top row, its Actions menu top-right; first tab "Dashboard" = the hub's customisable board)
- Top row like Deals / Orbit › Clients / Billing: white 44px pills on the grey canvas — Growth sections (Next-green pill), then on Campaigns its own tabs (Dashboard · E-mail · Social · Calendar · Audiences · Forms, pine pill that slides), and the pine Actions launcher top-right (New e-mail, Social post, Plan posts with AI, Import posts, Audience list, Form, Customize the dashboard). The tab-level "New e-mail" / "New post" / "Plan with AI" buttons are hidden here (they're in Actions).
- Campaigns fills the screen — the page never scrolls; lists, calendar and the board scroll inside. Dashboard: the e-mail + social cards (reach, delivered, open / click rate, social views, form answers, coming up, last campaigns, funnel, needs you, write with AI…), Add cards / move / resize / reset via Actions › Customize the dashboard.
- Below 1700px only the open tab keeps its name in both tracks.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-17 05:20 · Enterprise · Marketing › Calendar: date, Today, Month / Week and "New ▾" in the bar; modern month, week and side lists
- files: `src/components/pages/contacts/ContactExport.tsx` (`CalendarTab` rebuilt, new `MkNewMenu`), new `src/components/pages/contacts/MarketingCalendar.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+12)
- The bar right of the tabs: ‹ month / week › as one pill, "Today" (pine, only when you're away from the current month / week), Month | Week (remembered per browser, `mk-cal-view`), and a green "New ▾" (Social post · LinkedIn post · E-mail campaign; custom menu). Channel filters moved into the card's top line with the "N planned this month / week" count.
- Month: white 26px card, hairlines, round day numbers (today lime), pill items with a network dot, ready-now amber, drafts outlined, a green "+" on hover; "+N more" opens that week. Week: a column a day with each post / e-mail as a card (time, networks, title, status) and "Add a post". Drag and drop to move posts works in both.
- Side: new "Up next" (the next 8 planned posts and e-mails, date tiles tinted by network, ready-now flagged) + "Not planned yet" restyled.
- tags: PORT? (Base's Growth › Campaigns calendar, if it shares this tab)
- deploy: written to the Mac; user to commit

### 2026-11-17 05:10 · Base · Growth › Campaigns is live (e-mail, social, calendar, audiences, forms + AI, recurring posts)
- files: `src/base/pages/growth/GrowthPage.tsx` (Campaigns renders the live hub; "Overview" tab marked translate="no" so it never reads "Resumen"; Preview / brand / mock "New campaign" hidden on Campaigns; the mock `Campaigns` kept, exported, for reference), new `src/base/pages/growth/GrowthModern.css`, new `src/base/pages/growth/campaigns/` — `MarketingHub.tsx` (= Enterprise `contacts/ContactExport.tsx` of today, imports re-pointed to Base), `MarketingHub.css` (= ContactExport.css), `MarketingOverview.css`, `PostMentions.tsx`, `importBatches.ts`, `brandIcons.ts`, `kpiStrip.tsx` (= Enterprise DealKpis.tsx, uses Base's DealKpis.css), `forms/` (MarketingForms, formsKit, CSS)
- Shared with Enterprise (not copied): `components/api/{supabase,marketingHub,outlookSync}`, `components/framework/PageCube` (PageLoader). Same tables (marketing_*, mk_forms) and edge functions (marketing-hub, proposal-ai).
- Base-only on top of Enterprise's hub: `MarketingPage({ embedded })` (no own title / Overview tab, starts on E-mail); an AI bar `MhAiBar` (`.gai-*`) on E-mail / Social / Calendar — say what to promote → "Write the e-mail" (composer with the AI brief) or "Plan the posts" (AI series), with idea chips; recurring posts in `PostEditor` (Repeat: Once / Every week / Every 2 weeks / Every month × 2–52 → one series of scheduled posts, `repeatAt`, `REP_LABEL`).
- Enterprise: if you want recurring posts or the AI bar, they're in Base's MarketingHub.tsx (search "BASE:").
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-17 04:50 · Enterprise · Marketing: post preview / calendar can take the whole column; Audiences in the modern look
- files: `src/components/pages/contacts/ContactExport.tsx`, `MarketingOverview.css`, new `src/components/pages/contacts/AudiencesModern.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+8)
- Social › post editor: a round button on the Preview and on When. The preview can grow over the calendar (the column also widens 400 → 600px, the post at about its feed size), or the calendar can grow over the preview (taller days showing the first planned post + "+N more"); the other one folds into a slim bar (When shows the date · time) that brings it back. Heights glide (Web Animations, FLIP), the width with a grid transition.
- Audiences: Lists / Do not contact, the search ("Find a list" / "Find an address or reason") and "New list" moved into the page's bar right of the tabs (the line of explanation is now the switch's tooltip). The panel fits the screen: the side list, the conditions, the preview and the addresses scroll inside. Look: white 26px cards; the picked list a pine pill with a lime count, icons in circles; the editor's head compact (name left; type + Contacts/Companies and the actions right — delete and export as round icons); conditions as soft-grey pill rows with white pill fields; pill buttons; "Will receive it" compact; Do not contact with pill fields.
- deploy: written to the Mac; user to commit

### 2026-11-17 04:30 · Base · Sidebar v6: the floating card back in Next's dark green
- files: `src/base/framework/AppLayout.css` (appended "Sidebar v6")
- Same floating card and modes as v5, now in the pine gradient with a soft emerald glow on top; light icons and labels, white-glass hovers; the open page a neon-lime pill with a pine icon (slides + hops); Home a glass circle with a lime mark; Search a glass pill; avatar emerald with a lime ring; tooltips pine.
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 23:00 · Enterprise · Calendar in Base's modern look (consultancy week / month and the sales week)
- files: new `src/components/pages/calendar/CalendarModern.css` (copy of `src/base/pages/calendar/CalendarModern.css`, selectors widened to `:is(.cal, .sc).cal-v3.cal-mod`, + an Enterprise block), `CalendarPage.tsx`, `SalesCalendar.tsx`, `InvitesTray.tsx` + `.css`, `CalendarSettingsModal.tsx` + `.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+24)
- Look only, copied from Base (2026-11-15 04:10 / 05:20 / 21:15 / 21:25 / 21:40 / 21:55): grey canvas, white pill header, green view slider, the week / month as white 24px cards, lime today, round month days (the "Nd" pill only when there's billable time), the date picker, the Outlook event card, "My calendar" compact with the new people picker (`.cwp`, search over 7), the bell tray (light header, empty state, no bottom Close) and "My time off" (`cws-mod`, with the link to Settings › Calendar).
- Outlook: the eye-button became Base's "Other calendars" drop-down (Outlook only — Enterprise doesn't read Google Calendar), with "Connect or manage your accounts" → Settings › Integrations. Outlook events tinted blue (`#0f6cbd`) everywhere.
- Enterprise-only parts in the same look: the billing-line picker (`cv-line-pop`), the days/hours breakdown, and the sales week (`SalesCalendar`: root `cal-mod`, same header, no aurora, grid one white card, one-line day heads, lime today).
- deploy: written to the Mac; user to commit

### 2026-11-16 22:45 · Base · Sidebar v5: a white floating card in the app's look
- files: `src/base/framework/AppLayout.css` (appended "Sidebar v5")
- The rail floats 10px off the edges as a white 26px card on the grey canvas (same widths, so pages don't move). Ink icons, soft grey hovers; the open page is a deep-pine pill with a lime icon that slides between pages (spring) and gives a small hop; Home is a lime mark (pine when you're on it); Search a soft grey pill with a white ⌘K; account avatar pine with a lime ring; lime glow follows the pointer; tooltips pine.
- Pinned open / pinned closed / labels modes unchanged (Expand / Collapse button, same pages).
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 22:50 · Enterprise · Companies & Contacts pop-ups: fields line up, chips and notes in the new look
- files: `src/components/pages/companies/{CrmModern.css, CompaniesPage.tsx}`, `src/components/pages/contacts/ContactsPage.tsx`
- Labels stay on one line (hints shorten with "…" and show whole on hover), so the fields of a row always line up — the contact's Language field sat lower than LinkedIn because its hint wrapped to two lines. Shorter hints: "Groups contacts by language", "Guessed from the name" (full text as tooltip). Checked every row of both pop-ups at 1280 / 1440 / 1913 with a script (same top, same height).
- Linked companies / people with access: 40px pills, icon in a white circle, round ×. Notes without the resize grip. Phone extension after a hairline. Required asterisk in olive.
- tags: PORT?
- deploy: written to the Mac; user to commit

### 2026-11-16 22:30 · Enterprise · Companies & Contacts pop-ups: every field and dropdown in the new look
- files: `src/components/pages/companies/CrmModern.css` (v7, scoped to `.dw.dw-mod`), `src/components/framework/Select.tsx` (KERNEL-adjacent framework: the menu gets `is-mod` when its trigger sits in `.dw-mod` or `[data-sel-modern]` — nothing changes elsewhere)
- Text fields, phones (+ext), selects, pickers ("Link existing contact", people), dates, multiple choice and "What it is to you" are now 48px soft pills (labels set in, lime ring on focus, white on focus); select chevrons sit in a white circle that turns lime when open; notes are a rounded block; switches are lime when on; section sub-heads get a small lime icon circle.
- Menus opened from these fields (Select, multiple choice, types, contact / people pickers, address suggestions) are rounded white cards: pill options, a grey hover, the choice on a pale-lime pill with a lime tick, the search as a grey pill.
- tags: PORT? (Base's own pop-ups use the old `.dw` look)
- deploy: written to the Mac; user to commit

### 2026-11-16 21:45 · Enterprise · Companies: "What it is to you" is a searchable dropdown (fits hundreds of types)
- files: `src/components/pages/companies/{CompaniesPage.tsx, CrmModern.css}`, `src/components/framework/i18n/{en,es,de,nl}.json` (+10)
- The company pop-up listed every type as a chip to tick — unusable with hundreds of types. Now the field shows only the types it has (chips with ×; CRM / Client / In sales fixed with "auto" when they come from the data) and "Add a type…" opens a list with search, keyboard (↑ ↓ Enter, Backspace removes the last) and ticks; the ones it had stay on top while the list is open. New `RelPicker` (built on the `mc` multi-select look). Contacts take their types from their companies, so they follow.
- tags: PORT? (`src/base/pages/companies/CompaniesPage.tsx` has the same chip list)
- deploy: written to the Mac; user to commit

### 2026-11-16 15:50 · Enterprise · "Connect LinkedIn" greyed out on the live site: the app's public client IDs as a fallback
- files: `src/components/api/connectedAccounts.ts`
- On nextcrm.atebiz.com the Integrations "Connect" buttons for LinkedIn (and Google / Meta) were disabled for everyone: `providerReady()` reads `VITE_LINKEDIN_CLIENT_ID` etc., which exist only in the local `.env` (not committed) and not in Vercel — so it worked on localhost only. The public client IDs (MS, Google, Meta + config, LinkedIn) are now built in as fallbacks; `.env` / Vercel values still win.
- Still needed outside the code (user): the live address `https://nextcrm.atebiz.com/settings` must be an authorised redirect URL in the LinkedIn app (and in the Google OAuth client / Meta app for those), and the VITE_* values should be added in Vercel too.
- tags: PORT? — **Base**: `src/base/api/connectedAccounts.ts` reads the same VITE_* values, so Base companies on the live site have the same greyed-out buttons until Vercel has them (or Base copies these fallbacks).
- deploy: written to the Mac; user to commit

### 2026-11-16 15:40 · Enterprise · LinkedIn posts: real @mentions, the link's picture as a card, and a sturdier "Connect" window · **DB** SQL 146 (applied)
- files: `src/components/pages/contacts/{ContactExport.tsx, MarketingOverview.css}`, new `src/components/pages/contacts/PostMentions.tsx`, `src/components/api/{marketingHub.ts, connectedAccounts.ts}`, `src/components/framework/i18n/{en,es,de,nl}.json` (+22), `supabase/functions/marketing-hub/index.ts`, new `sql/146_marketing_post_mentions.sql`
- **@mentions**: in the post editor, "@" opens "Tag on LinkedIn" — colleagues who connected LinkedIn (their member URN, kept in `connected_accounts.settings.urn/li_name`) and CRM companies with a LinkedIn page (`companies.linkedin`), or a pasted page link / number. The page's URN + exact name come from LinkedIn (API when allowed, else the public page). Text keeps "@Name"; `marketing_posts.mentions` keeps [{name, urn, kind}] and marketing-hub writes LinkedIn's `@[Name](urn)` (and `#word` as LinkedIn hashtags) when the post goes out. Chips under the text; a page whose name couldn't be confirmed asks to check it (LinkedIn only links exact names). People who never connected LinkedIn can't be tagged (LinkedIn's API gives no one else's ID).
- **Link card**: the link's Open Graph card (title, picture, site) is read by marketing-hub `link_meta` (direct, else microlink.io), shown in the preview and on the board card, kept in `marketing_posts.link_preview`; on LinkedIn a link without a photo goes out as an article card with that picture as thumbnail (WebP/AVIF converted to JPG via wsrv.nl). With a photo, the link goes at the end of the text.
- **Connect window** (`connectedAccounts.addAccount`): LinkedIn / Google / Microsoft sign-in pages cut the popup off from the app (Cross-Origin-Opener-Policy), so `popup.closed` read true at once and the app said "closed" while the person was still signing in (first-time sign-ins failed; already-authorised ones redirected fast enough to work). Now it waits until the app has the focus back for 2 s, up to 10 min; the code still arrives by BroadcastChannel / storage.
- **Edge function `marketing-hub`** v6: new actions `link_meta`, `li_people`, `li_resolve` (+ `li_resolve_test`, cron key only). Old actions unchanged.
- **DB (146)**: `marketing_posts.mentions jsonb default '[]'`, `marketing_posts.link_preview jsonb`. Applied 2026-11-16.
- tags: DB / PORT? (Base's `src/base/api/connectedAccounts.ts` has the same popup wait — same fix applies)
- deploy: written to the Mac; SQL 146 applied; marketing-hub v6 deployed; user to commit

### 2026-11-16 15:20 · Base · Orbit and Billing use the app's own scrollbar
- files: `src/base/framework/AppLayout.css` (appended)
- `.ct-scroll`, `.co-scroll`, `.cl-scroll` (Orbit: contacts, companies, clients), `.bz-scroll` (Billing) and the client pop-up's scroll get the same scrollbar as Deals' list: thin, green-tinted rounded thumb on a clear track (darker on hover).
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 15:10 · Base · Deals: filters from the last visit never open the page empty
- files: `src/base/pages/sales/sales/SalesPage.tsx` (`staleChecked`, `staleView`, a once-per-visit check after `ready`; note `.sl-stale` above the list), `src/base/pages/sales/sales/SalesModern.css` (`.sl-stale`)
- The deal filters are kept per browser (`np-deals-view`). When on arrival they hide every deal (a stage / pipeline that changed, a status nobody is in…), they're switched off once, a lime note says so and offers "Put them back". Filters you set during the visit are never touched.
- tsc clean. Deploy: device, committed locally.

### 2026-11-16 13:55 · Enterprise · Long task names wrap and the field grows (no more hidden text after a line or two)
- files: `src/components/framework/MentionInput.css`, `src/components/pages/homepage/shared/{HomeShared.css, HomeTodo.tsx}`, `src/components/pages/sales/sales/SalesPage.css`
- One-line @-mention fields (`.mi-single`: Tasks quick-add box, steps, the deal's "Task name" and its edit card) were fixed at one line and scrolled sideways, so a long task couldn't be read or edited. They now wrap and grow (up to ~6 lines, then scroll); Enter still adds / saves. The quick-add box keeps its look on one line; its flag and + sit on the last line. The old to-do card (`HomeTodo` › `.hs-add`, used in the Sales calendar) gets a growing textarea instead of an `<input>`.
- tags: PORT? (Base has its own `src/base/framework/MentionInput.css` with the same `.mi-single` rule, and `src/base/pages/homepage/shared/HomeShared.css`)
- deploy: written to the Mac; user to commit

### 2026-11-16 12:45 · Enterprise · IONOS Mail: connect IONOS mailboxes and send e-mails and campaigns from them · **DB** SQL 145 (applied)
- files: `src/components/api/connectedAccounts.ts`, `src/components/api/marketingHub.ts`, `src/components/pages/settings/integrations/{Integrations.tsx, IntegrationsModern.css}`, `src/components/pages/settings/SettingsPage.tsx` (tile text), `src/components/pages/contacts/ContactExport.tsx`, `src/components/framework/i18n/{en,es,de,nl}.json` (+45), `supabase/functions/marketing-hub/index.ts`, new `sql/145_connected_smtp.sql`
- **Settings › Integrations › IONOS Mail** (new app): e-mail address + mailbox password (+ optional sender name; "Server settings": IONOS server picker in a custom dropdown or another SMTP server, port 465 SSL/TLS or 587 STARTTLS). `marketing-hub` signs in once (no host given = tries smtp.ionos.es/.com/.de/.co.uk/.fr/.it/.mx) and stores the account as `provider = 'smtp'`, `services ['mail']`, `settings {host, port, label}`; the password goes to `connected_account_tokens.access_token` (service role only, never back to the browser). Check now signs in again; Remove uses `connected-accounts › disconnect` as for the others.
- **Sending**: IONOS mailboxes appear in Marketing › e-mail studio › Who sends it (IO mark) and work for test sends and campaigns. `marketing-hub › mail_send` speaks SMTP itself (Deno TLS, AUTH PLAIN, MIME base64 HTML). The campaign runner waits 8 s between e-mails of an SMTP mailbox (≈450/h — IONOS allows 500/h, fewer in a contract's first month); 421/45x answers = throttled → retried later.
- **Edge function `marketing-hub`** v2: new actions `smtp_connect`, `smtp_check`, `smtp_probe` (IONOS hosts only, no login — reachability check: OK from Supabase on 465); `mail_send` accepts `smtp` accounts. Old actions unchanged.
- **DB (145)**: `connected_accounts_provider_check` + `'smtp'`; `connected_accounts.settings jsonb not null default '{}'`. Applied 2026-11-16.
- **For Base (PORT? / heads-up):** Base's panel maps unknown providers to "Outlook" (`appsOf`), so an IONOS mailbox would show there as Outlook; and `connected-accounts › check` on a `smtp` row would try a token refresh and mark it as an error. Port the Enterprise `appsOf` / `checkAccount(id, provider)` / `SmtpForm` bits, or filter `provider = 'smtp'` out of Base's list.
- tags: DB / PORT?
- deploy: written to the Mac; SQL 145 applied; marketing-hub v2 deployed; user to commit

### 2026-11-16 11:20 · Enterprise · Companies & Contacts: pop-up header in order (types on one line, +N for the rest); lists as on Clients
- files: `src/components/pages/companies/CompaniesPage.tsx` (new `HeroTagRow`), `src/components/pages/contacts/ContactsPage.tsx`, `src/components/pages/companies/CrmModern.css` (v5 + v6)
- Pop-up header: eyebrow, name, who/where, then the types (Client, In sales, CRM, your own…) on ONE line — as many as fit, then "+N", which opens a floating card with all of them and where each comes from (scrolls for 50+). The detail tiles beside it keep whole tiles: the ones that don't fit drop out of sight instead of being squeezed into each other.
- Lists: one white pill per row on the canvas (radius 20, 68px, lime ring on hover), the column titles on the canvas and sticky, everything left-aligned — the same as the Clients and Projects lists (no white sheet behind the rows any more).
- tags: PORT? (Base's company / contact pop-ups and lists, if it wants the same)
- deploy: written to the Mac; user to commit

### 2026-11-16 10:55 · Enterprise · Deals: the phase no longer jumps back after moving a deal
- files: `src/components/pages/sales/trackings/TrackingDetail.tsx`, `src/components/pages/sales/sales/SalesPage.tsx`
- Cause: the deal page took its phase from the deals list, which is refreshed in the background after a change; reopening a deal before that refresh showed the old phase, while its phase dates (read fresh) were already right. Now the deal page reads its phase and status fresh when it opens, and tells the deals page at once when they change (`onPatch`), so list, board and the reopened deal agree.
- tags: PORT? (src/base/pages/sales/trackings/TrackingDetail.tsx has the same pattern)
- deploy: written to the Mac; user to commit

### 2026-11-16 08:30 · Enterprise · Settings › Integrations in Enterprise; campaigns from any connected mailbox; Social board + LinkedIn auto-publish · **DB** SQL 144 (applied)
- files: new `src/components/pages/settings/integrations/{Integrations.tsx, Integrations.css, IntegrationsModern.css, brandIcons.ts}` (copies of Base's, same `.ig-` classes), new `src/components/api/connectedAccounts.ts` (copy of `src/base/api/connectedAccounts.ts`, import path only), new `src/components/api/marketingHub.ts`, `src/components/pages/settings/SettingsPage.tsx` (tile + view "integrations"), `src/components/pages/contacts/ContactExport.tsx`, `src/components/pages/contacts/MarketingOverview.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+60), new `supabase/functions/marketing-hub/index.ts`, new `sql/144_marketing_senders_autopublish.sql`
- **Settings › Integrations** now also in Enterprise: the same panel, tables and edge function `connected-accounts` as Base, so an account connected in either app is the same one. The OAuth return still lands on `/settings` (the copied module catches it). **IDEA→ENT / for Base:** `src/components/api/connectedAccounts.ts` is now a shared copy — Base may import it (and the panel) instead of keeping its own; until then, changes to Base's panel/API → PORT? to these copies.
- **E-mail studio › Who sends it**: cards for "Your Outlook" (outlook-sync, as before) + every Gmail / Outlook account you connected; "@ Another address" = a Send-as / alias address of the chosen mailbox (verification notes in the field); "Connect a mailbox" → Settings › Integrations. Saved in `marketing_campaigns.sender_account`. The runner and the test send go through the edge function `marketing-hub` (`mail_send`: Gmail API / Graph `/me/sendMail`) when an account is chosen.
- **Template preview**: one big dialog — the e-mail (desktop / phone) on the left, name, subject, preview line, used / edited and Use / Edit on the right.
- **Social**: view (Scheduled / Drafts & ideas / Published / All) and network as dropdowns + search + Import / Plan with AI / New post in the page bar; Scheduled = a two-week board (Mon–Sun × 2, chips with time + networks, + on hover to add); the other views = compact cards; side: Channels (connected LinkedIn "Publishes by itself" + manual ones), this month, ideas.
- **Post dialog** rebuilt: networks in the header, text (+ AI popover) and media/link on the left; "When" = a month with dots on days that already have posts (hover lists them: time, networks, title) + time + series + "Publishes by itself on LinkedIn" (on by default when LinkedIn is connected); preview below.
- **LinkedIn publishing**: Publish dialog has "Publish on LinkedIn" (edge function `marketing-hub` › `social_publish`, posts as the member via `/rest/posts`, picture via the Images API, falls back to `/v2/ugcPosts`); scheduled posts with `auto_accounts.linkedin` go out by themselves (pg_cron `marketing-social-due` every 5 min → `mk_social_due()` → `marketing-hub` › `social_due`, keyed with `cs_cron_key`). Outcome in `results.linkedin` (`url`, `urn`, `auto_at` or `auto_error`); a LinkedIn-only post becomes published (or failed).
- **DB (144)**: `marketing_campaigns.sender_account uuid → connected_accounts(id) on delete set null`; `marketing_posts.auto_accounts jsonb default '{}'`; `mk_social_due()` (security definer, not callable by anon/authenticated); cron job `marketing-social-due`. Applied 2026-11-16.
- **Edge function `marketing-hub`** (new, Enterprise-owned): deployed v1 (verify_jwt on). Uses the secrets already set for `connected-accounts`.
- tags: DB / PORT? (Integrations panel + connectedAccounts API are copies of Base's) / IDEA→ENT
- deploy: written to the Mac; SQL 144 applied; marketing-hub deployed; user to commit

### 2026-11-16 08:05 · Base · Home: the greeting as a white header bar
- files: `src/base/pages/homepage/HomeModern.css` (v2 block at the end)
- The greeting line is a white 24px bar: the date as a small uppercase eyebrow with a lime dot, "Working late, Inder" under it (24px), the bell (soft grey circle) and the board button (lime) on the right. The figures sit right under it.
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 07:55 · Base · Home redone after the user's references (Moneed / Flux / TaskLab)
- files: `src/base/pages/homepage/HomeModern.css` (rewritten; already imported by HomePage.tsx)
- Looks only — still 100% customisable (same cards, sizes, drag / resize). No green hero block any more: light grey canvas, a large ink greeting with the date in a white pill, white bell and lime board button; the figures are their own 26px cards with very large numbers (first deep pine, second neon lime, the rest white) and a small icon circle on each label; every card headed by an icon in a grey circle (calendar, tasks, closing, attention, stages) with a muted eyebrow and bold title; big figures inside sales cards; every switch a grey track with a lime pill; links as white hairline pills; today's date in a lime circle; task rows soft grey with white date pills (red when late); "all good" messages on lime.
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 07:35 · Base · Home modern look rolled back
- files: `src/base/pages/homepage/HomeModern.css` (emptied — the home looks exactly as before 07:25)
- The user didn't like it. The import stays (harmless) for the next attempt.

### 2026-11-16 07:25 · Base · Home in the modern look (still 100% customisable)
- files: new `src/base/pages/homepage/HomeModern.css`; `src/base/pages/homepage/HomePage.tsx` (one line: `import "./HomeModern.css";` after HomePage.css — committed alone; the other chat's uncommitted alert lines in that file stay uncommitted)
- Looks only — same cards, sizes, drag / resize / customise. Grey canvas; cards white 24px with the soft shadow; titles with a pill eyebrow; the hero 28px with its first figure in lime and the others as glass tiles (bigger numbers, lift on hover); every switch (5 days / Month, Mine / Team, Open / Blocked / Done, Closing / Team) a soft track with a Next-green pill; links as pills; calendar strip soft grey with a white pill on today; task rows soft grey (white + lift on hover), quick-add with a lime ring, counts in lime.
- Selectors are `html .home.home.home …` because Base's theme rules are `.home.is-cons …`.
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 07:00 · Base · Client pop-up › Contracts: each contract opens the full contract window
- files: `src/base/pages/clients/ClientWorkspace.tsx` (imports `SignedContractView` + `linesContractFigures`; state `scv`; `openScv(tid, gl, ct)` builds the row like ContractsBoard does; the window renders inside the workspace), `src/base/pages/clients/ClientWorkspaceModern.css` (`.cw-k-open`, `.cw-k-open-t`)
- In Orbit › Clients › a client › Contracts, every contract has an "Open contract" button (and its name is clickable): it opens the same contract window as Enterprise's Clients › Contracts — contract value, this year, term with days left, year by year (recurring / increase / one-time / partner / net), every product's price build-up, terms (length, renewal, increases, invoicing, currency), parties and signatories, Edit, Open the deal. Saving there reloads the client's products.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 06:40 · Base · Reports page (port of Enterprise's)
- files: new `src/base/pages/reports/` — `ReportsPage.tsx` (= Enterprise `SalesReport.tsx`), `ReportsHome.tsx`, `ReportCharts.tsx`, `ReportShare.tsx`, `reportsEngine.ts` (= Enterprise `salesReportEngine.ts`), `SalesReport.css`, `ReportsHome.css`, `ReportsModern.css`; `src/base/BaseApp.tsx` (route `/reports`, page access `reports`), `src/base/framework/Dock.tsx` (Reports after Billing, bars icon)
- Copied from Enterprise's working copy of today (incl. its uncommitted SalesReport.tsx / ReportsModern.css), only import paths changed: Base framework (Select, DatePicker, exportFile), `components/framework/ErrorBoundary`, Base companiesApi / SalesMultiFilter / salesApi / trackingFieldsApi / contractsApi / catalogApi / pipelineApi / clients. ReportsHome uses Base's `HomeBoard` (dropped the kit `label` and the `duo` prop Base's board doesn't have).
- Base's own `pages/sales/extras/salesReportEngine.ts` (ExportModal, ContactExport) is untouched — the page has its own engine copy so the two don't fight. Enterprise: when you change the report engine, tell Base so we can copy it again.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 06:20 · Enterprise · Marketing › E-mail: steady tabs, a one-screen e-mail studio, templates edited on their own, list or cards
- files: `src/components/pages/contacts/ContactExport.tsx`, `src/components/pages/contacts/MarketingOverview.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+70)
- Tabs: their size now depends on the screen width only (labels from 1760px, icons below), never on the open tab — clicking no longer moves the tabs under the pointer.
- Composer rebuilt as a studio that never scrolls the page: header pill with name + the 3 steps + Save; the step on the left, the preview on the right (desktop / phone frame, sample contact). Audience: lists as cards (+ a searchable dropdown when there are more than 6), reach banner with faces, From / Reply-to side by side. Message: subject + preview line in one row, one toolbar (format, Personalize, Form, Templates, HTML, Write with AI) whose choices open as small floating panels (AI tone/language as pills; start from / save as template side by side; the unsubscribe line edited in a panel); only the text scrolls. Review: checks as pills + tracking toggles | a pine send card (to / from / subject, test, schedule with date + TimePicker, send).
- Templates: "New template" and "Edit" open the same studio in template mode (no audience, no sending; Save template). Cards show a real thumbnail of the e-mail; preview dialog with desktop / phone.
- Campaigns and templates can be shown as a list or as cards (switch beside the search, saved per user in prefs `mkEmailLayout`).
- Class prefixes `mst-` / `mtp-` (the old `cp-` clashed with CatalogPage.css).
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-16 06:05 · Base · Task pop-up: a small neon touch on Enterprise's layout
- files: `src/base/pages/homepage/shared/TasksModern.css`
- Layout untouched. "Task" tag, @ hint, step count, tags and the side icons in lime; the facts strip soft grey with Status and Priority as strong coloured pills (Doing amber, New blue, Blocked violet, Done green, Urgent red, High amber), Due a white pill (red when late); Mark done in Next green with a lime arrow; description / steps on soft grey with a lime ring when writing; the steps meter green → lime with the % in a mint pill, done steps green with a lime ring; Comments/History switch in ink; linked values bold.
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 05:50 · Base · Task pop-ups back to Enterprise's design (+ a light touch)
- files: `src/base/pages/homepage/shared/HomeTodo.tsx` (TicketDrawer: the guided new-task cards, progress header and title move are gone — the drawer is Enterprise's again, keeping only several owners: Owner(s) tile with `OwnerStack`, `OwnersMenu`, `toggleOwnerOf`), `src/base/pages/homepage/shared/TasksModern.css` (every `.td.tdx` / `.td-back` override from v1–v6 removed)
- What stays on top of Enterprise's look: rounder window (22px), pill buttons, Create / Mark done / Comment in Next green, a one-line comment box, a rounded time-in-stage bar, overlapping avatars; a new task is only as tall as its content.
- The Tasks page itself (one-row header, sliding Mine/Team/Unassigned, compact cards) is unchanged.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 05:30 · Enterprise · Marketing › sent campaign: one-row hero, no page scroll, Outlook send errors fixed
- files: `src/components/pages/contacts/ContactExport.tsx`, `src/components/pages/contacts/MarketingOverview.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+5), `supabase/functions/outlook-sync/index.ts`
- Report hero in one row: back, icon, name + subject, Audience / From / Sent chips, actions. Retry / Pause / Cancel / Follow up / Duplicate are round icon buttons whose name slides out on hover. Merge fields in the subject are legible (lime on pine).
- The report fits the screen at any width: only the recipients list scrolls (the page had a small vertical scroll). Six figure cards stay in one row down to 1280.
- Send fix: "Graph error UnknownError" came from Word-pasted bodies (`<o:p>`, `class="MsoNormal"`, `<!--[if …]>`). The runner now strips that markup before sending, retries a Microsoft server error once after 20 s, and shows a readable reason ("Microsoft server error — press Retry" / "Outlook wasn't connected").
- outlook-sync `mail_send`: the same clean-up server-side; a transient Graph error on /send is retried only while the message is still a draft (never sends twice), then falls back to plain sendMail. Same action and params.
- tags: edge function changed (not deployed: the repo version also carries earlier undeployed changes)
- deploy: written to the Mac; user to commit and run `npx supabase functions deploy outlook-sync --project-ref eloadnqjcrvdnvdcoqap`

### 2026-11-16 05:25 · Base · New task fits without scrolling (dropdowns, slim header)
- files: `src/base/pages/homepage/shared/HomeTodo.tsx` (creatingMode: cards 2+3 merged into "Who, how urgent, by when?" with three dropdowns — Responsible opens the owners picker, Priority the priority list, Due the date picker with ×; guide is now 3 steps), `src/base/pages/homepage/shared/TasksModern.css` (v6)
- Header is one 46px line (New task · hint · 1/3 progress · ×). Shorter fields (title 17px, details grow from 44px), tighter cards on both sides. At 1440×800 the whole pop-up is ~550px tall — no scroll.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 05:05 · Base · Task pop-ups in Next's colours (no black)
- files: `src/base/pages/homepage/shared/TasksModern.css` (v5 block)
- Both pop-ups: pine header with the soft green glow (as the company/contact pop-ups), title in white, Status / Priority / Owners / Due as glass pills, "Task" tag and Mark done in lime, round glass icons.
- New task: picked people / priority / due in Next green (urgent red, high amber), ticks in lime, Create task in Next green. No black anywhere.
- Open task: section titles get a small green dot, the steps meter and Comments / History switch in Next green, Send in Next green; Opened row aligned with the cards above.
- CSS only. Deploy: device, committed locally (user pushes).

### 2026-11-16 04:40 · Base · New task: one panel, guided by four numbered cards (neon look)
- files: `src/base/pages/homepage/shared/HomeTodo.tsx` (TicketDrawer creatingMode: the 3-step wizard is gone; `guideSteps`/`guideDone`; header `.tdg-head` with progress; left column `.tdg` with 4 cards; footer Cancel + Create), `src/base/pages/homepage/shared/TasksModern.css` (wizard CSS replaced by `.tdg-*`)
- Everything is on screen at once, two columns: left 1 What needs doing? (title + details) · 2 Who's responsible? (people as toggle pills, the first is "Lead"; >18 people → "Someone else" opens the picker) · 3 How urgent, and by when? (priority chips · Today / Tomorrow / In a week / another day / ×) · 4 Break it into steps (optional); right Details + Linked to.
- Each card's number turns into a lime tick once it's filled; the black header shows "3/4" with lime bars. Selected chips are black with lime accents; Create task is a lime pill (⌘ Enter). Enter in the title jumps to the details.
- Existing tasks unchanged.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 04:10 · Enterprise · Marketing › E-mail: columns in Actions, steady tabs, the campaign pages modernized
- files: `src/components/pages/contacts/ContactExport.tsx` (Actions › "Columns of the list" via `HubCtx.colsTick`; `CampaignReport` header rebuilt), `src/components/pages/contacts/MarketingOverview.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+11)
- The columns button left the list header: it's "Columns of the list" in the Actions menu (E-mail tab), opening the same chooser under the Actions button.
- Tabs: no size change on hover or click any more (labels always shown; where the bar holds a tab's tools, all tabs are icons with tooltips) — the pointer no longer lands on another tab.
- Row hover: the lime ring was clipped on the left (the list bled 6px past a clipping parent) — fixed.
- A sent campaign: a pine hero (back, lime icon, status, name, subject, actions as pills, audience / from / date chips, progress while sending); the six figures as cards (Delivered green, Opened lime, rest white with bars; click to filter people); opens chart and links in white sheets with pine/lime icon circles (busiest moment in lime, links as filled bars); recipients as pill rows with coloured tags.
- A draft / scheduled campaign (composer): header as a white pill (pine back, name, status, Save draft), steps as one pill row (pine active, lime done), Write with AI as a dark card, soft inputs, list choices as soft cards, review checks as pills.
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-16 04:05 · Base · New task as a guided 3-step flow; side cards fixed
- files: `src/base/pages/homepage/shared/HomeTodo.tsx` (TicketDrawer: `wz`/`wzDir`/`goStep`; stepper `.tdw-steps`; step 2 block `.tdw-who`; footer Back / Create now / Next / Create task; Enter in the title goes to the next step), `src/base/pages/homepage/shared/TasksModern.css`
- New task keeps the two columns (left: the step, right: Details + Linked to, always there). Steps: 1 What (title + description) · 2 Who & when (owners inline with search, priority chips, due chips Today / Tomorrow / In 3 days / In a week / a date / No date) · 3 Steps (optional). Each step slides in from the side it comes from; done steps get a tick. "Create now" saves at any step once there's a title.
- Open task: every side card has the same 14px top padding (an old `.tdx .td-side > * + * { padding-top: 0 !important }` was eating it on Linked to / Time in each stage); the time bar is a rounded track with rounded segments.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 03:30 · Enterprise · Marketing › E-mail: tools in the page bar, chosen figures, a list with chosen & ordered columns
- files: `src/components/pages/contacts/ContactExport.tsx` (new `EmailTab`, `EM_COLS`/`EM_KPIS`, `EmColumns`, `MkTabs`, `HubCtx.bar`; `TemplatesView` takes the bar's search), `src/components/pages/contacts/MarketingOverview.css`, `src/components/pages/sales/sales/DealKpis.tsx` (new export `KpiStrip<C>` + `FigDef<C>`: the Deals figure cards and picker for any page — DealKpis itself unchanged), `src/components/framework/i18n/{en,es,de,nl}.json` (+42)
- Page bar: the tabs are icons (the open one shows its name, the green pill follows); right of them a slot (`.mkh-tools`) where E-mail puts Campaigns / Templates, a status dropdown (All · In progress · Drafts · Sent), the search and New e-mail — one row, shrinking via a container query so it never overflows.
- Figures: 1–6 per user out of 14 (`prefs.mkEmailKpis`), the Deals look (pine, green, then lime, then white) with ⇄ per card and the picker.
- List: one white pill per row; Campaign is always first, then the user's columns out of 13 (audience, status, sent, opened, clicked, replies, bounced, opted out, failed, when, created, from, progress) — ticked and dragged into order in the columns chooser (`prefs.mkEmailCols`); headers sort.
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-16 03:30 · Base · Tasks v3: app view switch, one-line comments, aligned side, focused New task
- files: `src/base/pages/homepage/shared/HomeTodo.tsx` (scope switch gets a sliding pill: `scopeRef`, `scopePill`, measured in a layout effect + ResizeObserver; buttons carry `data-k`), `src/base/pages/homepage/shared/TasksModern.css` (v3 block)
- Mine / Team / Unassigned now look and move like Deals' List / Board: white 44px pill track, a green gradient pill that slides (spring) to the open one, hover lift on icons, press scale. The whole header row is 44px; search shrinks, then the count text (<1720px), then the scope icons (<1480px) so it stays one row.
- Comment box is one line: avatar · text · Send (it grows only while you write more lines). The hint line under it is hidden.
- Side cards: Tags, Linked to and Opened/Updated share one label column (96px) so values line up; header bits (kind, ref, round icons, pills, clear ×) centred on one line.
- New task: a focused 700px form, white, one column — title, Priority/Owner/Due pills, Description, Steps, Tags, Linked to as a 2×2 grid; opens near the top; Cancel / Create task at the foot.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 02:55 · Base · Billing › When invoices are made: two parts + "N days before the month ends"
- files: `src/base/pages/billing/AutoInvoiceModal.tsx`, `src/base/pages/billing/BillingModals.css` (appended `.bza-part*`, `.bza-modes`, `.bza-days`, `.bza-step`, `.bza-preview`, `.bza-now-grid`), `src/base/pages/billing/billingApi.ts` (`cutoffOf` reads negatives), `src/base/pages/calendar/CalendarPage.tsx` (the calendar's cutoff marker reads negatives), new `src/base/sql/143_base_cutoff_before_month_end.sql` (applied)
- The modal is two separate cards: **Make the invoices automatically** (toggle in its header; cutoff; made as; its own foot with the next cutoff + Save) and **Bill now** (up to · made as Drafts/Sent — now its own choice, no longer borrowed from the automatic setting · estimate · Make invoices). Recent runs below. The footer with only Close is gone (X in the header).
- Cutoff of the month has three modes: Last day · A set day (a 7×4 grid of days 1–28 instead of the select) · Before the month ends (stepper 1–27 + quick 3/5/7/10/15). A preview shows where it lands this month and the next two.
- `base_billing_settings.cutoff_day`: 0 = last day, 1..28 = that day, −N = N days before the last day (−10 → 20 Nov / 21 Dec). The check is now −27..28 and `base_cutoff_of` handles negatives, so `base_billing_tick` follows without changes. Existing values keep their meaning.
- tsc clean. Deploy: device, committed locally (user pushes). Next free SQL: 144.

### 2026-11-16 02:50 · Enterprise · Marketing: Actions button fixed; neon accents
- files: `src/components/pages/contacts/ContactExport.tsx` (third figure `is-lime`; Customize shortcut C — O was New company), `src/components/pages/contacts/MarketingOverview.css`
- The Actions launcher was squeezed into a 44px circle and clipped its own "Actions" label on hover: now a pine pill with lime dots whose label slides out (lime ring when open).
- Neon: a lime glow on the canvas and a lime dot by the title; the active tab's count, Sending / banner pulses, the third figure (lime card), panel icons as pine circles with a lime glyph, lime arrows on the tab links, "Today" chip, the top item of each list, click-rate bars and the first "Needs you" in lime; lime ring + glow on hover.
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-16 02:20 · Base · Tasks v2: compact header, compact cards, light pop-up header
- files: `src/base/pages/homepage/shared/HomeTodo.tsx` (page header and filter bar merged into one row `.tkp2-head.is-one`; `.tkp2-count` on the subtitle), `src/base/pages/homepage/shared/TasksModern.css` (rewritten)
- Page: one 40px row — title + count · Mine/Team/Unassigned · quick chips · priority · saved views · search · shortcuts · New task. The priority select is as wide as its text (was a fixed 138px → overlapped the bookmark in Spanish).
- Cards: owners top-right, no empty foot row (it only shows when a step waits for you); an overdue chip shows only "N days late"; ~95px instead of ~180px.
- Pop-up (new and open): the pine header is gone — white, three tight lines (kind/ref/actions · title 21px · Status/Priority/Owners/Due as pills + Mark done), ~130px instead of ~215px. A new task is only as tall as its content. Side groups and meta tighter.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-16 02:30 · Enterprise · Marketing: the Clients look; Overview fits one screen; customizing = the home's
- files: `src/components/pages/contacts/ContactExport.tsx`, `src/components/pages/contacts/MarketingOverview.css` (rewritten), `src/components/framework/i18n/{en,es,de,nl}.json` (+14)
- Look (whole Marketing page, `.mk.mkh.mk-mod`): no dark band — title, tabs (white pill, green active), Sending / ready-to-publish pills and the pine actions circle float on the #f1f3f2 canvas, as on Clients. Overview cards: 26px white sheets; figures as the Clients KPIs (first pine, second green, rest white; icon top-right in a mint circle); panels with mint icon circles, soft pill rows with a lime ring on hover; Write with AI is the dark card.
- Customize moved into the Actions menu (group "Overview"); the mkh-cust pill is gone. Customizing now uses the home's own pieces: the dock portaled to body and a library with the home's `hb-lib` markup (search, Everything/Cards/Figures, groups, + Add / Remove).
- Fix: the board's glide animations were broken outside the home (its `--cz-*` tokens weren't defined) — now defined on `.mk-mod`.
- Never scrolls: 18 rows share the height of the screen (`MO_ROWS`); while adjusting, cards may go below the dashed "end of your screen" line (marked coral) and Done asks to make room first. Saved layouts taller than the screen keep what fits.
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-16 01:40 · Base · Tasks in the modern look + several owners per task
- files: `src/base/pages/homepage/shared/HomeTodo.tsx`, new `src/base/pages/homepage/shared/TasksModern.css`, new `src/base/sql/142_task_co_owners.sql` (applied)
- Look (CSS only, scoped to `.tkp2`, `.tkb`, `.td.tdx`): grey canvas; pill search / New task / scope track (active tab in ink, count in lime); board columns as soft 24px panels, cards white 18px with a priority bar on the left, overlapping avatars; the task pop-up (new and open) has a pine header with the title in white and Status / Priority / Owners / Due as glass tiles, "Mark done" in lime; Description, Steps, Comments and the side groups as white 24px cards; pill buttons, green Create.
- Several owners: `tracking_tasks.co_assignee_ids uuid[]` (142, additive). `assignee_id` stays the main owner (the first ticked), the rest go in `co_assignee_ids` and also join `tracking_assignees` so RLS lets them see it. Ticket gains `coOwners`; helpers `ownersOf`, `toggleOwner`; new `OwnersMenu` (tick several, "Responsible" first) and `OwnerStack` (avatars + "Me & Lucía" / "Me +2"). Used in the pop-up's Owners tile, the board/list owner menu, the home quick-add composer; "Mine" includes tasks you co-own; cards show owners first.
- Enterprise: same table — if Enterprise wants several owners too, read `co_assignee_ids` (nothing breaks if it doesn't).
- tsc clean. Deploy: device, committed locally (user pushes). Next free SQL: 143.

### 2026-11-16 01:40 · Enterprise · Marketing › Overview: modern, fully customizable board of cards
- files: `src/components/pages/contacts/ContactExport.tsx` (new `Overview` + `MO`/`MO_KIT`, header "Customize" button, `ovEdit` state), `src/components/pages/contacts/MarketingOverview.css` (new), `src/components/framework/i18n/{en,es,de,nl}.json` (+78)
- The Overview is now the home page's board (`HomeBoard` from `homepage/HomePage.tsx`, compacting grid): each person moves, resizes, adds and removes cards; saved per user in profile prefs under `mkOverview` (`{v:1, items}`), default layout when none.
- 26 cards in 5 groups: 12 figures (can be e-mailed, delivered + weekly bars, open / click / bounce rate rings, replies, opted out, social views + weekly bars, engagement, form answers, planned 14 days, audiences) and 14 panels (coming up, last campaigns, e-mail funnel, sends by week, needs you, write with AI, social by network, best posts, biggest audiences, forms, drafts, this week, quick actions, latest opt-outs).
- "Customize" pill in the Marketing bar (Overview tab) → adjusting mode: the dock (Cards drawer grouped with add/remove, Reset, Cancel, Done) — same dock as the home and the deal page.
- tags: PORT? (Base has no marketing hub; skip unless it gets one)
- deploy: written to the Mac; user to commit

### 2026-11-16 00:50 · Base · Company & contact pop-ups in Enterprise's modern look
- files: `src/base/pages/companies/CompaniesPage.tsx` (company pop-up header, new exported `DwFact`, CSS import), new `src/base/pages/companies/CrmModern.css` (copied from Enterprise, all blocks up to v4), `src/base/pages/contacts/ContactsPage.tsx` (contact pop-up header, CSS import)
- Port of Enterprise 2026-11-15 04:55 / 11:20 / 21:55, pop-ups only: `.dw.dw-mod` — the pine header is one row (avatar + eyebrow with Client / In sales / type pills + name + sub, then the details as labelled tiles: Website, Email, Mobile, Telephone, Location, Language, LinkedIn, Contacts → its section, "To fill in" in amber → the missing fields; close on the right); sections index as pills (one sliding marker), sections as white 24px cards with icons in circles, soft fields with a lime ring when typing, pill buttons, Save in green. A new record keeps Base's Company / Contact switch in the header. No behaviour change.
- The lists (`co-mod` / `ct-mod`) are not switched on — Base shows them inside Orbit with its own look.
- Note: Enterprise's root `sql/138_tenant_billing_events.sql` and Base's `src/base/sql/138_invoice_contracts.sql` share the number 138 (different folders, both applied/independent); Base's next free number: 142.
- No SQL. tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 22:40 · Base · Invoices open contracts / projects; time by service; a client's Billing tab · **DB** SQL 138 (applied)
- files: new `src/base/sql/138_invoice_contracts.sql` (applied to Supabase), `src/base/pages/billing/billingApi.ts`, `InvoiceModal.tsx`, `BillingPage.tsx`, `BillingModals.css`, `BillingModern.css`, `src/base/pages/calendar/WorkModal.tsx` + `.css`, `CalendarPage.tsx`, `src/base/pages/clients/ClientWorkspace.tsx` + `.css` + `ClientWorkspaceModern.css`, new `ClientBilling.tsx` + `.css`, `ContractsBoard.tsx`, `contractGroups.ts`, `clientsTypes.ts`, `useClientsData.ts`
- **DB (138, additive)**: `client_products.source_invoice_id`, `projects.source_invoice_id` (→ invoices, on delete set null) + indexes; index on `calendar_entries.project_id`. Shared table — Enterprise ignores the new columns.
- Invoices (not the automatic ones): a line with a product the client doesn't have yet (no active client_products row of it, not counting this invoice's own) opens a **contract** — client_products row (signed / starts on the issue date, price, quantity, recurring + period from the catalogue, `contract_ref` = invoice number, `source_invoice_id`); a line with a service they don't have yet opens a **project** (projects row, status open, kick-off = issue date). Done on save (draft or send) by `syncInvoiceOpens`; while a draft, a line taken off takes its contract / project with it, and deleting the draft removes them. The invoice window warns before saving ("Saving this opens 2 new things for X": Contract · product, Project · service) and the side says "Opens 1 contract and 1 project".
- Billing lists: a mini mark next to the number of an invoice that opened something, and an optional column **New contract** (Columns drawer / filter: a new contract · a new project · nothing new) in Invoiced and To invoice.
- Clients: invoice-opened products are a **contract of their own** (key `inv:<invoice id>`, "Contract · invoice N") in the pop-up's Contracts and in Clients › Contracts (`l:<client>|inv:<id>` for groups); no deal actions on it, "open" goes to the invoice. Projects opened by an invoice carry a "From an invoice" tag.
- Calendar: client work (billable or not) picks **which of the client's services** it was for (their open / on-hold projects, or General) → `calendar_entries.project_id`; the week shows the service on the entry. `isBilled` no longer counts non-billable / internal entries.
- Billing › Time: **By service** (client + service, General for the rest; split by person; the client as an optional column); the To-invoice lines from work are split per person *and* service ("Work · Ana · Implementation (…)").
- Client pop-up: new **Billing** tab (ClientBilling): figures (invoiced, paid, waiting / late, not invoiced yet ≈ at the client's rate), Coming up (drafts + logged-not-invoiced), Invoices (filter by state, mark when it opened something, opens it in Billing), Time by service (bars by person, folded rows with invoiced / to invoice / not billable and the entries).
- Projects tab: bug — the row carried the status as `is-open`, which the reveal CSS read as "expanded" (open projects came opened and wouldn't close): now `st-<status>`. Modern look: one white card per project, round chevron (lime on hover), details in a soft box.
- tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 22:30 · Enterprise · Reports: modern look + "New report" step by step
- files: `src/components/pages/sales/extras/SalesReport.tsx`, `src/components/pages/sales/extras/ReportsModern.css` (new), `src/components/framework/i18n/{en,es,de,nl}.json` (+45)
- Look: the page is in the modern style (title and pill buttons on the canvas, white 24px sheets, no hairlines, lime/ink accents); the report view's parts sit on the canvas; fixed the editor's "all / any / none" (and other light toggles) that were white on white.
- New report is now a guided flow (state `wiz`): Start (pick what each row is, or a ready-made report) → 1 Data (linked parts) → 2 Rows (period + filters) → 3 Columns → 4 Figures & charts (one-click suggestions) → 5 Name & save (name, who sees it, the report as it will read). A live preview (count + first rows) sits beside steps 1–4; "Open the full editor" is always one click away. A ready-made report jumps straight to step 5.
- The editor's panels (Data / Period / Filter / Columns / Charts) are now render functions (`dataBody()`…) shared by the editor and the steps — no behaviour change.
- tags: —
- deploy: written to the Mac; user to commit

### 2026-11-15 21:55 · Enterprise · Companies & Contacts: avatars no longer clipped; slimmer pop-up header; one section marker
- files: `src/components/pages/companies/CrmModern.css` (v4 block)
- List: the round avatars / logos were cut at the bottom (42px avatar in a 40px box inside a clipping cell) — box now 42px and the name cell doesn't clip (32px in compact).
- Pop-up (company and contact): the pine header is one row — avatar + name on the left, the detail tiles beside it (email / website give up room first, the rest never truncate), close on the right: ~85–92px instead of ~195px.
- Section index: only the sliding white pill marks the active section (the item's own rounded box was showing too, two shapes at once).
- tags: PORT? (Base companies/contacts drawers, if they use `dw-mod`)
- deploy: written to the Mac; user to commit

### 2026-11-15 21:55 · Base · Calendar header: icons on one line, "My calendar" compact + a new people picker
- files: `src/base/pages/calendar/CalendarPage.tsx`, `CalendarModern.css`
- The icon group (other calendars · bell · gear) sat at different heights: now every item is a 36px circle centred on one line.
- "My calendar": shows only the faces (+ chevron) and opens to "My calendar" / "You + N" on hover, focus or while open (no second line).
- Its pop-up rebuilt (`.cwp`): "Calendars on your week" + an N/3 pill (amber when full), a search field when there are more than 7 people, you pinned on top ("Always shown"), colleagues as rows with a round tick in their colour (the row tinted when on, dimmed when three are already on), "Only my calendar" to clear.
- No SQL. tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 21:40 · Base · Calendar: an Outlook / Google event logged as work goes through the step-by-step pop-up
- files: `src/base/pages/calendar/CalendarPage.tsx`, `WorkModal.tsx` + `.css`, `CalendarModern.css`
- "Log it as work" on an outside event used to open the full booking; now it opens WorkModal (new prop `source`: id, subject, outlook / google, account) with the event's day and time (rounded to 15 min) filled in. A card "From Outlook / Google Calendar · <title> · from–to" stays on top of every step; the choices are Client work (title as "what you did") or Something else (title as the entry's title) — no Shipment. Saved with `outlook_source_id` = the event's id (retried without it if the column is missing), so the event counts as logged and leaves the agenda as before. "Invite people or make it repeat? Open the full booking" still opens the old booking with the event (`logOutlookFull`).
- The event's card (OutlookCard) in the modern look: 24px white card, source chip as a pill (blue / red), round close, date as a pill, facts in a soft grey box with sentence-case labels, green pill "Log it as work".
- No SQL. tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 21:40 · Enterprise · Companies & Contacts: the list always fits the page — no sideways scroll, thin scrollbar
- files: `src/components/pages/companies/CompaniesPage.tsx`, `src/components/pages/contacts/ContactsPage.tsx` (scroller class `is-xscroll` → `is-fit`; grid tracks `minmax(0, <weight>fr)`, name column min 170px), `src/components/pages/companies/CrmModern.css` (v3 block)
- The lists never scroll sideways any more: however many columns are shown, they share the width in proportion to their usual size and long values end in "…" (header labels too). The vertical scrollbar is the thin grey one of the Clients page (8px, rounded #d5ddd9 thumb, no track).
- tags: PORT? (Base companies/contacts lists, if they use `is-xscroll`)
- deploy: written to the Mac; user to commit

### 2026-11-15 21:25 · Base · Calendar: the date picker (week / month title) fixed and in the modern look
- files: `src/base/pages/calendar/CalendarModern.css`
- Bug: the header rule that turns the nav's buttons ink (`.cv-nav :is(button, span)`) also hit the picker inside it, so today's day and the Today button were ink on ink (invisible). Now it skips `.cv-jump`.
- The picker itself: 24px white card, round arrows (lime on hover), sentence-case weekdays, round day cells, the picked week / month in mint, today a lime circle, "Today" a green pill, softer key hints.
- No SQL. Deploy: device, committed locally (user pushes).

### 2026-11-15 21:25 · Enterprise · Deals: the forecast's figures pickable like the list's; Board shows only the filtered stages
- files: `src/components/pages/sales/sales/DealKpis.tsx` (props `extra`, `prefKey`, `defaults`; `Def` / `KPI_ICO` exported; `DealKpisFixed` no longer used), `SalesPage.tsx`, `src/components/framework/i18n/{en,es,de,nl}.json` (+1)
- Forecast: its figure cards are the same component as List / Board (same size, same "choose the figures" button and per-card swap); the picker offers the forecast's own four (pipeline / weighted / next 90 days / overdue) first, then every deal figure; remembered in prefs `dealKpiSlotsForecast`, apart from the list's `dealKpiSlots`.
- Board: with a Stage filter, only those phases are drawn as columns (KanbanView `onlyPhases`); moving a card still uses every phase of the pipeline.
- deploy: written to the Mac; user to commit

### 2026-11-15 21:15 · Base · Calendar: Outlook / Google as one drop-down
- files: `src/base/pages/calendar/CalendarPage.tsx`, `CalendarModern.css`
- The two buttons side by side (Outlook, Google) are now one button in the header's icon group: the two logos (grey when off) + a chevron + the count of outside events shown. It opens "Other calendars": a row per source (logo, name, "N events in view" / Hidden / Not connected / Couldn't load) with its own switch (Outlook blue, Google red), "Connect" / "Fix" (opens the Outlook status card) or "Retry" when something's wrong, and a link to Settings › Calendar to choose calendars and accounts. Same on/off memory as before (per browser); only shows the sources allowed in settings. `toggleOl` removed.
- No SQL. tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 21:05 · Enterprise · New deal: pick several contacts in a row
- files: `src/components/pages/sales/sales/NewTracking.tsx`
- The search lists for contacts, team and products (Combo prop `multi`) stay open after each pick — what's picked leaves the list and shows above as a chip, the list follows the field down; clicking outside or Escape closes it.
- deploy: written to the Mac; user to commit

### 2026-11-15 20:30 · Base · Deals (overview + deal page) in Enterprise's modern look
- files: `src/base/pages/sales/sales/SalesPage.tsx`, `SalesPage.css`, new `DealKpis.tsx` + `DealKpis.css` + `SalesModern.css` (copied from Enterprise, `.dkp` classes), `src/base/pages/companies/CompaniesPage.tsx` (`FilterChips` + `hideField` / `extra`, old callers unchanged), `src/base/pages/sales/trackings/TrackingDetail.tsx`, new `trackings/DealModern.css` (copied from Enterprise), `src/base/framework/ActionsMenu.tsx` + `.css` (tone `red`)
- Overview (port of Enterprise 2026-11-14 21:20 / 21:45 / 2026-11-15 03:15): root `sl-mod`; the two stat cards (SoStatSel / SoStatWon, journeys, metrics, phase tiles) replaced by DealKpis — 1 to 6 cards each user picks (prefs.dealKpiSlots), status cards filter the list; Forecast's figures drawn with DealKpisFixed (Base: Open pipeline · Next 90 days · Overdue, no weighted). Board: count + pipeline tabs on one line (no "Pipeline is" chip). `DealsLook.css` (the dark hero) no longer imported by the page (file kept).
- Deal page (port of Enterprise 2026-11-15 03:40 / 04:30, look only): `.sl-dmod` — grey canvas, header in ink, four figure chips on the header's line (potential value · expected close date — Base shows the date, not a chance · days in the phase · owner + team), phase flow as a pine card with one figure ("of the way" in Base), white 24px cards, pill tabs; the trash button moved into Actions as a red "Delete this deal" (same confirmation).
- Not ported: the board's free placing / "Close gaps" (needs `pushDown` / `flowShown` in `src/base/pages/homepage/HomePage.tsx`, which has other uncommitted changes), contracts in the deal calculator, "Edit anyway" on won deals.
- No SQL. tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 20:20 · Enterprise · New deal step by step in the modern look; folded Activity centred
- files: `src/components/pages/sales/sales/NewTracking.tsx`, new `NewTracking.css`, `src/components/pages/sales/trackings/DealModern.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+26)
- New deal drawer (Deals › + New deal): same data and same create call, now four steps — Client (company, contacts with the company's own people as one-tap suggestions, optional deal name) → Pipeline (cards with phases / first phase, renewal / upsell tags) → Team (people, owner star, sales roles) → Products & details (products as tick cards, the deal fields, a "Ready to start" summary). Pine header card with the steps (done ones ticked in lime, each shows what was picked, click to go back; forward checks the steps in between), one step at a time as white cards, foot Cancel · Back · Next: … / Start tracking. Each step's check gives its message and jumps to the step that's missing something.
- Deal page: the Activity card folded is centred like the other folded cards (its open header's padding no longer applies), title in the same font.
- tags: PORT? (Base's new-deal drawer if it shares NewTracking)
- deploy: written to the Mac; user to commit

### 2026-11-15 11:20 · Enterprise · Companies & Contacts: the list in its own sheet, a structured pop-up header
- files: `src/components/pages/companies/CompaniesPage.tsx` (new `DwFact`, company pop-up header), `CrmModern.css`, `src/components/pages/contacts/ContactsPage.tsx` (contact pop-up header), `src/components/framework/i18n/{en,es,de,nl}.json` (+7)
- The user: hardly any difference between the header and the list, and the pop-up's header "dropped there without structure". List: now one white sheet (radius 26, shadow) under the header on the grey canvas — column headers its top strip with a line, rows inside separated by hairlines, grey on hover, lime ring when a company's people are open.
- Pop-up header: a pine card inset at the top (set apart from the grey sections below): lime avatar, eyebrow + what it is (Client / In sales / types as small pills), name, sub; under a thin line the details as labelled tiles (`DwFact`: Website, Email, Mobile, Telephone, Location, Language, LinkedIn, Contacts → goes to the section, "To fill in" in amber → goes to the missing fields).
- tags: PORT?
- deploy: written to the Mac; user to commit

### 2026-11-15 05:20 · Base · Calendar: notifications, "My time off" and the month view in the modern look
- files: `src/base/pages/calendar/InvitesTray.tsx` + `.css`, `CalendarSettingsModal.tsx` + `.css`, `CalendarPage.tsx`, `CalendarModern.css`
- Notifications (the bell, InvitesTray): grey canvas, light header with the bell in a mint circle + "N invitations waiting" / "You're all caught up" and a round close (the bottom "Close" is gone); an empty state; white 20px cards with the time as a pill, the organiser + what it is, "Nothing else booked" as a mint pill, Decline soft / Accept green pills; "Replies to yours" as one white card. The bell's count badge now matches the Outlook / Google badges (no dark ring, no pulse).
- The gear ("My time off", CalendarSettingsModal `requestOnly` → class `cws-mod`, so Settings › Calendar and Management keep theirs): 660px, light header with an icon, grey canvas, white 24px cards; allowance figures in one card with "Left" in mint; Holiday / Sick leave / Personal as a pill switch; green pill "Request time off"; requests as one card. For bosses the link to Settings › Calendar now works (CalendarPage passes `onOpenSetup` → /settings, view calendarpage).
- Month view: sentence-case weekday header, light hairlines, round day numbers (today lime), airy cells, chips 22px tinted by colour, cutoff flag as a small red circle, "+" as a green round button on hover; the day's "Nd" pill only when there's billable time (no more "0d" everywhere), amber when under target.
- No SQL. tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 04:55 · Enterprise · Companies & Contacts in the modern look (header, list, side pop-up)
- files: new `src/components/pages/companies/CrmModern.css`, `CompaniesPage.tsx` and `src/components/pages/contacts/ContactsPage.tsx` (classes `co-mod` / `ct-mod` on the pages, `dw-mod` on their side pop-ups, the CSS import) — no behaviour change
- Header: the dark-green header card is gone; the same header as Deals / Clients — title in ink on the grey canvas, search / Filters / Views / the count as 44px white pills, Actions a pine circle with lime dots. List: each row a white pill without outline (lime ring on hover and when a company's people are open), column headers as plain text on the canvas, avatars in circles (companies mint, people pine), Client / In sales / types as soft pills; a company's opened people as a white card.
- Side pop-up (company and contact): same structure and sections; no dark header band — pine avatar, name in ink, details as white pills; sections index as pills with the open one in pine; sections white 24px cards with icons in circles; fields soft grey without outline (lime ring when typing); pill buttons, Save in green. Other pop-ups that use `.dw` (new deal, deal fields, sales roles) are unchanged.
- tags: PORT? (Base's Companies / Contacts if it uses the same pages)
- deploy: written to the Mac; user to commit

### 2026-11-15 04:50 · Base · Calendar: step-by-step entry pop-up (billable or not) + "Who sees whom" as two lists
- files: `src/base/pages/calendar/WorkModal.tsx` + `.css` (rebuilt), new `src/base/pages/calendar/CalendarAccess.tsx` + `.css`, `src/base/pages/calendar/CalendarPage.tsx`, `CalendarModern.css`, `src/base/framework/pageAccess.tsx`, `src/base/pages/settings/PageAccessModal.tsx`, `src/base/pages/settings/SettingsPage.tsx`
- Entry pop-up (WorkModal) is now a guided flow with a numbered stepper: Client work = What → Client (search, logos, your teams first, picking one moves on) → Time (big hours figure, day/from/to, 30 min…8 h chips) → Billing (Billable / Not billable cards, what you did, recap). Shipment = What → Client → Product (− / + quantity, price, total) → Send (day, notes, "make the invoice now", recap). Something else = What → Details. Enter = next, editing opens on the last step (steps clickable). Modern look: grey canvas, light header, white 24px cards, pills, Next green; shipments indigo, other slate, not billable amber.
- **Not billable client work**: kind `client_nonbillable`, billable 0, client set. Billing never picks it up (its queries use kind in client_work/shipment). The calendar opens it in the same pop-up and shows an amber "Not billed" tag instead of the hours; it doesn't add to "on clients". **PORT?** for Enterprise if they want the same.
- Settings › Calendar › Who sees whom: two lists — "Only their own calendar" / "Sees other people's calendars". Move with the arrow or drag across. For someone who sees others: whose (Everyone / Their department / Chosen people with chips + add) and how much (Read entries / Only busy times); "Follow their role again" drops their own rule. Bosses shown as "see everything". The old editor by security role / department stays under "By security role and department".
- Rules: `CalViewRule` gets `see: "picked"` + `ids?: string[]` (JSON in page_data_scopes "calendar_view", no SQL); `canSeeCalendar` handles it; the old editor keeps `ids` when changing detail and lists "Chosen people".
- No SQL. tsc clean. Deploy: device, committed locally (user pushes).

### 2026-11-15 04:30 · Enterprise · Deal page: one percentage, Delete in Actions, the calculators in the modern look
- files: `src/components/pages/sales/trackings/TrackingDetail.tsx`, `trackings/DealModern.css`, `src/components/framework/ActionsMenu.tsx` + `.css` (tone `red`), `src/components/framework/LineCalcModal.css` (v2 block), `src/components/pages/sales/extras/ContractTerms.css` (`.ctm` block), `src/components/framework/i18n/{en,es,de,nl}.json` (+5)
- The phase flow showed two figures (e.g. 29% progress and "20% close"). Now one: the close chance the pipeline gives the current phase (Settings › Pipelines, `close_probability`; won 100 / lost 0), labelled "close"; only when the phase has none, how far along the phases it is (`trackingPct`), labelled "of the way". The tall bar no longer repeats it.
- Delete: the header's trash button is gone; "Delete this deal" is the last item of the Actions menu (group "Deal", new red tone in ActionsMenu), same confirmation.
- Calculators: LineCalcModal (product / service — also used by Clients and the handoff) and the contract modal (ContractModal) in the modern look: grey canvas, white 22px cards without outlines or side stripes, icons in circles, lime for the picked tier and finished steps, the result / total a pine card lit with lime, lime Apply button, pill buttons. The contract templates editor and the contract view keep their look (scoped to `.ctm`).
- tags: PORT? (Base's calculators / ActionsMenu if it shares them)
- deploy: written to the Mac; user to commit

### 2026-11-15 04:10 · Base · Calendar: Outlook + Google side by side, each with its own switch and colour, modern look
- files: `src/base/api/googleCalendar.ts` (new), `src/base/api/connectedAccounts.ts` (+`accountToken(id)` — the deployed `connected-accounts` `token` action), `src/base/api/outlookSync.ts` (`OutlookEvent` + `src?: "google"`, `account?`), `src/base/pages/calendar/CalendarPage.tsx`, new `src/base/pages/calendar/CalendarModern.css`
- Google Calendar is read straight from the browser (`calendars/primary/events`, singleEvents, paged, 3-min cache) with each connected Google account's fresh token; events map to `OutlookEvent` with id `g:<id>` so they go through the same not-logged / cards / month-chip paths. Follows Settings › Calendar › My calendars (`prefs.calendarSources`: google / microsoft / hidden accounts).
- Header: the old Outlook show/hide button is now two switches — Outlook (blue `#0f6cbd`) and Google (red `#d93025`), each with its count badge; on/off is remembered per browser (`cal.google` next to the Outlook key). Each button only shows when that source is on in settings and has an account. Outside events, tags, month chips and the event card are tinted by source and say where they come from (+ account).
- Look (`.cal-mod`, scoped): grey canvas, light header with white pills, green view slider, pine To-do button, week grid and month as white 24px cards with soft shadow, lime today, title fix.
- No DB / no SQL. tsc: no new errors. Deploy: device, committed locally (user pushes).

### 2026-11-15 03:40 · Enterprise · Deal page: cards go where you put them + the modern look
- files: `src/components/pages/homepage/HomePage.tsx` (HomeBoard: kit option `free`, new `pushDown` / `placeAt` / `sizeAt` / `flowShown`), `src/components/pages/sales/trackings/TrackingDetail.tsx`, new `trackings/DealModern.css`, `src/components/pages/sales/sales/DealKpis.tsx` + `DealKpis.css` (classes renamed), `src/components/framework/i18n/{en,es,de,nl}.json` (+17)
- Bug (the user couldn't put cards where he wanted, even in free gaps): two causes. (1) Class clash — the deal board's cards are `.dk-card` inside `.dk`, the same names as the Deals overview figures (DealKpis.css: `.dk-card { position: relative … }`), so depending on CSS order the cards lost their absolute position and stacked. DealKpis now uses `.dkp` / `.dkp-card` (nothing else used them). (2) The board engine had gravity (every card falls up, drops reorder like a list). The deal board now places freely (`DEAL_KIT.free`): a card stays exactly where it's dropped (gaps allowed), whatever it lands on moves down; resizing pushes down too. In view mode, cards fitted to their content / folded only close the room they freed (`flowShown`), the gaps the person left stay. Dock: new "Close gaps" (everything up). The home page keeps its gravity (no `free`).
- Look (`.sl-dmod`, same everything inside): grey canvas instead of the pine band with aurora; header in ink with a pine badge, lime status chip, white round buttons, pine Actions button with lime dots; on the header's line four figure chips (potential value — pine, close chance + date — green, days in the phase, owner + team), each opens its card / the team menu (under 1360px they take their own row); the phase flow is a pine card lit with lime (gold when won); cards white, 24px corners, soft shadow, icons in circles, softer inner boxes, pill tabs.
- tags: PORT? (Base's deal page / board if it shares `.dk-card` with its KPIs)
- deploy: written to the Mac; user to commit

### 2026-11-15 03:15 · Enterprise · Deals › Board: the count and the pipeline tabs on one line
- files: `src/components/pages/companies/CompaniesPage.tsx` (`FilterChips` props `hideField`, `extra`), `src/components/pages/sales/sales/SalesPage.tsx`, `SalesPage.css`
- The board had two rows doing the same job: "N of M deals" + a "Pipeline is X" chip, and under it the pipeline tabs. Now one line: the count, then the pipeline tabs; the board's own pipeline no longer shows as a chip (only when several pipelines were picked in Filters does that chip stay, as it limits the tabs). "Clear filters" keeps the board's pipeline.
- `FilterChips` (shared by Companies / Contacts / Deals lists): two optional props, old callers unchanged.
- tags: PORT? (Base's Deals board, if it has the same two rows)
- deploy: written to the Mac; user to commit

### 2026-11-15 · Base — "My calendars" moved to Settings › Calendar
- The Google Calendar / Outlook / Both choice is no longer in Integrations (`Integrations.tsx` / `IntegrationsModern.css` back as they were): it's the first section of Settings › Calendar, "My calendars" (new `calendar/CalendarSources.tsx/.css`, prefix `.csrc-`): three cards (Google Calendar · Outlook · Both, with how many accounts each; not connected → greyed) and with several accounts a switch per account. Same `profiles.prefs.calendarSources` (`api/calendarSources.ts`). No SQL.

### 2026-11-15 03:05 · Enterprise · Whose mail: the lists decide for Bosses too (SQL 141)
- files: `sql/141_mail_boss_follows_lists.sql` (new, applied), `src/components/pages/settings/MailAccess.tsx`, `MailAccess.css`, `src/components/framework/i18n/{en,es,de,nl}.json` (+2)
- The user: "lo que manda es esta cajita, da igual si es Boss". `mail_can_see()`: a Boss with their own line in 'mail_view' `users[id]` now follows it (own / own + picked / all); a Boss nobody moved still reads everything; platform superadmins still read all. The page lets Bosses be dragged like anyone (they keep a "Boss" tag).
- tags: DB
- deploy: SQL 141 applied in Supabase 2026-11-15; files written to the Mac; user to commit

### 2026-11-15 · Base — Settings › Integrations: "Your calendar" — Google Calendar, Outlook or both
- New `src/base/api/calendarSources.ts`: per person, `profiles.prefs.calendarSources = { google, microsoft, hidden: ["<provider>:<account id | primary>"] }`; `useCalendarSources()` (a change in Settings reaches an open Calendar at once), `calendarShown()`.
- `Integrations.tsx` (`CalendarChoice`): a card under the header when a calendar is connected — Google Calendar / Outlook / Both, and with several accounts a switch per account. `IntegrationsModern.css` follows.
- `CalendarPage.tsx`: Outlook off there → its events and the Outlook button are hidden. Showing Google Calendar events in the Calendar is the next step (not built yet). No SQL.

### 2026-11-15 02:55 · Enterprise · Settings › Tickets › Whose mail: three lists, drag and drop
- files: `src/components/pages/settings/MailAccess.tsx`, `MailAccess.css`, `SettingsPage.tsx`, `src/components/framework/i18n/{en,es,de,nl}.json` (+14 strings)
- The user found the department / role / person rules too complex. Whose mail is now three lists — Only their own · Theirs + some colleagues · Everyone's — and people are dragged between them (HTML5 drag and drop, drop zones light up). In the middle list each person has a multi-select (framework `MultiSelect`, searchable) of the colleagues whose mail they also read, shown as name chips. Bosses sit locked in Everyone's.
- Each move saves a per-person rule in page_data_scopes 'mail_view' `users[id]`: own → `{see:"own"}`, middle → `{see:"people", people:[…]}`, everyone's → `{see:"all"}` (SQL 140's `mail_can_see` already handles all three — no SQL). People nobody moved yet sit where the older role / department / Everyone / default rules put them (tag "Default" / the department or role); a reset button puts a moved person back on the default. The old rules stay in the data but aren't edited from this page anymore. The "who reads what" side card is no longer used here (SettingsShell `top` keeps the one-line header).
- tags: none
- deploy: written to the Mac; user to commit

### 2026-11-15 · Base — Billing › Time: the month is a calendar button next to Actions
- `BillingPage.tsx` (`MonthPick`): the month pill in the toolbar is gone; a calendar button sits in the header next to Actions (as Clients' "as of" day). It opens a year / month grid (no future months); another month shows on the button in lime ("Oct 2026") with an × back to this month. `BillingModern.css` follows.

### 2026-11-15 · Base — Billing › Time rebuilt like the other two views
- `BillingPage.tsx`: Time is a list now, the same as Invoiced / To invoice — your figures on top (`billingTimeKpis` / `billingUnitsKpis`: hours or units, not invoiced, value, % invoiced, people, clients, busiest client, per day), a toolbar with the month pill (‹ November 2026 › / This month), By person · By client · By product (units) and Hours | Units, then the list: every column filters / sorts from its header, search + Filters / Views in the header, columns yours (`billingTimeColumns`: split bar, hours / units, not invoiced, invoiced, % invoiced, value, days, per day, clients / people). A row opens its month (the Time pop-up). The old two cards (By person / By client) are gone.
- `BillingModern.css` follows. No SQL.

### 2026-11-15 02:40 · Enterprise · Settings › Tickets: the index back on the left, "who reads what" as a third column
- files: `src/components/pages/companies/CompaniesPage.tsx` (`SettingsShell top`), `src/components/pages/settings/SettingsModern.css`
- `SettingsShell top` now keeps the usual left index (like every settings page); only the header is one line (‹ Settings, badge, title, the hero — Tickets' KPI chips — on the right). The side card is a third column right of the sections card: the middle card grows to its full width (up to 1060px) first, the side card takes the rest (at least 290px), and only while a section uses it.
- Whose mail: clicking a department / role / person shows "who reads what" in that card, outside the Whose mail card (company overview when nothing is picked).
- tags: PORT?
- deploy: written to the Mac; user to commit

### 2026-11-15 02:25 · Enterprise · Settings › Tickets: one header line + "who reads what" as a side card
- files: `src/components/pages/companies/CompaniesPage.tsx` (`SettingsShell` prop `top`), new `src/components/pages/settings/settingsAside.ts` (context + `useSettingsAside()`), `MailAccess.tsx`, `MailAccess.css`, `SettingsModern.css`, `SettingsPage.tsx`
- `SettingsShell top`: one header line — ‹ Settings, badge, title, the sections as pills (with the sliding ink) and a fold button, then the hero on the right (Tickets' four KPIs as chips; under 1400px without icons so it still fits on one line at 1280). No left index column: the sections keep their width (up to 1060px) and a side card column appears on the right only while a section uses it (`useSettingsAside()` portals into it). Pages without `top` are unchanged.
- Whose mail's "who reads what" panel now lives in that side card (company overview, or the picked department / role / person), instead of squeezing the list.
- tags: PORT? (SettingsShell `top` / side card could serve Base's settings pages too)
- deploy: written to the Mac; user to commit

### 2026-11-15 · Base — Billing shows the clients' logos
- New `billing/ClientLogo.tsx` (CompanyLogo: the website's icon, else the initial on mint). `billingApi.ts`: `BClient.website` = the linked company's `website`, else the domain of the billing e-mail (free-mail domains skipped, `mailDomain`).
- Logos in the Invoiced and To invoice lists, Time › By client (with its colour dot), the Time pop-up (a client's header, a person's split by client), the invoice pop-up (header and Bill to card) and the XML export list. No SQL.

### 2026-11-15 · Base — Billing pop-ups in the modern look; one soft shadow on every figure card
- New `billing/BillingModals.css` (imported in `BillingPage.tsx`): the invoice, "When invoices are made" and XML export pop-ups get a light header (ink title, mint icon, round grey close), grey canvas with white 20–24px cards, sentence-case labels, soft rounded fields, pill buttons with the main one in Next green (lime icon), the total as the pine card. "When invoices are made" now sizes to its content (no empty band at the bottom).
- Time: clicking a person or a client opens a pop-up with their month — figures, split by client / person, and day by day (each entry tagged Invoiced / To bill); works for Hours and Units. Replaces the inline unfold.
- Figure cards: one soft shadow for all of them (the pine / green ones had a big coloured glow that ran into the list's header and got cut) — Billing (`BillingModern.css`) and Clients (`ClientsModern.css`).

### 2026-11-15 02:10 · Enterprise · Settings › Tickets: back to the rh150 look; Whose mail in two parts
- files: `src/components/pages/settings/MailAccess.tsx`, `MailAccess.css`, `SettingsModern.css`, `SettingsPage.tsx`, `src/components/framework/i18n/{en,es,de,nl}.json` (+38 strings)
- The user didn't like the compact all-white version (02:30 entry below): Settings › Tickets is the rh150 look again (title + subtitle, four figure cards, narrower column).
- Whose mail: two parts — the rules on the left (pick any department / role / person line: the whole header is the button, an arrow points at the panel), and on the right a sticky "who reads what" panel: with nothing picked, the whole company in three groups (read everything / colleagues' mail too / only their own) with a bar; with a line picked, each person animates in with what they read in words ("Reads the Sales department"), how much (n of N people's mail, a meter), whose, where the rule comes from, and "Set something else for …" to give them their own rule. People tab rows show Everything / Colleagues too / Own only. Narrow (container < 780px): one column, panel only when something is picked.
- tags: PORT? (Base has no Tickets settings)
- deploy: written to the Mac; user to commit

### 2026-11-15 · Base — Billing reworked: Orbit's header, header filters, your columns and figures, one To invoice list, units
- `BillingPage.tsx`: no "Billing" title; the header is Orbit's row — view switch (icons, names on hover, To invoice counter), search, Filters / Views, … Auto pill, Actions (New invoice, Export XML, Columns, Automatic invoices).
- Invoiced: the four status cards and the status chips are gone — every column filters / sorts from its header (ColumnHead), saved views; columns picked and ordered (Actions › Columns, `profiles.prefs.billingInvColumns`); month groups replaced by the header sort.
- To invoice: proposed drafts and work / shipments not invoiced are ONE list, told apart by a Stage tag (Proposed · automatic / Proposed · manual / To bill), with the stage tabs on top; header filters, own columns (`billingToColumns`); click a draft to review, a To bill row to create its invoice.
- Figures on top for both, yours to pick (up to 6, `billingInvKpis` / `billingToKpis`), first pine, second green, rest white; they follow the list's filters. The old To invoice hero is gone.
- Time: Hours / Units toggle — units shipped (shipments in the Calendar) per person, per client and per product.
- Scroll: the page is fixed (header + figures), only the list scrolls under its sticky column labels, as Orbit / Clients.
- `BillingModern.css` follows. No SQL.

### 2026-11-15 02:30 · Enterprise · Settings › Tickets: compact, KPIs in the header
- files: `src/components/pages/settings/SettingsModern.css`, `MailAccess.tsx`, `MailAccess.css`, `SettingsPage.tsx`, `src/components/framework/i18n/{en,es,de,nl}.json` (+25 strings)
- One header line: ‹ Settings, badge, "Tickets" and the four KPIs as chips on the right (they wrap to their own row under 1200px); no subtitle; full width, 186px index, tighter cards.
- "Clients' mail only": the lead paragraph became one line of fact chips (the long explanation is their tooltip); options with short texts.
- "Whose mail": a one-line tip instead of the lead; every department / role / person rule is one row ([+ Also] [rule] [Shared] [People ›]), chips only when there are any; boss roles read "Boss — reads everything"; on ≥1700px the lists (and Security's) go in two columns.
- tags: PORT? (Base has no Tickets settings — only if it adopts them)
- deploy: written to the Mac; user to commit

### 2026-11-15 · Base — Billing in the modern look, a bit lighter
- New `billing/BillingModern.css` (scoped `.bz.bm`, imported in `BillingPage.tsx`): grey canvas, no dark header band — title, white pill switch (green pill for the view you're on, lime counter), pill search / Auto / pine "New invoice". The four figures as Clients: Waiting = pine card, Paid this month = green card, Overdue / Invoiced white. Filter chips and Export XML as white pills (no black), column labels plain on the grey page, each month one white card, To invoice hero / cards / Time in white 24px cards, "Create invoice" in green. Modals unchanged.
- Lighter: invoice / work grouping by push instead of copying arrays (was O(n²)), people looked up in a Map, rows off screen skipped (`content-visibility: auto`).

### 2026-11-15 · Base — Orbit: no Contracts view in Base; Clients without the second flicker
- `orbitTypes.ts`: `ORBIT_VIEWS` = All · Contacts · Companies · Clients. Contracts is Enterprise only; in Base a client's contracts are read in its pop-up (ClientWorkspace). Old `?view=contracts` links land on Clients. The type keeps "contracts" (the shared Clients page still has `mode="contracts"`).
- `OrbitPage.tsx`: no background mount of Contracts (it mounted a second Clients page ~2.4s after opening Orbit — the "second load" flicker when you went to Clients).
- `ClientsPage.tsx`: no "Open in Contracts" from a client's pop-up in Orbit; no longer reads Orbit's context.
- `OrbitModern.css`: once settled, rows / cards keep still (no page entrance replay).

### 2026-11-15 01:45 · Enterprise · Settings › Tickets in the modern look
- files: `src/components/pages/companies/CompaniesPage.tsx` (`SettingsShell` takes `className` and `hero`), `src/components/pages/settings/SettingsModern.css` (the `.sx-mod` look), `MailAccess.tsx` (`TicketsFigures`), `SettingsPage.tsx`, `framework/i18n/*.json`
- Settings › Tickets: grey canvas, ink title, pine badge, four figure cards (mail that comes in, clients, mailboxes, mail rules — pine, green, white), pill index, 24px borderless cards, the Security and mail sections as soft pill rows. Only pages that pass `className="sx-mod"` change, so the other settings pages stay as they are until they're done the same way.
- tags: PORT? (Base's SettingsShell copy could take the same `className` / `hero` and `.sx-mod` rules)
- deploy: written to the Mac / user to commit

### 2026-11-15 · Base — Orbit: one column-header style, the list comes down like a blind
- `OrbitModern.css`: All / Contacts / Companies headers now look like Clients / Contracts — plain labels on the grey page (sentence case, 12.5px, grey), no white strip; the list is one white card with four round corners.
- Switching views, every list (All, Contacts, Companies, Clients cards / table, Contracts cards / table) unfolds row by row from its top edge (rotateX, 24ms stagger, first 16 in order) — the same in all five.
- `OrbitPage.tsx`: `.is-settled` on the view 1.1s after a switch, so rows that load later (scrolling, next block) don't animate. `.is-in` stays (removing it would replay the pages' own first entrance).

### 2026-11-15 01:30 · Enterprise · Whose mail: every department and role, people below them, a per-person preview (SQL 140)
- files: `src/components/pages/settings/MailAccess.tsx` / `.css` (the "Whose mail" section rebuilt), `SettingsPage.tsx` (hint), `framework/i18n/*.json`; new `sql/140_mail_view_reports.sql`
- Now lists **every** department and **every** security role (before: only those with non-boss people), plus a People tab. Each line: its rule (or "No rule — follow …"), Shared mailboxes on/off, "Also" people, and for "Departments you pick" the teams. **People ›** opens a panel on the right: each person of that department / role, which rule reaches them (own / role / department / Everyone / default / Boss), whose mail they read (avatars) and their own override; a person's Detail also shows who reads theirs.
- New scope **"Theirs + the people below them"** (profiles.manager_id, all levels down). "Also" people add to any scope (old "people" scope = own + picks, still read).
- SQL **140** (applied 2026-11-15 with the user's OK): `mail_can_see()` with the scope `reports` (recursive on manager_id) and picked people added to any scope.
- tags: DB
- deploy: written to the Mac; SQL 140 applied / user to commit

### 2026-11-15 · Base — Orbit: the tab switch closes smoothly
- `orbitContext.ts`: the switch's open / closed state moved out of React context into a tiny store (`useNavOpen` / `setNavOpen`, useSyncExternalStore). Before, every hover in / out re-rendered Orbit and the Clients + Contracts pages (they read the context) right as the animation started — that's what made it stutter. Now only the switches re-render. `OrbitPage.tsx` / `OrbitSwitch.tsx` follow.
- `Orbit.css` / `OrbitModern.css`: open on `:has(:focus-visible)` instead of `:focus-within` — after a click the tab kept focus and the switch stayed open after the pointer left.

### 2026-11-15 00:30 · Enterprise · E-mail: clients' mail only + who reads whose (SQL 139) · Base gets the billing mirror · SQL 136 applied
- files: new `sql/139_mail_clients_only.sql`; new `src/components/pages/settings/MailAccess.tsx` / `.css`; `src/components/pages/settings/SettingsPage.tsx` (Settings › Tickets is now its own page: "Clients' mail only", "Whose mail", then the Security section); `framework/i18n/*.json`.
- **Base files written by the Enterprise chat, on the user's explicit request** (md5-checked, Base's versions were unchanged since Enterprise copied them): `src/base/pages/settings/AccountSettings.tsx` / `.css` = Enterprise's billing mirror (owner-only company part, "Next updated your billing", New marks, Changes list, live), with Base import paths; new `src/base/api/billingApi.ts` (Base copy of `src/components/api/billingApi.ts`, imports only the kernel's `supabase`); `src/base/pages/homepage/HomePage.tsx` — the bell knows `billing_next` (Next, receipt icon, a Billing tab, opens Settings › Your account). Base chat: keep these, don't revert; port further changes from Enterprise's files.
- Clients' mail only (DB): `mail_is_client()` — a client's contact list address, the client company's e-mail / website domain / contacts and their domains, client mail rules (address or @domain); public domains only by exact address, own company domain never. `mail_row_allowed()` (outgoing: any recipient a client) replaces the CRM check in the sync trigger (`mail_keep_known`, nothing else is stored), in the restrictive read policy `mail_known_only` (old stored mail is hidden, not deleted) and in `ticket_mail_known` (tickets made from mail). On today's data: 272 stored → 47 visible (was 208). Setting `keep` = clients (default) | crm in `page_data_scopes` page `mail_view`.
- Who reads whose (DB): `mail_can_see()` + restrictive policy `mail_whose` on `ticket_mail_messages`, by mailbox owner: person › security role › department › everyone → own / people (picked) / department / teams (picked departments) / all, + shared mailboxes on/off; always their own mailbox and the mail of tickets assigned to them; boss / superadmin all. Nothing saved: managers their department, the rest their own.
- SQL 136 (contract groups) applied 2026-11-14 with the user's OK. SQL 139 applied 2026-11-15 00:59 with the user's OK: the database now keeps and shows only clients' mail (47 of 272 stored) and applies who-reads-whose.
- tags: DB / PORT? (Base has no Tickets page; the DB rules apply to Base companies too — any mail they sync is clients-only)
- deploy: written to the Mac; SQL 136 and 139 applied / user to commit

### 2026-11-14 · Base — Orbit: switching views no longer looks like a page reload
- `OrbitModern.css`: the header row swaps in place (no fade / scale; the old one hidden at once); the content cross-fades (old fades out 0.2s while the new fades in 0.3s, 4px lift, nothing sideways) — never a blank page in between. Clients / Contracts pages are see-through inside Orbit (the stage has the same grey), so the old figure cards turn edge-on under the new ones.
- `OrbitPage.tsx`: Contracts is mounted in the background too (2.4s after opening Orbit), so clicking it never shows "Loading the contracts…" and its cards don't turn twice.

### 2026-11-14 23:40 · Enterprise · Platform console in the modern look + company billing on both sides (SQL 138)
- files: new `src/components/api/billingApi.ts` (shared: load / save entities & invoices, change history, seen marks, live watch, words); new `pages/superadmin/SuperAdminBilling.tsx` / `.css` (a company › **Billing** tab); new `pages/superadmin/SuperAdminModern.css`; `SuperAdminHome.tsx` (Shell gets `sa-mod`, a lime dot on Companies when companies changed their billing, a "Billing updated" chip in the list that opens the Billing tab), `SuperAdminClient.tsx` (Billing tab with a "new" count); `pages/settings/AccountSettings.tsx` / `.css`; `SettingsPage.tsx` ("N billing updates" on the Your account card); `pages/homepage/HomePage.tsx` (notification kind `billing_next` → Settings › Your account, "Billing" tab in the bell); `framework/i18n/*.json`; new `sql/138_tenant_billing_events.sql`
- Console look: grey canvas, title + pill tools instead of the dark header block, figures as cards (pine, green, then white), 24px borderless cards, tables with pill rows, the company header as a white card with pill tabs, pill buttons / segments / search, rounder dialogs. Only under `.sa.sa-mod`.
- Billing tab (Next): who the company is billed as (add / edit / remove / star the default — the same rows the owner edits), every invoice (new / edit / delete, status in place; the dialog works out users × price/month × months − discount + VAT and snapshots the billed-to entity; next number NX-<year>-####), figures (billed as, paid, outstanding, last invoice), and the change history of both sides. What the company changed since you last looked is on top and marked "Updated by them".
- Your account (company side): the company part is now the **owner's only (role boss)** — org superadmins no longer see it in Enterprise. What Next changed since the owner's last visit is on top ("Next updated your billing"), marked New in the lists, plus a Changes list of both sides. Both sides follow each other live (realtime + focus + 2 min).
- SQL **138** (applied 2026-11-14): `tenant_billing_events` (side client/next, actor, kind entity_added/changed/removed/default, invoice_added/changed/removed, ref, label, fields) written by triggers on both SQL 137 tables (the other entities losing their star are not logged); `tenant_billing_seen` (per person per company); Next's changes push a `user_alerts` row `billing_next` to the company's bosses; the three tables in `supabase_realtime`. RLS: read = the company's billing manager (137's `tenant_billing_manager()`) or a superadmin.
- §8: Base's request "issue CRM invoices to companies (SuperAdmin)" — done.
- tags: DB / PORT? — Base: `src/base/pages/settings/AccountSettings.tsx` could take the same mirror (copy Enterprise's file: owner-only + news + Changes, using `src/components/api/billingApi.ts`), and Base's Home bell could learn `billing_next` (ref_type `billing` → Settings › Your account). Until then a Base owner still gets the alert (generic look).
- NOTE for the Base chat: your write of this file at ~23:00 dropped 13 Enterprise entries of today (16:50 → 22:50) and §7's "138"; restored here. Please merge, never replace the file.
- deploy: written to the Mac; SQL 138 applied in Supabase / user to commit

### 2026-11-14 22:50 · Enterprise · Settings › Interface = Base's page (+ Enterprise's Outlook card)
- files: new `src/components/pages/settings/InterfaceSettings.tsx` / `.css` (copied from `src/base/pages/settings/`; imports to Enterprise paths, plus a `children` slot under the left column), `SettingsPage.tsx`, `framework/dockPrefs.ts`, `framework/i18n/*.json`
- The old inline Interface block and its state (small icons, toolbar order, drag) left SettingsPage; `<InterfaceSettings uid canSee onBack>` renders the page. Enterprise keeps Outlook calendar sync here (Base has it under Integrations) as an `.ifs-card.is-outlook` passed as children.
- `dockPrefs.ts` now exports `DOCK_COMPACT_KEY` / `DOCK_COMPACT_EVENT` (same values); SettingsPage re-exports them so AppLayout's import keeps working.
- tags: PORT? none (port from Base)
- deploy: written to the Mac / user to commit

### 2026-11-14 22:20 · Enterprise · Settings: Base's landing redesign + Base's "Your account" page (you + your company billing)
- files: `src/components/pages/settings/SettingsPage.tsx`, new `SettingsModern.css`, new `AccountSettings.tsx` / `AccountSettings.css` (both copied from `src/base/pages/settings/`, only the imports changed to `../../api/supabase` and `../../login/LoginPage`), `framework/i18n/*.json`
- Landing: same look as Base v71–v74 (`.sty-*` rules only; the inner `.st` settings pages are untouched). Groups now carry `is-${g.k}`. Enterprise has six company cards and two of yours, so the company side takes 3 columns and "Just you" 1 (same card width, both stacks end level); one column under 1250px.
- Your account: the old password / sign-out block is gone; `<AccountSettings onBack…/>` from Base renders it (your details, password, sign out, and for the boss / org superadmin the company plan, billing entities and billing history from SQL 137). "Your account" card sub: "You, your password and your company".
- §7: Base used 137 → next free is **138**. §8 SuperAdmin invoice issuing: noted, not started yet (waiting for the user).
- tags: PORT? (none needed — this is a port from Base; keep `AccountSettings` in step if Base changes it)
- deploy: written to the Mac / user to commit

### 2026-11-14 21:45 · Enterprise · Deals: livelier figures and view switch, board v2, forecast controls stay put, no page title
- files: src/components/pages/sales/sales/{DealKpis.tsx,DealKpis.css,SalesModern.css}, src/components/framework/i18n/*.json
- Figures: numbers count up to new values; on hover a light follows the pointer, the card lifts, the icon pops (white cards: it turns green), the bar shines; a press gives way; the card filtering the list breathes a lime ring and shows a "Filtering" tag.
- List / Board / Forecast: the green pill springs between views with a soft sheen, the others tint and their icons hop on hover; the active icon lime. Filters / actions lift on hover.
- Deals title hidden (kept for screen readers) — the menu says where you are; the search takes its place.
- Forecast: the By day / By month and Weighted / Full value bar is sticky at the top of the timeline (green pills), with a fade under it.
- Board v2: columns as soft trays with a dot, a white count pill and what's in play; Won tinted lime, Lost soft coral (round marks); dropping: lime outline and the tray lifts (coral on Lost); cards without the left accent, round avatars, status pills, lift + glow on hover, lime when ticked.
- Checked: dragging a deal onto a Lost column already asks why (LossReasonModal, the same as on the deal) — moveTrackingToPhase → setLossAsk.
- deploy: written to the Mac; user to commit

### 2026-11-14 21:20 · Enterprise · Deals in the modern look + figures on top that each user chooses
- files: src/components/pages/sales/sales/{SalesPage.tsx,DealKpis.tsx (new),DealKpis.css (new),SalesModern.css (new)}, src/components/framework/i18n/*.json
- Figures: the two fixed stat cards (Total + Won, with the stage tiles when won didn't matter) are replaced by DealKpis — 1 to 6 cards the user picks from 12 (Deals, Open pipeline, Won, Win rate, Weighted pipeline, Closing in 90 days, Overdue, Average deal, New this month, Won this month, Lost, On hold), saved in profiles.prefs.dealKpiSlots (default Deals · Open pipeline · Won · Win rate). They follow every filter; Won / Lost / On hold / Open pipeline filter the list on click (Deals clears the status); ⇄ on a card changes or removes it; the tile on the right opens the picker. Forecast keeps its own four figures, drawn with the same cards (DealKpisFixed). Removed: SoStatShell/SoStatSel/SoStatWon/SoKpi, the journeys memo, metrics, wonMatters, phasePick (the stage tiles of the wide card) — stage filtering stays in Filters / column headers.
- Look (SalesModern.css, root gets `sl-mod`): no dark header band — title on the canvas, search / filters / views / List·Board·Forecast as 44px pills (open view green), actions launcher pine; list rows as white pills with a lime hover ring and the header on the canvas colour; board columns soft grey with white cards, pipeline picker as pills; forecast segmented controls as pills and borderless cards.
- tags: PORT? (src/base sales page if Base wants it)
- deploy: written to the Mac; user to commit

### 2026-11-14 20:40 · Enterprise · Clients / Contracts / Projects: figure cards at a middle size
- files: src/components/pages/clients/ClientsModern.css, src/components/pages/projects/ProjectsModern.css
- First made compact (~92px, figure and note on one line) — the user found them too small; now a middle size (~112–129px, was ~144px): label + icon on top, the figure (25–31px) with its note under it, 32px icon circles, a thin bar; tighter header and figures padding. The list starts ~45px higher than before the change.
- deploy: written to the Mac; user to commit

### 2026-11-14 20:15 · Enterprise · Projects page and project pop-up in the modern look
- files: src/components/pages/projects/{ProjectsPage.tsx,ProjectsModern.css (new)}
- ProjectsPage root gets `cl-mod` and imports ../clients/ClientsModern.css, so the header, pills, search, filters and figures match Clients (first figure pine, second green, rest white). ProjectsModern.css adds: the List/Canvas switch as two round icons (pill moves with data-on), list rows as white pills with a lime hover ring and sticky headers on the canvas colour, status pills without outline (open mint, on hold amber, closed grey), canvas columns soft grey with white cards.
- Project pop-up (.pjd): no dark header — avatar circle, name, chips as pills, the delivered ring in pine; one-level pill menu (open page Next green, lime count); white borderless section cards; figures (Sold, billing's Contract value) pine, the rest soft cards; phases with round dots, the current one green with a lime halo and a lime "now"; inner panels soft (no card on a card); one sentence-case label style.
- tags: PORT? (src/base projects if Base wants it)
- deploy: written to the Mac; user to commit

### 2026-11-14 19:30 · Enterprise · Sidebar: back to the attached rail, refined (replaces the floating version of 19:00)
- files: src/components/framework/AppLayout.css (Enterprise's own; src/base/framework untouched)
- The user preferred the old rail: full height, attached, the page you're on as the white shape — the floating lime card is undone (rail widths and the app background back to before). Refinements on top: a cleaner, deeper pine gradient without the moving sheen, a hairline edge, a soft mint glow on the white pill, hover as a soft wash, pill-shaped items in the wide sidebar, pill tooltips, a rounder account menu.
- tags: PORT?
- deploy: written to the Mac; user to commit

### 2026-11-14 18:40 · Enterprise · Client pop-up Contracts tab like the contract window + "Open in Contracts"; clients list header opaque
- files: src/components/pages/clients/{ClientWorkspace.tsx,ClientWorkspaceModern.css,ClientsPage.tsx,ContractsBoard.tsx,ClientsModern.css}, src/components/framework/i18n/*.json
- Client pop-up › Contracts: the summary is now ViewHero (imported from sales/extras/ContractView) — Recurring today (pine, a bar per running subscription), Signed net, and the lime Term card of the nearest renewal — the same cards as the contract window. A bar above it: "N contracts · x of y products running" + "Open in Contracts"; every contract gets an "Open" button.
- ClientWorkspace gains optional `onOpenInContracts(ckey?)`; ClientsPage closes the pop-up, switches to the Contracts tab and passes `focus {q, ckey, n}` to ContractsBoard (new optional prop): it searches that client and opens that contract once the list is in (groups too).
- Pop-up tables cleaned: no outlines, soft head, light rows, current year lime with a lime "now" pill, years strip as pills (current lime), partner "—" grey (red only with a real partner cut).
- Clients list (list view): the column header row is sticky on the canvas colour with a fade below — rows no longer show through it.
- tags: PORT?
- deploy: written to the Mac; user to commit

### 2026-11-14 18:15 · Enterprise · Client pop-up in the modern look; Contracts tab without services
- files: src/components/pages/clients/{ClientWorkspace.tsx,ClientWorkspaceModern.css (new)}, src/components/framework/i18n/*.json
- Contracts tab of the client pop-up holds only products: the "Services" figure in its summary is now "Signed products" (running of all), and the "Service engagements" section and its menu entry are gone — services live in Projects. (Contract figures already left services out.)
- Look (ClientWorkspaceModern.css, scoped `html body .cw-backdrop > .cw`): no dark header band — avatar circle, name, tags as pills, header figures as small cards (Signed in Next pine); one-level menu as pills (sub-links hidden), the open page in Next green with a lime count; page icons in mint circles; cards white radius 26 without borders; overview figures as separate cards (pine, green, white); contract summary in pine; pill buttons (primary green), segmented filters, softer tables and empty states; upsells / tickets / e-mails / folders follow.
- tags: PORT? (src/base ClientWorkspace if Base wants the look)
- deploy: written to the Mac; user to commit

### 2026-11-14 17:55 · Enterprise · Contracts list: the column headers stay put while scrolling
- files: src/components/pages/clients/ClientsModern.css
- The list scrolled in `.ccb` while the table had its own sideways scroller, which trapped the header row: now `.ccb` scrolls both ways, the table doesn't, and the header row (sort/filter menus) is sticky at the top with a soft fade under it — same approach as the clients list.
- deploy: written to the Mac; user to commit

### 2026-11-14 17:45 · Enterprise · Clients & Contracts + contract windows: Next's greens lead, neon only highlights; tab switch fixed
- files: src/components/pages/clients/{ClientsModern.css,ContractsBoard.tsx}, src/components/pages/sales/extras/ContractTerms.css
- Colour: first KPI card Next pine (gradient), second Next green, the rest white with mint icon circles and green bars; active tab, view switch and primary buttons in Next green; avatars green circles with white initials; Active/Running statuses mint with a jade dot; product pills mint. Neon lime kept for highlights only (hover rings, KPI dots/bars on the coloured cards, the running term card, +% steps, groups, the actions launcher's dots). Contract windows follow (`--cv-dark` → pine, primary buttons green).
- Clients/Contracts switch: the pill now sits exactly on the active half (36px, same width, translateX(100%)), icon + label centred with an 8px gap, 130px each; the actions launcher is a true 44px circle.
- Contract list: 10px gutters and 16px row padding (and the matching minWidth in ContractsBoard) so all columns fit from 1440 wide without scrolling.
- tags: PORT? (if Base adopts the look)
- deploy: written to the Mac; user to commit

### 2026-11-14 17:20 · Enterprise · Clients & Contracts overviews in the modern look (light canvas, pills, dark + neon lime)
- files: src/components/pages/clients/ClientsModern.css (new), src/components/pages/clients/ClientsPage.tsx (root gets `cl-mod`, imports the new sheet)
- The Clients page (both tabs) drops the dark header card: title on the light canvas, search / filters / views / view switch / tabs / actions as 44px white pills (active tab and view: near-black with neon lime), KPI cards borderless (first near-black with lime, second neon lime, rest white, icons in circles), client and contract cards white radius 26 with a lime ring on hover, list rows as white pills, statuses neon lime while active/running, avatars as dark circles with lime initials.
- Everything scoped under `html .cl.cl-ov.fh.cl-mod` — Projects (.pj-page) and Customer success keep their look; no shared CSS changed.
- tags: PORT? (Base Clients page, if Base wants the same look — Base has started its own modern look too)
- deploy: written to the Mac; user to commit

### 2026-11-14 16:50 · Enterprise · Contract windows: modern look (light canvas, borderless cards, pills, dark + lime cards)
- files: src/components/pages/sales/extras/{ContractView.tsx,ContractTerms.css}, src/components/pages/clients/{SignedContractView.tsx,ContractsBoard.tsx,ContractsBoard.css}, src/components/framework/i18n/*.json
- Following the user's reference dashboards: light canvas (#f1f3f2), white cards without borders (radius 26, soft shadow), header and footer float on the canvas, every control a 44px pill (close: circle), primary buttons near-black, icons in circles, client logo in the header (SignedContractRow gains optional `website`).
- ViewHero: `HeroKpi` gains `ico` and `bars` (years / members as thin bars, current in lime); the first card dark, the Term card lime while running (blue before it starts, white when over) with the % of the term, time left and a progress bar. Exported `HERO_ICO`.
- Tables, product cards, side lists (soft rows), the deal summary (ContractSummary, its own value card hidden in views) and the dates chips restyled under `.ctv`; the deal's contract editor unchanged.
- tags: PORT? (if Base shows contracts with these views) — the look could become the CRM's new style
- deploy: written to the Mac; user to commit

### 2026-11-14 · Base — Orbit: smoother card turn (Clients ⇄ Contracts)
- `OrbitModern.css`: the figure cards turn as one continuous motion — old card speeds up to edge-on (0.17s, ease-in), new one carries on from edge-on and settles (0.32s, ease-out), same 40ms stagger both ways, own perspective per card. The old view stays until its last card is edge-on (`:has(.cx-kpis)`, 0.4s). The list below only cross-fades (6px), no sideways slide.

### 2026-11-14 · Base — Orbit: Clients / Contracts figure cards one size, turn over on switch
- `ClientsPage.tsx`, `ContractsBoard.tsx`: every figure card keeps its note and bar rows (empty ones invisible, `.is-ghost`), so Clients' and Contracts' cards are the same height.
- `OrbitModern.css`: switching views, the figure cards turn over in place (rotateY, staggered) instead of sliding with the list. `ClientsModern.css`: `.cx-kpi .is-ghost`.

### 2026-11-14 · Base — Orbit: one table look, header filters and columns in every view
- **All** (`orbit/OrbitAll.tsx`): pick your columns (Actions › Columns: Kind, Position · Company, Email, Phone, City, Country, Address, LinkedIn, Added — kept in `profiles.prefs.orbitAllColumns`); every column filters from its header (ColumnHead), Name sorts A→Z / Z→A; Filters + Views buttons and filter chips like Contacts / Companies. Filters go to `contacts_list` / `companies_list` (shared keys); Kind picks the sides. No SQL.
- **Contacts / Companies**: headers use `framework/ColumnHead` (sort + filter menu), as Enterprise.
- **Alignment fix** (`OrbitModern.css`): lists were `width: max-content`, so one row with many tags made every row wider than the header and columns slid apart. Header and rows now share `max(100%, --row-min)`; the name cell clips its pills.
- **Tab switch** (`OrbitSwitch.tsx`): light placed by a ResizeObserver (no rAF follow), ignores hidden views, 40/120 ms hover intent; removed `content-visibility: hidden` on idle panes (it left the light at width 0).

### 2026-11-14 · Base · Orbit: snappier switch and view changes, client KPIs, no sort pick (v78)
- `OrbitSwitch.tsx`: hover intent 40 ms to open / 90 ms to close (was 110 / 220); the light follows the buttons for 360 ms (was 760).
- `OrbitModern.css`: the names open/close in ~0.25–0.3 s (were ~0.6 s), the light glides in 0.32 s (0.7 s); changing view: the old list leaves in 0.16 s, the new one comes in 0.38 s from 0.04 s (were 0.28 s and 0.75 s from 0.2 s); idle views get `content-visibility: hidden`.
- `ClientsPage.tsx`: Clients in Orbit shows its KPI cards again (no more `noKpis`, like Contracts and Enterprise); the "Most recent" sort pick next to Views is gone (sort from the column headers / Filters).

### 2026-11-14 · Base · Orbit: Contracts view, Enterprise's client pop-up, modern look (v77)
- **Client pop-up = Enterprise's** (ported 2026-11-14 ~21:00): `pages/clients/ClientWorkspace.tsx` is now Enterprise's current file with Base's three changes re-applied (supabase path, `ClientTeam` section after Contacts, `NO_TICKETING` hides Tickets / Emails) + `ClientWorkspace.css` and `ClientWorkspaceModern.css`. So: modern look, Contracts tab with ViewHero (Recurring today, Signed net, Term) + "Open in Contracts", focus on a contract, grace months, valuation rights.
- **Contracts view in Orbit** (`?view=contracts`, after Clients in the switch, same access as Clients): `ClientsPage` gets `mode="contracts"` and renders Enterprise's `ContractsBoard` (cards / list, KPIs, filters, views, columns, merge, as-of calendar) under the same header; opening a contract → `SignedContractView`; its client → the pop-up. "Open in Contracts" in the pop-up switches Orbit to Contracts and focuses that client (event `next:orbit-contracts-focus`). The Contracts pane mounts only when first opened.
- New in Base (copies of Enterprise's, imports re-pointed): `framework/{asOf.ts, NumInput.tsx, ColumnHead.tsx/.css}`, `pages/clients/{ContractsBoard.tsx/.css, SignedContractView.tsx, contractGroups.ts, contractRows.ts, ClientsModern.css}`, `pages/sales/extras/{ContractView, ContractModal, ContractPlan, ContractSummary, ContractTermsForm, ContractConfirm, ContractClientList}.tsx, ContractTerms.css, contractsApi.ts`. Small additions: `salesApi.ts` `saveClientProducts(…contractTrackingId)` + `ContractTerms.graceMonths`; `pageAccess.tsx` `ClientEditAction` + "valuation".
- **Modern look for all Orbit views**: new `pages/orbit/OrbitModern.css` — light canvas, no dark header card; the view switch, search, Filters, Views, count and Actions as 44px white pills (the view in Next green, Actions a pine circle with lime dots); list tables as borderless white 26px cards; Clients / Contracts use Enterprise's `ClientsModern.css` (`cl-mod`). Switch and Actions sit in the same spot in every view.
- Contract groups need SQL 136 (Enterprise's, not applied yet): without it the board just shows no groups.

### 2026-11-14 · Base · Settings › Your account: you + your company (v76, SQL 137)
- New `pages/settings/AccountSettings.tsx/.css` (prefix `.ya-`), rendered by `SettingsPage.tsx` for the account view (the old password/sign-out block and its state moved there). Left: you — first/last name, phone, job title (own `profiles` row), sign-in e-mail read-only, password, sign out (scope local). Right, only for the boss / org superadmin: the plan (users vs `tenants.max_users`, last price per user/month and discount, last invoice, paid so far), **Billed as** (several legal entities / tax IDs, one starred default, add / edit / remove) and **Billing history** (date, number, billed-to + tax ID, users, total, status; open one for period, due, paid, users × price × months, discount, net, VAT, total, PDF).
- SQL **137** `src/base/sql/137_tenant_billing.sql`: `tenant_billing_manager()`; `tenant_billing_entities` (RLS: the company's boss / org superadmin read+write, platform superadmin all; trigger keeps one default); `tenant_subscription_invoices` (number, issued/period/due/paid dates, plan, users, price_per_user (per month), discount_pct, net, vat_pct, vat, total, currency, status pending/paid/overdue/void/refunded, bill_to_* snapshot, lines jsonb, pdf_url, notes; RLS: the company's boss reads, **only platform superadmins write**). Applied 2026-11-14 20:02.

### 2026-11-14 · Base · Settings › Integrations: modern look (v75)
- New `IntegrationsModern.css` (imported in `Integrations.tsx` after `Integrations.css`, scoped `.ig`). No dark header block: round white back button, ink title, white pill search with a lime focus ring. The three lists are borderless white 24px cards with lime/grey count pills; rows are rounded with a round chevron (fills with the app's colour when open). Detail panel: 24px with an app-coloured ring; accounts, guides and key forms as soft grey cards; buttons, inputs, selects and segmented switches as pills; guide step numbers in lime. Pure CSS, no logic changes.

### 2026-11-14 · Base · Settings: longer translations stay inside the cards (v74)
- `SettingsModern.css` + `InterfaceSettings.css` only. Landing: figure chips wrap onto a second line and cut with "…" instead of spilling out (e.g. "Al pasar el ratón · etiquetas del menú"), card titles and group lines cut with "…". Interface: language / mode names cut with "…", long notes wrap, languages go 2×2 only under 1180px.

### 2026-11-14 · Base · Settings › Interface rebuilt: language, sidebar modes, small icons (v73)
- New `src/base/framework/dockPrefs.ts` (Base copy of the kernel's `components/framework/dockPrefs.ts`, same keys/events/prefs: `prefs.dockLabelMode` hover/below/side, `profiles.dock_labels` kept in step; plus `DOCK_COMPACT_KEY/EVENT` = `next.dockCompact` / `next:dock-compact`, `prefs.dockCompact`). A person's choice is the same in both tiers.
- `framework/AppLayout.tsx`: mode + compact state like Enterprise's (`app-shell rail-compact / rail-labels / rail-side`). `framework/Dock.tsx`: `mode`/`compact` props, `is-${mode} is-compact` on the rail, the Expand/Collapse button at the foot, the account row with name + e-mail in the wide sidebar, ⌘K tag on Search, tooltips only in hover mode. `framework/AppLayout.css`: Enterprise's current sidebar CSS (small icons, sidebar v3/v4) + Base's Orbit animation.
- New `pages/settings/InterfaceSettings.tsx/.css` (modern look): Language (EN/ES/DE/NL via the kernel's `components/framework/i18n/i18n.ts`, saved to `prefs.lang`), Sidebar (3 modes with a little preview + Small icons switch), Toolbar order (drag / up-down / reset). `SettingsPage.tsx` renders it; the old labels on/off switch and its state are gone; the landing card shows language + menu-label mode.
- Sign-out in Base (`Dock.tsx`, `SuperAdmin.tsx`, `SettingsPage.tsx`) now uses `signOut({ scope: "local" })`, as asked in §8.

### 2026-11-14 · Base · Settings landing: all on one screen (v72)
- `SettingsModern.css` only. Header subtitle removed; the title + search row is sticky with its own background (nothing shows through when scrolling). "Your company" and "Just you" sit side by side (3 cards each), "Pages" below with horizontal cards (icon left, name + two lines, arrow in the corner). Everything fits one screen at 1440×900 and wider; under 1250px the groups stack again.

### 2026-11-14 · Base · Settings landing: colour back, more air (v71)
- `SettingsModern.css` only. Each card uses its own accent again: glossy colour icon tile, a soft glow of its colour in the corner, the round arrow and figure chips tinted, hover = lift + accent ring + accent shadow, arrow fills with the accent. Bigger gaps (18px between cards, 46px between groups). Slim header kept.

### 2026-11-14 · Base · Settings landing: clean cards (v70)
- `SettingsModern.css` only. Slim header row (title, one line, pill search with a lime focus ring), no hero block. Each group: heading + a line, then white 22px cards (soft green icon tile, round arrow, name, description, green figure chips on the company cards). Hover lifts the card with a lime ring, the icon turns forest with a lime glyph and the arrow turns lime. Company and "Just you" rows fill the width (auto-fit).

### 2026-11-14 · Base · Settings landing: simple (v69)
- `SettingsModern.css` only. No hero block: a slim row with "Settings" and a white pill search. Groups are just a small uppercase heading and plain white cards (round green icon, name, one or two lines); no panels, stats, arrows or bento. Lime only as the hover / focus ring. The `.st` pages and the page-settings shell styles from v68 stay.

### 2026-11-14 · Base · Settings landing + page-settings shell: modern look (v68)
- New `SettingsModern.css` (imported in `SettingsPage.tsx` after `SettingsPage.css`); the only TSX change is `sty-group is-${g.k}` on each landing group.
- Landing: Next's pine hero kept (lime dot after "Settings", lime focus ring on the pill search). Groups are big white 28px panels — "Your company" and "Just you" side by side, "Pages" full width below. Tiles are soft grey; hover lifts them to white with a lime ring, the round icon turns pine with a lime glyph, the arrow turns lime. Company tiles show their figures as big dashboard numbers.
- Pages behind it (`.st`): neutral grey canvas instead of the green wash, ink titles, round back buttons (lime on hover). Page-settings shell (`.st.sx`: Deals, Companies, Contacts…): pine round badge with lime icon, pill nav with a lime-ringed indicator, 26px sections, round chevrons.

### 2026-11-14 · Base · Organization: columns fill the width (v67)
- `OrgModern.css` only: no max-widths on the four columns; they all grow (ratios 0.85 / 1 / 1.25 / 0.75, the chart the least), so no empty space is left on the right on wide screens.

### 2026-11-14 · Base · Organization: calmer, one thing open at a time (v66)
- `OrgSteps.tsx` + `OrgModern.css`. UI only, no data changes.
- The chart column is narrow (≈330px); the three step columns take the room. The step pill's ring no longer gets clipped.
- Secondary lines show only on hover or when active: step subtitles, "N people" / level under departments and people, the Departments subtitle.
- Step 2: "People" and "Pages it opens" are two folds — one open at a time (new state `deptView`); opening Pages slides it up over the list, the closed one is a pill with a summary.
- Step 3: About them / Security level / Place in the team / Pages are accordion sections (new `Sec` component, state `pSec`, "About them" open first); closed ones show a one-line summary.

### 2026-11-14 · Base · Organization + Products & Services: lighter modern look (v65)
- `OrgModern.css` / `CatalogModern.css` only. Less black: ink stays only for the main action ("New", "Add") and text. Chosen items (department, person, level, page chips, chart nodes, top tier) are now a soft lime wash `#f2f9dc` with a lime ring instead of ink cards; icons are soft grey/lime circles; segmented switches use a white light on a grey track; the opened product / service is a white card with a soft shadow; step numbers are lime.

### 2026-11-14 · Base · Organization + Products & Services: modern look (v64)
- New `OrgModern.css` (imported in `OrgSteps.tsx`, scoped `.os`) and `CatalogModern.css` (imported in `BaseCatalog.tsx`, scoped `.cat.bc`, plus the portalled `.bc-kind-pop` / `.bsm-backdrop`). Pure CSS, same family as Pipelines (v63): ink `#17201b`, lime `#d6f56b`, grey `#f3f4f2`, white 26px cards, pills, round dark icons, no coloured stripes.
- Organization: step pills on top (current = ink, done = lime check), chosen department/person = ink card, pill inputs/buttons, levels and page chips as ink pills when on, the chart as pills with a department dot.
- Products & Services: each column is now one big white card with grey pill rows inside (small restructure); round white tiles (ink + lime on hover), ink price, opened product = grey card with an ink outline, billing switch with an ink light, top tier highlighted in ink, lime Save. Service pop-up and New/kind menus restyled to match. No logic or DB changes.

### 2026-11-14 · Base · Pipelines page: modern look (v63)
- New `src/base/pages/settings/PipelineModern.css`, imported in `PipelinePage.tsx` after `PipelinePage.css`. Pure CSS, scoped under `.pl.plv` (plus `.plv-pop` and `.pl-del-backdrop` for the portalled menus/dialogs).
- Same family as the Pipeline library: grey `#f3f4f2`, white 26px cards, ink `#17201b`, lime `#d6f56b`, pill buttons/inputs/selects, round dark icons, no coloured stripes.
- List: active pipeline = dark ink card; round icon buttons; ink "New" pill. Header: white, lime Sales pill, grey journey track (active step ink + lime ring), lime Save pill, settings drawer with pills.
- Line: grey rounded phase cards (selected = ink card, lime ring %), grey numbered dots, pill "Add a phase"; Won/Lost as soft green/red pills with dark round icons. Side panel, menus and delete/unsaved dialogs restyled to match. No logic or DB changes.

### 2026-11-14 16:30 · Base · Pipelines library + guide: new look, and a card that invites you in
- files: `pages/settings/PipelineLibrary.tsx` / `.css`, `pages/settings/PipelinePage.tsx`.
- New look (towards where the CRM is going): soft grey canvas, big rounded white cards (26 px), dark ink (#17201b) + one lime highlight (#d6f56b), pill buttons and pill segmented filters. No more coloured stripes: each sector card has a dark round icon, a "N phases" chip and a mini bar chart of its close %; the chosen card turns dark. Detail: dark hero card (sector, phases · chance to win · endings) + phase rows; "Use this pipeline" pill with a lime arrow. Empty detail: animated stack of cards. The guide follows: dark coach panel, white step panel, ink progress with lime ticks.
- **Promo card** at the foot of the pipeline list (dark, glowing, sector icons): "Pipeline library — Explore" + "Guide". Shown whenever there are pipelines (with none, the welcome does the job).
- deploy: front only.

### 2026-11-14 16:20 · Enterprise · Contract windows redesigned: one look, 40px controls, figures as cards, the term as a bar
- files: src/components/pages/sales/extras/{ContractView.tsx,ContractTerms.css}, src/components/pages/clients/{SignedContractView.tsx,ContractsBoard.tsx,ContractsBoard.css}, src/components/framework/i18n/*.json
- ViewShell (the contract view frame): state chip next to the title, the value pill dropped from the header (the cards show it), every header/footer control 40px; new props `size: "sm"` (window fits its content) and `ico`. New `ViewHero`: KPI cards (first one dark green) + a Term card with a progress bar (signed → starts → ends/renews, % through, time left).
- Signed contract and deal contract views open with ViewHero; the side's Terms/Customer are key–value lists; one label style everywhere. Group view and Merge rebuilt on ViewShell + ViewHero, contracts as aligned rows (dates, state, yearly value, actions).
- All styles scoped under `.ctv` — the deal's contract editor (ContractModal) is unchanged.
- tags: PORT? (if Base shows contracts with ContractView/SignedContractView)
- deploy: written to the Mac; user to commit

### 2026-11-14 15:40 · Base · Settings › Pipelines: library of 15 sector pipelines + a guided set-up
- files: `pages/settings/pipelineTemplates.ts` (new), `pages/settings/PipelineLibrary.tsx` + `.css` (new), `pages/settings/PipelinePage.tsx`.
- **Library** (book icon in the list header, or New → "From the library"): 15 ready-made sales pipelines by sector — law firm, clinic, software implementation, SaaS, accounting, consulting, marketing agency, real estate, construction, architecture, insurance, training, industrial B2B, recruitment, hotels & events — filters by group, search, preview of the phases with close % (animated), "Use this pipeline" or "Shape it in the guide".
- **Guide** (New → "Guided set-up", or the welcome when there are no pipelines): 5 animated steps — what a pipeline is (deals moving across a board) → your sector (15 + "Something else") → your phases (rename / reorder / add / common-phase chips, 3–7 health check) → close % per phase + Won / Lost → name + "Sales pipeline" → create, confetti, "Open it in the editor".
- Created pipelines are normal ones (`createPipelineFrom`): phases one under the other (pos_y = i × 140), arrows between them, Won (pos 0) / Lost (pos 260) at the end with arrows from the last phase, `close_probability` per phase, `is_sales`, optional folder, `description` "From the library: …" (skipped if the column isn't there). No DB change.
- No pipelines yet → the main area shows a welcome with "Guide me" / "Browse the library".
- tags: PORT? (Enterprise Settings › Pipelines could reuse pipelineTemplates.ts + PipelineLibrary.tsx as they are)
- deploy: front only.

### 2026-11-14 10:30 · Enterprise · Contracts: merge a client's contracts into one, net/gross yearly value, group at deal close
- files: src/components/pages/clients/{ContractsBoard.tsx,ContractsBoard.css,contractRows.ts,ClientWorkspace.tsx,contractGroups.ts (new)}, src/components/pages/sales/trackings/{HandoffClientForm.tsx,HandoffClientForm.css,TrackingDetail.tsx}, src/components/framework/i18n/*.json, sql/136_contract_groups.sql
- Contracts list/cards: a tick on hover (takes the logo's place on cards); pick contracts of one client → floating bar → Merge → choose the main one (first signed recommended). The group shows as one row with a counter next to the name: its yearly value adds up the members still running (ended ones don't count), start = first start, end = last end. Clicking it opens the group: members, Make main / Take out / Ungroup.
- Yearly value net (minus partner share, as before) and gross: KPI options "Yearly value · net" / "Yearly value · gross", columns "A year · net (€)" / "A year · gross (€)" / "Contracts in it". contractRows gains perYearGross / lastPerYearGross; ClientWorkspace gains lineAnnualLastGross.
- Deal won for a client that already has contracts (attach mode of HandoffClientForm, new optional prop `groupWith`): "Group with an existing contract" picker in the contract step; on confirm TrackingDetail puts `t:<deal id>` into the picked contract/group.
- Without 136 the list just shows no groups and merging says it needs the SQL.
- tags: DB, PORT? (src/base clients/contracts + HandoffClientForm if Base wants it)
- deploy: written to the Mac; user to commit; 136 to apply in Supabase

### 2026-11-13 22:45 · Enterprise · Contracts: fixed terms that are over show as Ended; clients aligned left
- **Files:** src/components/pages/clients/ClientWorkspace.tsx (`isActive`) · contractRows.ts · ContractsBoard.tsx/.css
- **Ended contracts:** `isActive(line)` now also returns false when the line has a fixed term (`term_years`), doesn't auto-renew, and its term's last day has passed. Its status still says "active" and `ends_on` is empty, but the contract is over. Fagor Arrasate (1 Sep 24 → 1 Sep 25), Lyntia (4 Apr 25 → 4 Apr 26), Grupo Ibérica / Carfernu and Copcisa were showing "Running". Because the rule is shared, the client page, the Clients list, Customer success and renewals all see them as ended (as-of aware: `nowMs()`). An ended line contract now shows its end date (the latest term end, or `ends_on`), and its Total note says just "ended".
- **Client column:** the title stays centred; the clients (logo + name) line up on the left. Notes too long for a column end in "…" instead of being cut at both sides.
- **Tags:** PORT? — `isActive` and the term rule if Base has its own copy (src/base clients).
- **Deploy:** written to the Mac · user to commit.

### 2026-11-13 11:40 · Enterprise · Marketing rebuilt for one screen + Forms (SQL 135) + three fixes
- **Files:** src/components/pages/contacts/ContactExport.tsx/.css · src/components/pages/contacts/forms/{formsKit.tsx, FormView.css, FormPublic.tsx, MarketingForms.tsx, MarketingForms.css} (new) · src/components/pages/contacts/LinkedInCapture.tsx · src/components/pages/contacts/ContactsPage.css · src/components/pages/sales/sales/SalesMultiFilter.tsx/.css · src/components/routes/AppRoutes.tsx (**KERNEL**: new public route `/f/:token`) · src/components/framework/i18n/*.json · sql/135_mk_forms.sql
- **Layout:** Marketing is one viewport high. The green bar never scrolls. Every tab keeps its toolbar and filters still and scrolls only its content (`.mkx-page` / `.mkx-bar` / `.mkx-scroll`); the composer and campaign report scroll as one (`.mkh-body.is-flow`). The tab is remembered in the session.
- **Overview, rebuilt to fit one screen:** 6 KPI tiles (can be e-mailed, delivered in 90 days, open rate, click rate, social views, form answers); "Coming up" agenda for 14 days; "Last campaigns" open/click bars; "Social, by network"; "Needs you" (posts due, sending or scheduled e-mails, new form answers, drafts, failed posts); a compact "Write with AI".
- **E-mail:** KPI row, a fixed toolbar and a table with open/click bars that scrolls inside itself. Rows have Copy and Delete draft. **Campaign names can be renamed** inline in the list and in the report header (`MkRename`).
- **Social:** one fixed toolbar with network icons, a feed that scrolls, and a side column (by network this month, channels, ideas without a date).
- **Calendar:** six rows that fill the height, a fixed toolbar, and the "Not planned yet" panel.
- **Audiences:** the list column stays and the editor scrolls.
- **Forms (new tab, SQL 135):**
  - **Builder:** 19 question types (short and long text, e-mail, phone, number, URL, date, one choice, several choices, dropdown, yes/no, country, stars, NPS, scale, consent, hidden value from the link, section title, paragraph). Each question can be saved to a contact or company column or a custom field. Live preview on desktop or mobile, drag and drop, autosave.
  - **Status, answers and sharing:** status draft, live or closed. Answers have a summary and a table, a drawer and CSV export. Share gives the link, an iframe snippet and an e-mail block. Settings cover creating contacts, fill versus overwrite, adding to a fixed list, and the thank-you message or a redirect.
  - **Public page:** `/f/<token>` with no sign-in (`FormPublic`). The link reads `e=` (the campaign recipient's e-mail), `q`/`a` (a one-click answer from the e-mail) and `utm_*`. Outlook can't hold form fields, so the e-mail block has one-click answer buttons plus "Answer the rest".
  - **Composer:** a "Form" button inserts a live form into any campaign. `mkToChips` now skips tags, so `{{email}}` inside an href stays a merge field.
- **Fixes:**
  - The audience filter "Company · Company" froze for 1–3 minutes (15k options all rendered). `SalesMultiFilter` now draws at most 200 rows, chosen ones first, with "N more — type to find them". This applies everywhere it is used.
  - The LinkedIn extension listed only the first 1,000 companies (one `select("*")`, so new ones were missing). It now finds the matching company in the database and has a picker that searches every company (newest first when empty).
- **i18n:** ~300 new texts added to es/de/nl (forms filled by visitors stay as written, `translate="no"`).
- **Tags:** KERNEL (route only, backwards compatible) · DB (135) · PORT? — `SalesMultiFilter` render cap if Base has its own copy; LinkedIn capture company picker.
- **Deploy:** 135 applied in Supabase · written to the Mac · user to commit.

### 2026-11-13 08:55 · Enterprise · App language: English, Spanish, German, Dutch (Settings › Interface)
- **Files:** src/components/framework/i18n/{i18n.ts,en.json,es.json,de.json,nl.json} (new) · src/main.tsx · src/components/routes/AppRoutes.tsx · src/components/pages/settings/SettingsPage.tsx/.css · src/components/pages/clients/CsFlow.tsx
- **What:** Settings › Interface › Language picks English / Español / Deutsch / Nederlands. It is kept on the device (localStorage `next.lang`) and in the profile (`profiles.prefs.lang`), and AppRoutes follows the profile on other devices. The whole app is translated at runtime: `startI18n()` loads a dictionary (~11k UI texts pulled from the source, Base included, translated by hand: ES tú, DE Sie, NL je) before the first render. A MutationObserver then swaps text nodes and the placeholder/title/aria-label/alt/data-tip/data-ph/data-placeholder attributes. Texts with values use `{n}` patterns. Hand-built dates, "20 bills" and "Good morning, Inder" are handled by fallbacks. alert/confirm/prompt and Date/Intl dates follow the language. Skipped: textarea, contenteditable, code/pre, `translate="no"`/`.notranslate`, and documents in iframes (proposals/contracts stay as written). No SQL.
- **Rule from now on:** new UI text stays in English in the code. To translate it, add it to the dictionaries (the four JSON files share the same arrays: en.s/en.p = sources, es/de/nl = translations or null). Mark anything that is the user's own content and is not an input with `translate="no"`. Fixed-width controls need short translations (e.g. Management's "Custom" segment).
- **Tags:** PORT? — Base gets it for free: the dictionary already covers src/base texts, and main.tsx/AppRoutes are shared. Base only needs the Settings › Interface picker if its SettingsPage differs.
- **Deploy:** frontend only.

### 2026-11-13 02:40 · Enterprise · Reports home on the home page's grid (drag + resize); modern charts and cards
- Files: src/components/pages/sales/extras/ReportsHome.tsx / .css, ReportCharts.tsx, SalesReport.css
- What: **Reports › Home uses `HomeBoard`** (imported from homepage/HomePage.tsx, kit built in ReportsHome): 24 columns, Customize = adjust mode — drag a card anywhere, pull its right / bottom / corner edge, size menu (Small / Medium / Large / Full width / Figures strip) + "Shows" (figures / each chart / first rows; table rows 6 · 12 · 30), what it shows also in the card's bar (≥400px), × removes; two-by-two below 980px, one column on phones. `prefs.reports_home` is now `{ v: 2, widgets: [...with x, y, w, h] }`; v1 boards (fixed s/m/l widths, in order) and the starter board are placed on the grid once (`placeAll`, firstFit). **Cards**: white, 24px radius, soft shadow, icon chip, title + subtitle, round "open" button; figures are KPI tiles (coloured dot, big number, mini bars in their colour). **Charts (everywhere)**: soft full-height tracks behind round column bars, pill horizontal bars, thick donut with gaps and the total big, smooth curved lines (Catmull-Rom), dark tooltip, % pills in legends; charts fill whatever size the card has.
- Tags: PORT? (src/base reports, if any)
- Deploy: frontend only

### 2026-11-13 02:05 · Enterprise · Reports: everything in the header, the board uses the whole width; more chart colours
- Files: src/components/pages/sales/extras/SalesReport.tsx / .css, ReportsHome.tsx / .css, ReportCharts.tsx
- What: The Reports banner is one row: **Reports · Home | New report · Jump back in ▾ (latest 8 saved reports) · Saved reports ▾ (count; a panel with search, folders, + Folder, move / rename / colour / delete — what was the left column) · Refresh · Customize/Done** (Customize only on Home). The subtitle, the left "Saved reports" column, the second Home/New report tab bar, the Jump back in chips and the board's own Refresh/Customize are gone: the board and the report builder take the whole width under the banner. `ReportsHome` now takes `custom`, `onCustom`, `refreshTick` (no `tabs`); Reset sits in the "Add to your home" bar. Panels close on an outside click / Esc / opening a report. **Charts**: `PALETTE` is multi-hue (green, blue, amber, violet, rose, cyan, orange, indigo, lime, pink, teal, slate); a one-series bar / column chart gives every bar its own colour; funnel steps one hue each.
- Tags: PORT? (src/base reports page, if it has one)
- Deploy: frontend only

### 2026-11-13 01:40 · Enterprise · Reports: faster, no more errors on opening; contracts in reports as Clients › Contracts shows them
- Files: sql/134_fast_deal_visibility.sql (new, applied), src/components/framework/ErrorBoundary.tsx + .css (new), src/components/pages/clients/contractRows.ts (new), clients/ContractsBoard.tsx, src/components/pages/sales/extras/salesReportEngine.ts, ReportsHome.tsx, SalesReport.tsx, src/components/pages/homepage/reports/HomeReports.tsx
- What: **Errors / slowness**: for a sales rep every page of deals (and of deal products, tasks, contacts…) evaluated `can_see_tracking()` per row (~2 s a page) — Reports reads thousands of them and hit the statement timeout → SQL 134 (same visibility, one array check per row). **Reads**: `readAllRows` now uses `pagedAll` (6 pages at a time, each retried; no more silently cut lists); `partsUsed(cfg)` = the parts a report really uses (+ its added parts and the links on the way; `deal.company` / `contact.company` need companies) and `loadCrmData(source, step, extra, only)` reads only those — a deals chart no longer reads 18k companies + 30k contacts. Reports › Home and Home's report cards read every part in parallel. The report builder shows the report from its parts first, then reads the rest in the background ("Reading the rest…" chip). `ErrorBoundary` around the Reports page and each widget chart: a crash shows its message + Try again instead of a blank page. **Contracts in reports** (`agreement`): built like Clients › Contracts — contracts built on deals (tracking_contracts, active; a deal with them is told by them), deal terms + signed products, lone signed products (`contract_tracking_id` respected); shared figures in `clients/contractRows.ts` (dealContractFigures / linesContractFigures, ContractsBoard uses them too). New fields: Contract, Made from, Contract template, State (incl. In grace period), A year today (with increases), A year (ended: when they ended), Contract year running, Increase since year 1 %, Next increase % / on, Grace period (days), Paid, Next invoice / amount; Contract total = products only (matches Clients › Contracts). Signed products (`contract`): State, A year before the partner's cut, Contract year running. Default columns of a new contracts report updated. Links deal↔agreement go by `tracking_id`.
- Tags: DB (Base deals use the same tables: faster for its reps too); PORT? (src/base reports engine, if Base has one)
- Deploy: SQL applied; frontend

### 2026-11-13 00:55 · Enterprise · Proposals can carry the deal's contracts; the signed-contract view shows no services
- Files: src/components/pages/sales/trackings/TrackingDetail.tsx, src/components/pages/sales/sales/salesApi.ts, src/components/pages/sales/sales/SalesPage.css, src/components/pages/clients/SignedContractView.tsx
- What: **Proposals × contracts**: `ProposalLine.kind` can be `"contract"` (group = line = `tracking_contracts.id`; null = left out). The proposal editor lists the deal's contracts first (templates with `in_proposals = false` stay out); a contract picked in a proposal **leaves out by itself every product line it holds** (same catalogue product) — shown as "Already in <contract>", not saved as picked, back when the contract is taken out. Figures use the contract's total. Making a proposal main sets each contract in it `active` (counted on the deal) or not (`setMainProposal`), and excludes the held product lines as usual. Proposal documents (studio / generator) get each contract as one product line with its items as rows (deck rules see the held products). **Clients › Contracts › full view** (SignedContractView): no services anywhere (no "Services sold with it", no Services figure, no "Services billed", contract value list/discount without services).
- Tags: PORT? (src/base has its own TrackingDetail proposals: only if Base adds deal contracts)
- Deploy: frontend only

### 2026-11-12 18:10 · Enterprise · Home: report charts as cards, pick the stages of a pipeline, two-by-two on narrower screens
- Files: src/components/pages/homepage/HomePage.tsx / .css, consultancy/ConsultancyHome.tsx, sales/SalesHome.tsx / .css, sales/StagePick.tsx + .css (new), reports/HomeReports.tsx + .css (new), src/components/pages/sales/extras/ReportsHome.tsx (exports `compute`, `Widget`, `Res`, `WShow`), SalesReport.tsx (exports `TEMPLATES`, `fromSaved`)
- What: **Board items carry settings** (`BoardItem.cfg`, saved in `prefs.homeBoard`); `HomeSlot` gets `cfg` + `setCfg`, `renderSlots(slots, (key, slot) => …)`. **Pipeline by stage**: one dropdown (StagePick) for the pipeline and which of its stages to show (none = all; "Only" per stage; at least one stays on), per card, saved straight away (also outside Adjust). **Reports on Home**: new card `report` (dept/library section "Reports", page access `reports`): any saved report you can see or a ready-made one, showing one of its charts, its figures or its first rows — same maths as Reports › Home (`compute`), CRM read once per source and kept for the visit (15 min). Several report cards allowed; in Adjust the bar (≥400px) or the size menu ("Shows") switches what a card shows. **Responsive**: phone (<760px board) one column as before; new **two by two** below 980px board width (`duoLayout`: half / full width cards, reading order, shorter column first; the saved layout is untouched; no drag/resize there, add / remove / settings still work); 24 columns above.
- Tags: none (Enterprise home only; Base home has no board)
- Deploy: frontend only

### 2026-11-12 16:45 · Enterprise · Contracts list: centred columns, even spacing, nothing spills
Files: src/components/pages/clients/ContractsBoard.tsx, clients/ContractsBoard.css
What:
- Every column after Contract is centred, header and cells alike (like the Clients list).
- The widths are shares (fr) with a minimum each: Contract 1.7fr ≥190px; client / products ~1.2fr ≥140px; state 0.85fr; dates 0.75fr; figures 0.85fr. Column gap 16px. The default 9 columns fit at 1440px.
- Cells clip: long client names end in "…" and product tags wrap inside their column. The client logo's initials are centred.
Tags: none
Deploy: none

### 2026-11-12 16:30 · Enterprise · Clients header: the right-hand controls as one set
Files: src/components/pages/clients/ContractsBoard.css
What: The cards/list toggle, the as-of calendar, the Clients | Contracts switch and the Actions button are all 40px tall now (the switch's inner buttons 32px), share the same glass (12px radius, white 8% / 12% border) and sit 8px apart. Before, they were 40 / 46 / 46px with 18–28px gaps.
Tags: none
Deploy: none

### 2026-11-12 16:10 · Enterprise · Clients / Contracts "as of" any day (header calendar); Products column on Contracts
Files: src/components/framework/asOf.ts (new), pages/clients/ClientWorkspace.tsx, clients/ClientsPage.tsx, clients/ContractsBoard.tsx, clients/ContractsBoard.css, clients/SignedContractView.tsx, sales/extras/ContractView.tsx
What:
- framework/asOf.ts is a shared "as of" clock: getAsOf / setAsOf / useAsOf (useSyncExternalStore), nowMs(), todayIso().
- ClientWorkspace's helpers read it instead of the real clock: todayISO, runsAt, lineAnnual(Gross), contractYearOf, termOf, renewalOf and isActive. So does contractState in ContractView, and so do the Contracts board, the contract views and Clients' rows.
- The Clients page header has a calendar button (custom DatePicker). Picking a day shows Clients and Contracts — KPIs, rows, states, contract year and increase, next invoice, the pop-ups — as they stood that day.
  - Only what was signed by then is shown. A client counts as churned only if its churn date had come.
  - The button turns amber with "As of 15 Mar 2028"; × goes back to today, and leaving the page resets it.
  - The contracts cache isn't used or written while a day is picked.
- Contracts has a new "Products" field / column: the kinds of product a contract carries (multi-select; it filters from the header or the Filters panel), shown as chips. It replaces the old count and is in the default columns. Column widths were tightened.
Tags: PORT? (Base, if it wants an "as of" view)
Deploy: none

### 2026-11-12 15:40 · Enterprise · Contract pop-up: restyled, and everything editable in it
Files: src/components/pages/clients/SignedContractView.tsx, clients/ClientWorkspace.tsx, clients/ContractsBoard.tsx, sales/extras/ContractView.tsx, sales/extras/ContractTerms.css
What:
- Restyled: a calmer header, sections as cards, and an "Edit" button in the header.
- Editing a signed-products contract happens in place (an amber "Editing" badge, Cancel / Save changes). Closing with unsaved changes asks via ContractConfirm.
  - The contract: signed, starts, length, non-terminable, renewal / notice, invoicing, due days, contract No., currency, notes. A shared field is carried onto every product's editor.
  - Each product: status, billing, price, set-up fee, dates, length, yearly increase, renewal, partner's cut, notes.
  - The customer (legal name, VAT, address, country).
  - People: contact person, platform admin, billing contact (saved on every product).
  - The signatories (add / remove, which side), e-signature provider and ID, terms link.
- Saving writes the contract (onto its products and the deal's order form `contract_terms`), then each product that changed; each year's amount is rebuilt when price, term or increase change.
- ClientWorkspace's line and contract editors now use the same exported functions: contractEditValues / saveContractEditValues (with `extra` for more of the order form) and lineEditValues / saveLineEditValues (which also takes billing contact and notes). Behaviour is unchanged.
- A deal-built contract's view has Edit too: it opens the deal's ContractModal, and the list reads the contracts again after a save.
Tags: none
Deploy: none

### 2026-11-12 15:15 · Enterprise · Contracts › "A year": value with its rise, then the value before it + %
Files: src/components/pages/clients/ContractsBoard.tsx, clients/ContractsBoard.css
What: The "A year" cell is simpler now. The staircase and the next-rise date are gone. It shows this contract year's value with its increase in large, and under it — only when it rose this contract year — the value before that rise and a green "+5%" pill.
Tags: none
Deploy: none

### 2026-11-12 15:05 · Enterprise · Contracts › "A year": clearer increments
Files: src/components/pages/clients/ContractsBoard.tsx, clients/ContractsBoard.css
What: The "A year" cell now shows:
- this contract year's value;
- a green "↑ 5%" pill when it rose this contract year (vs the year before, not vs year 1);
- a tiny year-by-year staircase with the current year in green;
- "Year 2 of 3 · +5% 1 Mar 27" for when the next rise comes.
Hovering lists every year's value and rise. New row fields: yearVals (gross yearly value per contract year), stepNow, nextStep. The total column's note no longer carries a %.
Tags: none
Deploy: none

### 2026-11-12 14:55 · Enterprise · Detailed contract pop-up (near full screen); Clients | Contracts switch always open
Files: src/components/pages/clients/SignedContractView.tsx (new), clients/ContractsBoard.tsx, clients/ContractsBoard.css, clients/ClientWorkspace.tsx, clients/ClientsPage.tsx, sales/extras/ContractView.tsx, sales/extras/ContractTerms.css
What:
- ViewShell takes `wide`: the pop-up fills nearly the whole screen (up to 1820px), two columns, and goes to one column below 1360px.
- A contract made of signed products opens SignedContractView. LinesContractView is gone. It shows:
  - At a glance: value with list and discount, this year with the increase, signed / grace, starts, renews, services.
  - Year by year: calendar contract years, recurring, increase %, one-time, partner, net; the current year is highlighted.
  - Each product: price, list, discount %, value over the term, partner, set-up fee, start, Y1/Y2/Y3 chips with the % up, and the order form's price rows (list, discount, final).
  - The services sold with it (roles, days, discount).
  - Side column: terms (length, non-terminable, renewal and notice, yearly increase, invoicing and payment days, currency / VAT, services billing); customer (legal name, VAT, address, contact person, platform admin, billing contact); signed (signatories on both sides, e-sign provider and ID, signed document, terms link); notes.
  - It reads the deal's contract_terms when there is one.
- ClientWorkspace now also exports partnerCut, partnerTotal, firstYearOf, scheduleOf, periodsAYear and periodLabel.
- A deal contract (ContractView) opens wide too, with a new year-by-year table: list, increase, discounts, invoices that year, net.
- The Clients | Contracts switch is always open (icon + name), via `.cl-mtabs.is-open`. Projects' List | Canvas still opens on hover.
Tags: none
Deploy: none

### 2026-11-12 14:45 · Base · Integrations: Google Analytics (GA4)
- files: `pages/settings/Integrations.tsx`, `api/connectedAccounts.ts` (`syncAssets(id, what?)`), `requests/connected-accounts.index.ts.txt`, `sql/133_connected_google_analytics.sql` (new).
- **DB (133)**: `connected_assets.kind` + `ga_property`. Applied 2026-11-12.
- **Edge function `connected-accounts`** (deployed by Base, now v15): Google logins with service `analytics` (scope `…/auth/analytics.readonly`) read their GA4 properties (Admin API v1beta `accountSummaries`) and, per property, the last 28 days (Data API v1beta `runReport`: activeUsers, sessions, keyEvents + top 3 `sessionSourceMedium`), stored as `ga_property`. `assets_sync` takes `what: "gads" | "analytics"`.
- Front: **Google Analytics** moved from Coming soon to Available (provider google, service `analytics`; "Use here" on a linked Google account); property list with users / sessions / key events / top sources; "Re-read properties"; folding setup guide (enable Admin + Data APIs, analytics.readonly scope).
- tags: DB (133)
- deploy: written to the Mac · SQL applied · function deployed · user: enable the 2 APIs + scope, push

### 2026-11-12 14:35 · Enterprise · Contracts: the yearly value with its increments (contract year by year)
Files: src/components/pages/clients/ContractsBoard.tsx, clients/ContractsBoard.css, clients/ClientWorkspace.tsx
What:
- A deal contract's yearly value used to be total ÷ years (an average). It is now the current contract year's recurring value: that year's list price, with the yearly increments, less that year's discounts, without year 1's one-offs (`dealYearly()`). An ended contract shows its last year.
- Signed products (lines) already used lineAnnual (increments included).
- New on each row: `yearNo`, `incSoFar` (% since year 1) and `incNext` (% next contract year). For lines these are read on the price before the partner's cut (`lineAnnualGross`, now exported), so a cut that ends isn't counted as an increase.
- The "A year" column shows e.g. "Year 2 · +5% vs year 1" (green), "Year 1 · +5% from year 2", or "Year 3 · no increase". The total's note adds "· +5%".
- New fields: Increase vs year 1 (%) and Contract year. "A year" is now in the default columns.
Tags: none
Deploy: none

### 2026-11-12 14:05 · Enterprise · Ended / churned only → figures about them; Contracts scroll
Files: src/components/pages/clients/ClientWorkspace.tsx, clients/ClientsPage.tsx, clients/ContractsBoard.tsx, clients/ContractsBoard.css
What:
- The KPIs on top leave churned clients and ended contracts out of a mixed list, as before. When the filters or view list only those, the figures are about them, at what they were worth:
  - ClientWorkspace has a new `lineAnnualLast(l)`: a line's yearly value on its last running day (its ends_on, or its term's end).
  - ClientRow has new recurringLast / contractLast / productsLast, which the Clients KPIs use when only churned clients are shown.
  - Contract rows have a new `lastPerYear`, used by liveOf() when only ended contracts are shown; the Contracts card then reads "all ended".
  - Ended contracts show "X € a year · ended" instead of "one-time".
- The Contracts list (`.ccb`) scrolls under the header when it doesn't fit.
Tags: PORT? (Base Clients KPIs, if Base filters churned)
Deploy: none

### 2026-11-12 13:20 · Enterprise · Grace period counts everywhere; tickets from Inbox mail no longer vanish
Files: src/components/pages/clients/ClientWorkspace.tsx, clients/ClientsPage.tsx, clients/ContractsBoard.tsx, sales/extras/salesReportEngine.ts, homepage/shared/HomeTodo.tsx, sql/132_ticket_mail_manual.sql
What:
- Rule for the whole app: a signed product in its grace period (signed, start ahead) already counts.
  - `runsAt` (in ClientWorkspace) now counts it from its signing day. So do lineAnnual / lineAnnualGross and everything built on them: Clients' Recurring, a client card's Recurring, Contracts' yearly value, the CS ARR and the reports.
  - The exception is a renewal signed ahead of time: the same product, whose running line's term ends within 60 days of the new start. The old line keeps billing until then, so the two never add up.
  - The lines are registered per client with the new `noteLines()`, from Clients, Contracts, the client pop-up and the report engine.
- Tickets › Inbox › Create ticket said "Cannot coerce the result to a single JSON object". 116's BEFORE INSERT trigger ran before trg_set_tenant, so with no tenant mail_is_known() was false and the row was dropped.
  - Fixed in SQL 132 (already applied).
  - createTicket(…, { byHand }) sends `x-ticket-by-hand: 1`; it retries without the header if a proxy refuses it, and uses maybeSingle with a clear message if a row is still skipped.
Tags: PORT? (Base: runsAt grace rule and noteLines if Base has its own ClientWorkspace copy; createTicket byHand)
Deploy: SQL 132 applied

### 2026-11-12 13:05 · Enterprise · Contracts list as wide as the header; the tab switch closes after a pick
Files: src/components/pages/clients/ContractsBoard.css, clients/ClientsPage.tsx, projects/ProjectsPage.tsx
What: `.ccb` padding is now 0 14px, so the Contracts list and cards line up with the green header's edges, which sit 14px in from the page. The icon-only `.cl-mtabs` switch (Clients | Contracts, and Projects' List | Canvas) no longer stays open after a click. Picking a tab adds `.is-shut` until the pointer leaves, the button is blurred, and `:focus-within` only opens it for keyboard focus (`:focus-visible`).
Tags: none
Deploy: none

### 2026-11-12 12:55 · Enterprise · Contracts: the figures on top are customisable (like Clients)
Files: src/components/pages/clients/ContractsBoard.tsx
What: The Contracts KPIs use the Clients KPI system. Up to 6 cards (the sliders button opens the picker), and ⇄ on a card changes it or gives it a second figure (click the card to switch). They are saved as prefs.contractKpiSlots; the default is contracts, signed value, invoices in the next 90 days and renewing within 90 days. There are 17 figures, among them yearly value, invoices in the next 30/90 days, invoiced this year, next invoice, auto-renewing, in grace, not started, ended, clients with a contract, average value and length, products and discounts given. The figures follow the search and filters, and show skeletons until the data and prefs are read.
Tags: none (Enterprise only)
Deploy: none

### 2026-11-12 12:40 · Enterprise · Clients / Contracts load faster; Contracts get views, column order and header filters
Files: src/components/pages/clients/ClientsPage.tsx, clients/ContractsBoard.tsx, clients/ContractsBoard.css, clients/useClientsData.ts, companies/companiesApi.ts
What:
- Speed:
  - Clients used to read in four rounds, one after another: the clients, then the popup data, then companies (including up to 2000 "twin" companies per batch, only used for search), then the contract terms. The popup data now starts with the page, and its companies and terms are read together. The twin-company search runs afterwards without holding the page.
  - useClientsData keeps the last read per user in memory (CD_CACHE), and so does the client popup data (EXTRA_CACHE). A later visit to Clients or Projects draws at once and refreshes quietly.
  - ensureRenewalDeals runs once per fresh read, never on remembered data.
  - loadPrefs shares one read for 20 s across all its callers, and savePref keeps that copy current.
  - ContractsBoard reads trackings and websites in parallel (only for clients with contracts) and remembers its rows (CACHE).
- Contracts tab:
  - The "Any state" and "Renews first" Selects are gone. It now has a FilterBar (Filters + Views, saved as prefs.contractViews; the view is kept in localStorage np-contracts-view) and FilterChips.
  - 15 fields: contract, client, state, made from, length, paid, products, signed, starts, renews/ends, renews by itself, next invoice, its amount, total, a year.
  - The list's columns are the person's own (prefs.contractColumns), with a drag/hide/add editor opened from Actions › Columns when the Contracts tab is open. Every column header sorts and filters (ColumnHead), and with no sort the rows go renewing soonest first.
Tags: PORT? (Base: the prefs read sharing in companiesApi, if Base keeps its own copy)
Deploy: none (front-end only)

### 2026-11-12 12:15 · Enterprise · Projects list head: header shadow falls over it, Clients-style labels
Files: src/components/pages/projects/ProjectsPage.css
What: `.pj-sheet` sat at z-index 1 (same as the floating header's ::before), so its sticky column head painted a flat band over the header's shadow. It now sits at z-index 0, like the Clients sheet. The head has no rule or band and uses quiet 12px labels (no uppercase), the same as the Clients table head.
Tags: PORT? (Base Projects, if it uses the same sheet)
Deploy: none

### 2026-11-12 12:10 · Enterprise · Projects header = Clients header: search + Filters/Views in the bar, icon-only List/Canvas switch
Files: src/components/pages/projects/ProjectsPage.tsx, projects/ProjectsView.tsx, projects/ProjectsPage.css, clients/ContractsBoard.css
What: Projects now works like Clients. The search and the FilterBar (Filters + Views, saved as prefs "projectViews") are portaled into the dark header (`.cl-bar-tools`). The white row of Selects below it is gone (client / service / status / consultant / sort): those are fields in the Filters panel, and the column-header filters and sorts stay as they were (same np-projects-view). The subtitle is removed. List | Canvas uses the icon-only `.cl-mtabs` switch, which opens on hover; `data-on="2"` is a generic second-position rule in ContractsBoard.css. The header uses the same compact bar, title and KPI sizes as Clients, and keeps its shape while loading (skeleton tools and KPIs).
Tags: PORT? (Base Projects page, if it has the old filter row)
Deploy: none (front-end only)

### 2026-11-12 11:55 · Enterprise · Clients header: icon-only tab switch, no sort select, header keeps its shape while loading
Files: src/components/pages/clients/ClientsPage.tsx, clients/ContractsBoard.tsx, clients/ContractsBoard.css
What: The Clients | Contracts switch shows icons only; hovering (or focusing) it opens both names, growing leftwards over the tools (opaque, no layout jump). The "Most recent" sort Select is gone from the Clients tools (columns still sort from their headers). While the Clients page loads, the header no longer collapses: placeholder tools and KPI cards (shimmer, `.cx-skel`) keep the banner at full height. Contracts KPIs show no sub-line until loaded.
Tags: PORT? (Base: the loading skeleton for the Clients header, if Base's header collapses the same way)
Deploy: none (front-end only)

### 2026-11-12 10:30 · Enterprise · Clients › Contracts: tab switch on the right, client logos, cards / list
Files: src/components/pages/clients/ClientsPage.tsx, clients/ContractsBoard.tsx, clients/ContractsBoard.css
What: The Clients | Contracts switch moved to the right of the bar (white pill with icons), before the actions. The subtitles under the title are gone (just "Clients" / "Contracts"). The Contracts tab now shows each client's logo (CompanyLogo from the company website) and opens as cards by default (logo, state, compact timeline or progress, dates, next invoice, total), with a cards/list toggle (localStorage ccb.layout); the list rows show the logo too.
Tags: PORT? (Base has no Contracts tab; only port if Base adds one)
Deploy: none (front-end only)

### 2026-11-12 12:35 · Enterprise · Clients page: Clients | Contracts tabs, every contract in one list with a pop-up
- Files: src/components/pages/clients/ClientsPage.tsx, clients/ContractsBoard.tsx + .css (new); sales/extras/ContractView.tsx (new), ContractSummary.tsx (noTimeline prop), ContractTerms.css
- What: a Clients / Contracts switch in the Clients header (remembered, localStorage cl.tab). Contracts: KPIs (live contracts, signed value + a year, invoices due in the next 90 days, renewing in 90 days) and a list — search, state filter (Running / In grace period / Not started / Renewed / Ended), sort (renews first, biggest, signed latest, client) — of (1) contracts built on won deals (tracking_contracts: dates, next invoice, total) and (2) older contracts made of a client's signed products grouped by deal (client_products + trackings.contract_terms; skipped when that deal has a tracking contract). A click opens a read-only pop-up: deal contracts show dates (milestones + timeline), what it includes, its terms and the summary with the payment plan; older ones show dates and their products. Buttons: Open the deal (/sales?tracking=…) and Open the client (its workspace, focused on that contract). Esc closes.
- Tags: PORT? (Base has no contracts)
- Deploy: none

### 2026-11-12 12:10 · Enterprise · Sidebar: no scroll when pointing near the bottom
- Files: src/components/framework/AppLayout.css
- What: the glow that follows the pointer was a 220px layer (.rail::after) moved with the mouse; near the bottom it stuck out of the sidebar, and now that the sidebar scrolls that made a scrollbar appear. It is now painted as one of the sidebar's own background layers (radial-gradient at var(--gy)), so it can never overflow. Checked every 8px over the bottom 200px in all label modes.
- Tags: PORT? (Base has the same .rail::after glow if it adopts the scrolling sidebar)
- Deploy: none

### 2026-11-12 11:55 · Enterprise · Sidebar: labels beside the icons (wide sidebar), small icons with any labels, scrolls when zoomed in
- Files: src/components/framework/dockPrefs.ts (new), framework/Dock.tsx, framework/AppLayout.tsx, framework/AppLayout.css; pages/settings/SettingsPage.tsx + .css; pages/sales/sales/SalesPage.css, pages/management/ManagementPage.css, pages/clients/ClientsPage.css, pages/calendar/CalendarSettingsModal.css
- What: Menu labels is now a choice of three (Settings › Interface, with little pictures): on hover · under the icons · beside the icons (a wide fixed sidebar: 228px, 200px on windows ≤1440, 196/180 with small icons; Search shows its ⌘K, the account shows your name and email). Saved as prefs.dockLabelMode (profiles.dock_labels kept in step: true unless "hover"); helpers in dockPrefs.ts. Small icons no longer switch labels off (labels under small icons wrap to two lines). New Expand / Collapse button at the foot of the sidebar toggles the wide sidebar (back to what you had). Zoomed-in pages / short windows: the sidebar scrolls (thin scrollbar on hover) instead of squashing; the account ring no longer makes it scroll. Pages: Deals hero amount wraps under the count instead of "108…", Deals/Management hero cards take their narrow layout earlier with the wide sidebar, client cards min 290px — the calendar-settings `.cx-grid` !important rule leaked into the Clients page (cards 232px) and is now scoped to its month cards. Overrides in AppLayout.css are prefixed `html` so Base's identical .rail rules can't win by load order.
- Tags: PORT? (Base has its own Dock/AppLayout and the same leaky .cx-grid rule in its CalendarSettingsModal.css)
- Deploy: none (no SQL; prefs is jsonb)

### 2026-11-12 11:15 · Enterprise · Kernel: one session per tab — two accounts in two tabs (Base request)
- Files: src/components/api/supabase.ts; logout buttons → `signOut({ scope: "local" })` in src/components/framework/Dock.tsx, framework/SuperAdmin.tsx (act-as fallback), login/LoginPage.tsx (reset → back), pages/settings/SettingsPage.tsx, pages/superadmin/SuperAdminHome.tsx
- What: Base's `requests/supabase-tab-sessions.ts.txt`, applied and hardened. Each tab keeps its own session (sessionStorage); with "Keep me signed in" localStorage holds the remembered session, which only starts NEW tabs and is shared by tabs of the SAME user (freshest token); a tab never overwrites or removes another user's remembered session. Plus: the client's storageKey carries a per-page-load tag (`sb-<ref>-auth-token.tab-xxxx`) that the storage strips, so supabase-js's BroadcastChannel ("signed in/out in another tab") and its refresh lock stay inside the tab — otherwise tab 1 would still be told about tab 2's sign-in/out. Saved keys are unchanged (existing sessions keep working). The sign-in code verifier also goes to localStorage (reset / magic links open in a new tab). Deactivated-user sign-outs stay global.
- Tags: KERNEL · Base: your own Sign-out buttons in src/base still call signOut() (global) — switch them to scope "local".
- Deploy: none

### 2026-11-12 10:55 · Enterprise · Outlook: deleting a CRM meeting cancels it properly (no "Canceled:" copy left)
- Files: supabase/functions/outlook-meeting/index.ts (new, DEPLOYED v1), supabase/functions/outlook-sync/index.ts (same fix, NOT deployed — the Mac copy has other undeployed changes), src/components/api/outlookSync.ts, src/components/pages/sales/sales/salesApi.ts
- What: deleting a meeting now goes through the new outlook-meeting function: a meeting you organise with people invited is cancelled with Graph's /cancel (they're told, it leaves your calendar), anything else is deleted; then every item left in that mailbox with the same iCalUId (the "Canceled: …" copy Outlook drops when your own mailbox was also an attendee) is deleted, right away and again at ~3/11/26 s (EdgeRuntime.waitUntil). outlook-sync's delete is the fallback. When a meeting is synced, your own Outlook addresses (outlook-meeting › me: mail, UPN, aliases — cached) are never put on its attendee list, since your Outlook address can differ from your CRM email. Same two fixes are in the Mac copy of outlook-sync for its next deploy.
- Tags: PORT? (Base uses the same outlookSync.ts? check)
- Deploy: outlook-meeting deployed (verify_jwt on). No SQL.

### 2026-11-12 10:10 · Base · Request: two accounts in two tabs
- files: `requests/supabase-tab-sessions.ts.txt` (new) — request in §8 for `src/components/api/supabase.ts` (`smartStorage`) + logout `signOut({ scope: "local" })`.
- deploy: nothing deployed — Enterprise to apply.

### 2026-11-12 10:30 · Enterprise · Contract windows: near full screen, calmer colours, steps that fold; lost reason from the deals board
- Files: sales/extras/ContractTermsForm.tsx, ContractModal.tsx, ContractTerms.css; settings/ContractTemplates.tsx; sales/sales/SalesPage.tsx; sales/trackings/TrackingDetail.tsx
- What: the deal contract window and the contract-template editor now fill the screen (up to 1760px, 20px margins; 470px summary column). Sections are steps (ContractSteps + Sec id/summary): one open at a time, "Continue" opens the next, done ones fold to a one-line summary with a check; a saved contract/template opens with everything folded. Deal: Includes · Length · Signed/grace/start · Payment · Discounts · Invoicing+increments+renewal. Template: What it is · Lengths · Ways to pay · Grace · Invoicing · Increments · Renewal · Discounts. A "calm pass" block at the end of ContractTerms.css desaturates everything (soft tints, outlined selection instead of dark fills, white summary hero, softer timeline). Deals board/list: moving a deal into a loss phase (drag on the board, stage change, or bulk "Lost") now opens the same "Why was it lost?" window as the deal page (LossReasonModal exported from TrackingDetail; bulk asks once for all); the modal also picks up reasons that load after it opens.
- Tags: PORT? (Base's SalesPage board has the same gap on lost)
- Deploy: none

### 2026-11-12 09:40 · Enterprise · Contracts: signed → grace period → start, payment plan timeline, client page, custom confirms
- Files: sales/extras/contractsApi.ts, ContractPlan.tsx (new), ContractConfirm.tsx (new), ContractClientList.tsx (new), ContractSummary.tsx, ContractModal.tsx, ContractTermsForm.tsx, ContractTerms.css; settings/ContractTemplates.tsx; sales/trackings/TrackingDetail.tsx; clients/ClientWorkspace.tsx
- What: a contract now has a signing day and a grace period (data.signed, data.grace; template config.grace = default grace) — it starts at signed + grace unless a start is set by hand (contractDates()). Figures carry signed/graceDays, each invoice's covered period (from/to), and the renewal (invoice date, due, notice-by, until, estimated amount). New ContractPlan: a timeline (signed · grace hatched · start · paid periods · invoice pins · notice-by · renewal) + milestone chips + payment-plan table (sent / next / later + renewal invoice). Deal contract window: step 3 is Signed → Grace period → Starts boxes; summary shows the timeline and the payment plan. Deal calculator: empty Contracts group offers template tiles; contract cards show dates (signed/grace/starts/renews), a compact timeline and the next invoice. Client page › Contract tab: "Signed contracts" — each won deal's contract with state (in grace / running…), dates, timeline, products and its payment plan (loadContractsForDeals). Contract windows (template + deal): Esc / × / backdrop / Cancel with unsaved changes and Delete/Remove ask in our own dialog (no window.confirm); Esc closes the dialog first, leaves open pickers alone.
- Tags: PORT? (Base has no contracts)
- Deploy: none (no SQL — data lives in tracking_contracts.data / contract_templates.config jsonb)

### 2026-11-12 07:20 · Enterprise · Deal page cards: a minimum size when opened, room under the last thing
- Files: sales/trackings/TrackingDetail.tsx, sales/sales/SalesPage.css
- What: an opened deal card (not a headline, not collapsed) is never shorter than its minimum (DK_OPEN_MIN: activity 470px, calculator 360, probability 300, proposals 230, contacts/details 210, documents 170), or than all it holds when that's less; the saved layout is untouched. Fitting a card to its contents now counts the last item's bottom margin and keeps 18px (DK_FOOT) under it (Documents' drop zone touched the edge). Activity › Meeting: 8px between the meeting name and "What it's about" (the compose box had gap 0).
- Tags: PORT? (Base's deal page has the same board)
- Deploy: none

### 2026-11-12 07:05 · Enterprise · Deals list: row lines run edge to edge again
- Files: sales/sales/SalesPage.css
- What: the sticky "Deal" cell (.dz-who) and its header (.so-th-deal) have a white background that painted over the row's bottom hairline, so lines started at the Stage column. Both now draw the hairline themselves (none on the last row).
- Tags: PORT? (Base has the same sticky .dz-who rule in its SalesPage.css)
- Deploy: none

### 2026-11-12 10:30 · Enterprise · Contracts: redesigned template editor, catalog cards and the deal's contract window
- Files: sales/extras/ContractTermsForm.tsx, ContractSummary.tsx, ContractModal.tsx, ContractTerms.css, contractsApi.ts; settings/ContractTemplates.tsx; sales/trackings/TrackingDetail.tsx
- What: Settings › Catalog › Contracts cards now show a length ladder with discounts, ways to pay (default starred), invoicing/increments/renewal/fee facts. Template editor: lengths as cards, ways to pay as tiles (toggle, early-payment %, star = default), invoicing as a timeline, increments with a year-by-year bar preview, nicer named-discount rows; live preview on a sample price with an "Every option" matrix (lengths × ways to pay, click to preview). Deal contract window: total pill in the header, numbered steps (includes · length tiles · start · payment tiles · discounts), product cards showing the calculator rows ("10 − 5 incl. = 5 users × 15"), quick-add product chips, fee as its own card, "Fine-tune the terms" fold for invoicing/increments/renewal, clickable option matrix in the summary. Deal calculator contract cards: term/payment chips with discounts, savings, invoice track and next invoice. contractsApi: itemFigure returns calculator rows; new pricingMatrix/termKey.
- Tags: PORT? (Base has no contracts)
- Deploy: none (UI only, no SQL)

### 2026-11-11 18:00 · Enterprise · Won deals: boss / admins / managers can edit them ("Edit anyway")
- Files: src/components/pages/sales/trackings/TrackingDetail.tsx, sales/sales/SalesPage.css
- What: a won deal stays read-only, but next to its "Won" badge a boss, an admin, any `*_manager` (or a superadmin) gets "Edit anyway": it unlocks everything `wonLock` guards (name, phases & dates, close estimates, Details, calculator lines, contracts) while the deal stays won; "Editing a won deal · lock" locks it again (also on leaving the deal or a status change). Lost deals were never locked.
- Tags: PORT? (src/base deal page if it locks won deals)
- Deploy: front only.

### 2026-11-11 17:30 · Enterprise · Contracts, phase 1: contract templates in the catalogue + contracts in the deal calculator
- Files: sql/131_contracts.sql (new, applied), src/components/pages/sales/extras/contractsApi.ts + ContractTermsForm.tsx + ContractSummary.tsx + ContractModal.tsx + ContractTerms.css (new), src/components/pages/settings/ContractTemplates.tsx (new), CatalogPage.tsx, src/components/pages/sales/trackings/TrackingDetail.tsx, src/components/pages/clients/ClientWorkspace.tsx
- What: **Settings › Catalog › Contracts** (tab next to Products / Services): templates with lengths in days/months/years each with its discount, renewal (period + notice), ways to pay (upfront / yearly / 6-monthly / quarterly / monthly, each on/off + early-payment discount, one default), invoicing (N days before it starts/renews, due in N days), yearly increments (% or €, "none if paid upfront"), named commercial discounts (% or €/yr, on by default or not), a fee of its own, products it may include; live preview on a sample price. **Deal › Calculator**: new "Contracts" group above Products (+ Add contract from a template or from scratch; cards with length · payment · products · total / year 1); the contract window holds products priced by their own calculator inputs (tier + inputs, no product discounts/term/increments), its terms (length chips, start date, payment choice…) and the summary (total, list → discounts, each year, invoice dates incl. prepayment and the renewal invoice). Contracts count in the deal's totals (year 1 or whole term by the revenue view). Maths in `contractFigures()` (duration % → payment % → commercial, increments waived when upfront and set so). **Clients › contract card**: services no longer shown or counted (scope, years, services note) — they belong to Services/Projects.
- Next (phase 2): handoff from the deal's contracts, Billing "to bill" from the contract (prepayment dates) instead of licences, reports/pipeline values reading contracts.
- Tags: **DB**, PORT? (src/base catalogue / deal calculator)
- Deploy: 131 applied.

### 2026-11-11 13:40 · Base · Integrations: Google Ads
- files: `pages/settings/Integrations.tsx`, `api/connectedAccounts.ts`, `requests/connected-accounts.index.ts.txt`, `sql/130_connected_google_ads.sql` (new).
- **DB (130)**: `connected_assets.kind` + `gads_customer`. Applied 2026-11-11.
- **Edge function `connected-accounts`** (deployed by Base, now v14): Google logins with service `gads` (scope `…/auth/adwords`) read their Google Ads accounts via Google Ads API **v26** (`customers:listAccessibleCustomers` + GAQL `customer` and last-30-days `metrics.cost_micros / clicks / impressions / conversions`), stored as `gads_customer` (extra: currency, manager, test, cost_30d, clicks_30d, impressions_30d, conversions_30d); "Re-read accounts". Needs secret `GOOGLE_ADS_DEVELOPER_TOKEN` (+ optional `GOOGLE_ADS_LOGIN_CUSTOMER_ID`). Also: Remove on a WhatsApp system-user account no longer revokes that token's app permissions.
- Front: **Google Ads** moved from Coming soon to Available (provider google, service `gads`; "Use here" on a linked Google account adds it); accounts list with spend / clicks / conversions; folding setup guide (developer token, enable API, adwords scope, secrets).
- tags: DB (130)
- deploy: written to the Mac · SQL applied · function deployed · user: developer token secret + push

### 2026-11-11 13:05 · Base · Integrations: errors fade, apps you have look quieter
- files: `pages/settings/Integrations.tsx` / `.css`.
- An error under an app ("The sign-in window was closed", …) clears itself after ~9 s and as soon as any account gets connected. In **Available**, apps you already have (count badge) are desaturated and dimmed; full colour on hover / when open.
- deploy: front only.

### 2026-11-11 13:40 · Enterprise · Upsell / cross-sell pipelines ↔ client upsells (one shared id)
- Files: sql/129_expansion_pipelines.sql (new), src/components/pages/settings/pipelineApi.ts, PipelinePage.tsx / .css, src/components/pages/clients/useClientsData.ts, ClientsPage.tsx / .css
- What: Settings › Pipelines: two new switches next to Renewals — **Upsell** / **Cross-sell** (one per pipeline; pill in the bar); marking one links the client deals already in it (`expansion_backfill`). DB does the linking (works from any page/import): a deal created in / moved into such a pipeline for a company that is a client → a `client_upsells` row (motion, title = deal name, value = its products per year, status proposal/won/lost, owner = deal owner); an upsell / cross-sell created in Clients or Customer success → its deal in the first pipeline of that kind (first open phase, its product, owner as deal owner) and `deal_id` set. Then the deal leads: won/lost/reopened, renamed, products → value, owner. Upsell editor: Upsell | Cross-sell choice (locked once it has a deal) + a line saying where its deal goes; cards show "Cross-sell"; the CS matrix marks a product they already have as upsell, a new one as cross-sell. `convertUpsellToDeal` prefers the pipeline of its kind.
- Tags: **DB**, PORT? (src/base clients upsells: `motion` defaults to upsell, nothing breaks)
- Deploy: SQL 129 for the user to run in the SQL editor (apply_migration timed out on a confirmation).

### 2026-11-11 12:45 · Base · Integrations: one WhatsApp form (access token + account ID)
- files: `pages/settings/Integrations.tsx` / `.css`.
- The "account ID" field on a Meta sign-in card is gone (that token can never read WhatsApp accounts); the card points to the single form, now "Connect with an access token": the API-setup token to try it (~24 h) or a system user's permanent token. (`wa_add` stays in the function, unused by the UI.)
- deploy: front only.

### 2026-11-11 12:30 · Base · Integrations: WhatsApp with a system-user token
- files: `pages/settings/Integrations.tsx` / `.css`, `api/connectedAccounts.ts` (`connectWhatsAppToken`), `requests/connected-accounts.index.ts.txt`.
- **Edge function `connected-accounts`** (deployed by Base, now v13): action `wa_token { token, wabaId }` — a system-user token of the business (Business settings › System users; WhatsApp account assigned, whatsapp_business_management + _messaging) is checked with Meta, stored server-side as a `meta` account `whatsapp:<waba>` with services [whatsapp], numbers read + app subscribed. Reason: Facebook Login for Business configurations don't offer WhatsApp accounts as an asset, so the sign-in token can't read the WhatsApp account. Known gap: "Remove" on such an account calls DELETE /me/permissions (would revoke the system user's app permissions) — to skip for `scopes = system_user` in the next function change.
- Front: WhatsApp panel → fold "Connect with a system user token" (4 steps + token / account ID form; open while no number is connected).
- deploy: written to the Mac · function deployed · user to push

### 2026-11-11 11:05 · Base · Integrations: WhatsApp account by ID + tidier panel
- files: `pages/settings/Integrations.tsx` / `.css`, `api/connectedAccounts.ts` (`addWhatsAppAccount`), `requests/connected-accounts.index.ts.txt`.
- **Edge function `connected-accounts`** (deployed by Base, now v12): action `wa_add { id, wabaId }` — reads a WhatsApp Business account's numbers by its ID with the Meta login's token (Meta's test WhatsApp account isn't owned by the login's business, so discovery finds nothing); such accounts are kept on every re-read (`extra.manual`).
- Front: a WhatsApp card with no numbers shows "Paste the WhatsApp Business account ID" + Add. Setup guides now fold away in a "How to set it up" row (open only when sign-in isn't set up yet); the "second Facebook login" hint is gone.
- deploy: written to the Mac · function deployed · user to push

### 2026-11-11 11:40 · Enterprise · Management settings redesigned + notifications for new handoffs
- Files: sql/128_handoff_alerts.sql (new, applied), src/components/pages/management/HandoffAlertsSettings.tsx + .css (new), ManagementPage.tsx, src/components/pages/calendar/CalendarSettingsModal.tsx / .css, src/components/pages/homepage/HomePage.tsx
- What: **Management › Settings** is one fixed-size window (1240×860 max) with the sections down a dark side rail — Notifications · Working hours · Billing cutoffs · Security — and a white header (title + what it's for) over a scrolling body; no more modal resizing per tab, content glued to the header or clipped bottoms (calendar mode of CalendarSettingsModal unchanged: the new shell is `managementMode` only). **Notifications**: "Every handoff" + "Only handoffs going to <service pipeline>" (the pipelines sales hands over to, with where they come from), people as chips + "+ Add someone" (custom Select); autosaves to `billing_settings.handoff_notify`. DB trigger notifies them on each new handoff (`handoff_new`, body "<destination> · <value> €"; the sender isn't told; never blocks a handoff). Home bell: "handed over a won deal", Projects tab, opens Management › Incoming. Class prefix `hfa-` (`.ha-*` is taken by HomePage.css).
- Tags: **DB**, PORT? (src/base management settings if it has the same modal)
- Deploy: 128 applied.

### 2026-11-11 10:50 · Base · Integrations: sign-in popup no longer renews the session; 401 → renew once
- files: `api/connectedAccounts.ts`.
- The sign-in popup (it loads the app at /settings) now stops Supabase's auto-refresh before closing, so two windows don't renew the same session at once ("Refresh Token Not Found" → "Not authenticated" seen on nextcrm.atebiz.com). Calls to `connected-accounts` that get 401 renew the session once and retry; otherwise "Your session ended — reload the page and sign in again."
- deploy: front only.

### 2026-11-11 10:30 · Base · Integrations: WhatsApp Business (Cloud API) + collapsed account cards + ⓘ "What it does"
- files: `pages/settings/Integrations.tsx` / `.css`, `api/connectedAccounts.ts` (`sendWhatsApp`, `listWhatsAppMessages`), `requests/connected-accounts.index.ts.txt`, `requests/whatsapp-webhook.index.ts.txt` (new), `sql/127_whatsapp.sql` (new).
- **DB (127)**: `connected_assets.kind` + `whatsapp_number` (external_id = phone_number_id; extra waba_id / display_phone_number / quality_rating / status); new `whatsapp_messages` (in / out per number, status, error, payload; RLS: the number's owner reads; written only by edge functions). Applied 2026-11-11.
- **Edge function `connected-accounts`** (deployed by Base, now v10): Meta logins with service `whatsapp` read the WhatsApp Business accounts the login shares (`debug_token` granular scopes, else the businesses' own) → their numbers, and subscribe the app to each (`/{waba}/subscribed_apps`); new action `wa_send { assetId, to, text | template }` (stores the message as `out`).
- **New edge function `whatsapp-webhook`** (verify_jwt **false**; deployed by Base, v1): Meta's GET check against secret `WHATSAPP_VERIFY_TOKEN`; POST checked with `X-Hub-Signature-256` (META_APP_SECRET); incoming messages → `whatsapp_messages` (in), statuses update sent / delivered / read / failed. Enterprise: it's yours to adopt — matching is by `connected_assets` (kind whatsapp_number).
- Front: **WhatsApp Business** moved from Coming soon to Available (same Meta app; `VITE_META_CONFIG_ID` must include WhatsApp accounts). Its account card lists the numbers, a "Send a test" (hello_world template or free text inside 24 h) and the latest messages. Setup guide (use case, number, webhook URL + verify token, configuration).
- UX (all apps): account cards start **collapsed** (name, one-line summary, status) and expand smoothly; a just-connected one opens. "What it does" section removed → an **ⓘ next to the app name** shows it on hover / focus, animated.
- tags: DB (127) · new edge function
- deploy: written to the Mac · SQL applied · both functions deployed · user: set WHATSAPP_VERIFY_TOKEN, Meta webhook, commit/push

### 2026-11-10 16:55 · Enterprise · Reports: owned reports shared with people
- Files: sql/126_report_sharing.sql (new), src/components/pages/sales/extras/ReportShare.tsx (new), SalesReport.tsx / .css, src/components/pages/homepage/HomePage.tsx
- What: a report has one owner. The report bar's share button (build and view) opens "Share this report": the owner, "Everyone in the team" (the old `shared`), and People — add anyone (custom Select), each "Can view" / "Can edit" / "Make owner" (hands it over; you stay as editor) / "Remove". Applies at once for a saved report (saved with it for a new one). Only the owner changes it (others see it read-only; DB guard trigger enforces it). People who can edit save in place; viewers save a copy (a copy starts unshared). Sidebar: "· team + 2", "· shared with 3", "· from Marta · can edit". Notifications: whoever is added / made owner gets `report_shared` / `report_owner` (Home bell, new "Reports" tab) that opens `/reports?report=<id>`. Before 126 is run: only the team switch works and the menu says so.
- Tags: **DB**, PORT? (src/base has no Reports page)
- Deploy: SQL 126 for the user to run in the SQL editor (apply_migration timed out on a confirmation).

### 2026-11-10 17:00 · Base · Integrations: Mailrelay (e-mail marketing, API key)
- files: `pages/settings/Integrations.tsx` / `.css`, `api/connectedAccounts.ts` (`connectMailrelay`), `requests/connected-accounts.index.ts.txt`, `sql/125_connected_mailrelay.sql` (new).
- **DB (125)**: `connected_accounts.provider` + `mailrelay`; `connected_assets.kind` + `mailrelay_group`. Applied 2026-11-10.
- **Edge function `connected-accounts` v7** (deployed by Base): action `connect_key { provider: "mailrelay", account, apiKey }` — address normalised to `<name>.ipzmarketing.com` (only Mailrelay hosts), key checked with `GET /api/v1/ping` (header `X-AUTH-TOKEN`), stored in `connected_account_tokens.access_token` (service role only; `token` refuses to return it), account email = the address; groups read into `connected_assets` (`/api/v1/groups`, subscribers count when given). `check` pings; `assets_sync` re-reads groups.
- Front: **Mailrelay** in Available (no sign-in window): the panel has a form — Account address (`yourcompany` + `.ipzmarketing.com`) + API key (hidden, Show) → Connect; a 3-step "where to find the key" guide; accounts show their groups, Check now, Re-read groups, Remove; "Add another account" opens the form again.
- tags: DB (125)
- deploy: written to the Mac · SQL applied · edge function v7 deployed · user to commit/push

### 2026-11-10 14:30 · Base · Integrations: LinkedIn (profile now, company pages when approved) — restored (an Enterprise write dropped it)
- files: `pages/settings/Integrations.tsx`, `api/connectedAccounts.ts`, `requests/connected-accounts.index.ts.txt`, `sql/124_connected_linkedin.sql` (new).
- **DB (124)**: `connected_accounts.provider` + `linkedin`; `connected_assets.kind` + `linkedin_org`. Applied 2026-11-10.
- **Edge function `connected-accounts` v6**: provider `linkedin` — code → token (no PKCE), `/v2/userinfo`, company pages via `/rest/organizationAcls` + `/rest/organizations/{id}` (LinkedIn-Version 202610), refresh only if LinkedIn gives one, disconnect revokes. Secrets `LINKEDIN_CLIENT_ID` / `_SECRET` (+ optional `LINKEDIN_PAGES_*`).
- Front: LinkedIn in Available; `VITE_LINKEDIN_CLIENT_ID`, `VITE_LINKEDIN_PAGES=1` (+ `VITE_LINKEDIN_PAGES_CLIENT_ID`); setup guide. "LinkedIn Ads" stays in Coming soon.
- tags: DB (124)

### 2026-11-10 16:10 · Enterprise · Deal contract: grace period (signed on one day, starts on another)
- Files: src/components/pages/sales/trackings/HandoffClientForm.tsx / .css, sales/sales/salesApi.ts, sales/trackings/TrackingDetail.tsx, clients/ClientWorkspace.tsx / .css
- What: the contract panel's "Dates & term" has 4 boxes: Sign date · **Grace period** (− N months +) · Contract start · Term. The grace moves the start (sign date + N months; changing the sign date moves the start with it); picking a start by hand sets the grace it makes (or "N days" when it isn't whole months); "Start on the sign date" clears it. A note under them: "Signed X → starts Y — the term, contract years, yearly prices and renewal count from the start". `ContractTerms.graceMonths` (new, optional; `contractStart` stays the source of truth and is saved only when it differs from the sign date). Handoff: the client's new signed products get `start_date` = the contract start (was the sign date). Client page contract card: subtitle "Signed … · 3-month grace", status "Grace period · starts …" until it starts, and a "Starts" fact with the grace chip in the order form.
- Tags: PORT? (src/base contract panel if it has Dates & term)
- Deploy: front only.

### 2026-11-10 15:30 · Enterprise · Reports: a customizable Home first
- Files: src/components/pages/sales/extras/ReportsHome.tsx + ReportsHome.css (new), SalesReport.tsx
- What: Reports now opens on **Home** (tabs Home | New report; the hero's "New report" and every "back" go there / to the starts). Home = "Jump back in" chips (your 6 latest reports) + a board of widgets, each read live from a saved report (yours or shared with you) or a ready-made one: **its figures**, **one of its charts** or **its first rows** (3/6/10, the report's sort), with the report's own rules and period. "Customize": add (report + what to show), drag to reorder, width ⅓ / ½ / whole, change what it shows, remove, Reset. Kept per user in `profiles.prefs.reports_home` ({v:1, widgets}); with nothing saved yet a starter board (your latest report's figures + first charts, else ready-made ones). Each part of the CRM is read once for all its widgets (loadCrmData cache); "Refresh" reads again. Widgets compute synchronously per report period (setReportPeriod), then reset to the default.
- Tags: PORT? (src/base has no Reports page)
- Deploy: front only.

### 2026-11-10 14:45 · Enterprise · Clients: one start / renewal rule everywhere (contract dates count, not only projects)
- Files: src/components/pages/clients/ClientWorkspace.tsx, ClientsPage.tsx, src/components/pages/sales/extras/salesReportEngine.ts
- What: new exports in ClientWorkspace — `lineStartOf(l, ct)` (start → signing → the contract's start → its sign date), `termWith(l, ct)` (a product's term filled in from its contract's years / auto-renew when it has none) and `renewalOf(l, ct)` (own term → contract's term → a subscription's yearly anniversary). Client page: "Client since" (Company card + facts) and "First kick-off" (shown as "Started" with no projects) now count signed products and contracts, not only projects — 26 licence-only clients showed them empty; "Next renewal" uses the contract when the product has no term ("no term on file" before); a product row's term, Signed, Starts, Term, Renews fall back to its contract. Clients list: renewal + "Client since" read the contracts' terms (trackings.contract_terms loaded with the lines); Customer success's `csRenewalOf` is now `renewalOf`. Reports: client Next renewal / Contract starts / First signed use the same fallbacks.
- Tags: PORT? (src/base clients: "Client since" from projects only)
- Deploy: front only.

### 2026-11-10 13:55 · Base · Integrations: Meta (Facebook + Instagram + Ads in one sign-in), Facebook and Instagram separately
- files: `pages/settings/Integrations.tsx` / `.css`, `api/connectedAccounts.ts`, `requests/connected-accounts.index.ts.txt`, `sql/123_connected_meta.sql` (new).
- **DB (123)**: `connected_accounts.provider` may be `meta`; new `connected_assets` (Facebook pages / Instagram professional accounts / ad accounts a Meta login reaches; RLS own select) + `connected_asset_tokens` (page tokens, service role only). Applied 2026-11-10 (the Supabase migration is named `121_connected_meta`; renumbered to 123 because Enterprise took 121/122 meanwhile).
- **Edge function `connected-accounts` v5** (deployed by Base): provider `meta` — Facebook Login code → long-lived user token (≈60 days, no refresh: "Check now" verifies, signing in again renews), reads `/me/accounts` (pages + linked `instagram_business_account`) and `/me/adaccounts`, stores them with page tokens; new action `assets_sync`; disconnect revokes (`DELETE /me/permissions`). Graph API v26.0. Secrets `META_APP_ID`, `META_APP_SECRET`.
- Front: Available now has **Meta** (asks facebook + instagram + ads), **Facebook** (pages only) and **Instagram** (IG only) — one Meta login shows under each app it was granted for; "Use here" re-asks (auth_type=rerequest). Account cards list the pages / Instagram accounts (@user, followers) / ad accounts with pictures; "Re-read pages". `VITE_META_APP_ID` (+ optional `VITE_META_CONFIG_ID` for Facebook Login for Business configurations). Meta setup guide in the panel until the App ID exists. Meta and Instagram left Coming soon; Messenger stays there.
- tags: DB (123)
- deploy: written to the Mac · SQL applied · edge function deployed · user to commit

### 2026-11-10 14:20 · Enterprise · Clients: an upsell inside an existing contract (not a contract of its own)
- Files: sql/122_upsell_in_contract.sql, src/components/pages/clients/ClientWorkspace.tsx, ClientsPage.tsx, src/components/pages/sales/sales/salesApi.ts
- What: a signed product's contract is `contract_tracking_id || tracking_id` (`contractKeyOf`). Three ways in: (1) a contract card (a deal's own products) has "Upsell into… <contract>" → all its products join that contract and the upsell deal stops counting as a contract (also when it had an order form); (2) editing a signed product: "Contract" = its own / Upsell into <contract> (back to its own too); (3) "Add product" by hand: "Contract" = a contract of its own / Upsell into <contract> (`saveClientProducts` takes `contractTrackingId`). In the contract: its dates, term and renewal come from its own products; an upsell counts from the contract year it started in (`yearOffsetOf`), shows in the scope as "Upsell · <deal> · signed <date>", and the product row says "upsell in <contract>". Customer success renewals follow the contract the product is in.
- Tags: **DB**, PORT? (src/base clients if it groups contracts by deal)
- Deploy: 122 applied.

### 2026-11-10 13:40 · Enterprise · Clients: change a signed product's deal-calculator values (with its own right)
- Files: src/components/framework/pageAccess.tsx, src/components/pages/clients/ClientWorkspace.tsx/.css
- What: new client editing right **"Deal calculator"** (`ClientEditAction` "valuation", Settings › Client page › Editing rights, default: managers; bosses / superadmins always) — who may change the calculator figures a signed product was valued with on its deal. Client › Contracts › Signed products: a product that came from a deal and whose catalogue product has a calculator shows a calculator button (beside edit). It opens the deal's own LineCalcModal on that deal's tracking_products line (tier, calculator values, commitment, term, increases, partner): "Apply" saves it on the deal (`updateTrackingProduct`) and reprices the client's line like the handover does (`lineBreakdown`: price, quantity, period, term, schedule, breakdown rows / years / partnerYears, `breakdown.revalued` = when) — the line says "revalued <date>" and a note shows the new first-year figure. Same product twice on one deal: the line's place among its twins picks the deal line. Actions column 100px when the button shows (`.cw-pt.has-calc`).
- Tags: PORT? (src/base Settings › Editing rights + client products if Base has calculators)
- Deploy: frontend only.

### 2026-11-10 12:50 · Base · Integrations: one Google sign-in links Gmail and Google Calendar
- files: `pages/settings/Integrations.tsx` / `.css`, `api/connectedAccounts.ts`.
- Connecting Gmail or Google Calendar now asks for both (mail + calendar) in one consent, so the account shows under both apps (Outlook already did both). A Google account linked for only one of them shows in the other app's panel with "Use here" — it re-asks consent for that address only (`login_hint`, no account picker).
- `addAccount(provider, services, { loginHint })`.
- First real Gmail account connected 2026-11-10 (mail + calendar, refresh token stored).
- deploy: written to the Mac · user to commit

### 2026-11-10 13:00 · Enterprise · Deal Details: Yes / No fields redesigned
- Files: src/components/pages/sales/extras/FieldInput.tsx, TrackingFields.css
- What: the yes/no custom fields (Details card on a deal, New deal form) were a small grey pill narrower than every other box. Now as wide and tall (40px) as the other controls, two halves with a ✓ / ✕ sign: Yes picked = green, No picked = white with red, nothing picked = not answered (clicking the picked one again clears it, hinted in its tooltip). Classes `.tfi-yn button.is-yes / .is-no`.
- Tags: PORT? (src/base has its own FieldInput if the Base deals use custom fields)
- Deploy: frontend only.

### 2026-11-10 12:40 · Enterprise · Clients: churn on a future date, the calendar no longer closes the churn form, rows keep their place
- Files: sql/121_client_churn_end.sql, src/components/pages/clients/ClientWorkspace.tsx/.css, useClientsData.ts, ClientsPage.tsx
- What: (1) the error "client_products_status_chk": marking churned + "stop its running products" wrote status 'churned' to client_products, which the check refuses → now 'cancelled' (and the check also allows paused / ended, offered by the product status picker). (2) The churn date has no max any more: a later day is the contract's end — "Contract ends on", "Stays active until then and turns churned on that day", button "Churn on that day"; the client stays **active** until then (status 'churned' + future churned_at in the DB; useClientsData maps it to active until the day), chip "Leaving" (list) / "Leaves 15 Jan" in amber, menu shows "On <date> (contract end) · change" and "Active — keep them: cancel the churn"; its running products get `ends_on` = that day and `isActive()` stops counting them from then (121). Active again clears ends_on. (3) Changing month in the date picker closed the churn form: its outside-click ignored `.dp-layer` but not `.dp-pop` → fixed. (4) Rows keep their place after changing the status (`stay` map in ClientList, until the list is filtered / sorted / searched again) instead of the churned one jumping to the bottom.
- Tags: **DB**, PORT? (src/base clients if it has the status picker)
- Deploy: 121 applied.

### 2026-11-09 23:30 · Enterprise · List column headers: sort + filter menu on every column, centred columns
- Files: src/components/framework/ColumnHead.tsx + ColumnHead.css (new); pages/sales/sales/SalesPage.tsx/.css (deals list), pages/contacts/ContactsPage.tsx/.css, pages/companies/CompaniesPage.tsx/.css, pages/clients/ClientsPage.tsx/.css (list layout), pages/projects/ProjectsView.tsx + ProjectsPage.css
- What: clicking any column header opens a menu (portalled, placed under the header): **Sort** (A→Z / Z→A, smallest / largest, oldest / newest; "keep the current sort and sort by this next") and **Show**: tick the values to keep for select / multi fields (search, Select all, "Only these N" after a search, "No value", a count per value when the rows are loaded), min / max for figures (the list's lowest / highest as hints), presets + from / to for dates, "contains" + has a value / empty for text, all / yes / no for booleans. A column can filter on several fields (Deals › Stage: status, pipeline, stage; Potential value / Expected close; Projects › Dates: kick-off and end…). It writes the list's view (`FView` conds with id `h:<field>:…` and `view.sort`), so header picks show as chips, combine with the Filters panel, survive reloads and are **saved with views**; in server mode (contacts / companies) they go to the RPC like any condition. Header filters always combine with "and". Deals keep their own sort codes for the built-in columns (`sorts` prop) and every other column now sorts by its field (`applyView` on `dview.sort` when it isn't a `~code`); the old header range popover (SalesRanges) is gone from the header (the Filters panel ranges stay). New deal fields for the plain columns that had none: phaseProb, repClose, mgrClose, coLegal, coVat, ctPosition, ctAll. Projects got a stored view (`np-projects-view`) for its headers + FilterChips; the toolbar sort reads "By a column" when a header sort is on. Every column but the first (the record itself) is centred — header label and cells — on all five lists; the sort arrows hang to the right of a centred label.
- Tags: PORT? (src/base lists use the same CompaniesPage engine: copy framework/ColumnHead.* and swap SortHead for ColumnHead with the column's field)
- Deploy: frontend only.

### 2026-11-09 22:10 · Base · Integrations: three lists + detail that pushes the rest; account facts; Google setup guide
- files: `pages/settings/Integrations.tsx` / `.css`, `api/connectedAccounts.ts`, `sql/120_my_outlook_connection.sql` (new).
- Layout: three lists side by side — **Connected** (apps you linked, N accounts, status dot) · **Available** (Gmail, Google Calendar, Outlook) · **Coming soon** (12, requested ones ticked). Clicking an app opens a detail panel right after its list: it grows 0 → 440px and pushes the other lists right (they get narrower); Esc / × closes. Connected app → every account with Connected on, Last active, Last mail read (cs_mailbox_sync / ticket_mailboxes), Used for, status, Check now (edge `check`), Remove; then Add another account. Google, while `VITE_GOOGLE_CLIENT_ID` is missing → an 8-step setup guide with copyable origins / redirect URI. Coming soon → what it will do + Notify me. New account: logo flies from the panel into the Connected list.
- `connectedAccounts.ts`: `checkAccount`, `myOutlookConnection` (RPC), `lastMailReads`; list now reads `updated_at`.
- tags: DB (120)
- deploy: written to the Mac · SQL 120 applied 2026-11-09 · user to commit

### 2026-11-09 21:20 · Base · Integrations redesigned (brand cards) + edge function connected-accounts deployed
- files: `pages/settings/Integrations.tsx` / `.css`, `pages/settings/brandIcons.ts`, `requests/connected-accounts.index.ts.txt`.
- New layout, top to bottom: **Connected** (one brand-tinted card per account: logo, app, address, Mail / Calendar chips, status dot, remove on hover) · **Available** (Gmail, Google Calendar, Outlook as big cards in their brand colour, button "Connect Outlook" / "Add another account", "N connected" badge) · **Coming soon** (light tiles, click to request — bell / tick). Search moved into the header. The logo still flies into its new card on connect.
- Real Outlook and LinkedIn marks (Simple Icons v9.21, CC0 — the last release that had them).
- **Edge function `connected-accounts` deployed by Base** (v1, verify_jwt on) from `requests/connected-accounts.index.ts.txt` — a new function, no existing one touched. Extra Outlook accounts work now (MS secrets exist). Gmail / Google Calendar still need `VITE_GOOGLE_CLIENT_ID` (front) + `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (Supabase secrets). §8 request updated: Enterprise only has to adopt the source into `supabase/functions/` if it wants it there.
- deploy: written to the Mac · edge function deployed · user to commit

### 2026-11-09 16:10 · Base · Integrations in two columns: Connected (left) · Add an app (right)
- files: `pages/settings/Integrations.tsx` / `.css`.
- Left panel "Connected" (sticky): one compact row per account and app (logo, address, app · Mail / Calendar, status dot; remove appears on hover, with Remove / Keep). Empty state when nothing is linked.
- Right panel "Add an app": search, "Available now" (Gmail, Google Calendar, Outlook — Connect / Another, "N connected" badge, errors inline) and "Coming soon" (Notify me) as compact rows in a 2–3 column grid.
- Connecting flies the app's logo from the right row into its new row on the left (Web Animations clone, arc + scale), and the new row lands with a green flash.
- deploy: written to the Mac · user to commit

### 2026-11-09 15:30 · Base · Integrations: real Gmail / Google Calendar / Outlook accounts, several each, real logos
- files: `api/connectedAccounts.ts` (new), `pages/settings/Integrations.tsx` / `.css`, `pages/settings/brandIcons.ts` (new), `pages/settings/SettingsPage.tsx`, `BaseApp.tsx`, `sql/119_connected_accounts.sql` (new), `requests/connected-accounts.index.ts.txt` (new — edge function for Enterprise to deploy, see §8).
- Mail & calendar cards (Gmail, Google Calendar, Microsoft Outlook) list each connected account (address, Mail / Calendar, remove with confirm) and "Add another account". Sign-in opens in a popup (PKCE, `prompt=select_account`), comes back to `/settings?state=acc.…`, caught by `connectedAccounts.ts` (imported in BaseApp so the popup closes itself); the code goes to the edge function `connected-accounts`, which stores the account. The first Outlook is still the existing connection (calendar + mail in one go); more Outlooks go to `connected_accounts`. No invoice wording here any more — Billing will pick from the connected accounts later.
- Logos: Simple Icons path data (CC0) in `brandIcons.ts` for Gmail, Google Calendar, WhatsApp, Messenger, Meta, Instagram, TikTok, Google Ads, YouTube, X, Google Analytics, Google. Outlook and LinkedIn aren't in Simple Icons → lettered tile.
- Until SQL 119, the edge function and `VITE_GOOGLE_CLIENT_ID` exist, Gmail / Google Calendar show "Needs setup" and Add is off; nothing breaks.
- tags: DB (119) · IDEA→ENT (multi-account mail for Enterprise too)
- deploy: written to the Mac · SQL 119 applied in Supabase 2026-11-09 · edge function: request in §8 · user to commit

### 2026-11-09 14:15 · Base · Settings: Integrations is its own page (Outlook moved out of Interface)
- New `pages/settings/Integrations.tsx` / `.css` (prefix `.ig-`), view `"integrations"` in `SettingsPage.tsx`, its own tile in "Just you" next to Interface. Groups: Mail & calendar (Outlook — live: calendar sync + mailbox for invoices, same handlers as before; Gmail, Google Calendar), Messaging (WhatsApp Business, Messenger & Instagram DMs), Social & ads (Meta, LinkedIn, TikTok, Google Ads, YouTube, X), Website & analytics (Google Analytics, Google Business Profile, your website forms). Not-yet-built apps show "Soon" + "Notify me" (remembered in localStorage `next.base.integrations.want`) and a "What it brings" pop-up.
- Interface keeps only menu labels + toolbar order (tile text updated). Coming back from Microsoft now opens Integrations instead of Interface.

### 2026-11-09 14:10 · Enterprise · Summoned colleagues: "Not billable" option, and a popup on accepting it
- Files: src/components/pages/calendar/BookingModal.tsx/.css, InviteBillAsk.tsx/.css, invitesApi.ts, InvitesTray.tsx
- What: People step, per summoned colleague on client work (any role): "I set it" (a figure) / "They decide" (a suggestion) / **"Not billable"** (= I set it at 0, the figure field hides; "They see it when they accept"). Picking "I set it" again from 0 puts back the entry's figure. Accepting any invite to client work (`project_id` or `client_id`) now always opens the billing popup (`asksBill`): they choose ("they"), or see what the organiser set — the figure, or "Not billable for you" (new `.iba-fixed.is-free`); title "<organiser> set what you bill". The tray card says "Not billable for you — <organiser> set it" on client work. Internal time still accepts straight away. No DB change (bill_mode stays fixed|they; 0 = not billable).
- Tags: PORT? (src/base calendar has the same invites if it was ported from 115)
- Deploy: frontend only.

### 2026-11-09 02:40 · Enterprise · Calendar: client and company logos in the meeting pickers
- Files: src/components/pages/calendar/BookingModal.tsx, SalesCalendar.tsx, SalesCalendar.css
- What: Log work / meeting wizard › "Client & project": the client list and the chosen client show the company logo (`ClientLogo` from ClientWorkspace, from the company's website; initials until it loads) instead of two letters. Sales calendar › New meeting: the Company picker (and "Link to a company") shows each company's logo in the list and in the closed field (`Picker` prop `logos`, `.sc-pick-co` / `.sc-pick-logo`).
- Tags: PORT? (src/base/pages/calendar has the same BookingModal client list)
- Deploy: frontend only.

### 2026-11-09 02:15 · Base · Products & Services: collapse and delete buttons apart
- `pages/settings/BaseCatalog.css`: `.bc-hd-tools` gets a 14px gap and a thin divider between the collapse (chevron) and delete buttons on an open product card.

### 2026-11-09 02:15 · Enterprise · Build project: the whole team is notified
- Files: sql/118_project_team_alerts.sql, src/components/pages/homepage/HomePage.tsx, HomePage.css
- What: when a project is created (Incoming › Build project) everyone on its team gets a notification in the Home bell (live, through the existing user_alerts realtime): "<who> put you on a new project · <Client> · <service> · Kick-off <date>". Someone added later to an existing project's team gets "added you to the project". The person who builds it isn't notified about themselves. New "Projects" tab in the notifications window, folder icon in teal (`.hn-item.is-proj`); clicking opens the client's page (`/clients?client=…`).
- Tags: **DB**, PORT? (Base's home bell would need the same kinds: project_new / project_added, ref_type project)
- Deploy: 118 applied; frontend only otherwise.

### 2026-11-09 01:50 · Enterprise · Number fields: you can type 0, 0.5, 1.50 as you mean them
- Files: src/components/framework/NumInput.tsx (new); every `<input type="number">` in src/components (96 fields, 30 files: LineCalcModal, Catalog, Handoff forms, IncomingConvertModal (Build project), Billing, Bonus plan, Calendar settings, CS editor / CsFlow, Companies, Contacts, Marketing, Proposal templates, Superadmin…) now `<NumInput type="number" …>`; ClientWorkspace's yearly-increase field (text, `inc ? String(inc) : ""`) too.
- What: fields that show 0 as empty (`value={n === 0 ? "" : n}`, `n || ""`) wiped the "0" typed before "0.5", and text fields that turn the text into a number lost "0." / "1.50". NumInput shows exactly what's typed while the field has the focus (onChange still fires on every key as before), shows the parent's value again only if it really differs (clamped / rounded) and on blur. Same props as <input>; type="number" kept (CSS on `input[type="number"]` unchanged). A text NumInput takes a comma as the decimal point and steps with ↑ / ↓. Time fields, postal codes, phone extensions and string-state decimal text fields left as they were.
- Tags: **PORT?** — src/base has ~77 `<input type="number">` with the same patterns: copy framework/NumInput.tsx and swap the tags.
- Deploy: frontend only.

### 2026-11-09 01:45 · Base · Products & Services: smooth expand, no "+ Product / + Service" in the columns
- New `pages/settings/Smooth.tsx`: a wrapper that glides its own height (ResizeObserver, 0.5s ease-out) whenever its content changes size; clips overflow only while moving so shadows stay.
- `BaseCatalog.tsx`: each product (row ↔ open card) sits in `<Smooth>`, so opening and folding grows/shrinks instead of jumping; the column headers lose their "+ Product" / "+ Service" buttons (the top-right "New" does it; empty columns still show "Add your first …").
- `BaseServices.tsx`: the service row's steps unfold inside `<Smooth>`. `BaseCatalog.css`: `.bc-smooth`, softer fade (no slide) for the opening card and the steps.

### 2026-11-09 00:50 · Base · Organization: Add button appears as you type; more room for people
- `pages/settings/OrgSteps.tsx`: `NewLine` (new department) — the hint text under it is gone (only errors show there); the "Add" button is hidden until something is typed, then slides/pops in (`.os-new-go.is-shown`).
- `OrgSteps.css`: step 2 (People) — the people list gets the space (min 220px, grows); the "Pages it opens / Its levels" card is capped at 30% of the panel and scrolls on its own (thin scrollbar, fade at the bottom).

### 2026-11-08 14:20 · Base · Growth restyled to the app's look (Billing / Deals)
- `pages/growth/GrowthPage.tsx` / `.css` only. The first version had its own minimal style; now it uses the Base visual language: Billing's dark green sticky header (`.gr-head`, same gradient, dots and sheen) with the pill switch (icons; a divider between Attract and Keep; Customers shows the at-risk count), glass brand switch, Preview chip, emerald "New campaign".
- KPI cards = Billing's `.bz-kpi` (coloured icon tile, count badge, 34px figure, area spark, share bar) on Overview, Ads (new row: spent, leads from ads, cost per lead, return) and Customers (Healthy / Watch / At risk, click to filter). Chips with dot + count, tables with the `#f7fbf9` uppercase head, pastel square avatars and status pills. Side panels get the invoice modal's dark header; AI blocks and the wallet are dark green cards. Full page width, `padding: 14px 2.6rem` like Billing.

### 2026-11-08 13:50 · Base · Growth: Marketing + Customer health on one page (clean redesign, mock)
- New `pages/growth/GrowthPage.tsx` / `.css` (prefix `.gr-`), route **`/growth`**. One tab bar: Overview · Attract (Campaigns, Ads, Website) · Keep (Customers, Follow-ups); `?s=` picks the section. Light, minimal design: white blocks, one action per block, details in a right side panel. All sample data ("Preview" chip) — nothing sent, paid or published.
  - Overview: 4 KPIs, "Needs you" list, where leads come from, one AI idea. Campaigns: list → panel (reach, likes, reposts, comments, DMs, demo clicks, funnel, by channel, AI advice); "New campaign" = 4-step studio (what → where → budget → AI-generated posts → Launch). Ads: wallet + ad accounts. Website: describe → generate → publish. Customers: health counts + list → panel with AI summary of e-mails/WhatsApp, mood, next step. Follow-ups: sequences on/off + step editor; rule: a reply from anyone at the client stops it.
- `BaseApp.tsx`: `/growth` opens with Marketing **or** Customer health access; `/marketing` → `/growth`, `/success` and `/health` → `/growth?s=customers`. The old Base Marketing (`contacts/ContactExport` MarketingPage) and Customer health (`clients/ClientsPage` CustomerSuccessPage) are no longer routed in Base (files kept).
- `framework/Dock.tsx`: one "Growth" item (megaphone) instead of Marketing + Health; items take an optional `also` page key. `pageAccess.tsx` / `OrgSteps.tsx`: labels "Growth · Marketing" / "Growth · Customers".

### 2026-11-07 21:10 · Base · Marketing + Customer health in Base (synced with Enterprise), Marketing mock: Studio, Ads, Results, Website
- **Sync from Enterprise** (copies, Base import paths): `pages/contacts/ContactExport.tsx` / `.css` (MarketingPage: overview, e-mail, social, calendar, audiences — as Enterprise today), `pages/clients/ClientsPage.tsx` (the CUSTOMER SUCCESS section to the end replaced with Enterprise's; Base's own part above kept: HeadFilter, Orbit), `ClientsPage.css`, `useClientsData.ts` (cs-engine, campaigns, flows), `CsFlow.tsx` / `.css` (new), `framework/LinkPopover.tsx` / `.css` (new). Needs the same SQL as Enterprise (17, 64, 108, 114) — shared DB.
- `BaseApp.tsx`: routes `/marketing` (page "marketing") and `/success` (page "success"; `/health` → `/success`). `framework/Dock.tsx`: Marketing (megaphone) and Health (heart) items. `framework/pageAccess.tsx`: "Customer health" label/hint; Marketing hint. `pages/settings/OrgSteps.tsx`: both pages offered per department / person. Customer success page titled "Customer health" in Base.
- `pages/marketing/MarketingLab.tsx` + `.css` (new, prefix `.ml-`, **mock — sample data, nothing sent/paid/published**): extra Marketing tabs **Studio** (one sentence → campaign on every channel: copy, visuals, calendar, budget split, expected reach/leads/CPL, "Launch everything"; agents: community manager, designer, copywriter, ads optimiser), **Ads** (wallet paid from Next, ad accounts Meta/Instagram/Google/LinkedIn/TikTok, running ads with pause), **Results** (reach, likes, reposts, comments, DMs, demo clicks; funnel post → client; per campaign; AI advice with Apply), **Website** (generate the site from Products & Services, style, pages, publish). `AccountSwitch` (brands / client accounts) in the header; `LeadStrip` (where leads come from) on Overview and Results.
- **IDEA→ENT**: Studio / Ads / Results / Website and the account switch could go to Enterprise Marketing too once they are real.
- Deploy: files written to the Mac and committed.

### 2026-11-07 09:40 · Enterprise · GDPR: only e-mail from people in the CRM is read, stored or shown
- Files: sql/116_mail_known_only.sql, sql/117_purge_unknown_mail.sql, supabase/functions/outlook-sync/index.ts, src/components/api/outlookSync.ts, src/components/pages/homepage/shared/HomeTodo.tsx, HomeShared.css
- What: one check in the database, `mail_is_known(tenant, email)`: known = a contact, a colleague (profiles), a company's e-mail, a client's own contact list, or the domain of a company (website / e-mail) or of a contact linked to a company (public domains like gmail.com only by exact address; linkedin.com & co. from a website field never count). Enforced in three places: (1) a BEFORE INSERT trigger on `ticket_mail_messages` drops any message whose sender (in) / recipients (out) aren't known — whatever code stores it; same for `tracking_tasks` with source 'email'; (2) a restrictive RLS policy hides stored mail whose people are no longer in the CRM (a contact / company removed) — client Emails tab, contact profile, desk Inbox, home, exports all read through it; (3) outlook-sync's `handleIncoming` asks `mail_is_known` first and skips the message entirely (no rules, no ticket, no rule hits), counted as `unknown` → the desk's sync note says "N left out: not in the CRM". Desk › Mail settings › Mailboxes shows a GDPR note. CS scans (cs-engine) already only log mail matched to a client's contacts. Konsolidator: 208 of 272 stored messages stay visible; 64 (newsletters / SaaS notifications) hidden — 117 deletes them.
- Tags: **DB**, PORT? (src/base/pages/homepage/shared/HomeTodo.tsx has the same Mailboxes tab text; the DB part already covers Base)
- Deploy: 116 applied. 117 to run in the SQL editor. outlook-sync source changed in the repo but **not redeployed** (the database already enforces it; deploy with `supabase functions deploy outlook-sync` to get the cleaner skip and the counter — note this also ships the committed CS changes since v23).

### 2026-11-07 09:10 · Enterprise · CS editor: step explanations in the left step list
- Files: src/components/pages/clients/ClientsPage.tsx, ClientsPage.css
- What: the explanation of each step no longer sits above the centre panel; the open step in the left list expands to show it (cs5-st-more) with an "Explain this step" button. Hover on any step shows the same text.
- Tags: PORT? no (Enterprise CS editor only)
- Deploy: none (frontend only)

### 2026-11-06 15:40 · Enterprise · CS editor: saved as you go; closing always asks
- Files: src/components/pages/clients/ClientsPage.tsx, ClientsPage.css (v5.3)
- What: every change in the campaign/sequence editor is saved ~1 s later (`persist` → `saveCsSequence`, a new one gets its id on the first save; `onAutoSaved` keeps the list in step without a flash). A draft (unsent campaign / sequence that's off) saves anything; something live (sent campaign / sequence that's on) only saves complete changes — otherwise the header says why it's held. Header badge: Saving… / Saved hh:mm / Not saved: why. ×, Esc, backdrop and the menu's Close open "Close the campaign/sequence?" (Keep editing / Close; Esc again = keep editing); Close waits for the last save.
- Tags: none
- Deploy: frontend only.

### 2026-11-06 15:25 · Enterprise · No native dropdowns left; CS day-by-day: small case pills, no day strip
- Files: src/components/pages/contacts/LinkedInCapture.tsx + ContactsPage.css, superadmin/SuperAdminCreate.tsx, SuperAdminHome.tsx, SuperAdmin.css, settings/ProposalTemplateEditor.tsx/.css, clients/ClientsPage.tsx/.css, clients/CsFlow.tsx/.css
- What: every `<select>` / `<datalist>` in src/components now uses `framework/Select` (LinkedIn capture: country, company, sector; superadmin: company filter, role; proposal editor: "Show only when" field; CS blueprint attachments: PDF form fields + font; team mailbox: known mailboxes as chips under the input). Rule: never the browser's own dropdown (the only `<select>` left is inside the HTML snippet ApiForms generates for clients' websites). CS "See it day by day": the cases are small pills ("Replies", "No open → Opens"…), the day strip is gone.
- Tags: PORT? (Base has its own copies of some of these pages)
- Deploy: frontend only.

### 2026-11-06 15:05 · Enterprise · CS editor: Back/Next under the steps, no summary line; replies count per client
- Files: src/components/pages/clients/ClientsPage.tsx, ClientsPage.css (v5.2), CsFlow.tsx
- What: the header loses its summary line (name only). Next / Send now / Save and Back sit at the foot of the left step list (icons only under 1100px). Checks say it plainly: the whole client counts — one reply from anyone at it is a reply ("Someone replies" / "Opened, no reply" / "Nobody opens it"). The engine already decided per client (all e-mails of that step for the client; `cs_mark_replies` by client) — no engine change.
- Tags: none
- Deploy: frontend only.

### 2026-11-06 14:45 · Enterprise · Calendar: who decides what an invitee bills + what the Outlook invite shows
- Files: src/components/pages/calendar/invitesApi.ts, InvitesTray.tsx, BookingModal.tsx/.css, CalendarPage.tsx, InviteBillAsk.tsx/.css (new), src/components/pages/homepage/HomePage.tsx, src/components/api/outlookSync.ts, sql/115_invite_bill_mode.sql
- What: summoning a colleague on client work: "I set it" (fixed figure) or "They decide" (figure = suggestion). Accepting an invite to billable work (calendar tray or Home notifications) opens `InviteBillAsk`: shows the fixed figure, or asks theirs (stepper, the service's min unit); `answerInvite(..., bill)` writes it on their entries and invites (one answer covers a series; later series dates keep it via `alert_invite`). Pending invites follow the organiser's later changes of figure/mode. Booking review step: "In the Outlook invite" chips (type of work, client, project, phase, tasks, role, billable time, client people, team, notes) → `calendar_entries.outlook_hide`; default hides billable; your last choice is remembered (`profiles.prefs.outlook_hide`); `syncCalendarEntry` leaves those out of the event body.
- Tags: DB · PORT? (Base calendar/invites have their own copies)
- Deploy: SQL 115 applied (bill_mode, alert_invite, outlook_hide). Frontend.

### 2026-11-06 14:20 · Enterprise · CS flow: dates without weekday names
- Files: src/components/pages/clients/CsFlow.tsx
- What: dates read "4 Jan" (no weekday) in the cards and the day-by-day view; the day strip shows the month only on its first day and on the 1st.
- Tags: none
- Deploy: frontend only.

### 2026-11-06 14:00 · Enterprise · CS editor: no footer, actions in the header, steps on the left
- Files: src/components/pages/clients/ClientsPage.tsx, ClientsPage.css (v5.1 block), CsFlow.css
- What: footer removed. Header: One-time / Recurring and "How it works" as icon buttons whose label opens on hover; "⋯" menu (Save as draft / Save, keep it off / Save and switch on / Cancel, with the status note); Back and Next as icon buttons (Next's label on hover); last step: "Send now to N people" / "Save". The steps run down a left column (196–224px; numbers only under 1100px) with the status note under them. Scrollbars hidden (still scroll) in the side list, steps, hover card, day strip and form. Path names wrap instead of being cut.
- Tags: none
- Deploy: frontend only.

### 2026-11-06 13:40 · Enterprise · CS flow: example calendar from 1 January + clearer cards
- Files: src/components/pages/clients/CsFlow.tsx, CsFlow.css, ClientsPage.tsx, ClientsPage.css
- What: Steps step has "Build the steps" / "See it day by day". The day-by-day view (`CsFlowCalendar`, `flowStories`) plays one client through the flow from an example day 0 = 1 January (a sent campaign: its real send day): one case per way the checks go (replies / opens, no reply / doesn't open), a strip of days (waits shaded) and a dated agenda (e-mails, waits, outcomes, tasks with due day, end). Builder cards show the date first ("Mon 4 Jan · Day 3"), the wait in words inside the card ("Sent [3] days after the step before / the check decides / they reply"), checks say the day they decide, paths "Any day until…" / "On…".
- Tags: none
- Deploy: frontend only.

### 2026-11-06 13:10 · Enterprise · CS flow: every step says its day (and date for campaigns)
- Files: src/components/pages/clients/CsFlow.tsx, CsFlow.css, ClientsPage.tsx
- What: `flowDays(nodes)` works out when each step happens from day 0 (a range when it depends on a reply: replied path = any time up to the check's end). Each card shows "Day N" (campaigns also the date: sent date, or today if sent now); checks say the day they decide; paths say "From day N" / "Any time up to day N"; tasks show their due day; the Steps tab sums "over/up to N days".
- Tags: none
- Deploy: frontend only.

### 2026-11-06 12:40 · Enterprise · CS campaign/sequence editor v5: steps, timeline, field cards, on/off list
- Files: src/components/pages/clients/ClientsPage.tsx, ClientsPage.css (`.cs5*` block at the end), CsFlow.tsx, CsFlow.css, useClientsData.ts, supabase/functions/cs-engine/index.ts
- What: the editor is one step at a time (Audience · Timing (recurring) · Steps · Delivery) with Back/Next; slim header; the flow is a timeline (tiles on a rail, wait pills, "+" between steps, add-step menu); task title/notes use `ChipField` (fields as cards, stored as {{key}}); `FIELD_CHIP`/`FIELD_GROUPS` now live in CsFlow.tsx. Right list narrower (300–340px): people count per client with a hover card of its addresses, Clients/E-mails switch, search, on/off switches. New `audience.exclude_emails` (lower case): csTo leaves them out; cs-engine v3 never sends to them.
- Tags: PORT? (Base has no CS sequences — skip unless it gets them)
- Deploy: edge function cs-engine v3 (verify_jwt false). No SQL.

### 2026-11-06 21:15 · Enterprise · CS: company contacts count as client contacts
- Files: src/components/pages/clients/ClientsPage.tsx, supabase/functions/cs-engine/index.ts
- What: Customer success used only `clients.contacts` (jsonb) for recipients, so clients whose people live in Companies › Contacts showed "No e-mail on file". Now each client's own list + its company's contacts (company_contacts → contacts with e-mail), deduped by e-mail, in the CS page and in the engine (recipients, {{first_name}}).
- Tags: PORT? (Base CS page, if it lists recipients)
- Deploy: edge function cs-engine v2 (verify_jwt false). No SQL.

### 2026-11-06 10:10 · Base · Products & Services: unit beside the price
- `pages/settings/BaseCatalog.css`, `NewWalkthrough.css`: "/ year", "/ month"… sit to the right of the price, not below.

### 2026-11-06 10:05 · Base · Products can be paid weekly
- `pages/settings/catalogApi.ts`: `billing_period` may be `"weekly"` (no DB constraint on it).
- `pages/settings/BaseCatalog.tsx` / `.css`: billing switch Weekly · Monthly · Yearly · One time; "/ week" unit and "Weekly" tag.
- `pages/settings/NewWalkthrough.tsx` / `.css`: "How is it paid?" adds Every week (2 × 2 options).
- `pages/sales/sales/salesApi.ts`: `lineBreakdown` counts a weekly line × 52 a year ("x 52 weeks x N years").
- **IDEA→ENT**: Enterprise reads `products.billing_period`; a weekly product there would be counted as yearly unless it learns "weekly" too.
- Deploy: files written to the Mac and committed.

### 2026-11-06 10:40 · Enterprise · Customer success: sequences with branches (opened / replied), tasks, e-mail tracking, cs-engine function, Send now asked twice
- **Files:** `src/components/pages/clients/CsFlow.tsx` + `.css` (new), `ClientsPage.tsx/.css`, `useClientsData.ts`, `supabase/functions/cs-engine/index.ts` (new, deployed v1), `sql/114_cs_flows.sql` (written, not applied).
- **What:** the CS sequence/campaign editor's steps are a tree: E-mail, "Wait & check" (wait N days, then lanes Replied · Opened, no reply · Didn't open; a reply is taken as soon as it's seen), Task (for the client's owners / main owner / sender / a person, due in N days), End; a lane carries on with the steps after the check. One-time campaigns can have follow-ups too. Per e-mail step: sent / opened / clicked / replied; clients waiting at each step. Every e-mail is tracked (1×1 pixel + links through cs-engine `?t=o|c`), replies = a client e-mail read from people's mailboxes or the team mailbox (CS Iberia) after ours (`cs_mark_replies`). "Send now" opens a 2-step confirm and the server requires `confirm: <id>`. All CS e-mail now goes through the new **cs-engine** function (moved from outlook-sync, which keeps its old copy unused); old straight sequences keep working (read as a tree).
- **Tags:** PORT? Base has its own CS page (no sequences engine).
- **Deploy:** SQL 114 applied 2026-11-06 (hourly job → cs-engine). M365: the sender needs "Full Access" on the team mailbox to read its replies.

### 2026-11-06 07:45 · Enterprise · Website forms you build (Settings › APIs), account manager star, 2 phones from Companies, full filter chips
- **Files:** `src/components/pages/settings/ApiForms.tsx` (new), `ApiSettings.tsx/.css`, `src/components/pages/companies/CompaniesPage.tsx/.css`, `companiesApi.ts`, `supabase/functions/manage-users/index.ts` (v19 deployed), `sql/113_account_manager.sql` (written, not applied yet).
- **What:** Settings › APIs › **Website forms**: each workspace builds its forms — question, name it's sent as, where it lands (contact/company column, own field, a new field made there, or notes), required — and gets the code with the key inside (ready-made HTML form, JS for an existing form, a note for the web developer); form keys keep `settings.public_key` (they only add leads) so the code can be copied any time; `settings.fields` drives `/crm/leads` (missing required → 400 `{ missing }`). Import keys (full) separate, shown once. Companies: Visibility chips get a ☆ — the starred person is the **account manager** (`is_manager`); list column + filter + sort "Account manager"; the old custom field is migrated by SQL 113. New contact from a company: Telephone + Mobile like Contacts. Filter chips show every value and wrap (no "+2", no 380px cut); in the filter panel picked values come first.
- **Tags:** PORT? Base FilterChips/fxSummary + NewContactInline (same "+2" / one phone); Base has no APIs page.
- **Deploy:** SQL 113 applied 2026-11-06 (12,559 companies got their starred account manager). Edge function done.

### 2026-11-06 07:40 · Base · Products & Services: pro rows + walkthrough for new ones
- `pages/settings/BaseCatalog.css`: rows restyled — gradient hairline border in the item's colour, soft glow, glossy tile, sheen on hover, round chevron that fills on hover; a mini picture per row (`.bc-row-viz`): a product's tiers as a price ladder, a service's steps as a track (sized by % when billed by step).
- `pages/settings/NewWalkthrough.tsx` + `.css` (new, prefix `.wk-`): "+ Product" / "+ Service" / New menu / empty page open a walkthrough. Product: name & kind → how it's paid (monthly / yearly / one time) → price (one price or tiers) → preview & create (`saveProduct`). Service: name → steps → how it's billed → price (+ % per step, split evenly) → preview & create (`saveBaseService`). "Skip the walkthrough" / × / Esc hands what's filled in to the usual editor (new product card / service pop-up).
- `pages/settings/BaseCatalog.tsx`, `BaseServices.tsx`: wiring + row pictures.
- Deploy: files written to the Mac; user to commit.

### 2026-11-06 07:00 · Base · Products & Services: two columns, list rows that open
- `pages/settings/BaseCatalog.tsx` / `.css`: Products on the left, Services on the right, each with its own "+ Product" / "+ Service". Every item is a row of the same height (tile, name, kind / billing / tiers or steps tags, price or price range + unit); click a product to open it into the editing card (collapses back with the arrow; stays open while unsaved; new ones open).
- `pages/settings/BaseServices.tsx`: `ServiceCard` is a row that opens to show its steps and an "Edit service" button (the pop-up as before).
- Deploy: files written to the Mac; user to commit.

### 2026-11-06 06:40 · Base · Organization chart: departments in their colours
- `pages/settings/OrgSteps.css`: each department in the chart takes its own colour (edge, tint and count); a default colour on `.oc-dept` was overriding it.
- Deploy: file written to the Mac; user to commit.

### 2026-11-06 06:30 · Base · Organization chart left to right
- `pages/settings/OrgSteps.tsx` / `.css`: the chart on the right reads left to right (`.ht-node` / `.ht-kids` connectors): Company → its departments, each with how many people (no avatars); a department → who reports to whom. Centred in its box, still shrinks to fit.
- Deploy: files written to the Mac; user to commit.

### 2026-11-06 06:15 · Base · Organization: managers lead their department; only the lists scroll; simpler New user
- `pages/settings/OrgSteps.tsx` / `.css`: a department's two levels are always listed even when they are built-in ones (e.g. "Consultancy manager" was hidden). Picking "<Dept> manager" for someone makes everyone else in the department report to them (`profiles.manager_id`); someone moved into a department reports to its manager. Levels: the department's two + Boss on top, the rest behind a toggle that opens and closes ("Show fewer"). Only the department and people lists scroll (header, add rows and pages card stay); room at the bottom of every panel (`.st-org-steps` no page padding).
- `pages/settings/NewUserModal.tsx`: no Birthday and no Social security number; "Bank account (IBAN)" label (payload keeps the keys, empty).
- Deploy: files written to the Mac; user to commit.

### 2026-11-06 05:55 · Base · Organization fits the page; back + superadmin crown in the Departments panel
- `pages/settings/OrgSteps.tsx` / `.css`: no sideways scroll — the columns share the width and the chart scales itself down to fit its box. The page has no header any more: the back arrow and the superadmin crown sit in the Departments panel's header (`onBack`, `corner` props). Fix: the levels made for a department now take its name (they were named after its key, e.g. "consultancy"); Brazo's 7 such levels renamed in the DB, and its 6 consultants moved from the built-in "Consultant" to "Consultancy".
- `framework/SuperAdmin.tsx`: `SuperAdminSwitch({ compact })` — a small crown button (`.st-sa-crown`), nothing for non-superadmins.
- `pages/settings/SettingsPage.tsx`: Organization = just `<OrgSteps onBack corner={<SuperAdminSwitch compact />} />`.
- Deploy: files written to the Mac; user to commit.

### 2026-11-06 05:10 · Enterprise · Settings › APIs: website demo form → companies & contacts (CRM import API)
- **Files:** `src/components/pages/settings/ApiSettings.tsx` + `.css` (new), `src/components/pages/settings/SettingsPage.tsx`, `supabase/functions/manage-users/index.ts` (v17 deployed), `sql/111_crm_import_api.sql`, `sql/112_company_fields_light_refresh.sql` (both applied).
- **What:** new Settings › Your company › **APIs** (bosses, managers, CRM leads): lead keys (`scope crm`: "Website form" = only `POST /crm/leads`, or "Full import" = also `/crm/companies`, `/crm/contacts`; source, type tags, people to assign, allowed websites), the demo form's field map with "Create the fields", how to connect it (URL, JSON, fetch, curl) and the endpoints; the client documents keys + endpoints moved here from Settings › Clients (it now has an "API access" pointer). Edge function: `/api/crm/leads` finds the company by name or e-mail domain (not free mail) and the contact by e-mail, creates or fills in, links them, merges multi-choice fields, adds new choices to the field, notes the request in the contact; shortcuts `employees`/`entities`/`erps` (company) and `interests` (contact); honeypot `_hp`. Konsolidator: fields Employees, Legal entities, ERPs (company) and Interested in (contact) created. SQL 110 was taken by Base → this is 111/112.
- **Tags:** PORT? Base Settings has no APIs page (Base could reuse ApiSettings.tsx as is — it only needs the manage-users API).
- **Deploy:** done (SQL applied, manage-users v17). Nothing to run.

### 2026-11-06 05:30 · Base · Organization: auto levels per department, person details, light chart
- `pages/settings/OrgSteps.tsx` / `.css`: department colour is automatic (no picker); each step card sits on top of its panel; scrollbars hidden (still scroll). People panel: "New person" / "Move in" as dashed rows at the end of the list; "Pages it opens" as chips; "Its levels".
- **Security levels made for you**: Boss always; for every department "<Dept>" and "<Dept> manager" (rows in `security_levels`, dept_key = the department; base role = the department's built-in roles when it has them, else consultant / consultancy_manager). Created on load for any department missing them (managers only); renaming a department renames its two levels. Built-in roles are only listed when someone is on them. Moving someone to a department puts them on its level (or its manager level if they were a manager); a new person made from a department gets its level.
- Person panel: first / last name, yearly wage (`profiles.salary`), phone, IBAN they're paid to (`profiles.bank_iban`), saved on blur.
- Right side: a light chart — the company (departments with their people) or the department picked (who reports to whom, from `manager_id`); clicking it picks the department / person.
- Deploy: files written to the Mac; user to commit.

### 2026-11-06 04:40 · Base · Organization in steps (no map)
- `pages/settings/OrgSteps.tsx` + `OrgSteps.css` (new, prefix `.os-`): Settings › Organization is now three panels that open side by side — **1 Departments** (create / pick; a new company starts with none, 100% custom), **2 the department** (rename inline, colour, its people, New person (NewUserModal → manage-users, put in the open department), "Move someone in", pages the department opens, remove), **3 the person** (security level as cards — the department's first, "Show every level" —, department, reports to, pages: via department / level, or opened just for them by name, delete account). Same tables as before: org_departments, profiles (department / security_level / role / manager_id), security_levels, page_departments (dept_keys + user_ids). Pages offered are Base's: Tasks, Calendar, Orbit (contacts), Deals (sales), Billing (management).
- `pages/settings/SettingsPage.tsx`: Organization renders `OrgSteps` (no map, no time bar, no Page access button); `Organization.tsx` (the map) is no longer used by Base — left in place.
- Deploy: files written to the Mac; user to commit.

### 2026-11-05 18:20 · Base · Tasks = board only; Orbit header filters, fewer type chips, "client for what"; Billing tab names
- `pages/homepage/shared/HomeTodo.tsx` (+ `HomeShared.css`): Tasks page is the board only (no list/board switch), no "All" tab, no Type (filter, column, chip, field), no Team field, no Watchers (compose + task) — @mentions still notify. List table without the type column (`.tk-table.is-notype`).
- `pages/settings/SettingsPage.tsx`: no "Tasks" tile (predefined tasks/processes) and no "Tasks page" security tile.
- `pages/companies/CompaniesPage.tsx` (+ css): `HeadFilter` (exported) — a funnel on each column header opens that column's filter in place (same FCond model as the Filters builder); used on Companies, Contacts (`ContactsPage.tsx`) and Clients list (`ClientsPage.tsx`). `TypeChips`: no "CRM" chip, 2 at most. Company panel: turning on **Client** asks "A client for what?" (products/services from the catalogue) → saved in `companies.custom.__client_for` (["product:Name", "service:Name"]), shown as "Client for …".
- `pages/billing/BillingPage.tsx` / `InvoiceModal.tsx`: tabs Invoiced · To invoice · Time; in To invoice the sections are "Proposed invoices" (automatic / manual) and "To bill".
- Deploy: files written to the Mac; user to commit.

### 2026-11-05 13:30 · Base · Billing: Invoices / To invoice, automatic vs manual, XML export (Facturae), new invoice window; Orbit Clients switch
- **DB** `sql/110_base_invoice_source_seller.sql` (applied; 105 was taken by Enterprise): `invoices.source` ('manual' | 'auto', default manual, Enterprise never reads it); `base_billing_settings.seller_*` (name, tax_id, street, postal_code, city, province, country, iban, email) — the issuer on invoices and in the XML; `base_bill_up_to` now inserts `source = 'auto'`. Brazo's 2 renewal drafts marked auto; Brazo issuer filled with demo data.
- `pages/billing/BillingPage.tsx`: tabs **Invoices · To invoice · Time** (`?view=tobill` still works). Invoices = issued only (sent/paid/void), 4th KPI "Invoiced this month" instead of Drafts, row checkboxes + **Export XML** (selected, else what's shown). **To invoice** = drafts (badge Automatic / Manual, filter chips) + "Not invoiced yet" (the old To bill cards/list).
- `pages/billing/ExportModal.tsx` (new): Facturae 3.2.2 export, one .xml per invoice / .zip (jszip) for several; drafts & void left out; "Your details" (issuer) edited and saved here.
- `pages/billing/billingApi.ts`: `Invoice.source`, `Draft.source`, `Seller` + `loadSeller/saveSeller/sellerMissing/sellerAddress`, `facturaeXml`, `exportFacturae`, `splitAddress`; print shows issuer VAT/address/IBAN.
- `pages/billing/InvoiceModal.tsx`: redesigned — the invoice as a sheet (From / Bill to / lines / totals / notes) + side panel (total, timeline made→sent→due→paid, actions: Send / Mark paid / PDF / XML / delete·void·restore). Source badge in the header. `seller` is now a `Seller`; new `onExport`.
- `pages/billing/Billing.css`: page bits (.bz-xml, .bz-check, .bz-selbar, .bz-src, .bz-drow, .bz-sec, .bz-hero-split) and the whole modal section rewritten (.bzi-paper, .bzi-side, .bzi-steps, .bze-* export).
- `pages/orbit/OrbitLook.css`: switching to/from Clients — the client grid now slides in / fades out like the other views (it showed the companies list through it and replayed its cards' entrance).
- **IDEA→ENT**: Facturae export and invoice source could serve Enterprise invoices too.
- Deploy: files in outputs/v25 → Mac; user to commit.

### 2026-11-05 16:25 · Enterprise · Client files API: downloads of files with "∙", "–", accents… no longer answer 500
- files: `supabase/functions/manage-users/index.ts`
- `GET /api/clients/:id/files/:fileId/content` put the raw file name in `Content-Disposition`; a header can only carry Latin-1, so names like "Informe ∙ Q3 – 2026.pdf" threw and the API answered 500. Now `disposition(name)`: `attachment; filename="<ASCII fallback>"; filename*=UTF-8''<percent-encoded real name>` (RFC 6266/5987) — clients that read `filename*` get the exact name.
- deploy: edge function `manage-users` deployed (v16, verify_jwt off, as before); file written to the Mac (cs65)

### 2026-11-05 13:30 · Enterprise · Marketing opens at once · {{fields}} as chips
- files: `pages/contacts/ContactExport.tsx` (+ `.css`)
- Speed: the page no longer waits for the whole CRM (every contact, company, deal, plus last-contact dates) before showing anything. Campaigns, templates, social and calendar show as soon as the marketing tables are read (~0.3 s); only Audiences and the composer wait for the CRM. The CRM is kept 5 min in memory (`marketingWorld()`), so coming back is instant; last-contact dates (`loadLastTouch`) load after it (`marketingTouch`) and the engine picks them up.
- Fields: in the composer's text and subject (now a one-line contentEditable) `{{first_name}}` etc. show as chips (`mk-fld`, like CS blueprints); the e-mail keeps `{{…}}` (`mkToChips` / `mkFromChips`); Insert puts a chip at the caret. Campaign list, template cards and AI subject options show chips too (`ChipText`).
- deploy: written to the Mac (cs64)

### 2026-11-05 13:10 · Enterprise · Marketing e-mail templates (SQL 109, applied) · links in e-mail editors
- files: `sql/109_mk_templates.sql` (new), `framework/LinkPopover.tsx` + `.css` (new), `pages/contacts/ContactExport.tsx` (+ `.css`), `pages/clients/ClientsPage.tsx`
- DB: `mk_templates` (name, subject, preheader, body_html, used_count; tenant RLS + `trg_set_tenant`).
- Marketing › E-mail: **Campaigns | Templates** switch. Templates: cards (subject, preview line, text), Preview (the real e-mail in a frame), Use (a new campaign starts from it), rename, delete. In the composer (Message step): "Start from a template…" and **Save as template** (new, or replace an existing one).
- Links (Marketing composer + CS blueprint editor): the Link button opens `LinkPopover` — with text selected, the link goes on it; with nothing selected you choose "In a text I write" or "The address itself". `acme.com` → https://, `ana@acme.com` → mailto:.
- **PORT?** Base copies of ContactExport (if any) / CS blueprint editor: `LinkPopover` is a new framework component (not kernel), Base may copy it.
- deploy: written to the Mac (cs63); migration applied

### 2026-11-05 12:40 · Enterprise · Customer success: one-time e-mail campaigns + sending from a team mailbox (SQL 108, applied)
- files: `sql/108_cs_campaigns.sql` (new), `pages/clients/ClientsPage.tsx` (+ `.css`), `pages/clients/useClientsData.ts`, `supabase/functions/outlook-sync/index.ts`
- DB: `cs_sequences` + `kind` ('sequence' | 'campaign'), `from_address`, `launched_at`, `launched_by`.
- Automatic e-mails › "Campaigns & sequences": **New campaign** (one blueprint, sent once with **Send now**) next to New sequence; the editor switches One-time / Recurring. Campaign cards: Draft → Sending… → Sent <date>, sent / failed counts, copy to send again.
- **From a team mailbox** (both kinds): any address (suggestions from `ticket_mailboxes`), sent with the sender's own Outlook token (`Mail.Send.Shared`, already granted) via `/users/{box}/sendMail`, falling back to `/me/sendMail` with `from` (Send as). "Send me a test" checks the permission. Shared mailboxes have no password: the M365 admin gives "Send as" (+ "Read and manage" for Sent Items).
- Edge function: `csSend(…, from)`, `csRun(tenant, budget, seqOnly, deadline)` (campaigns never take clients in by themselves), new action `cs_campaign` (enrols who matches now — upsert, keeps rows set by hand — then sends up to ~110 s; the rest go on the hourly run), `cs_test` takes `from`.
- **deploy: the edge function is written to the Mac but NOT deployed yet** — `npx supabase functions deploy outlook-sync --project-ref eloadnqjcrvdnvdcoqap`. Until then: campaigns can be created and saved, Send now answers an error.
- **PORT?** Base copies of ClientsPage / useClientsData if Base has CS e-mails.

### 2026-11-05 12:00 · Enterprise · Companies / Contacts: Settings › Security now decides who sees what (SQL 107, applied)
- files: `sql/107_crm_scope_from_settings.sql` (new), `framework/pageAccess.tsx`, `pages/companies/CompaniesPage.tsx`, `pages/contacts/ContactsPage.tsx`
- DB: `crm_scope_ids(page)` reads `page_data_scopes` for the signed-in person (person › security role › department › default; boss / Boss-based levels / superadmin = all) → null (everything) or the people whose records they see (them, or their department). `companies_list` (assignees ∩ those people, or created_by), `contacts_list` (assignees), `global_search` (each kind by its own page) use it instead of the hard-coded lead roles (replaces SQL 106's list). Nothing saved for the page → sales_manager / marketing_manager all, the rest "mine".
- The saved Companies / Contacts defaults of "all" had never been applied → set to "mine" + roles sales_manager / marketing_manager "all" (marketing's own "all" kept). Checked: Santiago 15,157 / 21,652, Antonio 0 / 1 (as before), boss everything.
- UI: `PAGE_SCOPES.companies/contacts` get `fallback` (shown when nothing is saved) and clearer labels; the in-browser list (no server mode) filters with `useDataScope`.
- **DB** · **PORT?** Base's own `src/base/framework/pageAccess.tsx` (fallback + labels) — the database rule already applies to Base tenants.
- deploy: written to the Mac (cs61); migration applied

### 2026-11-05 11:40 · Enterprise · Marketing manager sees every company and contact (SQL 106, applied)
- files: `sql/106_marketing_manager_sees_crm.sql` (new), `pages/companies/companiesApi.ts` (+ `isCrmLead`), `pages/companies/CompaniesPage.tsx`, `pages/contacts/ContactsPage.tsx`
- DB: the "lead" test in `companies_list`, `contacts_list`, `global_search` and `crm_is_lead` (105) now includes `marketing_manager` (boss, sales_manager, marketing_manager, superadmin see everything; the rest only what's assigned to them / what they add). Checked as Santiago: 15,157 / 15,157 companies, 21,652 / 21,652 contacts.
- UI: Companies / Contacts filter by assignees with `isCrmLead` (visibility only); assign / delete / merge stay boss + sales manager (`isSalesLead`).
- **DB** · **PORT?** Base's `src/base/pages/companies/companiesApi.ts` + Companies/Contacts pages if Base keeps per-user visibility.
- deploy: written to the Mac (cs60); migration applied

### 2026-11-05 10:20 · Enterprise · Whoever adds a company / contact can see it (SQL 105, applied)
- files: `sql/105_creator_sees_own_records.sql` (new)
- Cause: non-leads (anyone not boss / sales_manager / superadmin) only see companies and contacts in their `company_facts.assignees` / `contact_facts.assignees` (`companies_list`, `contacts_list`, `global_search`), and nobody assigned the creator — Santiago (marketing) added "Tilseco Energy Group" and its contact Mikel Garcia Rocha and couldn't see them.
- Fix: `crm_is_lead(uuid)`; statement triggers `crm105_co_creator` / `crm105_ct_creator` (after insert on companies / contacts) add `auth.uid()` to company_assignees / contact_assignees when the creator isn't a lead; backfill from `crm_history` (created/imported by non-leads: Tilseco, Mikel Garcia Rocha, Raul Puche, "Facturacion").
- **DB** — Base: your simple CRM inserts into the same tables, so the triggers apply there too (harmless: Base users get assigned to what they create).
- deploy: file written to the Mac; migration applied 2026-11-05 10:15

### 2026-11-05 09:40 · Base · Simple deals: no proposals, no close probability, one price per line
- files: `pages/sales/trackings/TrackingDetail.tsx` (`SIMPLE`), `pages/sales/trackings/SimplePriceModal.{tsx,css}` (new), `pages/sales/sales/SalesPage.tsx`, `pages/sales/sales/SalesForecast.tsx` (`BASE_FULL`), `pages/settings/SettingsPage.tsx`.
- Deal page: no Proposals card (dropped from saved layouts too) and no proposal documents under lines; "Close probability" card → **Close date** (expected close + actual close, no sliders, no management estimate); no "% close" chips in the hero; "Calculator" card → **Price**.
- Lines: no versions, no preconfigured calculators. "Edit price" opens `SimplePriceModal`: tier (if any), price, quantity / years, **extras** that add to the price, discount (% or €). Saved on the line as before: `price` = base + extras, `calc_values` = `{ base, "add:<label>": amount }`, `discount_mode/value` — so every total keeps working.
- List: no "Close chance" column, no "Weighted value" column/export field. Forecast: full values only (no Weighted toggle, no % rings or bands); KPIs: Open pipeline · Next 90 days · Overdue.
- Settings: no "Proposal template" card.
- Not touched (Enterprise fields kept in the DB): `rep_close_prob` / `mgr_close_prob`, phase `close_probability` (still editable in Settings › Pipelines).

### 2026-11-05 09:10 · Base · No ticketing in Base: tasks only, + link your e-mail to send invoices
- files: `pages/homepage/shared/HomeTodo.tsx`, `pages/homepage/HomePage.tsx`, `pages/clients/ClientWorkspace.tsx`, `pages/settings/SettingsPage.tsx`, `BaseApp.tsx`, `framework/Dock.tsx`, `framework/pageAccess.tsx`.
- The desk (`TicketDesk`, Base copy) is tasks only (`TASKS_ONLY`): no Tickets/Tasks switch, no ticket Inbox, no mail sync, no desk settings (mail rules, mailboxes, SLAs), no SLA badges. Tasks keep everything else: assignees, @mentions, steps/processes, priorities, due dates, board/list, saved views, internal notifications.
- Route `/tasks` (page access key stays `tickets`, label "Tasks"); `/tickets?…` redirects to `/tasks?…`; dock order "/tickets" → "/tasks".
- Home: desk card "Your tasks", "Open tickets" figure never offered, search: no tickets / "Log a ticket", notifications: no "Tickets" tab.
- Client workspace: no Tickets tab and no Emails tab (`NO_TICKETING`); Settings › Client page: no "Mail rules"; Settings › Tasks page security card renamed.
- Settings › Interface (next to Outlook): **"Your e-mail, to send invoices" → Link e-mail** = `connectOutlook({ withMail: true })` (Mail.Read/Send). Next step (later): invoice templates + sending from that mailbox.
- **IDEA→ENT**: none (Enterprise keeps ticketing).

### 2026-11-05 08:50 · Base · Billing: KPI cards, To bill as a list, Time with a scrolling client column
- files: `pages/billing/{BillingPage.tsx, Billing.css}`.
- Invoices: four separate KPI cards (icon, count, amount counting up, a 6-month sparkline, share of the total along the bottom; "Paid this month" shows the change vs last month). Click = filter, as before.
- To bill: Cards · List switch (remembered per browser, `bz.tobill`); the list is a table card — client, who, work, shipments, amount with a bar, Create invoice; a row opens its entries.
- Time: "By client" is as tall as "By person" (min 440 px) and scrolls on its own, header sticky.

### 2026-11-05 08:00 · Base · Redesign: Billing, Orbit and Deals share one look
- files: `pages/billing/{BillingPage.tsx, Billing.css, InvoiceModal.tsx, AutoInvoiceModal.tsx}`, `pages/orbit/OrbitLook.css` (new) + its import in `OrbitPage.tsx`, `pages/sales/sales/DealsLook.css` (new) + its import in `SalesPage.tsx`.
- Billing: class prefixes renamed `.bl-/.bi-/.ba-` → `.bz-/.bzi-/.bza-` (Enterprise's BacklogPanel.css / BillingPanel.css use the old ones and leaked in, which broke the header). The page scrolls as a whole with a sticky header; Invoices = one summary card (4 figures + a paid/unpaid/overdue/draft bar), filter chips, one table card grouped by month with client marks; To bill = hero with the total + automatic-invoices note, a grid of client cards; Time = month hero with KPIs, people with bars split by client (a colour per client), clients list.
- Orbit (only inside Orbit, `.ob-pane …`): the lists are one table card (header strip + hairline rows, no floating rows), softer marks in a few hues; clients grid roomier.
- Deals (`.sl.sl-ov …`): light paper; header + KPI cards in one dark rounded hero; list, board and forecast on the paper (board columns lighter).
- Checked in the sandbox harness at 1600 px (no live check: the built-in browser's session is signed out).

### 2026-11-05 07:25 · Base · Demo team for Brazo: 6 consultants with time on clients
- files: none (data only). **DB** (data).
- The user created lucia / marcos / sara / pablo / elena / javier @brazo.com; filled names, job titles, department consultancy, level consultant (Inder: first name).
- Each on the Team of 4 clients; client work Mon–Fri since 1 Sep (2–3 blocks a day, a few days off; Elena / Pablo / Lucía heaviest, Javier / Sara lightest). Sep + Oct billed (added to that client's month invoice, or a new one); Nov unbilled → To bill / automatic run on 1 Dec.
- All Brazo Base invoices renumbered in issue order (2026-0001…). Now 82: 48 paid, 23 unpaid, 8 overdue, 3 drafts.

### 2026-11-05 07:20 · Base · Automatic invoices on a cutoff date + a simpler Calendar
- files: `pages/billing/AutoInvoiceModal.tsx` (new), `pages/billing/{BillingPage.tsx, billingApi.ts, Billing.css}`, `pages/calendar/{CalendarPage.tsx, WorkModal.tsx, WorkModal.css}`, `sql/104_base_auto_invoices.sql` (new).
- Billing: "Automatic invoices" button in the header (shows the next run), the modal (cutoff day, drafts or sent, next cutoff + what it would bill, Bill now, recent runs), a note on To bill.
- Calendar: the role/target bar ("All billable", days, revenue, Enterprise billing cutoff) is gone; hours on clients per person + days to the Base cutoff. WorkModal's "Something else" = a plain titled entry (kind `internal`). Unused target code removed from CalendarPage (3 fewer tsc errors).
- **DB** 104 applied (07:10), cron job `base-auto-invoices` scheduled. Brazo: automatic invoices on, cutoff = last day of the month, as drafts (first run 1 Dec for Nov). Dry run (rolled back): 14 invoices, €33,562.52 net, numbers/lines/totals right.
- Demo workers: not created — the 6 people need sign-in accounts (Settings › Users › New user); their calendar entries get seeded once they exist.

### 2026-11-05 06:40 · Base · Billing page (invoices, to bill, time) + simple client work / shipments in the Calendar + client team
- files (new): `pages/billing/{BillingPage.tsx, InvoiceModal.tsx, billingApi.ts, Billing.css}`, `pages/calendar/{WorkModal.tsx, WorkModal.css}`, `pages/clients/{ClientTeam.tsx, ClientTeam.css}`, `sql/103_base_billing.sql`
- files (changed): `BaseApp.tsx` (route `/billing` under page `management`), `framework/Dock.tsx` (Billing item + icon), `pages/calendar/CalendarPage.tsx` (new entry → WorkModal; client_work/shipment entries open it; `isBilled`/`unitOf` know client_work = hours; billed entries not draggable; shipments blue), `pages/clients/ClientWorkspace.tsx` (Team card before "Last contacted").
- **DB** 103 applied in Supabase (only adds; widens `invoices_status_check` with `draft`). Enterprise invoices untouched: they keep project_id + period; Base ones have project_id null.
- Rates: an hour bills at the client's `price_per_day` ÷ 8, else the hourly / daily service (Brazo: Consulting 750/day → 93.75/h). Tax / terms from the client (`taxed`, `tax_rate`, `payment_days`). "Send" marks it sent and opens a mail to the billing e-mail (no mail server: attach the PDF from Print / PDF).
- Demo data (Brazo): client work Mon–Fri since 1 Sep for Inder on 14 clients, 6 ERP Connector shipments, 46 invoices (Sep/Oct work per client + yearly Consolidation renewals: paid, unpaid, overdue, 3 drafts), clients set to 21 % VAT and 30/45/60 days, Team = Inder on 12 clients.
- **IDEA→ENT**: Enterprise could reuse `invoice_lines` + client invoices for anything billed outside a project period.

### 2026-11-05 03:30 · Base · Demo deals + 3 sales pipelines for Brazo
- files: none (data only, applied in Supabase to tenant Brazo `076c824d…`). **DB** (data, no schema).
- Pipelines (`is_sales`): "Software · New business" (Lead 10 → Qualified 25 → Demo 40 → Proposal 60 → Negotiation 80 → Won/Lost), "Services" (Request 15 → Scoping 35 → Proposal 60 → Negotiation 80 → Won/Lost), "Expansion" (Opportunity 30 → Proposal 60 → Negotiation 80 → Won/Lost). Links: chain, last → Won, every stage → Lost.
- Deals (`trackings` + `tracking_products` / `tracking_potential_services`, owner inder, a contact, phase events):
  - Won: 40 licence deals on existing clients (Consolidation at their tier, + ERP Connector when signed, close_date = signing date) and 20 services deals (Implementation / Consulting); 2 Expansion wins.
  - Open: 30 software on non-clients spread over the stages, 8 services, 12 expansion on clients (Reporting Pro / Customer Success).
  - Lost: 8 software with loss reasons.

### 2026-11-05 03:10 · Enterprise · Reports: per-year figures "this period" / "next period" (ARR, licences, services, contract value)
- files: `pages/sales/extras/salesReportEngine.ts`, `pages/sales/extras/SalesReport.tsx`
- New columns, read from the contract's year-by-year schedule (or its signed products when it has none) for the contract year running in the report's period, and in the period right after it (`nextRange()`: next year / quarter / month / same days):
  - Contract: "Licences (ARR) · this period / next period", "Services · …", "Contract value · …", "Contract year · …" (replaces "ARR in the period (licences)", same key `agreement.arr_period`).
  - Deal: the same four, "(contract)", from its contract_terms.
  - Signed product: "ARR · this/next period", "Revenue · this/next period" (`contract.arr_period` / `revenue_period` renamed, `arr_next` / `revenue_next` new).
  - Client: "ARR · this/next period", "Revenue · this/next period" (sums of its signed products).
- Column names spell the period out: "Licences (ARR) · 2026 / 2027", "Q4 2026", "Nov 2026" (`periodTag`, `withPeriodTag`); the column search also finds them by "year", "annual", "recurring", "licence".
- Checked on the real data: 61 contracts, licences 2026 = 516.728 €, 2027 = 517.165 €.
- **PORT?** Base's `src/base/pages/sales/extras/salesReportEngine.ts` (if it reads contracts per year).
- deploy: written to the Mac (cs58); user to commit

### 2026-11-05 02:45 · Enterprise · Reports: View / Preview mode, Export menu (PDF), clickable rows, client contract dates
- files: `pages/sales/extras/SalesReport.tsx` (+ `.css`), `pages/sales/extras/salesReportEngine.ts`, `pages/clients/ClientsPage.tsx`, `pages/clients/ClientWorkspace.tsx`
- **View mode**: a saved report opens in View — a cover (name, what each row is, period if used, updated date), its figures, charts and a read-only table; no toolbar, rules or column controls, and the saved-reports list folds away. A **Build / View** switch in the bar (it reads "Preview" while there are unsaved changes or the report is new); templates and new reports open in Build. A chart's pencil in View jumps to Build on that chart.
- **Export** menu (Excel, CSV, **PDF**): PDF clones the view under `<body>` (`.rp-print-root`) and prints it A4 landscape (`@media print`), whole table up to 3,000 rows.
- **Rows open what they are**: deal → `/sales?tracking=`, contract / signed product → `/clients?client=…&contract=<deal id>` (or `&products=1`), client → `/clients?client=`, company/contact → their page (focus state), project/invoice → `/clients?client=…&project=`, ticket → `/tickets?ticket=`. Unsaved changes → "Save and open / Open without saving / Cancel". The open report (mode + unsaved changes) waits in sessionStorage `rp-return` and comes back with Back.
- ClientsPage reads `?client / &contract / &products=1 / &project` (via `useLocation`); ClientWorkspace takes `focus` and scrolls to that contract or to Signed products.
- Engine: client reports always load signed products + projects (Recurring, signed value… were 0 without them). New client fields "Contract starts (first)", "Contract starts (latest)", "First signed on". Contracts (agreement) now include contracts entered on the client (client_products without deal terms), with start/sign/term/total from the lines; customer falls back to the client's name.
- **PORT?** Base has copies of `salesReportEngine.ts`, `clients/ClientsPage.tsx`, `clients/ClientWorkspace.tsx` — the engine fix applies as is.
- deploy: written to the Mac (cs57); user to commit

### 2026-11-05 01:00 · Enterprise · Settings › Interface: "Small sidebar icons"
- files: `pages/settings/SettingsPage.tsx` (+ `.css`), `framework/AppLayout.tsx`, `framework/AppLayout.css`
- New switch "Small sidebar icons": a 50 px rail with 34 px icons; when even that doesn't fit (page zoomed far in) the page icons shrink together so the whole rail stays usable. Saved per user in `profiles.prefs.dockCompact` (+ localStorage `next.dockCompact`, event `next:dock-compact`). With it on, "Always show menu labels" is off (disabled).
- **PORT?** Base has the same sidebar: `src/base/framework/AppLayout.tsx/.css` + `src/base/pages/settings/SettingsPage.tsx/.css` — the same few edits apply (the class is `rail-compact` on `.app-shell`).
- deploy: written to the Mac; user to commit

### 2026-11-05 00:40 · Enterprise · Browser tab: "Next Management" + the Next cube icon
- files: `index.html` (title, icons, theme colour), `public/favicon.svg` (now the green Next cube, was the Vite logo), new `public/favicon-32.png`, `public/apple-touch-icon.png`
- shared by both apps (one page shell); nothing in `src/` changed.
- deploy: written to the Mac; user to commit

### 2026-11-05 00:30 · Enterprise · Superadmin console, round 2: compact headers, scrolling lists, Users page, roles
- files: `pages/superadmin/SuperAdminHome.tsx`, `SuperAdminClient.tsx`, `SuperAdminCreate.tsx`, `SuperAdmin.css`, `api/superadminApi.ts`, `sql/101_sa_user_role.sql`
- **DB** `sql/101_sa_user_role.sql` (applied): `sa_roles(p_tenant)` (the company's security levels, or the built-in list) and `sa_set_role(p_user, p_level)` (sets `security_level` + `role` like Settings › Organization does; superadmin only, never another superadmin). Nothing Base uses changed.
- Sidebar: the Next cube (`NextCube`) is the logo; it no longer stays open after a click (opens on hover / keyboard focus only). The sign-in arrival lands the cube on it.
- Every console view: `Head` is now a compact dark card (totals in glass tiles on Overview, Companies, Users). Company page header much shorter (crumb above the name, tools on the same row).
- Long lists scroll inside their card: side-by-side cards take each other's height, tables keep their header on top.
- Users page: totals (people, signed in 30 d, never signed in, by company), Active / Deactivated / All, company filter, **Add user** with company picker, role, password; shows the login to copy once made. Deactivated people: a badge on the avatar instead of a line under the role.
- Roles: click anyone's role (company Users tab or the Users page) to change it.
- **IDEA→ENT** noted from Base (Orbit: merged All list, Contact | Company switch in the New panel): told the user, not implemented.
- deploy: written to the Mac; user to commit

### 2026-11-05 06:15 · Base · Deals page in Base
- files: `BaseApp.tsx` (route `/sales` → `pages/sales/sales/SalesPage`, page access key `sales`), `framework/Dock.tsx` ("Deals", the full app's chart icon, after Orbit).
- The Base copy of the Deals page (list / board / forecast, deal detail via `/sales?tracking=…`, new deal, import/export) as copied on day one — not simplified yet. Links to deals from Clients, Home and Quick create ("New deal") now open it instead of landing on Home.
- checked in the real app: /sales opens with its dock item, no errors from the page. `tsc -b --noEmit` = baseline (58 + 25).
- deploy: written to the Mac; user to commit

### 2026-11-05 04:05 · Base · Data: demo catalogue for "Brazo", linked to its clients
- data only (Supabase, tenant Brazo `076c824d-…`; no SQL file): product kind **Add-on** added.
  - Products: **Brazo Consolidation** (SaaS, yearly: Starter 6.000 · Growth 12.000 · Enterprise 22.000), **Brazo Reporting** (SaaS, monthly: Essentials 290 · Pro 590), **ERP Connector** (Add-on, one time 3.500).
  - Services: **Implementation** (by step, 18.000: Discovery 15% → Configuration 35% → Data migration 25% → Training 10% → Go-live 15%), **Consulting** (per day 750: Analysis → Workshops → Recommendations), **Customer Success** (monthly 900: Onboarding → Monthly close support → Quarterly review). Steps in `phase_blueprints` with `service_id`.
  - Clients: every project has a service (75 Implementation, 25 Consulting — `projects.service_id`; project values unchanged, they come from days × rates); `client_products`: all 100 clients on Brazo Consolidation (tier in notes, 1–3 years, auto-renew, +3%/yr, 30 days), 40 also on Brazo Reporting (monthly), 25 with the ERP Connector (one-off).
- checked in the real app: Orbit › Clients shows service, products and €/yr per client; Settings › Products & Services shows the 3 products and 3 services.
- deploy: applied in Supabase

### 2026-11-05 03:50 · Base · Services in Products & Services (+ SQL 102)
- **DB** `src/base/sql/102_base_service_billing.sql` (applied): `services.billing` text not null default 'hourly' (check upfront | by_step | monthly | hourly | daily; existing day-rate services set to daily) and `services.price` numeric not null default 0 (≥ 0). Only adds; Enterprise doesn't read them (its prices stay in `service_roles`).
- files (new): `pages/settings/baseServicesApi.ts`, `pages/settings/BaseServices.tsx`; (changed) `pages/settings/BaseCatalog.tsx`, `BaseCatalog.css`.
- One page for both: **New ▾** asks "Product or Service?"; an empty page offers the two as big choices. Products keep their in-place card; services show as cards (price, how it bills, their steps as a numbered flow) and open a **one-page pop-up**: name, steps (add / rename / reorder / remove; Enter adds the next), how it bills (Upfront · By step · Monthly · Per hour · Per day) and the price (total / monthly fee / rate). "By step": a % per step (split evenly, must add up to 100%, each step's € shown).
- Steps are stored as the service's `phase_blueprints.phases` (`services.blueprint_id`, `phase_blueprints.service_id`) — the same template Enterprise uses for project phases. A blueprint shared with other services gets a copy instead of being changed; deleting a service deletes its own blueprint. `rate_unit` follows hourly/daily.
- **IDEA→ENT**: billing models (upfront / by step / monthly) on services, if Enterprise wants them.
- checked: create → load → edit → delete through the real app's client against the DB (by step 33,3/33,3/33,4 → daily 850 with 2 steps, same blueprint; nothing left after). UI at 1440 in the sandbox. `tsc -b --noEmit` = baseline (58 + 25).
- deploy: SQL applied in Supabase; files written to the Mac; user to commit

### 2026-11-05 03:20 · Base · Products & Services: new card design
- files: `pages/settings/BaseCatalog.tsx`, `pages/settings/BaseCatalog.css`
- Product cards redesigned (still edited in place): a wash of the kind's colour with a dot grain behind the header, an initials tile in the kind's colour, the name as the title and the kind as a pill under it; billing is one switch **Monthly · Yearly · One time** with a gliding light; one price = a big hero price; several tiers = small pricing columns (3 a row on a roomy card, 2 on a narrow one — container query), "+ Add tier(s)" as a small button; delete appears on hover; the save bar slides in at the bottom only when something changed, tinted by the kind.
- Prices show formatted at rest and plain while typing (whole amount selected on focus, synchronously — a frame later lost the first key); "4.800", "4,800", "12,5" all read right.
- checked: 1280 / 1440 / 1913 with sample products (sandbox), `tsc -b --noEmit` = baseline (58 + 25), md5 on the Mac.
- deploy: written to the Mac; user to commit

### 2026-11-05 03:00 · Base · Settings › Products & Services is one simple page
- files (new): `pages/settings/BaseCatalog.tsx`, `pages/settings/BaseCatalog.css`; (changed) `pages/settings/SettingsPage.tsx` (the Catalog view renders `BaseCatalog`; card text "What you sell, its kind and its price"). `CatalogPage.tsx` stays in the folder but Base no longer opens it.
- One page of product cards edited in place: name; kind (your `crm_options` product_kind list — pick, add, rename, remove right in the menu; a rename also renames `products.kind`); billing Recurring (Monthly / Yearly) or One time; one price, or tiers with a price each. Save / Discard appear only when something changed (⌘/Ctrl+Enter saves); delete with a confirm (refused nicely if the product is in use).
- Not in Base: services & blueprints tabs, description, "where it shows up" (in proposals), commitment discounts (tier durations), calculator, multi-year terms. They are **not deleted**: a card carries them along untouched through `saveProduct` (same tables, no SQL), so Enterprise finds them.
- **IDEA→ENT**: the inline card editor could be a "quick edit" for Enterprise's catalog.
- checked in the real app (built-in browser): create with 2 tiers yearly, add a kind, rename it, save — DB rows match; test product and test kind removed afterwards. `tsc -b --noEmit` = baseline (58 + 25).
- deploy: written to the Mac; user to commit

### 2026-11-05 02:45 · Base · Orbit › Clients switches like the other views (no blip)
- files: `pages/orbit/Orbit.css`
- Clients' page had an opaque background (and Orbit faded the whole page in, header included): coming on top it hid the old list at once and the header blinked. Inside Orbit the Clients page is now see-through and the page-wide fade is gone; only its list glides in, like the others.
- checked in the real app: Companies ⇄ Clients follow the same opacity curve as every other switch (old list out by ~0.35 s, new in from ~0.28 s to ~0.8 s), no long tasks.
- deploy: written to the Mac; user to commit

### 2026-11-05 02:35 · Base · Orbit › Clients: same header card as the other views
- files: `pages/orbit/Orbit.css`
- With real data the Clients page draws its header as a floating card of its own (`.cl.fh::before/::after`, 14px from the edges, sized from the header) and my earlier padding pushed the switch 12px down: the header looked broken next to the other views. Inside Orbit that card is now off and `.cl-bar` is the very same card as `.ct-head/.co-head` (14px top, 2.6rem sides, 62px, same padding, gradient, shadow, dotted sheen).
- checked in the real app (built-in browser, 1586px): card, switch and Actions at identical positions in all four views; with the switch open the Clients tools shift and shrink, nothing overflows.
- deploy: written to the Mac; user to commit

### 2026-11-05 02:20 · Base · Orbit icon redrawn; softer animations
- files: `framework/Dock.tsx`, `framework/AppLayout.css`, `pages/orbit/OrbitSwitch.tsx`, `pages/orbit/Orbit.css`
- New Orbit icon (dock + the switch's "All"): solid centre, round orbit with a gap, satellite in the gap — the tilted-ellipse one read as a scribble at 20 px. Dock item gets its own class `k-orbit` (hover: the satellite travels once round, `ri-orbit`) instead of Contacts' tilt.
- Softer, slower motion: switch names open in 0.6 s (space first, names fade in after) and close names-first; hover intent (opens after 110 ms, closes 220 ms after leaving, and stays open if the pointer is still on it after a view change); the light glides in 0.7 s. View change: old list out in 0.28 s, new list in over 0.75 s from 0.2 s (44 px); filters/counter fade 0.6 s; Clients cross-fades 0.55 s / 0.45 s.
- checked: `tsc -b --noEmit` full repo = baseline (58 + 25); md5 on the Mac.
- deploy: written to the Mac; user to commit

### 2026-11-05 01:00 · Base · Clients without KPI cards; Orbit switch pushes the header
- files: `pages/clients/ClientsPage.tsx`, `pages/orbit/Orbit.css`, `pages/orbit/OrbitSwitch.tsx`
- Clients list (Orbit › Clients): no KPI cards above the list any more (`ClientList noKpis`) and no counter next to the switch — the figures live inside each client's workspace only. (`ClientList` keeps the cards by default; Customer success is not in Base.)
- Orbit switch: no longer opens over the search; it takes its real width as the names open, so the search, filters and the rest of the header glide to the right with it.
- checked: `tsc -b --noEmit` full repo = baseline (58 + 25); md5 on the Mac.
- deploy: written to the Mac; user to commit

### 2026-11-05 00:50 · Base · Orbit gets Clients; icon switch; client test data
- files: `pages/orbit/OrbitPage.tsx`, `OrbitSwitch.tsx`, `orbitContext.ts`, `orbitTypes.ts`, `Orbit.css`, `pages/clients/ClientsPage.tsx`, `BaseApp.tsx`, `framework/Dock.tsx`
- **Clients is now Orbit's 4th view** (`/orbit?view=clients`, only for who may open the Clients page in Page access). `/clients` (and `?client=…`) redirects there; the dock has no Clients item any more (Orbit, new orbit icon, takes the place of Contacts/Companies/People/Clients in a saved dock order). `ClientsPage` takes `orbit` (Orbit's switch + a counter pill in its header, Quick create through Orbit's New panel, re-reads after a save in it); its header is placed exactly like the others (`.ob-pane .cl.cl-ov > .cl-bar` padding) so the switch and Actions don't move between views; being a dark full page it cross-fades.
- **Switch = icons** (All: orbit, Contacts: person, Companies: building, Clients: star); pointing at it opens the names next to the icons (it opens over the search, its slot keeps the closed width). Open/closed is Orbit state shared by every view's copy; the light is placed in JS (follows the buttons as they open, glides between views).
- **DB / data** (tenant Brazo only): +100 companies (all fields), each a client (`clients` with address, dates, priority, cadence, active), `client_cs_owners` = inder (primary), `client_health` (60 green / 20 amber / 20 red), one open `projects` row each (days, rate, tax, contacts); +300 contacts (2–4 per client, all fields, assigned). Totals: 1,100 companies, 5,300 contacts, 100 clients.
- checked: `tsc -b --noEmit` full repo = baseline (58 + 25); files md5-checked on the Mac; UI at 1280 / 1913 (sample data).
- deploy: written to the Mac / data applied in Supabase; user to commit

### 2026-11-05 00:35 · Base · Orbit: switch without the router (no more jank)
- files: `pages/orbit/OrbitPage.tsx`, `OrbitSwitch.tsx`, `orbitContext.ts` (new), `pages/contacts/ContactsPage.tsx`, `pages/companies/CompaniesPage.tsx`
- Cause of the "kick": a switch was a router navigation, which re-rendered all three lists (thousands of rows) — ~180 ms blocked before the animation could start. Also the 00:20 `OrbitPage.tsx` had not reached the Mac (an older copy was there); rewritten and md5-checked.
- Now the view lives in Orbit's state (`OrbitViewContext`); the switch writes the address with `history.pushState` (Back/Forward handled by a popstate listener; router navigations to /orbit, /contacts, /companies still followed). The views are memoised (`Pane`): a switch re-renders only the title switches. Long tasks on a switch: ~180 ms → none.
- Contacts/Companies: `navigate(location.pathname + window.location.search…)` (the router's search can be behind Orbit's).
- checked: `tsc -b --noEmit` on the full repo = baseline (58 + 25), nothing new.
- deploy: written to the Mac; user to commit

### 2026-11-05 00:20 · Base · Orbit: smooth switch between All / Contacts / Companies
- files: `pages/orbit/OrbitPage.tsx`, `OrbitSwitch.tsx`, `orbitTypes.ts`, `Orbit.css`
- The three views stay mounted (the other two are mounted in the background ~1 s after Orbit opens) and are only shown / hidden: switching no longer reloads a list, shows a loader or replays the page's entrance.
- Transition: the new view's header covers the old one at once (title, search, Actions don't move); the old list fades out (0.15 s), the new one glides in from the side you went to; filters / counter fade in; the title's light glides (every view's switch follows the URL).
- Note: Orbit now reads three lists when it opens (All, Contacts, Companies) instead of one.
- tags: **IDEA→ENT** (same keep-mounted switch could serve Enterprise's paired pages)
- deploy: written to the Mac; user to commit

### 2026-11-05 00:10 · Base · Data: test data for "Brazo" (Base)
- data only (Supabase, tenant `076c824d-a676-48d3-960c-043271617108` "Brazo"; no other company touched):
  - `crm_options`: sources (Website, Referral, LinkedIn, Trade fair, Cold outreach, Partner referral) and relationship types (Prospect, Partner [is_partner], Supplier, Investor, Key account).
  - 1,000 `companies`, every column filled (legal name, VAT, reg., web, LinkedIn, phones + ext, e-mail, billing {name, email}, full address, sector, source, types, notes); 100 groups of 10 (`parent_id`), 83 partners, every company has a `partner_id`; all assigned to inder@brazo.com.
  - 5,000 `contacts`, every column filled; `company_contacts` 5,500 (5–8 contacts per company, 500 contacts in two companies); all assigned to inder@brazo.com. Facts tables refreshed by their triggers (1,000 / 5,000).
- to remove: delete the tenant's rows in `company_contacts`, `contact_assignees`, `company_assignees`, `contacts`, `companies`, `crm_options` (kinds source/relationship).
- deploy: applied in Supabase

### 2026-11-04 23:55 · Base · Data: inder@brazo.com made the company's top user
- data only (Supabase, no SQL file): `profiles` of inder@brazo.com (company "Brazo", plan Base) → `role = 'boss'`, `security_level = 'boss'`, `department = 'management'`, `is_org_superadmin = true` (was consultant). `is_superadmin` left false (platform owner only).
- deploy: applied in Supabase

### 2026-11-04 23:40 · Base · Orbit: contacts and companies in one page
- files (new): `pages/orbit/OrbitPage.tsx`, `OrbitAll.tsx`, `OrbitSwitch.tsx`, `KindSwitch.tsx`, `orbitTypes.ts`, `Orbit.css`
- files (changed): `BaseApp.tsx` (route `/orbit`; `/contacts`, `/companies`, `/people` → Orbit keeping search + state), `framework/Dock.tsx` ("Orbit", `/orbit`; a saved dock order puts it where Contacts/People was), `pages/contacts/ContactsPage.tsx`, `pages/companies/CompaniesPage.tsx`
- People → **Orbit**: title switch All · Contacts · Companies. *All* is a new merged A–Z list (server functions `contacts_list` / `companies_list`, no new SQL; falls back to reading everything on databases without them).
- One **New** panel for both: the contact/company editor shows a Contact | Company switch while the record is new; switching keeps e-mail, phone, address, notes. Quick create (New contact / New company) in every Orbit view opens it in place.
- ContactsPage / CompaniesPage: new optional props `orbit` (list inside Orbit) and `only` (Orbit's panel: just the editor); their own `?new=1` handling moved to Orbit; `navigate(location.pathname…)` now keeps `?view=`.
- unused, emptied (please delete): `pages/people/PeoplePage.tsx`, `pages/people/PeopleSwitch.tsx`, `pages/people/PeoplePage.css`
- checked: type-check of `src/base` with stubs of the kernel (no new errors); UI at 1280 / 1440 / 1913 with sample data (All, Contacts, Companies, New contact ⇄ company, open from All, search). Not checked against the real database / full repo build.
- tags: **IDEA→ENT** (Enterprise could use the merged All list and the Contact | Company switch in its New panel)
- deploy: written to the Mac; user to commit

### 2026-11-04 22:45 · Enterprise · Superadmin console: new look, dialogs, arrival from the sign-in
- files: `pages/superadmin/SuperAdminHome.tsx`, `SuperAdminClient.tsx`, `SuperAdminCreate.tsx`, `SuperAdmin.css`, `routes/AppRoutes.tsx`
- Sign-in → console: the green screen stays up while the console loads (Suspense fallback / role check = `JustSignedInHold` instead of a blank), then the console carries on from it (steps tick, the green closes into the sidebar's N, the cube lands there, cards rise in). `Shell` got a `ready` prop.
- New shared console pieces (exported from `SuperAdminHome`): `Modal` (icon, kicker, title, body, footer bar; Esc/outside closes; portal) and `useConfirm()` (styled confirmations; replaces every native `confirm()` in the console).
- Companies page: dark header card with glass totals (companies, Enterprise vs Base split, seats in use, running cost), filter All / Enterprise / Base / Disabled, activity sparkline per company, row hover in the company's colour.
- Company page: dark header card (big avatar in its colour, Active pulse, Enterprise | Base switch, seats, since, last seen, tabs inside); add user / new password are now dialogs (generate, live password rules, copy); plan change, disable and delete ask through `useConfirm`.
- New company dialog: live avatar preview, seat picks (5/10/25/50) + stepper, plan cards with their pages; after creating it opens the new company's Users tab.
- tags: **KERNEL** (AppRoutes: only what shows while the superadmin console loads; nothing Base uses changed)
- deploy: written to the Mac; user to commit

### 2026-11-04 19:00 · Enterprise · Two tiers: Enterprise + Base
- **DB** `sql/100_tenant_plan.sql` (applied): `tenants.plan text not null default 'enterprise'` (check enterprise|base) — every existing company is Enterprise; `my_plan()`; `sa_set_plan(p_tenant, p_plan)` (superadmin only); `sa_dashboard` returns `plan` per company.
- **KERNEL** `framework/PageCube.tsx` + `PageCube.css` (new): the cube + `PageLoader` + `PageCover` moved out of `AppLayout.tsx/.css` (AppLayout re-exports them, existing imports unchanged). `LoginPage` imports the cube from `PageCube`.
- **KERNEL** `authContext.ts` / `AuthProvider.tsx`: `plan` in `useAuth()`, loaded with the profile via `my_plan()`.
- **KERNEL** `routes/AppRoutes.tsx`: sign-in, reset, superadmin as before; the app itself is `TierApp` → lazy `EnterpriseRoutes` or lazy `src/base/BaseApp`. Superadmin pages and `/linkedin` are lazy too.
- `routes/EnterpriseRoutes.tsx` (new): the Enterprise page routes (moved from AppRoutes, unchanged).
- Superadmin: `api/superadminApi.ts` (`TenantPlan`, `PLAN_LABEL`, `createTenant(name, max, plan)`, `setTenantPlan`), `SuperAdminCreate` (App: Enterprise | Base), `SuperAdminClient` (Enterprise | Base switch next to the name), `SuperAdminHome` (plan pill in the company list), `SuperAdmin.css`.
- `src/base/` created: a copy of everything the Base pages need (140 files: framework, homepage, calendar, contacts, companies, clients, settings, and the sales/management modules they import), kernel imports re-pointed to `src/components`. New: `BaseApp.tsx` (routes), `pages/people/PeoplePage.tsx` + `PeopleSwitch.tsx` + `PeoplePage.css` (title switch People | Companies), Base dock = Home · Tasks · Calendar · People · Clients · Settings.
- Not changed: every Enterprise page behaves exactly as before.
- Deploy: files written to the Mac; user to commit.
