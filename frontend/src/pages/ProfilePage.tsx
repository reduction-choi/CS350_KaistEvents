import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { applicationsApi, authApi, imagesApi, metaApi } from '../api/endpoints';
import { useSession } from '../auth/SessionContext';
import Layout from '../components/Layout';
import { Avatar, Badge, ConfirmDialog, Field, fieldError, useLoader } from '../components/ui';
import { formatKst } from '../lib/format';
import type { Organization, Visibility } from '../types/api';

function ProfileForm() {
  const { me, setMe } = useSession();
  const [name, setName] = useState(me?.name ?? '');
  const [bio, setBio] = useState(me?.bio ?? '');
  const [departmentId, setDepartmentId] = useState(me?.department?.id ?? '');
  const [defaultVisibility, setDefaultVisibility] = useState<Visibility>(me?.defaultVisibility ?? 'PRIVATE');
  const [departments, setDepartments] = useState<Organization[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { metaApi.departments().then((r) => setDepartments(r.items)).catch(() => {}); }, []);
  if (!me) return null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setSaved('');
    try {
      setMe(await authApi.updateMe({ name, bio: bio || null, departmentId: departmentId || null, defaultVisibility }));
      setSaved('Profile saved.');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null); setSaved('');
    try {
      const image = await imagesApi.upload(file);
      setMe(await authApi.updateMe({ pictureImageId: image.id }));
      setSaved('Picture updated.');
    } catch (err) { setError(err); }
  };

  return (
    <form className="card stack" onSubmit={save} noValidate aria-labelledby="profile-h">
      <h2 id="profile-h" className="h-small">Profile</h2>
      <div className="row">
        <Avatar url={me.pictureUrl} name={me.name} size={64} />
        <div className="stack-tight">
          <Field label="Profile picture" hint="JPEG or PNG, up to 5 MiB and 4096×4096 pixels." error={fieldError(error, 'file')}>
            {(p) => <input {...p} type="file" accept="image/jpeg,image/png" onChange={(e) => upload(e.target.files?.[0])} />}
          </Field>
          {me.pictureUrl && <button className="btn link" type="button" onClick={async () => setMe(await authApi.updateMe({ pictureImageId: null }))}>Remove picture</button>}
        </div>
      </div>
      <Field label="KAIST email" hint="Your verified email cannot be changed and is visible to signed-in users.">
        {(p) => <input {...p} value={me.email} readOnly />}
      </Field>
      <Field label="Name" required error={fieldError(error, 'name')}>
        {(p) => <input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="Bio (optional)" error={fieldError(error, 'bio')} hint={`${[...bio].length}/500`}>
        {(p) => <textarea {...p} rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />}
      </Field>
      <Field label="Department (optional)" error={fieldError(error, 'departmentId')}>
        {(p) => (
          <select {...p} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">None</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
      </Field>
      <Field label="Default visibility for new enrollments" hint="Applies only to enrollments you create from now on. Public means accepted friends only." error={fieldError(error, 'defaultVisibility')}>
        {(p) => (
          <select {...p} value={defaultVisibility} onChange={(e) => setDefaultVisibility(e.target.value as Visibility)}>
            <option value="PRIVATE">Private</option>
            <option value="PUBLIC">Public to friends</option>
          </select>
        )}
      </Field>
      {Boolean(error) && !fieldError(error, 'name') && !fieldError(error, 'bio') && !fieldError(error, 'file') && <p className="error" role="alert">{errorMessage(error)}</p>}
      {saved && <p className="notice" role="status">{saved}</p>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
    </form>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  return (
    <form className="card stack" noValidate aria-labelledby="pw-h" onSubmit={async (e) => {
      e.preventDefault(); setError(null); setMessage('');
      try { setMessage((await authApi.changePassword(current, next)).message); setCurrent(''); setNext(''); } catch (err) { setError(err); }
    }}>
      <h2 id="pw-h" className="h-small">Change password</h2>
      <Field label="Current password" error={fieldError(error, 'currentPassword')}>
        {(p) => <input {...p} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
      </Field>
      <Field label="New password" hint="10 to 128 characters. Other sessions will be signed out." error={fieldError(error, 'newPassword')}>
        {(p) => <input {...p} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
      </Field>
      {message && <p className="notice" role="status">{message}</p>}
      <button className="btn primary" type="submit">Change password</button>
    </form>
  );
}

function OrganizerApplications() {
  const apps = useLoader(() => applicationsApi.mine(), []);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [justification, setJustification] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState('');
  useEffect(() => { metaApi.organizations().then((r) => setOrgs(r.items)).catch(() => {}); }, []);

  return (
    <section className="card stack" aria-labelledby="apps-h">
      <h2 id="apps-h" className="h-small">Organizer access</h2>
      <p className="muted small">Request permission to publish events for a club or department. An Admin reviews your evidence; each organization has one organizer account.</p>
      <form className="stack" noValidate onSubmit={async (e) => {
        e.preventDefault(); setError(null); setMessage('');
        try {
          await applicationsApi.apply(organizationId, justification, evidenceUrl);
          setMessage('Application submitted. You will be emailed when an Admin decides.');
          setJustification(''); setEvidenceUrl(''); apps.reload();
        } catch (err) { setError(err); }
      }}>
        <Field label="Organization" required error={fieldError(error, 'organizationId')}>
          {(p) => (
            <select {...p} value={organizationId} onChange={(e) => setOrganizationId(e.target.value)}>
              <option value="">Choose an organization</option>
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.type === 'CLUB' ? 'Club' : 'Department'})</option>)}
            </select>
          )}
        </Field>
        <Field label="Justification" required hint="Your role and why you need access (up to 2000 characters)." error={fieldError(error, 'justification')}>
          {(p) => <textarea {...p} rows={3} maxLength={2000} value={justification} onChange={(e) => setJustification(e.target.value)} />}
        </Field>
        <Field label="Evidence link (optional, HTTPS)" error={fieldError(error, 'evidenceUrl')}>
          {(p) => <input {...p} type="url" value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} placeholder="https://" />}
        </Field>
        {Boolean(error) && !fieldError(error, 'organizationId') && !fieldError(error, 'justification') && !fieldError(error, 'evidenceUrl') && <p className="error" role="alert">{errorMessage(error)}</p>}
        {message && <p className="notice" role="status">{message}</p>}
        <button className="btn primary" type="submit">Request organizer access</button>
      </form>
      <h3 className="h-tiny">Your applications</h3>
      {apps.data?.items.length === 0 && <p className="muted small">No applications yet.</p>}
      <ul className="activity-list">
        {apps.data?.items.map((a) => (
          <li key={a.id}>
            <strong>{a.organization.name}</strong> <Badge tone={a.status === 'APPROVED' ? 'ok' : a.status === 'PENDING' ? 'warn' : 'muted'}>{a.status}</Badge>
            <div className="muted small">Submitted {formatKst(a.createdAt)}{a.decisionReason ? ` · Reason: ${a.decisionReason}` : ''}</div>
            {a.status === 'PENDING' && <button className="btn link" type="button" onClick={async () => { await applicationsApi.withdraw(a.id); apps.reload(); }}>Withdraw</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Account deletion with password re-entry and a confirmation that lists the consequences. */
function DeleteAccount() {
  const { me, setMe } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!me) return null;
  return (
    <section className="card stack danger-zone" aria-labelledby="delete-h">
      <h2 id="delete-h" className="h-small">Delete account</h2>
      <p className="small">
        Deleting your account removes your name, email, profile, friends and form answers, and cancels your registrations
        and waitlist entries for events that have not ended yet. Past participation stays only as anonymous history for organizers.
        This cannot be undone, but you can sign up again later with the same email.
      </p>
      {me.organizerAssignments.length > 0 && (
        <p className="notice small">You will lose organizer access to {me.organizerAssignments.map((a) => a.organization.name).join(', ')}. Its events remain and an Admin can assign a new organizer.</p>
      )}
      <div>
        <button className="btn danger" type="button" onClick={() => { setOpen(true); setError(null); setPassword(''); }}>Delete my account</button>
      </div>
      <ConfirmDialog
        open={open}
        title="Delete your account permanently?"
        confirmLabel="Delete account"
        danger
        busy={busy}
        error={fieldError(error, 'password') ? null : error}
        confirmDisabled={!password}
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          setError(null);
          try {
            await authApi.deleteAccount(password);
            navigate('/login?deleted=1', { replace: true });
            setMe(null);
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>Account: <strong>{me.email}</strong></p>
        <p>Active registrations for upcoming events will be cancelled and their seats offered to the waitlist. A confirmation email will be sent.</p>
        <Field label="Enter your password to confirm" required error={fieldError(error, 'password')}>
          {(p) => <input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
      </ConfirmDialog>
    </section>
  );
}

export default function ProfilePage() {
  return (
    <Layout>
      <h1>Your profile</h1>
      <p className="notice">KAIST Events notifies you by <strong>email only</strong> (registrations, changes, reminders 24 hours and 1 hour before events, friend requests and announcements). There is no in-app inbox.</p>
      <div className="two-panel">
        <ProfileForm />
        <div className="stack">
          <PasswordForm />
          <OrganizerApplications />
          <DeleteAccount />
        </div>
      </div>
    </Layout>
  );
}
