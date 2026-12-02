import DashboardLayout from '@/components/dashboard-layout';
import PostgresPage from '@/components/postgres-page';

export default async function PostgresDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  return (
    <DashboardLayout>
      <PostgresPage initialTab={tab} />
    </DashboardLayout>
  );
}
