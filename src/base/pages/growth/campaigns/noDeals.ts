/* =====================================================================
   BASE · Growth = Enterprise's Marketing page (pages/contacts/ContactExport.tsx), copied as it is.
   Base has no deals: what Enterprise reads from its deal APIs (salesApi, trackingFieldsApi, pipelineApi)
   comes back empty here, so every deal condition, column and figure stays empty and the rest works.
   ===================================================================== */

/** A deal row (Base has none). */
export type Tracking = { id: string; company_id?: string | null; contactIds: string[]; [k: string]: any };
/** A deal custom field (Base has none). */
export type TrackingField = { id: string; name: string; field_type?: string; options?: any; [k: string]: any };

export async function listTrackings(): Promise<Tracking[]> { return []; }
export async function loadAllTrackingOwners(): Promise<Record<string, string>> { return {}; }
export async function loadAllTrackingEmployees(): Promise<Record<string, string[]>> { return {}; }
export async function loadPotentialTotals(): Promise<Record<string, number>> { return {}; }
export async function listTrackingFields(): Promise<TrackingField[]> { return []; }
export async function listPipelines(): Promise<{ id: string; name: string; [k: string]: any }[]> { return []; }
