import Layout from '../components/Layout';

/** Browser-accessible help (SRS 2.6). */
export default function HelpPage() {
  return (
    <Layout>
      <article className="card help">
        <h1>Help</h1>
        <nav aria-label="Help topics">
          <ul className="toc">
            <li><a href="#students">For students</a></li>
            <li><a href="#organizers">For organizers</a></li>
            <li><a href="#admins">For admins</a></li>
          </ul>
        </nav>

        <h2 id="students">For students</h2>
        <h3>Signing up and account recovery</h3>
        <p>Only <strong>@kaist.ac.kr</strong> addresses can sign up. Enter your name and KAIST email, type the six-digit code we email you (valid for 10 minutes, one use, resend after 60 seconds), then choose a password of 10–128 characters. If you forget your password, use <em>Forgot password</em> on the login page; resetting signs out every session.</p>
        <h3>Finding events</h3>
        <p>Discover lists upcoming and ongoing events. Filters combine: different filters must all match, while several choices inside one filter (for example two categories) match any of them. Dates are KST calendar days. “Only events with free spots” shows events that currently accept registration and still have seats (or unlimited capacity).</p>
        <h3>Registered vs. Waitlisted</h3>
        <p><strong>Registered</strong> means you hold a seat. <strong>Waitlisted</strong> means the event was full; when a seat frees up, it is offered automatically to the earliest person on the waitlist and you receive an email. A waitlist position is informational and does not guarantee a seat. Promotion can happen after registration closes but stops when the event starts.</p>
        <h3>Schedule conflicts</h3>
        <p>If an event overlaps with another event you are registered for, you will see a warning and can still continue. Events that only touch (one ends exactly when the other starts) do not count as overlapping.</p>
        <h3>The midnight cancellation cutoff</h3>
        <p>You can cancel a registration or leave a waitlist only <strong>before 00:00 KST on the day the event starts</strong>, not 24 hours before. For a 19:00 event on 20 October, the last moment to cancel is 23:59:59 KST on 19 October. If you enroll on the event day itself, you must acknowledge that you cannot cancel.</p>
        <h3>Privacy and friends</h3>
        <p>Every enrollment is Private or Public. <strong>Public</strong> means visible to your accepted friends only — never to the internet or every student. Private enrollments are never shown socially, but organizers of the event and Admins can see all registrations and your answers. Your name, email and profile are visible to signed-in users you have not blocked.</p>
        <p><strong>Blocking</strong> removes the friendship and pending requests in both directions and hides both profiles and event activity from each other. Unblocking does not restore the friendship.</p>
        <h3>Email notifications</h3>
        <p>Email is the only notification channel: confirmations, waitlist promotions, event changes and cancellations, reminders (24 hours and 1 hour before start, Registered only), friend requests and announcements.</p>

        <h2 id="organizers">For organizers</h2>
        <h3>Getting access</h3>
        <p>Request organizer access for an organization from your Profile page. An Admin reviews the request. Each organization has a single organizer account; one account can manage several organizations.</p>
        <h3>Required event fields</h3>
        <p>Drafts can be saved with only a title. To publish you need: title, description, category, language, start and end, mode, a venue (in-person/hybrid) and/or an HTTPS meeting URL (online/hybrid), capacity (1–10000 or Unlimited), a registration deadline no later than the start, a contact email and an image with a text description.</p>
        <h3>Lifecycle states</h3>
        <p>Draft → Published → Registration Closed (at the deadline) → Completed (at the end). Published or Registration Closed events can be Cancelled before they end. Completed and Cancelled are final and read-only. A full event is still Published; new students join the waitlist.</p>
        <h3>Form locking</h3>
        <p>You may add up to ten optional questions (short text or single choice). After the first student registers or joins the waitlist, the questions are locked permanently. Never ask for passwords, government ID numbers or bank details.</p>
        <h3>Capacity edits and changes</h3>
        <p>Capacity cannot go below the current number of Registered students. Raising it (or switching to Unlimited) gives seats to the waitlist first. Changing the time, venue, meeting URL, language, description, contact or deadline emails all registered and waitlisted students. A registration deadline can never be reopened after it passes. Events cannot be edited after they start.</p>
        <h3>Cancellation</h3>
        <p>Cancelling requires a reason and confirmation. All active enrollments become “Event cancelled”, reminders stop and everyone is emailed. Organizers cannot add or remove individual participants.</p>

        <h2 id="admins">For admins</h2>
        <p><strong>Organizations:</strong> create Departments and Clubs (unique names, clubs may reference a department). Deactivating stops new applications and publishing but keeps events.</p>
        <p><strong>Approvals:</strong> approve or reject pending applications with a reason; approval fails if the organization already has an organizer (including a suspended one). Revoke an assignment to make the organization vacant.</p>
        <p><strong>Suspensions:</strong> suspending an account signs it out, hides it socially and skips it in waitlists, but keeps its Registered seats. Suspending an organizer assignment removes editing and participant-list access only.</p>
        <p><strong>Deletion:</strong> deleting an active event cancels it and its enrollments with email; deleting a completed or cancelled event keeps final outcomes. A minimal tombstone remains for affected students.</p>
        <p><strong>Announcements:</strong> preview the subject, body and recipient count, then confirm; each active account receives an individual email. Suspension, revocation, deletion and announcements ask for your password again if you have not confirmed it in the last 10 minutes.</p>
      </article>
    </Layout>
  );
}
