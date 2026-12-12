import { currentProfileFields } from "../../utils/profile";
import { useRef, useState } from "react";
import {
  Copy,
  Sun,
  Moon,
  ArrowUpRight,
  LogOut,
  Pencil,
  Check,
  X,
  RotateCcw,
  Plus,
  Trash2,
  Camera,
  ImagePlus,
} from "lucide-react";
import { useLMS } from "../../context/useLMS";
import { recentContests, lecturesBySubject } from "../../data/lmsData";
import { PageHeader, SectionHeader, Badge, EmptyState } from "../ui/Workspace";

export interface CodingPlatform {
  rating?: string;
  id: string;
  name: string;
  handle: string;
  description: string;
  url: string;
  initial: string;
}

export interface EditableContestResult {
  id: string;
  subjectCode: string;
  title: string;
  date: string;
  score: string;
  rank: string;
}

const personal = {
  additionalEmail: "Additional email",
  mobile: "Mobile number",
  website: "Website",
  linkedin: "LinkedIn URL",
};
const education = {
  school: "School",
  higherSecondary: "Higher secondary school",
  college: "College / university",
};
type Detail = keyof typeof personal | keyof typeof education;
export interface AccountProfileData extends Partial<Record<Detail, string>> {
  name: string;
  initials: string;
  headline: string;
  institutionTag: string;
  cohortTag: string;
  statusBadge: string;
  enrollmentId: string;
  programme: string;
  currentSemesterLabel: string;
  cohort: string;
  avatarUrl: string;
  bannerUrl: string;
  platforms: CodingPlatform[];
  contestResults: EditableContestResult[];
}

const DEFAULT_PROFILE: AccountProfileData = {
  name: "Sirwagya Shekhar",
  initials: "SS",
  headline: "B.Tech Computer Science & Engineering (AI)",
  institutionTag: "Vedam School of Technology",
  cohortTag: "Cohort 2025–2029",
  statusBadge: "Enrolled · Cohort 2025–2029",
  enrollmentId: "VDM-25-CSE-042",
  programme: "B.Tech CSE (AI)",
  currentSemesterLabel: "Semester 3",
  cohort: "2025–2029",
  avatarUrl: "",
  bannerUrl: "",
  platforms: [
    {
      id: "plat-github",
      name: "GitHub",
      handle: "sirwagya",
      description: "Repositories & contributions",
      url: "https://github.com/sirwagya",
      initial: "G",
    },
    {
      id: "plat-leetcode",
      name: "LeetCode",
      handle: "sirwagya",
      description: "Problem solving & interview practice",
      url: "https://leetcode.com/u/sirwagya/",
      initial: "L",
    },
    {
      id: "plat-codechef",
      name: "CodeChef",
      handle: "sirwagya",
      description: "Competitive programming",
      url: "https://www.codechef.com/users/sirwagya",
      initial: "C",
    },
    {
      id: "plat-codeforces",
      name: "Codeforces",
      handle: "sirwxgya",
      description: "Contests & algorithmic practice",
      url: "https://codeforces.com/profile/sirwxgya",
      initial: "Cf",
    },
  ],
  contestResults: recentContests.map((c) => ({ ...c })),
};

import { useSession } from "../../portal/session";
import { api } from "../../portal/api";
import { PasswordForm } from "../../portal/PasswordForm";

