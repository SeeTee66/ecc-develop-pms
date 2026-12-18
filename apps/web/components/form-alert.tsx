/**
 * Server-action error banner. Kept as a `<p role="alert">` on purpose: the E2E
 * suite asserts on `p[role="alert"]` (form errors), and shadcn `Alert` renders
 * `role="alert"` on a <div>, which would break that selector and duplicate the
 * live region.
 */
export function FormAlert({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}
