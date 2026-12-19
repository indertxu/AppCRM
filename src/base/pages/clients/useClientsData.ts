/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, useEffect, useRef } from "react";
import { supabase } from "../../../components/api/supabase";
import { useAuth } from "../../../components/api/AuthProvider";
import { roleSeesAll, saveCompany, saveContact } from "../companies/companiesApi";
import { flowEmails, flowHasBranches, type CsFlowNode } from "./CsFlow";
import { saveClientProducts } from "../../api/workApi";
import type { ProductSale, ClientWho } from "./NewClientForm";
import {
  emptyAddress, mapClientRole, sortRoles, parseRoleLines, legacyRoleMap, resolveRoleKey, legacyColumnsOf,
  type Client, type ClientStatus, type Project, type ProjectType, type Blueprint, type ClientRole, parseHolds, holdsAfter, projectStatusOf, type HoldPeriod,
} from "./clientsTypes";

const crmKey = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim()
  .replace(/\s(s\s?l\s?u?|s\s?a\s?u?|slp|sll|sccl|scp|cb|ab|gmbh|ltd|llc|inc|bv|srl|spa|sas|sarl|plc|ag|nv)$/, "").trim();
const vatKey = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * A client is also a company in the CRM, and the people on its projects are
 * contacts there. Finds (or creates) the company, links the client to it, and
 * adds any project contact that is not in Contacts yet, linked to that company.
 * Never blocks saving the client: problems are only logged.
 */
async function syncClientToCrm(clientId: string, clientName: string, p: Project, knownCompanyId: string | null, opts: { noCompany?: boolean } = {}) {
  try {
    let coId = knownCompanyId;
    // A client that is only a person: no company is looked for or made; its people go to Contacts on their own.
    if (!coId && opts.noCompany) { await peopleWithoutCompany(p); return; }
    if (!coId) {
      const { data: cl } = await supabase.from("clients").select("company_id").eq("id", clientId).maybeSingle();
      coId = (cl as any)?.company_id ?? null;
    }
    if (!coId) {
      const { data: cos } = await supabase.from("companies").select("id, name, legal_name, vat_number");
      const list = (cos ?? []) as any[];
      const vat = vatKey(p.vatNumber);
      const names = [crmKey(clientName), crmKey(p.legalName)].filter(Boolean);
      const hit = (vat && list.find((c) => vatKey(c.vat_number) === vat))
        || list.find((c) => names.includes(crmKey(c.name)) || (c.legal_name && names.includes(crmKey(c.legal_name))));
      if (hit) coId = hit.id;
      else {
        const a: any = p.address ?? {};
        const co: any = {
          name: clientName.trim(), legal_name: p.legalName?.trim() || null, vat_number: p.vatNumber?.trim() || null,
          street: a.street || null, addr_number: a.number || null, addr_details: a.details || null,
          postal_code: a.postalCode || null, city: a.city || null, country: a.country || null,
          relationship: ["client"],
        };
        const err = await saveCompany(co);
        if (err) { console.warn("Client → company:", err); return; }
        coId = co.id ?? null;
      }
      if (coId) await supabase.from("clients").update({ company_id: coId }).eq("id", clientId);
    }
    if (!coId) return;
    // Fill what the company is missing from the project (never overwrite); a company that becomes a client is marked as one.
    const { data: cur } = await supabase.from("companies").select("legal_name, vat_number, relationship").eq("id", coId).maybeSingle();
    const fill: any = {};
    const rel = Array.isArray((cur as any)?.relationship) ? ((cur as any).relationship as string[]) : [];
    if (cur && !rel.some((r) => String(r).toLowerCase() === "client")) fill.relationship = [...rel, "client"];
    if (!(cur as any)?.legal_name && p.legalName?.trim()) fill.legal_name = p.legalName.trim();
    if (!(cur as any)?.vat_number && p.vatNumber?.trim()) fill.vat_number = p.vatNumber.trim();
    if (Object.keys(fill).length) await supabase.from("companies").update(fill).eq("id", coId);

    const people = (p.contacts ?? []).filter((ct) => (ct.name ?? "").trim() || (ct.email ?? "").trim());
    if (!people.length) return;
    const { data: all } = await supabase.from("contacts").select("id, first_name, last_name, email");
    const { data: links } = await supabase.from("company_contacts").select("contact_id").eq("company_id", coId);
    const linked = new Set(((links ?? []) as any[]).map((l) => l.contact_id));
    const rows = (all ?? []) as any[];
    for (const ct of people) {
      const email = (ct.email ?? "").trim().toLowerCase();
      const full = crmKey(ct.name);
      const hit = (email && rows.find((r) => (r.email ?? "").trim().toLowerCase() === email))
        || rows.find((r) => linked.has(r.id) && crmKey(`${r.first_name ?? ""} ${r.last_name ?? ""}`) === full);
      if (hit) {
        if (!linked.has(hit.id)) { await supabase.from("company_contacts").insert({ company_id: coId, contact_id: hit.id }); linked.add(hit.id); }
        continue;
      }
      const parts = (ct.name ?? "").trim().split(/\s+/);
      const first = parts.shift() || email.split("@")[0] || "Contact";
      const nc: any = {
        first_name: first, last_name: parts.join(" ") || null, email: ct.email?.trim() || null,
        phone: ct.phone?.trim() || null, position: ct.position?.trim() || null, is_billing: !!ct.billing,
        companyIds: [coId],
      };
      const err = await saveContact(nc);
      if (err) console.warn("Client contact → contacts:", err);
      else { rows.push({ id: nc.id, first_name: nc.first_name, last_name: nc.last_name, email: nc.email }); linked.add(nc.id); }
    }
  } catch (e) {
    console.warn("Could not sync client to CRM:", e);
  }
}


/** The people of a client that has no company: added to Contacts when they aren't there yet (by e-mail, else by name). */
async function peopleWithoutCompany(p: Project) {
  const people = (p.contacts ?? []).filter((ct) => (ct.name ?? "").trim() || (ct.email ?? "").trim());
  if (!people.length) return;
  const { data: all } = await supabase.from("contacts").select("id, first_name, last_name, email");
  const rows = (all ?? []) as any[];
  for (const ct of people) {
    const email = (ct.email ?? "").trim().toLowerCase();
    const full = crmKey(ct.name);
    if ((email && rows.some((r) => (r.email ?? "").trim().toLowerCase() === email)) || (full && rows.some((r) => crmKey(`${r.first_name ?? ""} ${r.last_name ?? ""}`) === full))) continue;
    const parts = (ct.name ?? "").trim().split(/\s+/);
    const nc: any = {
      first_name: parts.shift() || email.split("@")[0] || "Contact", last_name: parts.join(" ") || null, email: ct.email?.trim() || null,
      phone: ct.phone?.trim() || null, position: ct.position?.trim() || null, is_billing: !!ct.billing, companyIds: [],
    };
    const err = await saveContact(nc);
    if (err) console.warn("Client contact → contacts:", err);
    else rows.push({ id: nc.id, first_name: nc.first_name, last_name: nc.last_name, email: nc.email });
  }
}

/**
 * The company and the person a new client is (picked in the form, or new): a new company is made in Companies
 * (with the billing details), a new person in Contacts (linked to the company), an existing person is linked to
 * the company. Returns their ids, or an error.
 */
async function prepareWho(who: ClientWho | null, p: Pick<Project, "legalName" | "vatNumber" | "address">): Promise<{ companyId: string | null; contactId: string | null; error: string | null }> {
  if (!who) return { companyId: null, contactId: null, error: null };
  let companyId = who.companyId;
  if (!companyId && who.newCompany?.name.trim()) {
    const a: any = p.address ?? {};
    const co: any = {
      name: who.newCompany.name.trim(), website: who.newCompany.website?.trim() || null, phone: who.newCompany.phone?.trim() || null, email: who.newCompany.email?.trim() || null,
      legal_name: p.legalName?.trim() || null, vat_number: p.vatNumber?.trim() || null,
      street: a.street || null, addr_number: a.number || null, addr_details: a.details || null, postal_code: a.postalCode || null, city: a.city || null, country: a.country || null,
      relationship: ["client"],
    };
    const err = await saveCompany(co);
    if (err) return { companyId: null, contactId: null, error: `Could not create the company: ${err}` };
    companyId = co.id ?? null;
  }
  let contactId: string | null = null;
  const per = who.person;
  if (per && per.id) {
    contactId = per.id;
    if (companyId) {
      const { data: l } = await supabase.from("company_contacts").select("id").eq("company_id", companyId).eq("contact_id", per.id).maybeSingle();
      if (!l) await supabase.from("company_contacts").insert({ company_id: companyId, contact_id: per.id });
    }
  } else if (per && (per.first_name.trim() || per.email.trim())) {
    const nc: any = {
      first_name: per.first_name.trim() || per.email.split("@")[0], last_name: per.last_name.trim() || null, email: per.email.trim() || null,
      phone: per.phone.trim() || null, position: per.position.trim() || null, is_billing: !!per.billing, companyIds: companyId ? [companyId] : [],
    };
    const err = await saveContact(nc);
    if (err) return { companyId, contactId: null, error: `Could not create the contact: ${err}` };
    contactId = nc.id ?? null;
  }
  return { companyId, contactId, error: null };
}

/**
 * Everything the Clients and Projects pages share: the data (clients, projects,
 * services, blueprints, roles, usage, units) and the
 * save / delete / status mutations. Both pages call this so neither owns a copy.
 */
