import type { Metadata } from 'next';
import { InvitationView } from '@/components/groups/InvitationView';

export const metadata: Metadata = {
  title: 'Invitación a un grupo · PPC',
  // El link lleva un token: que no quede en buscadores ni viaje como referencia
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function InvitationPage() {
  return <InvitationView />;
}
