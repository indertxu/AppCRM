/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabase } from "../../api/supabase";
import { mapClientRole, sortRoles, type ClientRole } from "../clients/clientsTypes";
export type { ClientRole };

/** Who does what on a task: Responsible, Accountable, Consulted, Informed (free text: roles or names). */
export interface BlueprintRaci { r?: string; a?: string; c?: string; i?: string }
/** A task of a phase. Since 2026-12-09 it can also say who does it (RACI), what it delivers, when it counts as done,
 *  what it depends on (task codes, e.g. "F0.2, F0.3") and an indicative duration in days — all optional. */
export interface BlueprintTask { id: string; name: string; percent: number; raci?: BlueprintRaci; deliverable?: string; done_when?: string; depends_on?: string; days?: number | null }
/** A phase. `milestone` (e.g. "H1 · Diseño aprobado"), the phase's own `deliverable` and `optional` are optional too. */
export interface BlueprintPhase { id: string; name: string; percent: number; tasks: BlueprintTask[]; milestone?: string; deliverable?: string; optional?: boolean }
export interface Blueprint { id: string; name: string; projectTypeId: string; phases: BlueprintPhase[]; }
export interface ProjectType { id: string; name: string; }

/** Every role of the tenant, in catalogue order. */
export async function loadRoles(): Promise<ClientRole[]> {
  const { data } = await supabase.from("client_roles").select("*");
  return sortRoles((data ?? []).map(mapClientRole));
}

export async function loadBlueprintData(): Promise<{
  projectTypes: ProjectType[]; blueprints: Blueprint[]; roles: ClientRole[];
}> {
  const { data: pts } = await supabase.from("project_types").select("*").order("name");
  const projectTypes = (pts ?? []).map((r: any) => ({ id: r.id, name: r.name }));

  const { data: bps } = await supabase.from("phase_blueprints").select("*");
  const blueprints = (bps ?? []).map((r: any) => ({
    id: r.id, name: r.name ?? "", projectTypeId: r.project_type_id ?? "", phases: r.phases ?? [],
  }));

  const roles = await loadRoles();

  return { projectTypes, blueprints, roles };
}

// Full sync: mirrors the (already working) logic from ClientsPage so both places
// stay consistent — delete rows that were removed, upsert the rest.
export async function saveBlueprintData(
  projectTypes: ProjectType[], blueprints: Blueprint[], roles: ClientRole[],
): Promise<void> {
  const { data: exT } = await supabase.from("project_types").select("id");
  const keepT = new Set(projectTypes.map((t) => t.id));
  const delT = (exT ?? []).filter((r: any) => !keepT.has(r.id)).map((r: any) => r.id);
  if (delT.length) await supabase.from("project_types").delete().in("id", delT);
  if (projectTypes.length)
    await supabase.from("project_types").upsert(projectTypes.map((t) => ({ id: t.id, name: t.name })));

  const { data: exB } = await supabase.from("phase_blueprints").select("id");
  const keepB = new Set(blueprints.map((b) => b.id));
  const delB = (exB ?? []).filter((r: any) => !keepB.has(r.id)).map((r: any) => r.id);
  if (delB.length) await supabase.from("phase_blueprints").delete().in("id", delB);
  if (blueprints.length)
    await supabase.from("phase_blueprints").upsert(blueprints.map((b) => ({
      id: b.id, name: b.name, project_type_id: b.projectTypeId || null, phases: b.phases,
    })));

  const { data: exR } = await supabase.from("client_roles").select("id");
  const keepR = new Set(roles.map((r) => r.id));
  const delR = (exR ?? []).filter((r: any) => !keepR.has(r.id)).map((r: any) => r.id);
  if (delR.length) await supabase.from("client_roles").delete().in("id", delR);
  if (roles.length)
    await supabase.from("client_roles").upsert(roles.map((r, i) => ({
      id: r.id, name: r.name, user_ids: r.userIds, is_supervision: r.isSupervision,
      counts_for_target: r.countsForTarget, color: r.color ?? null, sort: i + 1,
    })));
}