export function useClientsData() {
  const { session, role } = useAuth();

  const [clients, setClients] = useState<Client[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectTypes, setProjectTypes] = useState<ProjectType[]>([]);
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [roles, setRoles] = useState<ClientRole[]>([]);
  const [usage, setUsage] = useState<Record<string, { planned: number; done: number }>>({});
  const [lineUsage, setLineUsage] = useState<Record<string, { done: number; booked: number }>>({});
  const [units, setUnits] = useState<Record<string, "hour" | "day">>({});
  /** True once the first load finished (the page shows its loading scene until then). */
  const [loaded, setLoaded] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [detailClient, setDetailClient] = useState<Client | null>(null);
  const [editing, setEditing] = useState<{ client: Client | null; project: Project | null } | null>(null);


  useEffect(() => {
    supabase.from("services").select("id, rate_unit").then(({ data }) => {
      const out: Record<string, "hour" | "day"> = {};
      (data ?? []).forEach((r: any) => { out[r.id] = r.rate_unit === "hour" ? "hour" : "day"; });
      setUnits(out);
    });
  }, []);


  const mapProject = (r: any): Project => ({
    id: r.id,
    clientId: r.client_id,
    legalName: r.legal_name ?? "",
    vatNumber: r.vat_number ?? "",
    address: r.address ?? { ...emptyAddress },
    contacts: r.contacts ?? [],
    projectTypeId: r.service_id ?? r.project_type_id ?? "",
    kickoffDate: r.kickoff_date ?? "",
    signingDate: r.signing_date ?? "",
    consultorDays: Number(r.consultor_days) || 0,
    connectorDays: Number(r.connector_days) || 0,
    pricePerDay: Number(r.price_per_day) || 0,
    supervisionDays: Number(r.supervision_days) || 0,
    supervisionPrice: Number(r.supervision_price) || 0,
    taxed: !!r.taxed,
    taxRate: Number(r.tax_rate) || 0,
    paymentDays: Number(r.payment_days) || 0,
    discountMode: (r.discount_mode ?? "none") as "none" | "rate" | "total",
    discountValue: Number(r.discount_value) || 0,
    supervisionDiscountMode: (r.supervision_discount_mode ?? "none") as "none" | "rate" | "percent",
    supervisionDiscountValue: Number(r.supervision_discount_value) || 0,
    roleLines: parseRoleLines(r.role_lines),
    phases: r.phases ?? [],
    team: r.team ?? [],
    status: r.status ?? "open",
    endDate: r.end_date ?? "",
    holdPeriods: parseHolds(r.hold_periods),
    sourceInvoiceId: r.source_invoice_id ?? null,
  });

  /**
   * Everything in one go, then one update: fetching in parallel and setting the
   * state together means the page draws once with all its numbers, instead of
   * appearing and then changing as each query lands.
   */
  const loadAll = async () => {
    const seesAll = roleSeesAll(role);
    const myId = session?.user?.id ?? "";
    const [{ data: pts }, { data: bps }, { data: rls }, { data: pjs }, { data: cls }, { data: pu, error: puErr }, { data: srs }] = await Promise.all([
      supabase.from("services").select("id,name,blueprint_id,active").order("name"),
      supabase.from("phase_blueprints").select("*"),
      supabase.from("client_roles").select("*"),
      supabase.from("projects").select("*").order("created_at"),
      // a client is called what its CRM company is called (the company is the one source of the name)
      supabase.from("clients").select("*, company:companies(name)").order("name"),
      supabase.from("project_role_usage").select("project_id, role_key, done, booked"),
      supabase.from("service_roles").select("service_id, role_id, price, is_main, sort"),
    ]);
    if (puErr) console.error("project_role_usage load failed", puErr);
    const roleList = sortRoles(((rls ?? []) as any[]).map(mapClientRole));
    const legacy = legacyRoleMap(roleList);

    const allProjects = (pjs ?? []).map(mapProject);
    const visibleProjects = seesAll
      ? allProjects
      : allProjects.filter((p: any) => (p.team ?? []).some((m: any) => m.userId === myId));
    const allowedClients = new Set(visibleProjects.map((p: any) => p.clientId));

    const agg: Record<string, { planned: number; done: number }> = {};
    const byLine: Record<string, { done: number; booked: number }> = {};
    ((pu ?? []) as any[]).forEach((r) => {
      const pid = r.project_id as string | null;
      if (!pid) return;
      const done = Number(r.done) || 0;
      const booked = Number(r.booked) || 0;
      const ln = resolveRoleKey((r.role_key as string) || "consultor", legacy);
      if (!agg[pid]) agg[pid] = { planned: 0, done: 0 };
      agg[pid].done += done;
      agg[pid].planned += booked;
      const k = `${pid}|${ln}`;
      if (!byLine[k]) byLine[k] = { done: 0, booked: 0 };
      byLine[k].done += done;
      byLine[k].booked += booked;
    });

    const svcRoles = ((srs ?? []) as any[]).sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));
    setProjectTypes((pts ?? []).filter((r: any) => r.active !== false)
      .map((r: any) => ({
        id: r.id, name: r.name, blueprintId: r.blueprint_id ?? null,
        roles: svcRoles.filter((x) => x.service_id === r.id && x.role_id)
          .map((x) => ({ roleId: x.role_id as string, price: Number(x.price) || 0, isMain: !!x.is_main })),
      })));
    setBlueprints((bps ?? []).map((r: any) => ({
      id: r.id, name: r.name ?? "", projectTypeId: r.service_id ?? r.project_type_id ?? "", phases: r.phases ?? [],
    })));
    setRoles(roleList);
    setProjects(visibleProjects);
    setClients((cls ?? [])
      .map((r: any) => ({ id: r.id, name: (r.company?.name ?? "").trim() || r.name || "", status: r.status === "churned" ? "churned" as const : "active" as const, churnedAt: r.churned_at ?? null, churnReason: r.churn_reason ?? null }))
      .sort((a: any, b: any) => a.name.localeCompare(b.name))
      .filter((c: any) => seesAll || allowedClients.has(c.id)));
    setUsage(agg);
    setLineUsage(byLine);
    setLoaded(true);
  };

  useEffect(() => { loadAll().catch(() => {}).finally(() => setLoaded(true)); }, []);

  /**
   * The client row of a sale. A NEW client that already exists (same CRM company, or the same name — e.g.
   * loaded for consultancy before it was won in sales) is that client instead of a second one.
   * `companyId`: the CRM company picked in the form (null = found or created by syncClientToCrm).
   * Returns the client as saved, or null when the database refused (already said).
   */
  const ensureClient = async (c0: Client, companyId: string | null, contactId: string | null = null): Promise<Client | null> => {
    let c = c0;
    const { data: own } = await supabase.from("clients").select("id").eq("id", c0.id).maybeSingle();
    if (!own) {
      // (before 220_client_contact.sql there is no contact_id: read without it)
      let { data: all, error: aErr } = await supabase.from("clients").select("id, name, company_id, contact_id");
      if (aErr) ({ data: all } = await supabase.from("clients").select("id, name, company_id"));
      const list = (all ?? []) as any[];
      const twin = (companyId && list.find((x) => x.company_id === companyId))
        || (!companyId && contactId && list.find((x) => x.contact_id === contactId))
        || list.find((x) => crmKey(x.name) && crmKey(x.name) === crmKey(c0.name) && (!companyId || !x.company_id || x.company_id === companyId));
      if (twin) c = { ...c0, id: twin.id, name: twin.name || c0.name };
    }
    const isTwin = c.id !== c0.id;
    const clientRow: any = { id: c.id, name: c.name };
    if (companyId) clientRow.company_id = companyId;
    if (contactId) clientRow.contact_id = contactId;
    let { error: cErr } = isTwin
      // the existing client keeps its name; it only learns its company when it had none
      ? (companyId ? await supabase.from("clients").update({ company_id: companyId }).eq("id", c.id).is("company_id", null) : { error: null })
      : await supabase.from("clients").upsert(clientRow);
    if (cErr && /contact_id/i.test(cErr.message)) { delete clientRow.contact_id; ({ error: cErr } = await supabase.from("clients").upsert(clientRow)); }
    if (cErr) { alert(`Could not save client: ${cErr.message}`); return null; }
    if (isTwin && contactId) await supabase.from("clients").update({ contact_id: contactId }).eq("id", c.id).is("contact_id", null);
    return c;
  };

  /** Saves a client row and one project row. `who`: the company and / or person a new client is (from the form). */
  const saveClientProject = async (c0: Client, p0: Project, who: ClientWho | null = null): Promise<boolean> => {
    const w = await prepareWho(who, p0);
    if (w.error) { alert(w.error); return false; }
    const companyId = w.companyId;
    const c = await ensureClient(c0, companyId, w.contactId);
    if (!c) return false;
    const p = c.id === c0.id ? p0 : { ...p0, clientId: c.id };

    const { error: pErr } = await supabase.from("projects").upsert({
      id: p.id,
      client_id: c.id,
      legal_name: p.legalName || null,
      vat_number: p.vatNumber || null,
      address: p.address,
      contacts: p.contacts,
      service_id: p.projectTypeId || null,
      kickoff_date: p.kickoffDate || null,
      signing_date: p.signingDate || null,
      ...(p.roleLines.length ? legacyColumnsOf(p.roleLines, roles) : {
        consultor_days: p.consultorDays, connector_days: p.connectorDays, price_per_day: p.pricePerDay,
        supervision_days: p.supervisionDays, supervision_price: p.supervisionPrice,
        supervision_discount_mode: p.supervisionDiscountMode, supervision_discount_value: p.supervisionDiscountValue,
      }),
      role_lines: p.roleLines,
      taxed: p.taxed,
      tax_rate: p.taxRate,
      payment_days: p.paymentDays,
      // per-role discounts live on the lines; only a "total" discount stays here
      discount_mode: !p.roleLines.length || p.discountMode === "total" ? p.discountMode : "none",
      discount_value: !p.roleLines.length || p.discountMode === "total" ? p.discountValue : 0,
      phases: p.phases,
      team: p.team,
      status: p.status || "open",
      end_date: p.endDate || null,
    });
    if (pErr) { alert(`Could not save project: ${pErr.message}`); return false; }

    // Also in Companies and Contacts.
    await syncClientToCrm(c.id, c.name, p, companyId ?? null, { noCompany: !!who && !companyId });

    await loadAll();
    setShowForm(false);
    setEditing(null);
    setDetailClient((d) => (d && (d.id === c.id || d.id === c0.id) ? c : d));
    return true;
  };

  /** A client (new or existing) won with products from the catalogue instead of a service. */
  const saveClientSale = async (c0: Client, sale: ProductSale): Promise<boolean> => {
    const w = await prepareWho(sale.who, sale);
    if (w.error) { alert(w.error); return false; }
    const c = await ensureClient(c0, w.companyId, w.contactId);
    if (!c) return false;
    const err = await saveClientProducts(c.id, null, sale.lines);
    if (err) { alert(`The client is saved, but not its products: ${err}`); await loadAll(); return false; }
    // Also in Companies and Contacts (the billing details and the people go there).
    await syncClientToCrm(c.id, c.name, { legalName: sale.legalName, vatNumber: sale.vatNumber, address: sale.address, contacts: sale.contacts } as Project, w.companyId, { noCompany: !!sale.who && !w.companyId });
    await loadAll();
    setShowForm(false);
    setEditing(null);
    setDetailClient((d) => (d && (d.id === c.id || d.id === c0.id) ? c : d));
    return true;
  };

  const deleteProject = async (id: string) => {
    const { error } = await supabase.from("projects").delete().eq("id", id);
    if (error) { alert(`Could not delete: ${error.message}`); return; }
    await loadAll();
  };

  /** Writes status changes; when the database has no hold dates yet (58 not run) it saves the rest and says so once. */
  const holdsWarned = useRef(false);
  const writeProject = async (id: string, row: Record<string, unknown>) => {
    let res = await supabase.from("projects").update(row).eq("id", id).select("id");
    if (res.error && "hold_periods" in row && /hold_periods|column|schema cache/i.test(res.error.message)) {
      const { hold_periods: _skip, ...rest } = row; void _skip;
      res = Object.keys(rest).length ? await supabase.from("projects").update(rest).eq("id", id).select("id") : { data: [{ id }], error: null } as any;
      if (!res.error && !holdsWarned.current) {
        holdsWarned.current = true;
        alert("The hold dates weren't kept: run sql/58_project_hold_dates.sql in Supabase.");
      }
    }
    return res;
  };

  /** Open / on hold / closed. The list changes at once; the database follows (put back if it refuses).
   *  Going on hold opens a pause today; leaving it closes the pause (on the end date when closing). */
  const setProjectStatus = async (p: Project, status: string, endDate: string | null): Promise<boolean> => {
    const before = projects.find((x) => x.id === p.id);
    const today = new Date().toISOString().slice(0, 10);
    const from = projectStatusOf(before?.status ?? p.status), to = projectStatusOf(status);
    const holds = holdsAfter(before?.holdPeriods ?? p.holdPeriods, from, to, to === "closed" && endDate ? endDate : today);
    const holdsChanged = JSON.stringify(holds) !== JSON.stringify(before?.holdPeriods ?? p.holdPeriods ?? []);
    setProjects((cur) => cur.map((x) => (x.id === p.id ? { ...x, status, endDate: endDate ?? "", holdPeriods: holds } : x)));
    const { data, error } = await writeProject(p.id, { status, end_date: endDate, ...(holdsChanged ? { hold_periods: holds } : {}) });
    if (error || !data?.length) {
      if (before) setProjects((cur) => cur.map((x) => (x.id === p.id ? before : x)));
      const msg = error?.message ?? "you can't change this project";
      alert(/check constraint|violates/i.test(msg) && status === "on_hold"
        ? "On hold isn't allowed by the database yet. Run sql/57_project_on_hold.sql in Supabase, then try again."
        : `Could not update project: ${msg}`);
      return false;
    }
    return true;
  };
  /** The pauses as edited by hand in the project panel. */
  const setProjectHolds = async (p: Project, holds: HoldPeriod[]): Promise<boolean> => {
    const before = projects.find((x) => x.id === p.id);
    const clean = parseHolds(holds);
    setProjects((cur) => cur.map((x) => (x.id === p.id ? { ...x, holdPeriods: clean } : x)));
    const { data, error } = await supabase.from("projects").update({ hold_periods: clean }).eq("id", p.id).select("id");
    if (error || !data?.length) {
      if (before) setProjects((cur) => cur.map((x) => (x.id === p.id ? before : x)));
      alert(error && /hold_periods|column|schema cache/i.test(error.message)
        ? "Run sql/58_project_hold_dates.sql in Supabase to keep the hold dates."
        : `Could not save the hold dates: ${error?.message ?? "you can't change this project"}`);
      return false;
    }
    return true;
  };

  const openNewProject = (c: Client) => {
    const mine = projects.filter((p) => p.clientId === c.id);
    const last = mine[mine.length - 1];
    const blank: Project = {
      id: crypto.randomUUID(),
      clientId: c.id,
      legalName: last?.legalName ?? "",
      vatNumber: last?.vatNumber ?? "",
      address: last?.address ?? { ...emptyAddress },
      contacts: last?.contacts ?? [],
      projectTypeId: "",
      kickoffDate: "", signingDate: "",
      consultorDays: 0, connectorDays: 0, pricePerDay: 0,
      supervisionDays: 0, supervisionPrice: 0,
      taxed: false, taxRate: 0, paymentDays: 0,
      discountMode: "none", discountValue: 0,
      supervisionDiscountMode: "none", supervisionDiscountValue: 0,
      roleLines: [],
      phases: [], team: [], status: "open", endDate: "",
    };
    setEditing({ client: c, project: blank });
  };

  /**
   * Marks a client as active again or as lost (churned). Losing a client can also stop its running
   * signed products, so they stop counting in the recurring revenue.
   */
  const setClientStatus = async (id: string, status: ClientStatus, opts: { at?: string | null; reason?: string | null; stopProducts?: boolean } = {}): Promise<string | null> => {
    const row = status === "churned"
      ? { status, churned_at: opts.at || new Date().toISOString().slice(0, 10), churn_reason: opts.reason?.trim() || null }
      : { status, churned_at: null, churn_reason: null };
    const { error } = await supabase.from("clients").update(row).eq("id", id);
    if (error) return /status|churn|schema cache|column/i.test(error.message) ? "Run 96_client_status.sql in Supabase first." : error.message;
    if (status === "churned" && opts.stopProducts) {
      const { error: e2 } = await supabase.from("client_products").update({ status: "churned" }).eq("client_id", id).or("status.is.null,status.ilike.%active%,status.ilike.%signed%,status.ilike.%live%");
      if (e2) return e2.message;
    }
    setClients((xs) => xs.map((c) => (c.id === id ? { ...c, status, churnedAt: status === "churned" ? row.churned_at : null, churnReason: status === "churned" ? row.churn_reason : null } : c)));
    return null;
  };

  return {
    // data
    clients, projects, projectTypes, blueprints, roles, usage, lineUsage, units, loaded, setProjectHolds,
    // ui state
    showForm, setShowForm, detailClient, setDetailClient, editing, setEditing,
    // actions
    loadAll, saveClientProject, saveClientSale, deleteProject, setProjectStatus, openNewProject, setClientStatus,
  };
}

