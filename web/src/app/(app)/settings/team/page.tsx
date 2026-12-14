'use client';

import { useMe } from '@/features/auth/hooks/use-me';
import { TeamPage } from '@/features/team/components/team-page';

export default function Page() {
  const { data: me } = useMe();
  return me ? <TeamPage currentUserId={me.userId} /> : null;
}
