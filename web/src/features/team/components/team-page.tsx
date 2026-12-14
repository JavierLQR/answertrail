'use client';

import type { InviteBody, MemberRole, TeamInvite } from '@answertrail/contracts';
import type { UseMutationResult } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { ListSkeleton } from '@/components/list-skeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { errorText } from '@/lib/error-text';
import { formatDate } from '@/lib/format';
import { lastError } from '@/lib/last-error';

import { useTeamActions } from '../mutations/use-team-actions';
import { useTeam } from '../queries/use-team';
import { TEAM_ERRORS } from '../services/team';

const ROLES: Record<MemberRole, string> = { admin: 'Admin', member: 'Miembro' };

/**
 * "Equipo": quién está en la empresa, las invitaciones pendientes y el formulario para invitar. A la
 * persona invitada le llega un correo con el enlace, y entra con Google con ese email.
 */
export function TeamPage({ currentUserId }: { currentUserId: string }) {
  const team = useTeam();
  const { invite, cancel, remove } = useTeamActions();
  const failed = lastError([invite, cancel, remove]);

  return (
    <div className="flex flex-col gap-6">
      <InviteForm invite={invite} />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {errorText(failed, TEAM_ERRORS, 'No se pudo guardar. Inténtalo de nuevo.')}
        </p>
      )}
      {team.isPending ? (
        <ListSkeleton />
      ) : team.isError ? (
        <p className="text-sm text-destructive">No pudimos cargar el equipo. Recarga la página.</p>
      ) : (
        <>
          <section className="flex flex-col gap-2">
            <h2 className="font-medium">Personas</h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nombre</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Rol</TableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {team.data.users.map((member) => (
                  <TableRow key={member.userId}>
                    <TableCell className="font-medium">{member.name}</TableCell>
                    <TableCell>{member.email}</TableCell>
                    <TableCell>{ROLES[member.role]}</TableCell>
                    <TableCell>
                      {member.userId === currentUserId ? (
                        <span className="text-xs text-muted-foreground">Tú</span>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Quitar a ${member.name}`}
                          disabled={remove.isPending}
                          onClick={() => {
                            const question = `¿Quitar a ${member.name} (${member.email}) del equipo?`;
                            if (window.confirm(question)) remove.mutate(member.userId);
                          }}
                        >
                          Quitar
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
          <Invites invites={team.data.invites} cancel={cancel} />
        </>
      )}
    </div>
  );
}

function Invites({
  invites,
  cancel,
}: {
  invites: TeamInvite[];
  cancel: UseMutationResult<void, Error, string>;
}) {
  // La hora de cuando se abrió la página: basta para marcar las caducadas.
  const [now] = useState(Date.now);
  if (invites.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-medium">Invitaciones pendientes</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Email</TableHead>
            <TableHead>Rol</TableHead>
            <TableHead>Caduca</TableHead>
            <TableHead className="w-0" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {invites.map((pending) => (
            <TableRow key={pending.email}>
              <TableCell className="font-medium">{pending.email}</TableCell>
              <TableCell>{ROLES[pending.role]}</TableCell>
              <TableCell>
                {new Date(pending.expiresAt).getTime() <= now ? (
                  <Badge variant="outline">Caducada</Badge>
                ) : (
                  formatDate(pending.expiresAt)
                )}
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Cancelar la invitación de ${pending.email}`}
                  onClick={() => cancel.mutate(pending.email)}
                  disabled={cancel.isPending}
                >
                  Cancelar
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function InviteForm({ invite }: { invite: UseMutationResult<TeamInvite, Error, InviteBody> }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('member');
  function submit(event: FormEvent) {
    event.preventDefault();
    invite.mutate({ email, role }, { onSuccess: () => setEmail('') });
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-sm">
        Email
        <input
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="persona@empresa.com"
          className="h-9 w-72 rounded-md border bg-transparent px-3 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Rol
        <select
          value={role}
          onChange={(event) => setRole(event.target.value as MemberRole)}
          className="h-9 rounded-md border bg-transparent px-2 text-sm"
        >
          <option value="member">Miembro</option>
          <option value="admin">Admin</option>
        </select>
      </label>
      <Button type="submit" disabled={invite.isPending}>
        Invitar
      </Button>
      <p className="w-full text-xs text-muted-foreground">
        Le llega un correo con el enlace. Entra con Google con ese email; la invitación caduca a los
        7 días.
      </p>
    </form>
  );
}