export type ClientsData = ReturnType<typeof useClientsData>;
/* ============================================================================
   Customer success (17_customer_success.sql): owners, cadence, health,
   upsells, QBRs, ARR base, revenue movements, automatic follow-ups.
   Every call tolerates the tables not being there yet (returns NEEDS_CS).
   ============================================================================ */
export const NEEDS_CS = "Run 17_customer_success.sql in Supabase to turn on customer success.";
const csMissing = (e: { message?: string } | null | undefined) => !!e && /relation|does not exist|schema cache|column/i.test(e.message ?? "");
const csErr = (e: { message?: string } | null | undefined) => (!e ? null : csMissing(e) ? NEEDS_CS : e.message ?? "Not saved.");

export type CsHealthStatus = "green" | "amber" | "red";
export const CS_REASONS: { key: string; label: string; tone: CsHealthStatus }[] = [
  { key: "healthy", label: "Healthy client", tone: "green" },
  { key: "champion_left", label: "Champion left", tone: "red" },
  { key: "low_usage", label: "Low usage", tone: "amber" },
  { key: "billing_issue", label: "Billing issue", tone: "amber" },
  { key: "unhappy", label: "Unhappy with the service", tone: "red" },
  { key: "competitor", label: "Talking to a competitor", tone: "red" },
  { key: "budget_cut", label: "Budget cut", tone: "amber" },
  { key: "merger", label: "Merger / reorganisation", tone: "amber" },
  { key: "other", label: "Other", tone: "amber" },
];
export const UPSELL_STATUSES: { key: CsUpsell["status"]; label: string }[] = [
  { key: "idea", label: "Idea" }, { key: "planned", label: "Planned" }, { key: "contacted", label: "Contacted" },
  { key: "proposal", label: "Proposal" }, { key: "won", label: "Won" }, { key: "lost", label: "Lost" },
];
export const SPICED = [
  { key: "s", label: "Situation" }, { key: "p", label: "Pain" }, { key: "i", label: "Impact" },
  { key: "c", label: "Critical event" }, { key: "e", label: "Decision criteria" }, { key: "d", label: "Decision process" },
] as const;

