import { useState } from "react";
import { api } from "../../portal/api";
import { useSession } from "../../portal/session";
import { useLMS } from "../../context/useLMS";
import { currentProfileFields } from "../../utils/profile";
import { PageHeader } from "../ui/Workspace";

const sections = {
  summary: "Summary",
  skills: "Skills",
  experience: "Experience",
  projects: "Projects",
  achievements: "Achievements",
};

export function ResumeScreen() {
  const { user, refresh } = useSession();
  const { showToast } = useLMS();
  const text = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";
  const profile = user.profile;
  const stored = profile.resume as Record<string, unknown> | undefined;
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(
      Object.keys(sections).map((key) => [key, text(stored?.[key])]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const contact = [
    text(profile.additionalEmail) || user.email,
    profile.mobile,
    profile.website,
    profile.linkedin,
  ]
    .map(text)
    .filter(Boolean);
  const education = [profile.college, profile.higherSecondary, profile.school]
    .map(text)
    .filter(Boolean);

  async function save() {
    setBusy(true);
    try {
      await api("/profile", "PUT", {
        profile: {
          ...currentProfileFields(user.profile),
          name: user.name,
          resume: draft,
        },
      });
      await refresh();
      setDirty(false);
      showToast("Resume saved.");
    } catch (error) {
      showToast((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="screen resume-screen">
      <PageHeader
        title="Resume builder"
        description="Contact details and education come from your career profile. Empty sections stay off your resume."
        actions={
          <div className="inline-actions">
            <a href="#/account" className="text-link">
              Career profile
            </a>
            <button
              className="btn btn-secondary"
              onClick={() => window.print()}
            >
              Print / Save PDF
            </button>
            <button
              className="btn btn-primary"
              disabled={busy || !dirty}
              onClick={save}
            >
              {busy ? "Saving…" : "Save resume"}
            </button>
          </div>
        }
      />
      <div className="resume-layout">
        <div className="panel panel-padding flex flex-col gap-4">
          {Object.entries(sections).map(([key, label]) => (
            <label className="account-field" key={key}>
              <span>{label}</span>
              <textarea
                className="account-input"
                value={draft[key]}
                rows={key === "skills" ? 2 : 4}
                disabled={busy}
                maxLength={4000}
                onChange={(e) => {
                  setDirty(true);
                  setDraft({ ...draft, [key]: e.target.value });
                }}
              />
            </label>
          ))}
        </div>
        <article className="resume-page" aria-label="Resume preview">
          <h1>{user.name}</h1>
          <p>{text(profile.headline)}</p>
          <p>{contact.join(" · ")}</p>
          {Object.entries(sections).map(
            ([key, label]) =>
              draft[key].trim() && (
                <section key={key}>
                  <h2>{label}</h2>
                  <p>{draft[key]}</p>
                </section>
              ),
          )}
          {!!education.length && (
            <section>
              <h2>Education</h2>
              {education.map((name, i) => (
                <p key={i}>{name}</p>
              ))}
            </section>
          )}
        </article>
      </div>
    </section>
  );
}
