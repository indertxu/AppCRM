import { useEffect, useMemo, useState } from "react";
import Select, { type SelectOption } from "../../../framework/Select";
import { companiesLight, companiesRows, companyPeople, type Company } from "../../companies/companiesApi";
import "./BillToPicker.css";

/**
 * Who a line of the deal is invoiced to (161_line_bill_to.sql): the client being handed off (companyId null)
 * or another company — e.g. a group's holding, a partner — with the contact the invoice goes to.
 */
export interface BillTo {
  companyId: string | null;
  name: string;
  legalName: string;
  vat: string;
  address: string;
  contactId: string | null;
  contactName: string;
  contactEmail: string;
}

export interface BillToContact { id: string; name: string; email?: string | null; position?: string | null }

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const companyAddress = (c: Company) => [[c.street, c.addr_number].filter(Boolean).join(" "), c.addr_details, [c.postal_code, c.city].filter(Boolean).join(" "), c.province, c.country]
  .map((x) => (x ?? "").toString().trim()).filter(Boolean).join(", ");

/** "Legal name · contact", for summaries (null when it is the client and no contact is set). */
export const billToLabel = (b: BillTo | null | undefined, clientName?: string): string | null => {
  if (!b) return null;
  const who = b.companyId ? (b.legalName || b.name) : (clientName ?? "");
  return [who, b.contactName].filter(Boolean).join(" · ") || null;
};

/** The line's bill-to as stored on it (null when it is simply the client). */
export const billToRow = (b: BillTo | null | undefined) => (b && b.companyId ? {
  company_id: b.companyId, name: b.name, legal_name: b.legalName || b.name, vat: b.vat, address: b.address,
  contact_name: b.contactName || null, contact_email: b.contactEmail || null,
} : null);

export default function BillToPicker({ value, clientName, clientContacts, onChange }: {
  value: BillTo | null;
  /** The client being handed off (the default). */
  clientName: string;
  /** The client's contacts (ids as the form uses them). */
  clientContacts: BillToContact[];
  onChange: (v: BillTo | null) => void;
}) {
  const companyId = value?.companyId ?? null;
  const [people, setPeople] = useState<BillToContact[] | null>(null);
  useEffect(() => {
    if (!companyId) { setPeople(null); return; }
    let off = false;
    companyPeople(companyId).then((rows) => {
      if (off) return;
      setPeople(rows.map((c) => ({ id: c.id!, name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Contact", email: c.email, position: c.position })));
    }).catch(() => { if (!off) setPeople([]); });
    return () => { off = true; };
  }, [companyId]);

  const CLIENT = "__client";
  const names = useMemo(() => new Map<string, string>(), []);
  const companyOpts: SelectOption[] = [
    { value: CLIENT, label: clientName || "This client", hint: "The client of this deal" },
    ...(companyId ? [{ value: companyId, label: value?.legalName || value?.name || "Company" }] : []),
  ];
  const loadCompanies = async (q: string): Promise<SelectOption[]> => {
    const all = await companiesLight().catch(() => [] as Company[]);
    all.forEach((c) => { if (c.id) names.set(c.id, c.name); });
    const n = fold(q.trim());
    return [
      { value: CLIENT, label: clientName || "This client", hint: "The client of this deal" },
      ...all.filter((c) => c.id && (!n || fold(c.name ?? "").includes(n))).slice(0, 60).map((c) => ({ value: c.id!, label: c.name })),
    ];
  };
  const pickCompany = async (id: string) => {
    if (!id || id === CLIENT) { onChange(value?.contactId && !value.companyId ? value : null); return; }
    if (id === companyId) return;
    const [c] = await companiesRows([id]).catch(() => [] as Company[]);
    const nm = c?.name || names.get(id) || "";
    onChange({
      companyId: id, name: nm, legalName: c?.legal_name || nm, vat: c?.vat_number ?? "", address: c ? companyAddress(c) : "",
      contactId: null, contactName: "", contactEmail: "",
    });
  };
  const list = companyId ? people ?? [] : clientContacts;
  const contactOpts: SelectOption[] = [
    { value: "", label: "No contact", hint: companyId ? "Invoice the company only" : undefined },
    ...list.filter((c) => (c.name || "").trim()).map((c) => ({ value: c.id, label: c.name, hint: [c.position, c.email].filter(Boolean).join(" · ") || undefined })),
  ];
  const pickContact = (id: string) => {
    const c = list.find((x) => x.id === id);
    const base: BillTo = value ?? { companyId: null, name: "", legalName: "", vat: "", address: "", contactId: null, contactName: "", contactEmail: "" };
    const next = { ...base, contactId: c ? c.id : null, contactName: c?.name ?? "", contactEmail: c?.email ?? "" };
    onChange(!next.companyId && !next.contactId ? null : next);
  };

  return (
    <div className="btp">
      <div className="btp-row">
        <span className="btp-k">Company</span>
        <Select value={companyId ?? CLIENT} onChange={(v) => void pickCompany(v)} options={companyOpts} loadOptions={loadCompanies} placeholder="This client" aria-label="Company the invoice goes to" />
      </div>
      <div className="btp-row">
        <span className="btp-k">Contact</span>
        <Select value={value?.contactId ?? ""} onChange={pickContact} options={contactOpts} placeholder={companyId && people === null ? "Loading…" : "Choose contact"} aria-label="Contact the invoice goes to" />
      </div>
      {companyId && (
        <p className="btp-note">
          Invoiced to <b>{value?.legalName || value?.name}</b>{value?.vat ? <> · {value.vat}</> : null}{value?.address ? <> · {value.address}</> : null}
          {!value?.vat && <em> · no VAT number on this company yet</em>}
        </p>
      )}
    </div>
  );
}