export interface CsOwner { id: string; client_id: string; profile_id: string; is_primary: boolean }
export interface CsHealth { client_id: string; status: CsHealthStatus; reason: string | null; note: string | null; updated_at: string; updated_by: string | null }
export interface CsUpsell {
  id: string; client_id: string; kind: "product" | "tier" | "service" | "other";
  product_id: string | null; tier_id: string | null; service_id: string | null;
  title: string; est_value: number; ideal_contact_date: string | null;
  status: "idea" | "planned" | "contacted" | "proposal" | "won" | "lost";
  owner_id: string | null; notes: string | null; deal_id: string | null; won_at: string | null;
  created_at: string; updated_at: string;
  /** Upsell (more of what they have) or cross-sell (something new) — 129_expansion_pipelines.sql. It and its deal
      share one id (deal_id): made here, its deal is made in the upsell / cross-sell pipeline; made in Sales, it shows up here. */
  motion?: CsMotion;
}
export type CsMotion = "upsell" | "cross_sell";
export const MOTION_LABEL: Record<CsMotion, string> = { upsell: "Upsell", cross_sell: "Cross-sell" };
export interface CsQbr { id: string; client_id: string; meeting_date: string; spiced: Record<string, boolean>; status: "planned" | "done" | "cancelled"; notes: string | null; owner_id: string | null }
export interface ArrSnapshot { id: string; year: number; initial_arr: number; by_client: Record<string, number>; taken_at: string }
export interface RevenueEvent { id: string; client_id: string | null; event_date: string; kind: "expansion" | "contraction" | "churn"; amount: number; reason: string | null; upsell_id: string | null }
export type CsPriority = "high" | "medium" | "low";
export const CS_PRIORITIES: { key: CsPriority; label: string; days: number }[] = [
  { key: "high", label: "High", days: 14 }, { key: "medium", label: "Medium", days: 30 }, { key: "low", label: "Low", days: 60 },
];
export interface CsSettings { id: string | null; default_cadence_days: number; auto_tasks: boolean; priority_cadence: Record<CsPriority, number> }
export interface CsData {
  ready: boolean;
  owners: CsOwner[]; health: CsHealth[]; upsells: CsUpsell[]; qbrs: CsQbr[];
  snapshots: ArrSnapshot[]; events: RevenueEvent[]; settings: CsSettings;
  /** Each client's own cadence (days), when it has one. */
  cadence: Record<string, number>;
  /** Each client's contact priority, when it has one. */
  priority: Record<string, CsPriority>;
}
const num = (v: unknown) => Number(v) || 0;
const defaultPriCadence = (): Record<CsPriority, number> => ({ high: 14, medium: 30, low: 60 });

export async function loadCsData(): Promise<CsData> {
  const empty: CsData = { ready: false, owners: [], health: [], upsells: [], qbrs: [], snapshots: [], events: [], settings: { id: null, default_cadence_days: 30, auto_tasks: true, priority_cadence: defaultPriCadence() }, cadence: {}, priority: {} };
  const [ow, he, up, qb, sn, ev, st, cl] = await Promise.all([
    supabase.from("client_cs_owners").select("id, client_id, profile_id, is_primary"),
    supabase.from("client_health").select("client_id, status, reason, note, updated_at, updated_by"),
    supabase.from("client_upsells").select("*").order("created_at", { ascending: false }),
    supabase.from("qbr_meetings").select("*").order("meeting_date"),
    supabase.from("arr_snapshots").select("*").order("year"),
    supabase.from("cs_revenue_events").select("*").order("event_date", { ascending: false }),
    supabase.from("cs_settings").select("*").limit(1).maybeSingle(),
    supabase.from("clients").select("id, contact_cadence_days, cs_priority"),
  ]);
  if (ow.error && csMissing(ow.error)) return empty;
  const cadence: Record<string, number> = {};
  const priority: Record<string, CsPriority> = {};
  // before 88_cs_followups.sql there is no priority column: read the cadences alone
  const clRows = cl.error ? (((await supabase.from("clients").select("id, contact_cadence_days")).data ?? []) as any[]) : ((cl.data ?? []) as any[]);
  clRows.forEach((r) => { if (r.contact_cadence_days) cadence[r.id] = Number(r.contact_cadence_days); if (r.cs_priority) priority[r.id] = r.cs_priority; });
  const s: any = st.data;
  return {
    ready: true,
    owners: (ow.data ?? []) as CsOwner[],
    health: (he.data ?? []) as CsHealth[],
    upsells: ((up.data ?? []) as any[]).map((u) => ({ ...u, est_value: num(u.est_value) })) as CsUpsell[],
    qbrs: ((qb.data ?? []) as any[]).map((q) => ({ ...q, spiced: q.spiced ?? {} })) as CsQbr[],
    snapshots: ((sn.data ?? []) as any[]).map((x) => ({ ...x, initial_arr: num(x.initial_arr), by_client: x.by_client ?? {} })) as ArrSnapshot[],
    events: ((ev.data ?? []) as any[]).map((x) => ({ ...x, amount: num(x.amount) })) as RevenueEvent[],
    settings: s ? { id: s.id, default_cadence_days: Number(s.default_cadence_days) || 30, auto_tasks: s.auto_tasks !== false, priority_cadence: { ...defaultPriCadence(), ...(s.priority_cadence ?? {}) } } : empty.settings,
    cadence, priority,
  };
}

/** Who looks after a client: the whole list (the primary one first). */
export async function setClientOwners(clientId: string, profileIds: string[], primaryId: string | null): Promise<string | null> {
  const { data: cur, error } = await supabase.from("client_cs_owners").select("id, profile_id").eq("client_id", clientId);
  if (error) return csErr(error);
  const had = new Map(((cur ?? []) as any[]).map((r) => [r.profile_id as string, r.id as string]));
  const drop = [...had.keys()].filter((p) => !profileIds.includes(p));
  if (drop.length) { const { error: e } = await supabase.from("client_cs_owners").delete().eq("client_id", clientId).in("profile_id", drop); if (e) return csErr(e); }
  const add = profileIds.filter((p) => !had.has(p));
  if (add.length) { const { error: e } = await supabase.from("client_cs_owners").insert(add.map((p) => ({ client_id: clientId, profile_id: p, is_primary: p === primaryId }))); if (e) return csErr(e); }
  // one primary at most
  if (profileIds.length) {
    const prim = primaryId && profileIds.includes(primaryId) ? primaryId : profileIds[0];
    await supabase.from("client_cs_owners").update({ is_primary: false }).eq("client_id", clientId).neq("profile_id", prim);
    await supabase.from("client_cs_owners").update({ is_primary: true }).eq("client_id", clientId).eq("profile_id", prim);
  }
  return null;
}

export async function saveClientHealth(clientId: string, h: { status: CsHealthStatus; reason: string | null; note: string | null }): Promise<string | null> {
  const { data: auth } = await supabase.auth.getUser();
  const row = { client_id: clientId, status: h.status, reason: h.reason, note: h.note, updated_at: new Date().toISOString(), updated_by: auth.user?.id ?? null };
  const { error } = await supabase.from("client_health").upsert(row, { onConflict: "client_id" });
  return csErr(error);
}

export async function saveUpsell(u: Partial<CsUpsell> & { client_id: string; title: string }): Promise<{ upsell: CsUpsell | null; error: string | null }> {
  const row: any = {
    client_id: u.client_id, kind: u.kind ?? "product", product_id: u.product_id ?? null, tier_id: u.tier_id ?? null, service_id: u.service_id ?? null,
    title: u.title.trim(), est_value: num(u.est_value), ideal_contact_date: u.ideal_contact_date || null, status: u.status ?? "idea",
    owner_id: u.owner_id ?? null, notes: u.notes?.trim() || null, deal_id: u.deal_id ?? null,
    won_at: u.status === "won" ? (u.won_at ?? new Date().toISOString().slice(0, 10)) : null,
    updated_at: new Date().toISOString(),
    motion: u.motion ?? "upsell",
  };
  // the database makes its deal (an upsell / cross-sell pipeline) and hands back deal_id
  const write = (r: any) => (u.id
    ? supabase.from("client_upsells").update(r).eq("id", u.id).select().single()
    : supabase.from("client_upsells").insert(r).select().single());
  let res = await write(row);
  if (res.error && /motion/i.test(res.error.message)) { const { motion: _m, ...rest } = row; void _m; res = await write(rest); }
  if (res.error || !res.data) return { upsell: null, error: csErr(res.error) ?? "Not saved." };
  const saved = { ...(res.data as any), est_value: num((res.data as any).est_value) } as CsUpsell;
  // a won upsell is expansion revenue (one movement per upsell, kept in step)
  if (saved.status === "won") {
    const { data: ex } = await supabase.from("cs_revenue_events").select("id").eq("upsell_id", saved.id).maybeSingle();
    const ev = { client_id: saved.client_id, kind: "expansion", amount: saved.est_value, event_date: saved.won_at ?? new Date().toISOString().slice(0, 10), reason: `Upsell: ${saved.title}`, upsell_id: saved.id };
    if (ex) await supabase.from("cs_revenue_events").update(ev).eq("id", (ex as any).id);
    else await supabase.from("cs_revenue_events").insert(ev);
  } else {
    await supabase.from("cs_revenue_events").delete().eq("upsell_id", saved.id);
  }
  return { upsell: saved, error: null };
}
export async function deleteUpsell(id: string): Promise<string | null> {
  const { error } = await supabase.from("client_upsells").delete().eq("id", id);
  return csErr(error);
}

export async function saveQbr(q: Partial<CsQbr> & { client_id: string; meeting_date: string }): Promise<{ qbr: CsQbr | null; error: string | null }> {
  const row: any = { client_id: q.client_id, meeting_date: q.meeting_date, spiced: q.spiced ?? {}, status: q.status ?? "planned", notes: q.notes ?? null, owner_id: q.owner_id ?? null };
  const res = q.id ? await supabase.from("qbr_meetings").update(row).eq("id", q.id).select().single() : await supabase.from("qbr_meetings").insert(row).select().single();
  if (res.error || !res.data) return { qbr: null, error: csErr(res.error) ?? "Not saved." };
  return { qbr: { ...(res.data as any), spiced: (res.data as any).spiced ?? {} } as CsQbr, error: null };
}
export async function deleteQbr(id: string): Promise<string | null> {
  const { error } = await supabase.from("qbr_meetings").delete().eq("id", id);
  return csErr(error);
}

/** Freezes the ARR a year starts with (the base for NRR and churn). */
export async function freezeArr(year: number, total: number, byClient: Record<string, number>): Promise<string | null> {
  const { data: ex } = await supabase.from("arr_snapshots").select("id").eq("year", year).maybeSingle();
  const row = { year, initial_arr: Math.round(total * 100) / 100, by_client: byClient, taken_at: new Date().toISOString() };
  const { error } = ex ? await supabase.from("arr_snapshots").update(row).eq("id", (ex as any).id) : await supabase.from("arr_snapshots").insert(row);
  return csErr(error);
}

