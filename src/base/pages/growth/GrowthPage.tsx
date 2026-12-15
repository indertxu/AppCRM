/**
 * BASE · Growth = Enterprise's Marketing page, as it is (2026-11-18).
 * The page itself lives in ./campaigns/MarketingHub.tsx (a copy of Enterprise's pages/contacts/ContactExport.tsx
 * MarketingPage, with its Workflows, Forms, Audiences and Calendar): Overview · E-mail · Social · Calendar ·
 * Audiences · Forms, and Workflows from the Overview. The old Growth previews (Ads, Website, Customers,
 * Follow-ups, the AI studio) are gone.
 */
import { MarketingPage } from "./campaigns/MarketingHub";
import "./campaigns/MayaApp.css";

export default function GrowthPage() {
  return <MarketingPage />;
}

/** BASE (2026-12-15): Maya's own app, full screen at /maya/<page> — the same page with only her pages; the sidebar is her menu. */
export function MayaPage() {
  return <MarketingPage app />;
}
