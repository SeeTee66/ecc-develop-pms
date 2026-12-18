/** Shared utility classes for native controls kept outside the shadcn
 *  primitives (a native <select> is required where server actions post the
 *  value directly and E2E drives it with `selectOption`). */
export const nativeSelectClass =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30';

/** Shared class for the native <textarea> kept outside the shadcn primitives
 *  (server actions post the pasted payload directly and specs fill it by label). */
export const nativeTextareaClass =
  'w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30';
