/* =====================================================================
   BASE 2026-12-01 · numbers written the Spanish way, everywhere in Base:
   1.234.567,89 — a dot between thousands (from 1.000 on, four digits too),
   a comma for decimals, the euro sign after the amount (68.138 €).

   The pages format numbers in many places and many ways (toLocaleString("en-GB"),
   Intl.NumberFormat("en-US", { style: "currency" }), toLocaleString() with no
   locale…). Instead of touching each one, this module — imported first by
   BaseApp, so only the Base app gets it (Enterprise never loads it) — makes
   every number format in the page use the same locale. "de-DE" is used for it:
   it writes numbers exactly as Spain does, but also puts the dot in four-digit
   numbers (es-ES leaves "1000" ungrouped). Short forms ("68K", notation:
   "compact") keep the locale they asked for: they have no thousands to separate.
   Dates are not touched (Date#toLocaleString, Intl.DateTimeFormat).
   ===================================================================== */
const LOCALE = "de-DE";
const NF = Intl.NumberFormat;
const pick = (locales: unknown, options?: Intl.NumberFormatOptions) =>
  (options?.notation === "compact" ? (locales as string | string[] | undefined) : LOCALE);

if (!(NF as unknown as { __base?: boolean }).__base) {
  // Intl.NumberFormat(…) and new Intl.NumberFormat(…): the same object as before, in our locale
  const Patched = function NumberFormat(locales?: string | string[], options?: Intl.NumberFormatOptions) {
    return new NF(pick(locales, options), options);
  } as unknown as typeof Intl.NumberFormat & { __base?: boolean };
  (Patched as unknown as { prototype: object }).prototype = NF.prototype; // instanceof Intl.NumberFormat still holds
  Patched.supportedLocalesOf = NF.supportedLocalesOf.bind(NF);
  Patched.__base = true;
  (Intl as unknown as { NumberFormat: typeof Intl.NumberFormat }).NumberFormat = Patched;

  // (1234.5).toLocaleString(…) → "1.234,5"
  const toLS = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (this: number, locales?: string | string[], options?: Intl.NumberFormatOptions) {
    return toLS.call(this, pick(locales, options), options);
  };
}

export {};
