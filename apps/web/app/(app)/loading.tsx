import { Skeleton } from '@/components/ui/skeleton';

/**
 * Route-level loading state for the operator area (UX-05). The skeleton is
 * decorative: `aria-hidden` avoids colliding with the app's own
 * `role="status"` live regions used by the E2E assertions.
 */
export default function AppLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-64" />
      </div>
      <Skeleton className="h-24 w-full" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-2/3" />
      </div>
    </div>
  );
}
