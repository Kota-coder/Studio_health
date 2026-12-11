import { Suspense } from 'react';
import { PageLoading } from '@/components/page';
import VisitPrint from './VisitPrint';

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <VisitPrint />
    </Suspense>
  );
}