export async function addRevenueEvent(e: Omit<RevenueEvent, "id" | "upsell_id">): Promise<string | null> {
  const { error } = await supabase.from("cs_revenue_events").insert({ ...e, amount: Math.abs(num(e.amount)) });
  return csErr(error);
}
export async function deleteRevenueEvent(id: string): Promise<string | null> {
  const { error } = await supabase.from("cs_revenue_events").delete().eq("id", id);
  return csErr(error);
}

export async function saveCsSettings(s: CsSettings): Promise<string | null> {
  const pc = Object.fromEntries(Object.entries(s.priority_cadence ?? {}).map(([k, v]) => [k, Math.max(1, Math.round(Number(v) || 1))]));
  const row: any = { default_cadence_days: Math.max(1, Math.round(s.default_cadence_days)), auto_tasks: s.auto_tasks, priority_cadence: pc, updated_at: new Date().toISOString() };
  let { error } = s.id ? await supabase.from("cs_settings").update(row).eq("id", s.id) : await supabase.from("cs_settings").insert(row);
  if (error && /priority_cadence/i.test(error.message)) {   // before 88_cs_followups.sql
    delete row.priority_cadence;
    ({ error } = s.id ? await supabase.from("cs_settings").update(row).eq("id", s.id) : await supabase.from("cs_settings").insert(row));
  }
  return csErr(error);
}
/** How often a client should hear from us: its own cadence, else its priority's, else the default. */
export const cadenceOf = (cs: CsData | null, clientId: string) =>
  cs?.cadence[clientId] ?? (cs?.priority[clientId] ? cs.settings.priority_cadence[cs.priority[clientId]] : undefined) ?? cs?.settings.default_cadence_days ?? 30;
export async function setClientPriority(clientId: string, p: CsPriority | null): Promise<string | null> {
  const { error } = await supabase.from("clients").update({ cs_priority: p }).eq("id", clientId);
  return error ? (/cs_priority/i.test(error.message) ? NEEDS_AUTO : error.message) : null;
}

/* ---------- automatic e-mail follow-ups (88_cs_followups.sql) ---------- */
export const NEEDS_AUTO = "Automatic e-mails need 88_cs_followups.sql in Supabase.";
export interface CsAttachment {
  path: string; name: string; size: number; type: string;
  /** filled in for each client when it goes out: "text" (HTML, TXT… with {{fields}} in it) or "pdf" */
  kind?: "pdf" | "text" | "other";
  /** a PDF's form fields → the field that fills each ("" leaves it as it is) */
  fields?: Record<string, string>;
  /** {{fields}} written in a PDF's text: where each one is (points, from the bottom left of its page) */
  spots?: CsSpot[];
  /** the {{fields}} found in the file */
  tags?: string[];
  /** a PDF's text changed in the editor (a line written again, or new text put on a page), {{fields}} and all */
  edits?: CsEdit[];
}
/** One change to a PDF's text: a line written again (orig: what it said) or new text (no orig). Points, from the page's bottom left; y is the baseline. */
export interface CsEdit { id: string; page: number; x: number; y: number; w: number; size: number; text: string; orig?: string | null; font?: "sans" | "serif" | "mono"; bold?: boolean; color?: CsRgb; patch?: CsPatch }
/** Is a {{field}} written in a PDF (or one of its lines) under a line changed in the editor? */
export const csUnderEdit = (s: { page: number; x: number; y: number }, edits: CsEdit[] | undefined) =>
  (edits ?? []).some((e) => e.orig != null && e.page === s.page && Math.abs(e.y - s.y) < 0.6 && s.x >= e.x - 0.6 && s.x <= e.x + Math.max(1, e.w));
/** pdf.js, loaded the first time a PDF is read. */
// pdf.js 6 (src/components/vendor/pdfjs, Apache-2.0): the 4.x in node_modules can't draw function-based gradients
// (ShadingType 1, which Chrome's "Save as PDF" writes) and paints them hot pink, which the patches then copied.
export async function loadPdfjs(): Promise<any> {
  const [lib, worker]: any[] = await Promise.all([import("../../../components/vendor/pdfjs/pdf.min.mjs?url"), import("../../../components/vendor/pdfjs/pdf.worker.min.mjs?url")]);
  const pdfjs: any = await import(/* @vite-ignore */ String(lib.default ?? lib));
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = String(worker.default ?? worker);
  return pdfjs;
}
/** An attachment's bytes, as stored. */
export async function csFileBlob(path: string): Promise<Blob | null> {
  const { data } = await supabase.storage.from("cs-files").download(path);
  return data ?? null;
}
/** where a {{field}} is written in a PDF: the line of text it is in (its start, width and text) and its place in it */
export interface CsSpot { page: number; x: number; y: number; w: number; size: number; key: string; text?: string; at?: number; len?: number; patch?: CsPatch; color?: CsRgb }
/** What covers a line of a PDF that is written again: its own background with the text taken out (an image), placed in points. */
export interface CsPatch { x: number; y: number; w: number; h: number; img: string; pv?: number }
/** Patches made with the pdf.js above carry this; older ones (made with pdf.js 4, pink where a page has a gradient) are made again. */
export const CS_PATCH_V = 2;
export const csStalePatch = (p?: CsPatch | null) => !!p?.img && p.pv !== CS_PATCH_V;
/** A colour, 0–1 each. */
export type CsRgb = [number, number, number];
/** The area a line of text covers (points, bottom left), for its patch. */
export const csLineBox = (x: number, y: number, w: number, size: number) => ({ x: x - 1, y: y - size * 0.3, w: w + 2, h: size * 1.3 });
/**
 * A patch for a line of a page drawn on a canvas (box in canvas pixels, top left): the background with the
 * text taken out — each column blended from just above the line to just below it, so gradients and photos
 * carry on — and the colour the text was written in.
 */
