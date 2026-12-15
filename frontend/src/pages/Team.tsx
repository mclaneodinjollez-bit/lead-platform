import { useEffect, useState } from 'react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { UserPlus, Trash2, KeyRound, X, Shield, CheckCircle2, XCircle, Power, Link2, Copy } from 'lucide-react';

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  sales_manager: 'Sales Manager',
  sales_rep: 'Sales Rep',
  viewer: 'Viewer',
};

function assignableRoles(actorRole: string): string[] {
  if (actorRole === 'super_admin' || actorRole === 'admin') return ['admin', 'sales_manager', 'sales_rep', 'viewer'];
  if (actorRole === 'sales_manager') return ['sales_rep', 'viewer'];
  return [];
}

function canManageRole(actorRole: string, targetRole: string): boolean {
  if (targetRole === 'super_admin') return false;
  if (actorRole === 'super_admin' || actorRole === 'admin') return true;
  if (actorRole === 'sales_manager') return targetRole === 'sales_rep' || targetRole === 'viewer';
  return false;
}

const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-gray-50 disabled:text-gray-500';
const labelClass = 'mb-1 block text-sm font-medium text-gray-700';

export default function Team() {
  const { user } = useAuth();
  const actorRole = user?.role || '';
  const grantable = assignableRoles(actorRole);
  const canInvite = grantable.length > 0;
  const canDelete = actorRole === 'admin' || actorRole === 'super_admin';

  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showInvite, setShowInvite] = useState(false);
  const [invite, setInvite] = useState({
    email: '', firstName: '', lastName: '', password: '', phone: '', role: grantable[grantable.length - 1] || 'sales_rep',
  });
  const [inviteError, setInviteError] = useState('');
  const [inviting, setInviting] = useState(false);

  const [passwordFor, setPasswordFor] = useState<any>(null);
  const [newPassword, setNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [invitations, setInvitations] = useState<any[]>([]);
  const [inviteLinkEmail, setInviteLinkEmail] = useState('');
  const [inviteLinkRole, setInviteLinkRole] = useState(grantable[grantable.length - 1] || 'sales_rep');
  const [generatedLink, setGeneratedLink] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [linkError, setLinkError] = useState('');

  const flash = (message: string) => {
    setNotice(message);
    setError('');
  };

  const fetchMembers = async () => {
    setLoading(true);
    try {
      const res = await api.get('/users');
      setMembers(Array.isArray(res.data) ? res.data : []);
    } catch (e: any) {
      setError(e.response?.data?.error || 'Could not load the team.');
    } finally {
      setLoading(false);
    }
  };

  const fetchInvitations = async () => {
    try {
      const res = await api.get('/users/invitations');
      setInvitations(Array.isArray(res.data) ? res.data : []);
    } catch {
      // Invitation list is a nice-to-have next to the members table.
    }
  };

  useEffect(() => { fetchMembers(); fetchInvitations(); }, []);

  const generateInviteLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError('');
    setGeneratedLink('');
    setGeneratingLink(true);
    try {
      const res = await api.post('/users/invite-link', {
        email: inviteLinkEmail.trim(),
        role: inviteLinkRole,
      });
      setGeneratedLink(String(res.data?.link || ''));
      flash(`Invitation link created for ${inviteLinkEmail.trim()}. Copy it and share it with them.`);
      setInviteLinkEmail('');
      await fetchInvitations();
    } catch (err: any) {
      setLinkError(err.response?.data?.error || 'Could not create the invitation link.');
    } finally {
      setGeneratingLink(false);
    }
  };

  const copyGeneratedLink = async () => {
    if (!generatedLink) return;
    try {
      await navigator.clipboard.writeText(generatedLink);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      setLinkError('Could not copy automatically — select the link and copy it manually.');
    }
  };

  const revokeInvitation = async (invitation: any) => {
    if (!confirm(`Revoke the invitation for ${invitation.email}? The link will stop working.`)) return;
    try {
      await api.delete(`/users/invitations/${invitation.id}`);
      flash(`Invitation for ${invitation.email} revoked.`);
      await fetchInvitations();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not revoke the invitation.');
    }
  };

  const openInvite = () => {
    setInvite({
      email: '', firstName: '', lastName: '', password: '', phone: '',
      role: grantable[grantable.length - 1] || 'sales_rep',
    });
    setInviteError('');
    setShowInvite(true);
  };

  const submitInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError('');
    if (invite.password.length < 8) {
      setInviteError('Password must be at least 8 characters.');
      return;
    }
    setInviting(true);
    try {
      await api.post('/users/invite', {
        email: invite.email.trim(),
        firstName: invite.firstName.trim(),
        lastName: invite.lastName.trim(),
        password: invite.password,
        role: invite.role,
        phone: invite.phone.trim() || undefined,
      });
      setShowInvite(false);
      flash(`Team member ${invite.email.trim()} added. Share the email and password with them.`);
      await fetchMembers();
    } catch (err: any) {
      setInviteError(err.response?.data?.error || 'Could not add the team member.');
    } finally {
      setInviting(false);
    }
  };

  const updateMember = async (member: any, payload: Record<string, any>, successMessage: string) => {
    setBusyId(member.id);
    setError('');
    try {
      await api.put(`/users/${member.id}`, payload);
      flash(successMessage);
      await fetchMembers();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not update the team member.');
    } finally {
      setBusyId(null);
    }
  };

  const changeRole = (member: any, role: string) => {
    if (role === member.role) return;
    updateMember(member, { role }, `${member.first_name} ${member.last_name} is now ${ROLE_LABELS[role] || role}.`);
  };

  const toggleActive = (member: any) => {
    const next = !member.is_active;
    if (!next && !confirm(`Deactivate ${member.first_name} ${member.last_name}? They will not be able to sign in.`)) return;
    updateMember(member, { is_active: next }, `${member.first_name} ${member.last_name} was ${next ? 'reactivated' : 'deactivated'}.`);
  };

  const deleteMember = async (member: any) => {
    if (!confirm(`Delete ${member.first_name} ${member.last_name} (${member.email}) permanently? This cannot be undone.`)) return;
    setBusyId(member.id);
    setError('');
    try {
      await api.delete(`/users/${member.id}`);
      flash('Team member deleted.');
      await fetchMembers();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not delete the team member.');
    } finally {
      setBusyId(null);
    }
  };

  const openPassword = (member: any) => {
    setPasswordFor(member);
    setNewPassword('');
    setPasswordError('');
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordFor) return;
    if (newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters.');
      return;
    }
    setSavingPassword(true);
    setPasswordError('');
    try {
      await api.put(`/users/${passwordFor.id}`, { password: newPassword });
      const name = `${passwordFor.first_name} ${passwordFor.last_name}`;
      setPasswordFor(null);
      setNewPassword('');
      flash(`Password updated for ${name}. Share the new password with them.`);
    } catch (err: any) {
      setPasswordError(err.response?.data?.error || 'Could not update the password.');
    } finally {
      setSavingPassword(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (showInvite && !inviting) setShowInvite(false);
      if (passwordFor && !savingPassword) setPasswordFor(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showInvite, inviting, passwordFor, savingPassword]);

  return (
    <div className="min-w-0">
      <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Team</h1>
          <p className="mt-1 text-sm text-gray-500">People who can sign in to this workspace and handle leads.</p>
        </div>
        {canInvite && (
          <button
            type="button"
            onClick={openInvite}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
          >
            <UserPlus size={16} className="shrink-0" /> Add Team Member
          </button>
        )}
      </div>

      {notice && (
        <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="flex min-w-0 items-start gap-2">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{notice}</span>
          </span>
          <button type="button" onClick={() => setNotice('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}
      {error && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          <span className="flex min-w-0 items-start gap-2">
            <XCircle size={16} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
          </span>
          <button type="button" onClick={() => setError('')} className="shrink-0 text-xs font-medium underline">Dismiss</button>
        </div>
      )}

      {canInvite && (
        <div className="mb-5 space-y-4 rounded-xl border border-emerald-100 bg-emerald-50/50 p-4 shadow-sm sm:p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-emerald-700 shadow-sm">
              <Link2 size={18} />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-gray-900">Invitation links</h2>
              <p className="mt-0.5 break-words text-sm text-gray-500">
                Generate a secure link and share it with your new team member. They open it, set their own password,
                and land straight in this workspace. Links expire after 7 days.
              </p>
            </div>
          </div>

          {linkError && (
            <div role="alert" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{linkError}</div>
          )}

          <form onSubmit={generateInviteLink} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="email"
              required
              value={inviteLinkEmail}
              onChange={(e) => setInviteLinkEmail(e.target.value)}
              placeholder="Teammate's email"
              aria-label="Invitation email"
              className={`${inputClass} min-w-0 flex-1 bg-white`}
            />
            <select
              value={inviteLinkRole}
              onChange={(e) => setInviteLinkRole(e.target.value)}
              aria-label="Invitation role"
              className="h-10 w-full shrink-0 rounded-lg border border-gray-300 bg-white px-2 text-sm text-gray-700 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 sm:w-44"
            >
              {grantable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>)}
            </select>
            <button
              type="submit"
              disabled={generatingLink || !inviteLinkEmail.trim()}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Link2 size={15} className="shrink-0" /> {generatingLink ? 'Creating...' : 'Create invite link'}
            </button>
          </form>

          {generatedLink && (
            <div className="rounded-xl border border-emerald-200 bg-white p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-700">Share this link (shown once)</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input readOnly value={generatedLink} aria-label="Invitation link" className={`${inputClass} min-w-0 flex-1 bg-gray-50 font-mono text-xs`} onFocus={(e) => e.currentTarget.select()} />
                <button
                  type="button"
                  onClick={copyGeneratedLink}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-emerald-600 bg-white px-3 text-sm font-medium text-emerald-700 hover:bg-emerald-50"
                >
                  <Copy size={14} className="shrink-0" /> {linkCopied ? 'Copied!' : 'Copy link'}
                </button>
              </div>
              <p className="mt-2 text-xs text-gray-500">We also email it if your mailbox is connected.</p>
            </div>
          )}

          {invitations.length > 0 && (
            <ul className="divide-y divide-emerald-100 rounded-xl border border-emerald-100 bg-white">
              {invitations.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 break-words font-medium text-gray-800">{inv.email}</span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">{ROLE_LABELS[inv.role] || inv.role}</span>
                  <span className="text-xs text-gray-400">Expires {new Date(inv.expires_at).toLocaleDateString()}</span>
                  <button type="button" onClick={() => revokeInvitation(inv)} className="text-xs font-semibold text-emerald-600 hover:underline">
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[30vh] items-center justify-center text-sm text-gray-400">Loading...</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-gray-100 bg-gray-50">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Name</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Role</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Status</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left font-medium text-gray-500">Last Login</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium text-gray-500">Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const isSelf = m.id === user?.id;
                  const busy = busyId === m.id;
                  const manageable = canManageRole(actorRole, m.role);
                  const roleChoices = manageable
                    ? Array.from(new Set([m.role, ...grantable]))
                    : [m.role];
                  return (
                    <tr key={m.id} className="border-b border-gray-50 align-middle last:border-b-0 hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">
                          {m.first_name} {m.last_name}{isSelf ? ' (you)' : ''}
                        </div>
                        <div className="text-xs text-gray-500">{m.email}</div>
                        {m.phone && <div className="text-xs text-gray-400">{m.phone}</div>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {manageable && !isSelf ? (
                          <select
                            aria-label={`Role for ${m.first_name} ${m.last_name}`}
                            value={m.role}
                            disabled={busy}
                            onChange={(e) => changeRole(m, e.target.value)}
                            className="h-9 rounded-lg border border-gray-300 bg-white px-2 text-xs text-gray-700 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-50"
                          >
                            {roleChoices.map((r) => (
                              <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>
                            ))}
                          </select>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2 py-1 text-xs font-medium text-gray-700">
                            <Shield size={12} className="shrink-0" /> {ROLE_LABELS[m.role] || m.role}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${m.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-200 text-gray-600'}`}>
                          {m.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-500">
                        {m.last_login_at ? new Date(m.last_login_at).toLocaleString() : 'Never'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {manageable ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => toggleActive(m)}
                                disabled={busy}
                                title={m.is_active ? 'Deactivate member' : 'Reactivate member'}
                                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border bg-white px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                                  m.is_active
                                    ? 'border-gray-300 text-gray-700 hover:bg-gray-50'
                                    : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                                }`}
                              >
                                <Power size={13} className="shrink-0" /> {m.is_active ? 'Deactivate' : 'Reactivate'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openPassword(m)}
                              disabled={busy}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <KeyRound size={13} className="shrink-0" /> Reset Password
                            </button>
                            {canDelete && !isSelf && (
                              <button
                                type="button"
                                onClick={() => deleteMember(m)}
                                disabled={busy}
                                title="Delete member"
                                aria-label={`Delete ${m.first_name} ${m.last_name}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-white text-emerald-600 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Trash2 size={14} className="shrink-0" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {members.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-gray-400">No team members yet</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showInvite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !inviting && setShowInvite(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="invite-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl bg-white p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="invite-title" className="text-lg font-bold text-gray-900">Add Team Member</h2>
                <p className="mt-0.5 text-sm text-gray-500">Create a sign-in for someone on your team.</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => !inviting && setShowInvite(false)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
              >
                <X size={18} />
              </button>
            </div>

            {inviteError && (
              <div role="alert" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{inviteError}</div>
            )}

            <form onSubmit={submitInvite} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="invite-first" className={labelClass}>First Name</label>
                  <input
                    id="invite-first"
                    value={invite.firstName}
                    onChange={(e) => setInvite({ ...invite, firstName: e.target.value })}
                    required
                    disabled={inviting}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="invite-last" className={labelClass}>Last Name</label>
                  <input
                    id="invite-last"
                    value={invite.lastName}
                    onChange={(e) => setInvite({ ...invite, lastName: e.target.value })}
                    required
                    disabled={inviting}
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="invite-email" className={labelClass}>Email</label>
                <input
                  id="invite-email"
                  type="email"
                  autoComplete="off"
                  value={invite.email}
                  onChange={(e) => setInvite({ ...invite, email: e.target.value })}
                  required
                  disabled={inviting}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="invite-phone" className={labelClass}>Phone (optional)</label>
                <input
                  id="invite-phone"
                  value={invite.phone}
                  onChange={(e) => setInvite({ ...invite, phone: e.target.value })}
                  disabled={inviting}
                  className={inputClass}
                  placeholder="+256700000000"
                />
              </div>
              <div>
                <label htmlFor="invite-role" className={labelClass}>Role</label>
                <select
                  id="invite-role"
                  value={invite.role}
                  onChange={(e) => setInvite({ ...invite, role: e.target.value })}
                  disabled={inviting}
                  className={inputClass}
                >
                  {grantable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>)}
                </select>
                <p className="mt-1 text-xs text-gray-500">
                  Admins manage settings and the team. Sales managers and sales reps work leads. Viewers can only read.
                </p>
              </div>
              <div>
                <label htmlFor="invite-password" className={labelClass}>Temporary Password</label>
                <input
                  id="invite-password"
                  type="password"
                  autoComplete="new-password"
                  value={invite.password}
                  onChange={(e) => setInvite({ ...invite, password: e.target.value })}
                  required
                  minLength={8}
                  disabled={inviting}
                  className={inputClass}
                />
                <p className="mt-1 text-xs text-gray-500">At least 8 characters. Share it with them directly — it is not emailed automatically.</p>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowInvite(false)}
                  disabled={inviting}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={inviting}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {inviting ? 'Adding...' : 'Add Team Member'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {passwordFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !savingPassword && setPasswordFor(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="password-title"
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="password-title" className="text-lg font-bold text-gray-900">Reset Password</h2>
                <p className="mt-0.5 break-words text-sm text-gray-500">
                  Set a new password for {passwordFor.first_name} {passwordFor.last_name}.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => !savingPassword && setPasswordFor(null)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
              >
                <X size={18} />
              </button>
            </div>
            {passwordError && (
              <div role="alert" className="mb-4 rounded-lg bg-emerald-50 p-2.5 text-sm text-emerald-700">{passwordError}</div>
            )}
            <form onSubmit={submitPassword} className="space-y-4">
              <div>
                <label htmlFor="new-password" className={labelClass}>New Password</label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={8}
                  disabled={savingPassword}
                  className={inputClass}
                />
                <p className="mt-1 text-xs text-gray-500">At least 8 characters.</p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPasswordFor(null)}
                  disabled={savingPassword}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingPassword ? 'Saving...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
