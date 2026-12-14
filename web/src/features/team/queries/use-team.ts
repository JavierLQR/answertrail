import { useQuery } from '@tanstack/react-query';

import { getTeam } from '../services/team';

export const TEAM_KEY = ['team'];

/** Las personas y las invitaciones de la empresa. */
export function useTeam() {
  return useQuery({ queryKey: TEAM_KEY, queryFn: getTeam });
}