export function csPatchOf(cv: HTMLCanvasElement, box: { x: number; y: number; w: number; h: number }): { img: string; color: CsRgb } | null {
  try {
    const ctx = cv.getContext("2d", { willReadFrequently: true } as any) as CanvasRenderingContext2D | null;
    if (!ctx) return null;
    const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(cv.width, Math.ceil(box.x + box.w)), y1 = Math.min(cv.height, Math.ceil(box.y + box.h));
    const w = x1 - x0, h = y1 - y0;
    if (w < 2 || h < 2) return null;
    const ya = Math.max(0, y0 - 2), yb = Math.min(cv.height, y1 + 2);
    const data = ctx.getImageData(x0, ya, w, yb - ya).data;
    const px = (r: number, c: number) => { const i = ((r - ya) * w + c) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    const avg = (rows: number[], c: number) => { const xs = rows.filter((r) => r >= ya && r < yb).map((r) => px(r, c)); const n = Math.max(1, xs.length); return [0, 1, 2].map((k) => xs.reduce((t, v) => t + v[k], 0) / n); };
    const out = document.createElement("canvas"); out.width = w; out.height = h;
    const oc = out.getContext("2d")!; const img = oc.createImageData(w, h);
    const ink: { d: number; c: number[] }[] = [];
    for (let c = 0; c < w; c++) {
      const top = avg([y0 - 2, y0 - 1], c), bot = avg([y1, y1 + 1], c);
      for (let r = 0; r < h; r++) {
        const t = (r + 0.5) / h, bg = [0, 1, 2].map((k) => top[k] + (bot[k] - top[k]) * t);
        const i = (r * w + c) * 4;
        img.data[i] = bg[0]; img.data[i + 1] = bg[1]; img.data[i + 2] = bg[2]; img.data[i + 3] = 255;
        const p = px(y0 + r, c), d = Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
        if (d > 90) ink.push({ d, c: p });
      }
    }
    oc.putImageData(img, 0, 0);
    // the text's colour: the pixels that stand out most from the background
    let color: CsRgb;
    if (ink.length) {
      ink.sort((a, b) => b.d - a.d);
      const top = ink.slice(0, Math.max(1, Math.ceil(ink.length * 0.25)));
      color = [0, 1, 2].map((k) => top.reduce((t, v) => t + v.c[k], 0) / top.length / 255) as CsRgb;
    } else {
      const mid = avg([y0 - 1], Math.floor(w / 2)); const light = (mid[0] * 0.3 + mid[1] * 0.59 + mid[2] * 0.11) > 140;
      color = light ? [0.08, 0.1, 0.09] : [1, 1, 1];
    }
    let url = out.toDataURL("image/png");
    if (url.length > 90_000) url = out.toDataURL("image/jpeg", 0.92);
    return { img: url, color };
  } catch {
    return null;
  }
}
const TEXT_EXT = /\.(html?|txt|csv|md|xml|json|svg)$/i;
/** Plain names a PDF form field may have for a field of ours (client, nombre_cliente, Company…). */
const FIELD_ALIAS: [RegExp, string][] = [
  [/^(client|clientname|cliente|nombrecliente|company|companyname|empresa|nombreempresa|customer|account)$/, "client"],
  [/^(legalname|razonsocial|legal)$/, "legal_name"],
  [/^(firstname|nombre|name|contactfirstname)$/, "first_name"],
  [/^(contactname|fullname|contact|contacto|nombrecompleto)$/, "contact_name"],
  [/^(owner|ownername|sender|sendername|comercial|consultor)$/, "owner_name"],
  [/^(owneremail|senderemail)$/, "owner_email"],
  [/^(renewaldate|renewal|fecharenovacion|renovacion)$/, "renewal_date"],
  [/^(today|date|fecha|hoy)$/, "today"],
  [/^(year|ano|anio)$/, "year"],
];
const fieldFor = (name: string): string => {
  const raw = String(name ?? "").toLowerCase();
  const tag = /\{\{\s*([a-z_]+)\s*\}\}/.exec(raw)?.[1];
  if (tag && CS_TAGS.some((t) => t.key === tag)) return tag;
  const n = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "");
  if (CS_TAGS.some((t) => t.key.replace(/_/g, "") === n)) return CS_TAGS.find((t) => t.key.replace(/_/g, "") === n)!.key;
  return FIELD_ALIAS.find(([re]) => re.test(n))?.[1] ?? "";
};
/** What in a file can be filled in for each client: {{fields}} in a text file, a PDF's form fields and the {{fields}} written in it. */
export async function inspectCsFile(f: Blob, name: string, type: string): Promise<Pick<CsAttachment, "kind" | "fields" | "spots" | "tags">> {
  const isPdf = /pdf/i.test(type) || /\.pdf$/i.test(name);
  const isText = !isPdf && (/^text\//i.test(type) || TEXT_EXT.test(name));
  const found = (txt: string) => [...new Set([...txt.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase()))];
  try {
    if (isText) return { kind: "text", tags: found(await f.text()) };
    if (!isPdf) return { kind: "other" };
    const pdfjs = await loadPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
    const fields: Record<string, string> = {};
    try {
      const objs = (await doc.getFieldObjects()) ?? {};
      Object.entries(objs).forEach(([nm, xs]: [string, any]) => { if ((xs as any[]).some((o) => o?.type === "text" || o?.type === "textfield" || o?.fieldType === "Tx" || !o?.type)) fields[nm] = fieldFor(nm); });
    } catch { /* no form */ }
    const spots: CsSpot[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, 30); p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const found: CsSpot[] = [];
      for (const it of tc.items as any[]) {
        const str = String(it.str ?? "");
        if (!str.includes("{{")) continue;
        const [, , c, d, e, fy] = it.transform as number[];
        const size = Math.hypot(c, d) || Number(it.height) || 10;
        for (const m of str.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)) {
          const k = m[1].toLowerCase();
          if (!CS_TAGS.some((t) => t.key === k)) continue;
          found.push({ page: p - 1, x: e, y: fy, w: Number(it.width) || 0, size, key: k, text: str, at: m.index ?? 0, len: m[0].length });
        }
      }
      // what goes under each of those lines when it's written again: its own background, and its text's colour
      if (found.length && typeof document !== "undefined") {
        try {
          const vp = page.getViewport({ scale: 2 });
          const cv = document.createElement("canvas"); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
          await page.render({ canvasContext: cv.getContext("2d")!, viewport: vp }).promise;
          const done = new Map<string, { img: string; color: CsRgb } | null>();
          for (const sp of found) {
            const b = csLineBox(sp.x, sp.y, sp.w, sp.size);
            const k = `${sp.x}|${sp.y}|${sp.text}`;
            if (!done.has(k)) {
              const [ax, ay] = vp.convertToViewportPoint(b.x, b.y + b.h); const [bx, by] = vp.convertToViewportPoint(b.x + b.w, b.y);
              done.set(k, csPatchOf(cv, { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) }));
            }
            const got = done.get(k);
            if (got) { sp.patch = { ...b, img: got.img, pv: CS_PATCH_V }; sp.color = got.color; }
          }
        } catch { /* drawn without */ }
      }
      spots.push(...found);
    }
    try { await doc.destroy(); } catch { /* ignore */ }
    return { kind: "pdf", fields, spots, tags: [...new Set([...Object.values(fields).filter(Boolean), ...spots.map((x) => x.key)])] };
  } catch {
    return { kind: isPdf ? "pdf" : "other" };
  }
}
/** The file as one client gets it (fields filled in), to open and check. */
export async function previewCsAttachment(a: CsAttachment, clientId: string | null): Promise<{ blob: Blob | null; name?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("cs-engine", { body: { action: "cs_attachment_preview", attachment: a, clientId } });
  if (error) {
    let msg = error.message;
    try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep the message */ }
    return { blob: null, error: /unknown action/i.test(msg) ? "The e-mail sender needs updating (outlook-sync)." : msg };
  }
  const bin = atob(String((data as any)?.contentBytes ?? ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { blob: new Blob([bytes], { type: (data as any)?.contentType || a.type || "application/octet-stream" }), name: (data as any)?.name };
}
export interface CsDesign { accent?: string; brand?: string; title?: string; button_label?: string; button_url?: string; signoff?: string; footer?: string }
export interface CsTemplate { id: string; name: string; subject: string; body_html: string; html: string; design: CsDesign; attachments: CsAttachment[]; variants?: CsVariant[]; folder_id?: string | null; created_by?: string | null; created_at?: string; updated_at?: string }
/** A folder of e-mail blueprints (92_cs_template_folders.sql). */
export interface CsFolder { id: string; name: string; color: string | null; sort: number }
/** Another version of a blueprint (its own subject and text, same look and files) for the clients it names. */
export interface CsVariant { id: string; name: string; subject: string; body_html: string; html: string; audience: CsVariantAudience }
export interface CsVariantAudience { clients?: string[]; owners?: string[]; priorities?: string[]; health?: string[] }
/** Does a version apply to a client? Picked clients, else every rule set must hold (a version with no rule applies to nobody). */
export function csVariantFits(a: CsVariantAudience | undefined, c: { id: string; owners: string[]; priority: string | null; health: string | null }): boolean {
  const x = a ?? {};
  if (x.clients?.length) return x.clients.includes(c.id);
  const rules = [x.owners, x.priorities, x.health].filter((r) => r?.length);
  if (!rules.length) return false;
  if (x.owners?.length && !c.owners.some((o) => x.owners!.includes(o))) return false;
  if (x.priorities?.length && !x.priorities.includes(c.priority ?? "none")) return false;
  if (x.health?.length && !x.health.includes(c.health ?? "none")) return false;
  return true;
}
/** The version of a blueprint a client gets (null: the main one). */
export function csVariantFor(t: Pick<CsTemplate, "variants"> | null | undefined, c: { id: string; owners: string[]; priority: string | null; health: string | null }): CsVariant | null {
  return (t?.variants ?? []).find((v) => csVariantFits(v.audience, c)) ?? null;
}
export interface CsStep { id: string; template_id: string; wait_days: number }
export interface CsAudience {
  priorities?: string[]; types?: string[]; health?: string[]; clients?: string[]; exclude?: string[];
  /** addresses taken out by hand (lower case): never sent to, whichever client they belong to */
  exclude_emails?: string[];
  /** only once a client's last contact is this many days old (91_cs_quiet_rule.sql); none: no such rule */
  quiet_days?: number | null;
  /** with quiet_days: a client's round stops as soon as someone is in touch (default on) */
  quiet_stop?: boolean;
  /** start_mode "dates" (167_cs_start_dates.sql): the days it starts on ("YYYY-MM-DD"), every year unless dates_yearly is false */
  dates?: string[]; dates_yearly?: boolean;
  /** what the client has (175_cs_offerings.sql, Customer success › Accounts › Products): every rule must hold */
  offers?: { id: string; has: boolean }[];
}
export interface CsSequence {
  id: string; name: string; active: boolean; audience: CsAudience; steps: CsStep[];
  start_mode: "now" | "before_renewal" | "dates"; start_days: number; repeat: boolean;
  recipients: "main" | "all" | "billing"; sender: "owner" | "me"; log_contact: boolean;
  created_by?: string | null; created_at?: string;
  /** sequence: recurring, by itself · campaign: one e-mail, sent once when you press Send (108_cs_campaigns.sql) */
  kind?: "sequence" | "campaign";
  /** a team (shared) mailbox it goes out from, sent with the sender's own Outlook — they need "Send as" on it */
  from_address?: string | null;
  launched_at?: string | null; launched_by?: string | null;
  /** the steps as a tree — e-mails, "wait and check" branches, tasks, end (114_cs_flows.sql; CsFlow.tsx).
   *  steps then holds just its e-mails, for the lists */
  flow?: { nodes: CsFlowNode[] } | null;
}
export const NEEDS_CAMPAIGNS = "One-time campaigns and team mailboxes need 108_cs_campaigns.sql in Supabase.";
export interface CsRun { id: string; sequence_id: string; client_id: string; step: number; status: "active" | "paused" | "done" | "excluded"; next_at: string | null; cycle: number; last_sent_at: string | null; to_emails: string[] | null; manual: boolean; started_at?: string | null;
  /** where it is in the tree, and until when a "wait and check" waits (114_cs_flows.sql) */
  node?: string | null; wait_until?: string | null }
export interface CsMailLog { id: string; sequence_id: string | null; run_id: string | null; client_id: string | null; template_id: string | null; step: number | null; to_emails: string[] | null; subject: string | null; status: "sent" | "failed" | "skipped" | "test"; error: string | null; sent_by: string | null; sent_at: string;
  /** tracking (114_cs_flows.sql): opened (its pictures loaded), a link clicked, a reply seen in a mailbox */
  node?: string | null; opened_at?: string | null; clicked_at?: string | null; replied_at?: string | null; from_address?: string | null;
  /** how many times it was opened / clicked, the version it went out in */
  opens?: number | null; clicks?: number | null; variant?: string | null }
export interface CsAuto { ready: boolean; templates: CsTemplate[]; sequences: CsSequence[]; runs: CsRun[]; log: CsMailLog[]; folders: CsFolder[]; foldersReady?: boolean }

/**
 * A PDF's patches made again from the file (same place, same text colour), for the ones made before CS_PATCH_V.
 * Returns the attachment with its new patches, or null when there's nothing to do (or it can't be read).
 */
export async function csHealAttachment(a: CsAttachment): Promise<CsAttachment | null> {
  if (![...(a.edits ?? []), ...(a.spots ?? [])].some((x) => csStalePatch(x.patch))) return null;
  try {
    const blob = await csFileBlob(a.path);
    if (!blob || typeof document === "undefined") return null;
    const pdfjs = await loadPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
    const drawn = new Map<number, { cv: HTMLCanvasElement; vp: any } | null>();
    const pageOf = async (n: number) => {
      if (!drawn.has(n)) {
        let got: { cv: HTMLCanvasElement; vp: any } | null = null;
        if (n >= 0 && n < doc.numPages) {
          const page = await doc.getPage(n + 1);
          const vp = page.getViewport({ scale: 3 });
          const cv = document.createElement("canvas"); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
          await page.render({ canvasContext: cv.getContext("2d")!, viewport: vp, annotationMode: pdfjs.AnnotationMode?.ENABLE ?? 1 }).promise;
          got = { cv, vp };
        }
        drawn.set(n, got);
      }
      return drawn.get(n) ?? null;
    };
    const fix = async <T extends { page: number; patch?: CsPatch }>(x: T): Promise<T> => {
      if (!csStalePatch(x.patch)) return x;
      const pg = await pageOf(Number(x.page) || 0);
      if (!pg) return x;
      const b = x.patch!;
      const [ax, ay] = pg.vp.convertToViewportPoint(b.x, b.y + b.h); const [bx, by] = pg.vp.convertToViewportPoint(b.x + b.w, b.y);
      const got = csPatchOf(pg.cv, { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) });
      return got ? { ...x, patch: { ...b, img: got.img, pv: CS_PATCH_V } } : x;   // the text keeps the colour it has (it may have been picked)
    };
    const edits: CsEdit[] = [];
    for (const e of a.edits ?? []) edits.push(await fix(e));
    const spots: CsSpot[] = [];
    for (const sp of a.spots ?? []) spots.push(await fix(sp));
    try { await doc.destroy(); } catch { /* ignore */ }
    return { ...a, ...(a.edits ? { edits } : {}), ...(a.spots ? { spots } : {}) };
  } catch {
    return null;
  }
}
/** Blueprints whose PDFs still have old patches: made again and saved (once — they carry CS_PATCH_V after). */
async function csHealTemplates(templates: CsTemplate[]): Promise<CsTemplate[]> {
  const out: CsTemplate[] = [];
  for (const t of templates) {
    const atts = t.attachments ?? [];
    if (!atts.some((a) => [...(a.edits ?? []), ...(a.spots ?? [])].some((x) => csStalePatch(x.patch)))) { out.push(t); continue; }
    let changed = false;
    const next: CsAttachment[] = [];
    for (const a of atts) { const h = await csHealAttachment(a); if (h) changed = true; next.push(h ?? a); }
    if (changed) {
      const { error } = await supabase.from("cs_email_templates").update({ attachments: next }).eq("id", t.id);
      out.push(error ? t : { ...t, attachments: next });
    } else out.push(t);
  }
  return out;
}

