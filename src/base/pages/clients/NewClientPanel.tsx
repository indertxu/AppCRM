/**
 * BASE (2026-12-19) · "New client" from anywhere in Orbit (All, Contacts, Companies): the same New client form as the
 * Clients view, on its own. It reads what the form needs (roles, services, blueprints) and saves through the same
 * code as the Clients page; after a save Orbit refreshes its lists.
 */
import NewClientForm from "./NewClientForm";
import { useClientsData } from "./useClientsData";

export default function NewClientPanel({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const d = useClientsData();
  const done = (ok: boolean) => { if (!ok) return; onSaved(); onClose(); };
  return (
    <NewClientForm
      roles={d.roles} projectTypes={d.projectTypes} blueprints={d.blueprints}
      onClose={onClose}
      onSave={async (c, p, who) => done(await d.saveClientProject(c, p, who ?? null))}
      onSaveProducts={async (c, sale) => done(await d.saveClientSale(c, sale))}
    />
  );
}