export function AccountScreen() {
  const { user, submissions, refresh, logout } = useSession();
  const {
    currentSemester,
    theme,
    toggleTheme,
    copyText,
    showToast,
    allSubjects,
    subjectByCode,
  } = useLMS();

  const [profile, setProfile] = useState<AccountProfileData>(() => ({
    ...DEFAULT_PROFILE,
    ...currentProfileFields(user.profile),
    platforms:
      (user.profile.platforms as CodingPlatform[]) ||
      (user.email === "student@vedam.local" ? DEFAULT_PROFILE.platforms : []),
    name: user.name,
    enrollmentId: `LOCAL-${user.id.slice(0, 8)}`,
  }));
  const [draft, setDraft] = useState<AccountProfileData>(profile);
  const [fetching, setFetching] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  const activeData = isEditing ? draft : profile;

  const authoritativeResults: EditableContestResult[] = [
    ...recentContests,
    ...submissions
      .filter((s) => s.score)
      .map((s) => ({
        id: s.id,
        subjectCode: s.course,
        title:
          Object.values(lecturesBySubject)
            .flat()
            .flatMap((l) => l.assignments)
            .find((a) => String(a.id) === s.assignment_id)?.title ||
          "Assignment",
        date: s.created.slice(0, 10),
        score: s.score!,
        rank: "—",
      })),
  ];
  const contests = authoritativeResults.filter((c) =>
    allSubjects.some((s) => s.code === c.subjectCode),
  );

  const startEditing = () => {
    setDraft(structuredClone(profile));
    setIsEditing(true);
  };

  const cancelEditing = () => {
    setDraft(structuredClone(profile));
    setIsEditing(false);
    showToast("Changes discarded.");
  };

  const saveChanges = async () => {
    const cleaned: AccountProfileData = {
      ...draft,
      name: draft.name.trim() || DEFAULT_PROFILE.name,
      initials:
        draft.initials.trim().slice(0, 3).toUpperCase() ||
        draft.name
          .trim()
          .split(/\s+/)
          .map((w) => w[0])
          .join("")
          .slice(0, 2)
          .toUpperCase() ||
        "SS",
      enrollmentId: draft.enrollmentId.trim() || DEFAULT_PROFILE.enrollmentId,
    };
    if (cleaned.name.length > 100 || cleaned.platforms.length > 32) {
      showToast(
        "Use up to 100 characters for your name and up to 32 platforms.",
      );
      return;
    }
    if (
      cleaned.additionalEmail &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned.additionalEmail)
    ) {
      showToast("Enter a valid additional email address.");
      return;
    }
    for (const platform of [
      ...cleaned.platforms,
      { url: cleaned.website },
      { url: cleaned.linkedin },
    ]) {
      if (!platform.url) continue;
      try {
        const url = new URL(platform.url);
        const authority = platform.url.split("://", 2)[1]?.split(/[/?#]/, 1)[0];
        if (
          !authority ||
          authority.includes("\\") ||
          new TextEncoder().encode(platform.url).length > 2048 ||
          !/^https?:\/\//.test(platform.url) ||
          !url.hostname ||
          url.username ||
          url.password
        ) {
          throw new Error("Invalid link");
        }
      } catch {
        showToast(
          "Profile links must be valid HTTP or HTTPS URLs without credentials.",
        );
        return;
      }
    }
    try {
      await api("/profile", "PUT", { profile: cleaned });
      await refresh();
      setProfile(cleaned);
      setDraft(cleaned);
      setIsEditing(false);
      showToast("Account profile saved.");
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const resetDefaults = async () => {
    const fresh = {
      ...structuredClone(DEFAULT_PROFILE),
      name: user.name,
      enrollmentId: `LOCAL-${user.id.slice(0, 8)}`,
    };
    try {
      await api("/profile", "PUT", { profile: fresh });
      await refresh();
    } catch (e) {
      showToast((e as Error).message);
      return;
    }
    setProfile(fresh);
    setDraft(fresh);
    setIsEditing(false);

    showToast("Account profile reset to defaults.");
  };

  const updateField = <K extends keyof AccountProfileData>(
    key: K,
    value: AccountProfileData[K],
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleImageUpload = (
    event: React.ChangeEvent<HTMLInputElement>,
    targetKey: "avatarUrl" | "bannerUrl",
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (
      !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(
        file.type,
      ) ||
      file.size === 0 ||
      file.size > 5 * 1024 * 1024
    ) {
      showToast("Choose a PNG, JPEG, WebP, or GIF image up to 5 MB.");
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateField(targetKey, reader.result);
      }
    };
    reader.readAsDataURL(file);
    event.target.value = "";
  };

  const updatePlatform = (
    id: string,
    field: keyof CodingPlatform,
    value: string,
  ) => {
    setDraft((prev) => ({
      ...prev,
      platforms: prev.platforms.map((p) => {
        if (p.id !== id) return p;
        const updated = { ...p, [field]: value };
        if (field === "name" && value.trim()) {
          updated.initial = value.trim().slice(0, 2);
        }
        return updated;
      }),
    }));
  };

  const addPlatform = () => {
    const newPlatform: CodingPlatform = {
      id: `plat-${Date.now()}`,
      name: "New Platform",
      handle: "username",
      description: "Coding profile & portfolio",
      url: "https://",
      initial: "N",
    };
    setDraft((prev) => ({
      ...prev,
      platforms: [...prev.platforms, newPlatform],
    }));
  };

  const removePlatform = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      platforms: prev.platforms.filter((p) => p.id !== id),
    }));
  };

  const handleLogout = () => {
    logout().catch((e) => showToast(e.message));
  };

  return (
    <section className="screen">
      <PageHeader
        title="Career profile"
        description="Your student profile, coding handles, recent work, and workspace preferences."
        actions={
          <div className="inline-actions">
            {isEditing ? (
              <>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={resetDefaults}
                >
                  <RotateCcw aria-hidden="true" />
                  <span>Reset defaults</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={cancelEditing}
                >
                  <X aria-hidden="true" />
                  <span>Cancel</span>
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={fetching}
                  onClick={saveChanges}
                >
                  <Check aria-hidden="true" />
                  <span>Save changes</span>
                </button>
              </>
            ) : (
              <>
                <a className="btn btn-primary" href="#/resume">
                  Resume builder
                </a>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={startEditing}
                >
                  <Pencil aria-hidden="true" />
                  <span>Edit profile</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleLogout}
                >
                  <LogOut aria-hidden="true" />
                  <span>Log out</span>
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Profile Card with Banner & Overlapping Profile Picture */}
      <div className="panel profile-card">
        <div
          className="profile-banner"
          role="img"
          aria-label="Student profile cover banner"
          style={
            activeData.bannerUrl
              ? {
                  backgroundImage: `linear-gradient(180deg, rgba(15, 22, 18, 0.28) 0%, rgba(15, 22, 18, 0.55) 100%), url(${activeData.bannerUrl})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }
              : undefined
          }
        >
          {isEditing ? (
            <div className="profile-banner-edit-row">
              <div className="inline-actions">
                <input
                  type="text"
                  className="account-input account-input-pill"
                  value={draft.institutionTag}
                  onChange={(e) =>
                    updateField("institutionTag", e.target.value)
                  }
                  aria-label="Institution banner tag"
                  placeholder="Institution name"
                />
                <input
                  type="text"
                  className="account-input account-input-pill"
                  value={draft.cohortTag}
                  onChange={(e) => updateField("cohortTag", e.target.value)}
                  aria-label="Cohort banner tag"
                  placeholder="Cohort tag"
                />
              </div>
              <div className="inline-actions">
                <input
                  ref={bannerInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  onChange={(e) => handleImageUpload(e, "bannerUrl")}
                />
                <button
                  type="button"
                  className="profile-banner-tag profile-banner-action"
                  onClick={() => bannerInputRef.current?.click()}
                >
                  <ImagePlus size={13} aria-hidden="true" />
                  <span>
                    {draft.bannerUrl ? "Change cover" : "Upload cover"}
                  </span>
                </button>
                {draft.bannerUrl && (
                  <button
                    type="button"
                    className="profile-banner-tag profile-banner-action"
                    onClick={() => updateField("bannerUrl", "")}
                  >
                    <X size={13} aria-hidden="true" />
                    <span>Remove cover</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <span className="profile-banner-tag">
                {activeData.institutionTag}
              </span>
              <span className="profile-banner-tag">{activeData.cohortTag}</span>
            </>
          )}
        </div>

        <div className="profile-body">
          <div className="profile-top-row">
            <div className="avatar-edit-wrapper">
              <div
                className="avatar"
                role="img"
                aria-label={`Profile picture: ${activeData.name}`}
              >
                {activeData.avatarUrl ? (
                  <img
                    src={activeData.avatarUrl}
                    alt={activeData.name}
                    className="avatar-image"
                  />
                ) : (
                  activeData.initials
                )}
                {isEditing && (
                  <>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="sr-only"
                      onChange={(e) => handleImageUpload(e, "avatarUrl")}
                    />
                    <button
                      type="button"
                      className="avatar-overlay-btn"
                      onClick={() => avatarInputRef.current?.click()}
                      aria-label="Upload profile photo"
                      title="Upload profile photo"
                    >
                      <Camera size={18} aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
              {isEditing && (
                <div className="avatar-meta-controls">
                  <label className="account-field-inline">
                    <span className="sr-only">Initials</span>
                    <input
                      type="text"
                      maxLength={3}
                      className="account-input account-input-initials"
                      value={draft.initials}
                      onChange={(e) =>
                        updateField("initials", e.target.value.toUpperCase())
                      }
                      placeholder="SS"
                      aria-label="Avatar initials"
                      title="Avatar initials"
                    />
                  </label>
                  {draft.avatarUrl && (
                    <button
                      type="button"
                      className="btn btn-quiet account-btn-xs"
                      onClick={() => updateField("avatarUrl", "")}
                    >
                      Remove photo
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => copyText(activeData.enrollmentId)}
              >
                <Copy aria-hidden="true" />
                <span>Copy ID</span>
              </button>
              {isEditing ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={fetching}
                  onClick={saveChanges}
                >
                  <Check aria-hidden="true" />
                  <span>Save changes</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={startEditing}
                >
                  <Pencil aria-hidden="true" />
                  <span>Edit</span>
                </button>
              )}
            </div>
          </div>

          {isEditing ? (
            <div className="account-edit-grid mt-2">
              <label className="account-field">
                <span>Full name</span>
                <input
                  type="text"
                  className="account-input"
                  value={draft.name}
                  onChange={(e) => updateField("name", e.target.value)}
                  placeholder="Full name"
                />
              </label>
              <label className="account-field">
                <span>Degree &amp; specialisation</span>
                <input
                  type="text"
                  className="account-input"
                  value={draft.headline}
                  onChange={(e) => updateField("headline", e.target.value)}
                  placeholder="Programme headline"
                />
              </label>
              <label className="account-field" style={{ gridColumn: "1 / -1" }}>
                <span>Enrollment status badge</span>
                <input
                  type="text"
                  className="account-input"
                  value={draft.statusBadge}
                  onChange={(e) => updateField("statusBadge", e.target.value)}
                  placeholder="Enrolled · Cohort 2025–2029"
                />
              </label>
            </div>
          ) : (
            <div className="profile-summary">
              <h2>{activeData.name}</h2>
              <p>{activeData.headline}</p>
              <div className="profile-badges">
                <Badge tone="success">{activeData.statusBadge}</Badge>
                <span className="record-id">{activeData.enrollmentId}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {[personal, education].map((group) => (
        <section
          className="panel panel-padding"
          key={group === personal ? "contact" : "education"}
        >
          <SectionHeader
            title={
              group === personal ? "Personal details" : "Educational background"
            }
          />
          <div className="account-edit-grid">
            {Object.entries(group).map(([id, label]) => {
              const key = id as Detail;
              const value =
                typeof activeData[key] === "string" ? activeData[key] : "";
              const link = key === "website" || key === "linkedin";
              return isEditing ? (
                <label className="account-field" key={key}>
                  <span>{label}</span>
                  <input
                    type={
                      link
                        ? "url"
                        : key === "additionalEmail"
                          ? "email"
                          : key === "mobile"
                            ? "tel"
                            : "text"
                    }
                    className="account-input"
                    maxLength={link ? 2048 : 200}
                    value={value}
                    onChange={(e) =>
                      updateField(key, e.target.value.trimStart())
                    }
                  />
                </label>
              ) : (
                <div key={key} className="account-field break-words min-w-0">
                  <span>{label}</span>
                  {link && /^https?:\/\//.test(value) ? (
                    <a
                      className="text-link"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={value}
                    >
                      {value}
                    </a>
                  ) : (
                    value || "—"
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {/* Coding Profiles */}
      <section>
        <SectionHeader
          title="Coding profiles"
          detail={
            isEditing
              ? "Edit handles, descriptions, and profile links or add another platform."
              : "Open your profile on each platform."
          }
          action={
            isEditing ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={addPlatform}
              >
                <Plus aria-hidden="true" />
                <span>Add platform</span>
              </button>
            ) : (
              <button
                className="btn btn-secondary"
                onClick={async () => {
                  try {
                    const snapshot = await api<{ user: typeof user }>(
                      "/bootstrap",
                    );
                    const platforms = snapshot.user.profile.platforms as
                      CodingPlatform[] | undefined;
                    if (platforms) setProfile((old) => ({ ...old, platforms }));
                    showToast("Saved platform details refreshed from the LMS.");
                  } catch (error) {
                    showToast((error as Error).message);
                  }
                }}
              >
                Refresh saved profiles
              </button>
            )
          }
        />

        {isEditing ? (
          <div className="platform-list">
            {draft.platforms.map((p) => (
              <div key={p.id} className="panel platform-edit-card">
                <div className="platform-edit-top">
                  <input
                    type="text"
                    maxLength={2}
                    className="account-input platform-initial-input"
                    value={p.initial}
                    onChange={(e) =>
                      updatePlatform(p.id, "initial", e.target.value)
                    }
                    aria-label={`${p.name} badge initial`}
                    title="Badge initial"
                  />
                  <div className="platform-edit-title-group">
                    <input
                      type="text"
                      className="account-input"
                      value={p.name}
                      onChange={(e) =>
                        updatePlatform(p.id, "name", e.target.value)
                      }
                      placeholder="Platform name (e.g. GitHub)"
                      aria-label="Platform name"
                    />
                    <input
                      type="text"
                      className="account-input"
                      value={p.handle}
                      onChange={(e) =>
                        updatePlatform(p.id, "handle", e.target.value)
                      }
                      placeholder="Handle / username"
                      aria-label="Platform handle"
                    />
                  </div>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => removePlatform(p.id)}
                    aria-label={`Remove ${p.name}`}
                    title={`Remove ${p.name}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="platform-edit-fields">
                  <label className="account-field">
                    <span>Rating or rank</span>
                    <input
                      className="account-input"
                      value={p.rating ?? ""}
                      maxLength={50}
                      onChange={(event) =>
                        updatePlatform(p.id, "rating", event.target.value)
                      }
                    />
                  </label>
                  {p.name.trim().toLowerCase() === "codeforces" && (
                    <button
                      type="button"
                      className="btn btn-secondary self-end"
                      disabled={fetching || !p.handle}
                      onClick={async () => {
                        setFetching(true);
                        try {
                          const rating = await api<{
                            rating: number | null;
                            rank: string;
                          }>(
                            "/profile/codeforces?handle=" +
                              encodeURIComponent(p.handle),
                          );
                          setDraft((prev) => ({
                            ...prev,
                            platforms: prev.platforms.map((item) =>
                              item.id === p.id && item.handle === p.handle
                                ? {
                                    ...item,
                                    rating:
                                      rating.rating == null
                                        ? "Unrated"
                                        : [rating.rank, rating.rating]
                                            .filter(Boolean)
                                            .join(" · "),
                                  }
                                : item,
                            ),
                          }));
                        } catch (e) {
                          showToast((e as Error).message);
                        } finally {
                          setFetching(false);
                        }
                      }}
                    >
                      {fetching ? "Checking…" : "Fetch Codeforces rating"}
                    </button>
                  )}
                  <label className="account-field">
                    <span>Description</span>
                    <input
                      type="text"
                      className="account-input"
                      value={p.description}
                      onChange={(e) =>
                        updatePlatform(p.id, "description", e.target.value)
                      }
                      placeholder="What you use this profile for"
                    />
                  </label>
                  <label className="account-field">
                    <span>Profile URL</span>
                    <input
                      type="url"
                      className="account-input"
                      value={p.url}
                      onChange={(e) =>
                        updatePlatform(p.id, "url", e.target.value)
                      }
                      placeholder="https://..."
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="platform-list">
            {activeData.platforms.map((p) => (
              <a
                key={p.id}
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                className="panel platform"
                aria-label={`Open ${p.name} profile for ${p.handle} in a new tab`}
              >
                <span className="platform-initial" aria-hidden="true">
                  {p.initial}
                </span>
                <div>
                  <h3>
                    {p.name}{" "}
                    <span className="muted font-normal">/ {p.handle}</span>
                  </h3>
                  <p>{p.description}</p>
                  {p.rating && <Badge>{p.rating}</Badge>}
                </div>
                <ArrowUpRight aria-hidden="true" />
              </a>
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionHeader
          title="Recent course results"
          detail={`Staff-evaluated work from Semester ${currentSemester}.`}
        />
        <div className="panel panel-padding">
          {contests.length ? (
            contests.map((c) => (
              <div key={c.id} className="attendance-row">
                <div className="attendance-row-heading">
                  <a href={`#/subjects/${c.subjectCode}`}>{c.title}</a>
                  <strong>{c.score}</strong>
                </div>
                <p>
                  {subjectByCode(c.subjectCode)?.name} · {c.date}
                </p>
              </div>
            ))
          ) : (
            <EmptyState
              title="No recent results"
              description="Your teacher's grades will appear here after review."
            />
          )}
        </div>
      </section>

      {/* Student Details & Workspace Preferences */}
      <div className="two-column">
        <section className="panel panel-padding">
          <SectionHeader
            title="Student details"
            action={
              !isEditing ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={startEditing}
                >
                  <Pencil size={13} aria-hidden="true" />
                  <span>Edit details</span>
                </button>
              ) : undefined
            }
          />
          {isEditing ? (
            <div className="account-details-edit-stack">
              <label className="account-field">
                <span>Enrollment ID</span>
                <input
                  type="text"
                  className="account-input"
                  value={draft.enrollmentId}
                  onChange={(e) => updateField("enrollmentId", e.target.value)}
                />
              </label>
              <label className="account-field">
                <span>Programme</span>
                <input
                  type="text"
                  className="account-input"
                  value={draft.programme}
                  onChange={(e) => updateField("programme", e.target.value)}
                />
              </label>
              <label className="account-field">
                <span>Current semester</span>
                <input
                  type="text"
                  className="account-input"
                  value={draft.currentSemesterLabel}
                  onChange={(e) =>
                    updateField("currentSemesterLabel", e.target.value)
                  }
                />
              </label>
              <label className="account-field">
                <span>Cohort</span>
                <input
                  type="text"
                  className="account-input"
                  value={draft.cohort}
                  onChange={(e) => updateField("cohort", e.target.value)}
                />
              </label>
            </div>
          ) : (
            <dl className="detail-list">
              <div>
                <dt>Enrollment ID</dt>
                <dd className="inline-actions">
                  {activeData.enrollmentId}{" "}
                  <button
                    className="icon-button"
                    aria-label="Copy enrollment ID"
                    onClick={() => copyText(activeData.enrollmentId)}
                  >
                    <Copy />
                  </button>
                </dd>
              </div>
              <div>
                <dt>Programme</dt>
                <dd>{activeData.programme}</dd>
              </div>
              <div>
                <dt>Current semester</dt>
                <dd>{activeData.currentSemesterLabel}</dd>
              </div>
              <div>
                <dt>Cohort</dt>
                <dd>{activeData.cohort}</dd>
              </div>
            </dl>
          )}
          <p className="muted text-xs mt-6">
            {isEditing
              ? "Changes are saved to your local student workspace."
              : "You can edit any field on this page using the Edit profile button."}
          </p>
        </section>

        <div className="space-y-6">
          <section className="panel panel-padding">
            <SectionHeader title="Appearance" />
            <p className="muted text-xs mb-5">
              Choose the display that feels comfortable to study in.
            </p>
            <div className="segmented" role="group" aria-label="Appearance">
              <button
                aria-pressed={theme === "light"}
                onClick={() => theme === "dark" && toggleTheme()}
              >
                <span className="inline-flex items-center gap-2">
                  <Sun size={14} />
                  Light
                </span>
              </button>
              <button
                aria-pressed={theme === "dark"}
                onClick={() => theme === "light" && toggleTheme()}
              >
                <span className="inline-flex items-center gap-2">
                  <Moon size={14} />
                  Dark
                </span>
              </button>
            </div>
          </section>

          <section className="panel panel-padding">
            <SectionHeader title="Academic view" />
            <p className="muted text-xs">
              You’re viewing Semester {currentSemester}
              {currentSemester < 3 ? " (archived)" : ""}. Use the semester
              selector at the top of any page to browse your records.
            </p>
          </section>

          <section className="panel panel-padding">
            <SectionHeader title="Session" />
            <p className="muted text-xs mb-4">
              Signed in as <strong>{activeData.name}</strong> (
              {activeData.enrollmentId}).
            </p>
            <button className="btn btn-secondary" onClick={handleLogout}>
              <LogOut aria-hidden="true" />
              <span>Log out of workspace</span>
            </button>
          </section>
        </div>
      </div>
      <PasswordForm />
    </section>
  );
}
