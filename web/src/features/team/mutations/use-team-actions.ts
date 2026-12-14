import type { InviteBody } from '@answertrail/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { TEAM_KEY } from '../queries/use-team';
import { cancelInvite, invite, removeUser } from '../services/team';

/** Invitar, cancelar una invitación y quitar a alguien: después, el equipo se vuelve a pedir. */
export function useTeamActions() {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: TEAM_KEY });
  return {
    invite: useMutation({ mutationFn: (body: InviteBody) => invite(body), onSettled }),
    cancel: useMutation({ mutationFn: (email: string) => cancelInvite(email), onSettled }),
    remove: useMutation({ mutationFn: (userId: string) => removeUser(userId), onSettled }),
  };
}