export async function loadCsAuto(): Promise<CsAuto> {
  const [t, s, r, l, f] = await Promise.all([
    supabase.from("cs_email_templates").select("*").order("created_at"),
    supabase.from("cs_sequences").select("*").order("created_at"),
    supabase.from("cs_sequence_runs").select("*"),
    supabase.from("cs_email_log").select("*").order("sent_at", { ascending: false }).limit(300),
    supabase.from("cs_email_folders").select("id, name, color, sort").order("sort").order("created_at"),
  ]);
  if (t.error) return { ready: false, templates: [], sequences: [], runs: [], log: [], folders: [] };
  return {
    ready: true,
    folders: ((f.data ?? []) as any[]).map((x) => ({ id: x.id, name: x.name ?? "Folder", color: x.color ?? null, sort: Number(x.sort) || 0 })),
    foldersReady: !f.error,
    templates: await csHealTemplates(((t.data ?? []) as any[]).map((x) => ({ ...x, design: x.design ?? {}, attachments: Array.isArray(x.attachments) ? x.attachments : [] }))),
    sequences: ((s.data ?? []) as any[]).map(csSeqRow),
    runs: (r.data ?? []) as CsRun[],
    log: (l.data ?? []) as CsMailLog[],
  };
}
export async function saveCsTemplate(t: Partial<CsTemplate>): Promise<{ row: CsTemplate | null; error: string | null }> {
  const row: Record<string, unknown> = { name: t.name?.trim() || "Untitled e-mail", subject: t.subject ?? "", body_html: t.body_html ?? "", html: t.html ?? "", design: t.design ?? {}, attachments: t.attachments ?? [], variants: t.variants ?? [], updated_at: new Date().toISOString() };
  const go = () => (t.id ? supabase.from("cs_email_templates").update(row).eq("id", t.id).select("*").single() : supabase.from("cs_email_templates").insert(row).select("*").single());
  if (t.folder_id !== undefined) row.folder_id = t.folder_id || null;
  let res = await go();
  if (res.error && /folder_id/i.test(res.error.message)) { delete row.folder_id; res = await go(); }   // before 92_cs_template_folders.sql
  if (res.error && /variants/i.test(res.error.message)) {   // before 90_cs_blueprint_versions.sql
    if ((t.variants ?? []).length) return { row: null, error: "Run 90_cs_blueprint_versions.sql to keep versions." };
    delete row.variants; res = await go();
  }
  return { row: (res.data as any) ?? null, error: res.error ? (csMissing(res.error) ? NEEDS_AUTO : res.error.message) : null };
}
export const NEEDS_FOLDERS = "Folders need 92_cs_template_folders.sql in Supabase.";
/** A blueprint folder, new (no id) or changed. */
export async function saveCsFolder(f: Partial<CsFolder>): Promise<{ row: CsFolder | null; error: string | null }> {
  const row = { name: f.name?.trim() || "New folder", color: f.color ?? null, sort: Math.round(Number(f.sort) || 0) };
  const res = f.id ? await supabase.from("cs_email_folders").update(row).eq("id", f.id).select("id, name, color, sort").single()
    : await supabase.from("cs_email_folders").insert(row).select("id, name, color, sort").single();
  if (res.error) return { row: null, error: /cs_email_folders|relation|schema cache/i.test(res.error.message) ? NEEDS_FOLDERS : res.error.message };
  return { row: res.data as any, error: null };
}
/** Deletes a folder; its blueprints stay, not in any folder. */
export async function deleteCsFolder(id: string): Promise<string | null> {
  const { error } = await supabase.from("cs_email_folders").delete().eq("id", id);
  return error?.message ?? null;
}
/** Moves a blueprint into a folder (null: out of every folder). */
export async function moveCsTemplate(id: string, folderId: string | null): Promise<string | null> {
  const { error } = await supabase.from("cs_email_templates").update({ folder_id: folderId }).eq("id", id);
  return error ? (/folder_id/i.test(error.message) ? NEEDS_FOLDERS : error.message) : null;
}
export async function deleteCsTemplate(id: string): Promise<string | null> {
  const { error } = await supabase.from("cs_email_templates").delete().eq("id", id);
  return error?.message ?? null;
}
/** a sequence row as the page uses it: with a tree, its steps are the tree's e-mails */
export function csSeqRow(x: any): CsSequence {
  const nodes = Array.isArray(x?.flow?.nodes) && x.flow.nodes.length ? x.flow.nodes : null;
  const steps = nodes ? flowEmails(nodes).map((n) => ({ id: n.id, template_id: n.template_id ?? "", wait_days: Number(n.wait_days) || 0 })) : Array.isArray(x.steps) ? x.steps : [];
  return { ...x, audience: x.audience ?? {}, steps, flow: nodes ? { nodes } : null };
}
export const NEEDS_FLOWS = "Branches, tasks and e-mail tracking need 114_cs_flows.sql in Supabase.";
export async function saveCsSequence(q: Partial<CsSequence>): Promise<{ row: CsSequence | null; error: string | null }> {
  const row = {
    name: q.name?.trim() || "Untitled follow-up", active: !!q.active, audience: q.audience ?? {}, steps: q.steps ?? [],
    start_mode: q.start_mode ?? "now", start_days: Math.max(0, Math.round(Number(q.start_days) || 0)), repeat: !!q.repeat,
    recipients: q.recipients ?? "main", sender: q.sender ?? "owner", log_contact: q.log_contact !== false, updated_at: new Date().toISOString(),
  } as Record<string, unknown>;
  const extra = q.kind === "campaign" || !!q.from_address?.trim();
  if (q.kind) row.kind = q.kind;
  if (q.from_address !== undefined) row.from_address = q.from_address?.trim() || null;
  if (q.flow !== undefined) row.flow = q.flow?.nodes?.length ? { nodes: q.flow.nodes } : null;
  const go = () => (q.id ? supabase.from("cs_sequences").update(row).eq("id", q.id).select("*").single() : supabase.from("cs_sequences").insert(row).select("*").single());
  let res = await go();
  if (res.error && /kind|from_address|column/i.test(res.error.message) && !csMissing(res.error)) {   // before 108_cs_campaigns.sql
    if (extra) return { row: null, error: NEEDS_CAMPAIGNS };
    delete row.kind; delete row.from_address; res = await go();
  }
  if (res.error && /flow/i.test(res.error.message)) {   // before 114_cs_flows.sql: a straight list of e-mails still works
    if (q.flow?.nodes && flowHasBranches(q.flow.nodes)) return { row: null, error: NEEDS_FLOWS };
    delete row.flow; res = await go();
  }
  return { row: res.data ? csSeqRow(res.data) : null, error: res.error ? (csMissing(res.error) ? NEEDS_AUTO : res.error.message) : null };
}
export async function deleteCsSequence(id: string): Promise<string | null> {
  const { error } = await supabase.from("cs_sequences").delete().eq("id", id);
  return error?.message ?? null;
}
/** One client in one sequence: pause, resume, leave out, put in by hand, its own recipients, send it now. */
export async function setCsRun(sequenceId: string, clientId: string, patch: Partial<CsRun>): Promise<{ row: CsRun | null; error: string | null }> {
  const { data: cur } = await supabase.from("cs_sequence_runs").select("*").eq("sequence_id", sequenceId).eq("client_id", clientId).maybeSingle();
  const res = cur
    ? await supabase.from("cs_sequence_runs").update(patch).eq("id", (cur as any).id).select("*").single()
    : await supabase.from("cs_sequence_runs").insert({ sequence_id: sequenceId, client_id: clientId, step: 0, status: "active", next_at: new Date().toISOString(), ...patch }).select("*").single();
  return { row: (res.data as any) ?? null, error: res.error?.message ?? null };
}
/** The company's folder in the attachments bucket. */
async function csTenantId(): Promise<string | null> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data } = await supabase.from("profiles").select("tenant_id").eq("id", auth.user.id).maybeSingle();
  return (data as any)?.tenant_id ?? null;
}
export async function uploadCsFile(f: File): Promise<{ file: CsAttachment | null; error: string | null }> {
  if (f.size > 3_000_000) return { file: null, error: `${f.name} is over 3 MB — e-mails can't carry it.` };
  const tenant = await csTenantId();
  if (!tenant) return { file: null, error: "No company to file it under." };
  const path = `${tenant}/${Date.now().toString(36)}-${f.name.replace(/[^\w.\- ]+/g, "_")}`;
  const { error } = await supabase.storage.from("cs-files").upload(path, f, { contentType: f.type || undefined });
  if (error) return { file: null, error: /bucket|not found/i.test(error.message) ? NEEDS_AUTO : error.message };
  const info = await inspectCsFile(f, f.name, f.type || "");
  return { file: { path, name: f.name, size: f.size, type: f.type || "application/octet-stream", ...info }, error: null };
}
export async function removeCsFile(path: string) { await supabase.storage.from("cs-files").remove([path]); }
/** Sends what is due now (your company) — the same as the hourly run. */
export async function runCsSequences(): Promise<{ sent?: number; enrolled?: number; failed?: number; skipped?: number; error?: string }> {
  const { data, error } = await supabase.functions.invoke("cs-engine", { body: { action: "cs_run" } });
  if (error) return { error: error.message };
  return (data ?? {}) as any;
}
/** Sends a one-time campaign now: the clients it applies to are taken in and sent it (the rest of a big one goes out within the hour). */
export async function launchCsCampaign(sequenceId: string): Promise<{ sent?: number; failed?: number; skipped?: number; enrolled?: number; waiting?: number; launched_at?: string; errors?: string[]; error?: string }> {
  const { data, error } = await supabase.functions.invoke("cs-engine", { body: { action: "cs_campaign", sequenceId, confirm: sequenceId } });
  if (error) {
    let msg = error.message;
    try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error; } catch { /* the plain message */ }
    return { error: msg };
  }
  return (data ?? {}) as any;
}
/** The team mailboxes the company knows (Settings › Tickets › Mailboxes), to send from. */
export async function loadTeamMailboxes(): Promise<{ address: string; label: string }[]> {
  const { data } = await supabase.from("ticket_mailboxes").select("address, label, kind, can_send");
  return ((data ?? []) as any[]).filter((b) => b.address && b.kind !== "personal" && b.can_send !== false).map((b) => ({ address: String(b.address), label: String(b.label || b.address) }));
}
/** A blueprint filled in for a client, to your own inbox (from a team mailbox when one is given). */
export async function testCsTemplate(templateId: string, clientId: string | null, from?: string | null): Promise<{ to?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("cs-engine", { body: { action: "cs_test", templateId, clientId, from: from || null } });
  if (error) {
    let msg = error.message;
    try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error; } catch { /* the plain message */ }
    return { error: msg };
  }
  return (data ?? {}) as any;
}

