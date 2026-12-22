import { ListPageSkeleton } from '@/components/skeletons/page-skeletons';

// Shown inside the app frame the moment a screen is opened, until that
// screen's code is ready. Shapes only, no text.
export default function DashboardLoading() {
  return <ListPageSkeleton />;
}
