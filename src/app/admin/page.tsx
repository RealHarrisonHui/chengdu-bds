import { AdminPanel } from '@/components/AdminPanel'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Admin · Chengdu BDS',
  robots: { index: false, follow: false },
}

export default function AdminPage() {
  return <AdminPanel />
}