/* ---------- the e-mail itself: a styled, table-based layout every mail client shows the same ---------- */
export const CS_TAGS: { key: string; label: string; sample: string }[] = [
  { key: "first_name", label: "Contact's first name", sample: "Laura" },
  { key: "contact_name", label: "Contact's full name", sample: "Laura Gil" },
  { key: "client", label: "Client", sample: "Acme Iberia" },
  { key: "legal_name", label: "Legal name", sample: "Acme Iberia, S.L." },
  { key: "owner_name", label: "Sender's name", sample: "Inder Boedhoe" },
  { key: "owner_first_name", label: "Sender's first name", sample: "Inder" },
  { key: "owner_email", label: "Sender's e-mail", sample: "inder@company.com" },
  { key: "renewal_date", label: "Next renewal date", sample: "15 March 2027" },
  { key: "days_to_renewal", label: "Days to renewal", sample: "120" },
  { key: "today", label: "Today", sample: "1 November 2026" },
  { key: "year", label: "This year", sample: "2026" },
];
const escH = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
/** Fills {{tags}} (values escaped in HTML). */
export const fillCsTags = (text: string, vars: Record<string, string>, html: boolean) =>
  String(text ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, k) => { const v = vars[String(k).toLowerCase()] ?? ""; return html ? escH(v).replace(/\n/g, "<br>") : v; });
/** Keeps the body to plain formatting (no scripts, styles or event handlers). */
export const cleanCsBody = (h: string) => String(h ?? "")
  .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, "")
  .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
  .replace(/javascript:/gi, "");
export function renderCsEmail(t: { body_html: string; design: CsDesign }): string {
  const d = t.design ?? {};
  const accent = /^#[0-9a-f]{3,8}$/i.test(d.accent ?? "") ? d.accent! : "#0a6f4d";
  const font = "font-family:'Segoe UI',Helvetica,Arial,sans-serif";
  const btn = d.button_label && d.button_url
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 4px"><tr><td style="background:${accent};border-radius:10px"><a href="${escH(d.button_url)}" style="display:inline-block;padding:13px 24px;${font};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px">${escH(d.button_label)}</a></td></tr></table>`
    : "";
  const sign = d.signoff ? `<p style="margin:22px 0 0;${font};font-size:15px;line-height:1.6;color:#1d2b25">${escH(d.signoff).replace(/\n/g, "<br>")}</p>` : "";
  const head = d.title || d.brand
    ? `<tr><td style="background:${accent};padding:30px 36px 28px">${d.brand ? `<div style="${font};font-size:12px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:#ffffff;opacity:.82">${escH(d.brand)}</div>` : ""}${d.title ? `<div style="${font};font-size:25px;line-height:1.25;font-weight:800;color:#ffffff;margin-top:${d.brand ? 8 : 0}px">${escH(d.title)}</div>` : ""}</td></tr>`
    : `<tr><td style="background:${accent};height:6px;line-height:6px;font-size:0">&nbsp;</td></tr>`;
  const foot = d.footer ? `<tr><td style="padding:16px 36px 20px;background:#f6f9f7;border-top:1px solid #e6eeea;${font};font-size:12px;line-height:1.5;color:#7b8a84">${escH(d.footer).replace(/\n/g, "<br>")}</td></tr>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#eef3f0">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f0"><tr><td align="center" style="padding:30px 12px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e1e9e5">`
    + head
    + `<tr><td style="padding:30px 36px 32px;${font};font-size:15px;line-height:1.65;color:#1d2b25">${cleanCsBody(t.body_html)}${btn}${sign}</td></tr>`
    + foot
    + `</table></td></tr></table></body></html>`;
}
/** Many clients' own cadence at once (null: back to their priority's), in batches. */
export async function setClientsCadence(ids: string[], days: number | null): Promise<string | null> {
  const v = days && days > 0 ? Math.round(days) : null;
  for (let i = 0; i < ids.length; i += 150) {
    const { error } = await supabase.from("clients").update({ contact_cadence_days: v }).in("id", ids.slice(i, i + 150));
    if (error) return csErr(error);
  }
  return null;
}
export async function setClientCadence(clientId: string, days: number | null): Promise<string | null> {
  const { error } = await supabase.from("clients").update({ contact_cadence_days: days && days > 0 ? Math.round(days) : null }).eq("id", clientId);
  return csErr(error);
}

/** Logs a contact with a client (the same log the client popup keeps). */
export async function logClientContact(clientId: string, l: { channel: string; reason?: string | null; who?: string | null; direction?: "in" | "out" }): Promise<string | null> {
  const { data: auth } = await supabase.auth.getUser();
  const row: Record<string, unknown> = { client_id: clientId, contacted_at: new Date().toISOString(), channel: l.channel, contact_name: l.who?.trim() || null, reason: l.reason?.trim() || null, logged_by: auth.user?.id ?? null, direction: l.direction ?? "out" };
  let { error } = await supabase.from("client_contacts_log").insert(row);
  if (error && /direction/i.test(error.message)) { delete row.direction; ({ error } = await supabase.from("client_contacts_log").insert(row)); }   // before 89_contact_direction.sql
  return error?.message ?? null;
}

/* ---------- contacts read from Outlook (89_contact_direction.sql) ---------- */
export interface CsMailSync { user_id: string; read_after: string | null; scanned: number; logged: number; done_backfill: boolean; last_run_at: string | null; last_error: string | null }
export async function loadCsMailSync(): Promise<CsMailSync[]> {
  const { data, error } = await supabase.from("cs_mail_sync").select("*");
  return error ? [] : ((data ?? []) as CsMailSync[]);
}
/** Reads the company's Outlook mailboxes once (as far as it gets in about 45 seconds). */
export async function scanCsMail(): Promise<{ scanned: number; logged: number; more: boolean; mailboxes: number; errors: string[]; read?: string[]; unread?: string[]; team?: boolean; error?: string }> {
  const { data, error } = await supabase.functions.invoke("cs-engine", { body: { action: "cs_mail_scan" } });
  if (error) {
    let msg = error.message;
    try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep the message */ }
    return { scanned: 0, logged: 0, more: false, mailboxes: 0, errors: [], error: msg };
  }
  return { scanned: 0, logged: 0, more: false, mailboxes: 0, errors: [], ...(data ?? {}) };
}

/** A follow-up for a client, as a ticket on someone's desk (falls back to the client's own tasks before 14_tickets.sql). */
export async function createClientFollowUp(clientId: string, title: string, assigneeId: string | null, ref?: string): Promise<string | null> {
  const due = new Date(Date.now() + 2 * 864e5).toISOString();
  const { data: auth } = await supabase.auth.getUser();
  const me = auth.user?.id ?? null;
  const full = { tracking_id: null, title, kind: "quick", priority: "high", status: "todo", progress: 0, due_at: due, client_id: clientId, assignee_id: assigneeId, external_ref: ref ?? null, source: "manual", stage: "new" };
  const { error } = await supabase.from("tracking_tasks").insert(full);
  if (!error) return null;
  if (!csMissing(error)) return error.message;
  const { error: e2 } = await supabase.from("client_tasks").insert({ client_id: clientId, title, due_at: due, priority: "high", status: "todo", done: false, created_by: me });
  return e2?.message ?? null;
}

/** Runs the automatic follow-ups now (the database function; idempotent). Number created, or null when it isn't installed. */
export async function generateContactTasks(): Promise<number | null> {
  const { data, error } = await supabase.rpc("cs_generate_contact_tasks");
  if (error) return null;
  return Number(data) || 0;
}

