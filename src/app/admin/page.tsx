import { AdminPanel } from '@/components/AdminPanel'
import { adminConfigured } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Admin · Chengdu BDS',
  robots: { index: false, follow: false },
}

export default function AdminPage() {
  // Read here rather than in the panel: ADMIN_PASSWORD is server-only, and this page is a
  // server component, so the boolean crosses the boundary while the secret never does.
  return <AdminPanel configured={adminConfigured()} />
}
