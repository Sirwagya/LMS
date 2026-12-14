import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { api, transport } from "../api";
import { useSession } from "../session";
import { CodeEditor } from "../coding/CodeEditor";
import type { Language } from "../coding/types";
import { ContestWifiRecovery } from "./ContestWifiRecovery";
import { questionPoints, reportQuestions, type StudentReport } from "./report";
import { contestTime } from "./types";
import { useContestAttempt, type Answer, type CodingSubmission, type Question } from "./useContestAttempt";
import { useContestIntegrity } from "./useContestIntegrity";
import { useContestLockdown } from "./useContestLockdown";
import { useContestProctoring } from "./useContestProctoring";
import { useContestWifiPermission } from "./useContestWifiPermission";
import { useContestFeatures } from "./useContestsEnabled";
import "./contestAttempt.css";

const gradingMessage = {
  grading: "Grading in progress.",
  awaiting_release: "Grading complete. Results are awaiting release.",
  needs_review: "A judge error needs review before results can be released.",
};
const codingStatus: Record<CodingSubmission["status"], string> = {
  queued: "Queued",
  judging: "Judging",
  accepted: "Accepted",
  rejected: "Not accepted",
  failed: "Judge error",
};

type StudentAppeal = {
  id: string;
  kind: "concern" | "appeal";
  message: string;
  status: "open" | "in_review" | "resolved" | "dismissed";
  resolution?: string;
  createdAt?: string;
  resolvedAt?: string;
  updatedAt?: string;
};

type StudentReviewNote = {
  status: string;
  reason?: string;
  note?: string;
  updatedAt?: string;
};

type StudentAppealPayload = {
  review?: StudentReviewNote | null;
  reviewStatus?: string;
  reviewNote?: string;
  reviewReason?: string;
  appeals?: StudentAppeal[];
  appeal?: StudentAppeal | null;
};

const appealStatusLabel: Record<StudentAppeal["status"], string> = {
  open: "Open",
  in_review: "In review",
  resolved: "Resolved",
  dismissed: "Dismissed",
};

const reviewStatusLabel: Record<string, string> = {
  under_review: "Under review",
  confirmed_violation: "Confirmed violation",
  cleared: "Cleared",
};

export function ContestAttempt({ id }: { id: string }) {
  const { user } = useSession();
  const [selected, setSelected] = useState(0);
  const [flags, setFlags] = useState<Set<number>>(() => new Set());
  const [review, setReview] = useState(false);
  const [confirmedWarnings, setConfirmedWarnings] = useState(0);
  const [autoSubmitted, setAutoSubmitted] = useState(false);
  const [wifiPortalOpen, setWifiPortalOpen] = useState(false);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const { integrityEnabled } = useContestFeatures();
  const proctoredDesktop = integrityEnabled && transport.isDesktop;
  const {
    view, answers, dirty, saving, busy, localDurable, error, sizeError, remaining, open, flush, edit, clearAnswer,
    submitCode, submittingCode, codeError, reconnect, serverReachable, checkingConnection,
  } = useContestAttempt(id, user.id, proctoredDesktop);
  const wifiPermission = useContestWifiPermission(proctoredDesktop && view?.state === "ready");
  const integrity = useContestIntegrity({
    contestId: id,
    userId: user.id,
    attemptId: view?.attemptId,
    enabled: integrityEnabled && view?.state === "active" && !!view.attemptId,
    selectedQuestion: selected,
    reviewMode: review,
    attemptError: error,
    onLockdownStatus: (warnings, submitted) => {
      setConfirmedWarnings((count) => Math.max(count, warnings));
      if (submitted) setAutoSubmitted(true);
    },
  });
  const proctor = useContestProctoring({
    contestId: id,
    attemptId: view?.attemptId,
    enabled: integrityEnabled,
    active: view?.state === "active",
    ready: view?.state === "ready",
    onProctorEvent: integrity.recordProctorEvent,
  });
  const lockdown = useContestLockdown(
    proctoredDesktop, view?.state === "active",
    Math.max(confirmedWarnings, view?.lockdownWarnings ?? 0),
    (reason) => integrity.recordProctorEvent("lockdown.warning", { reason }),
    proctor.openApps.length > 0,
    () => {
      void proctor.refreshApps();
      void proctor.enterFullscreen();
    },
    wifiPortalOpen,
  );
  useEffect(() => {
    if (!autoSubmitted || view?.state !== "active" || busy || saving || submittingCode) return;
    const timeout = window.setTimeout(() => void open("state"), error ? 2000 : 0);
    return () => window.clearTimeout(timeout);
  }, [autoSubmitted, view, busy, saving, submittingCode, error, open]);

  const releaseLockdown = lockdown.release;
  useEffect(() => {
    if (view && view.state !== "active" && !busy && (view.state !== "ready" || error)) releaseLockdown();
  }, [view, busy, error, releaseLockdown]);

  const question = view?.questions?.[selected];
  const answer = answers[selected];
  const locked = lockdown.closing || busy || remaining === 0 || error.startsWith("Saved answers changed") || error.startsWith("Your saved answers changed");
  const minutes = Math.floor(remaining / 60);
  const timer = `${minutes}:${String(remaining % 60).padStart(2, "0")}`;

  return (
    <section className="contest-session">
      {view?.state !== "active" && (
        <a href="#/dashboard" onClick={(event) => {
          if (dirty && !localDurable && !window.confirm("Leave with changes that have not been saved?")) event.preventDefault();
        }}>← Dashboard</a>
      )}
      <h1>{view?.title ?? "Contest"}</h1>
      {!transport.isDesktop && <p>Open the LMS macOS app to take this contest.</p>}
      {transport.isDesktop && !view && !error && <p role="status">Loading contest…</p>}
      {error && (
        <div className="contest-banner" role="alert">
          <p>{error}</p>
          {view?.state === "active" && error.includes("answers changed") ? (
            <button className="btn btn-secondary" disabled={busy || saving} onClick={() => {
              if (window.confirm("Replace unsynced edits on this device with the server’s saved answers?")) void open("state", true);
            }}>Reload server answers</button>
          ) : (
            <button className="btn btn-secondary" disabled={busy || saving || checkingConnection} onClick={() => {
              if (view?.state === "active") reconnect();
              else void open("state");
            }}>Reconnect to LMS</button>
          )}
        </div>
      )}
      {view && (view.state === "upcoming" || view.state === "ready") && (
        <div className="contest-banner">
          <p>{contestTime(view.opensAt)} – {contestTime(view.closesAt)} · Up to {view.durationMinutes} minutes</p>
          {view.instructions && <p className="contest-prompt">{view.instructions}</p>}
          <p>Your timer starts when the server admits you and keeps running if you disconnect. At the deadline, the server submits your last saved answers.</p>
          {integrityEnabled && (
            <section className="contest-preflight" aria-label="Contest integrity and rules">
              <h3>Contest integrity &amp; rules</h3>
              <p>
                <strong>Allowed resources:</strong> Follow the contest instructions above. Connection status:{" "}
                {typeof navigator !== "undefined" && !navigator.onLine ? "Offline" : "Online"}.
              </p>
              <p>
                <strong>What is recorded:</strong> contest navigation, MCQ &amp; code edits, paste size, focus/fullscreen changes, reconnects
                {transport.isDesktop ? ", periodic camera/audio clips, periodic screen snapshots, and active app checks" : ""}.
              </p>
              <p>
                <strong>What is not collected:</strong>{" "}
                {transport.isDesktop
                  ? "clipboard contents and global keystrokes stay outside collection."
                  : "screen, webcam, microphone, clipboard contents, global keystrokes, and unrelated apps stay outside collection."}
              </p>
              <p className="contest-fairness-note">
                Automated signals only queue human review and never auto-disqualify.
              </p>
            </section>
          )}
          {view.state === "ready" && proctoredDesktop && (
            <section className="contest-proctor-setup" aria-label="Proctoring & Lockdown Setup">
              <h3>Proctoring &amp; Lockdown Setup</h3>
              <p className="muted">Complete every hardware and lockdown check below to enable Start contest.</p>
              <div className="contest-proctor-steps">
                <div className="contest-proctor-step">
                  <div className="contest-proctor-step-head">
                    <div>
                      <strong>1. Close other applications</strong>
                      <p className="muted">All external apps must be closed before starting.</p>
                    </div>
                    <span className={`contest-badge ${proctor.openApps.length === 0 ? "is-ok" : "is-warn"}`}>
                      {proctor.openApps.length === 0 ? "No external apps open" : `${proctor.openApps.length} open`}
                    </span>
                  </div>
                  {proctor.openApps.length > 0 && (
                    <ul className="contest-proctor-apps">
                      {proctor.openApps.map((app) => (
                        <li key={`${app.bundleId}-${app.pid}`}>
                          <span>{app.name}</span>
                          {app.bundleId && <span className="muted">{app.bundleId}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {proctor.appsError && <p className="contest-proctor-error" role="alert">{proctor.appsError}</p>}
                  <div className="contest-proctor-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={proctor.appsBusy || proctor.openApps.length === 0}
                      onClick={() => void proctor.quitOtherApps()}
                    >
                      {proctor.appsBusy ? "Closing…" : "Quit other apps"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={proctor.appsBusy}
                      onClick={() => void proctor.refreshApps()}
                    >
                      Recheck
                    </button>
                  </div>
                </div>

                <div className="contest-proctor-step">
                  <div className="contest-proctor-step-head">
                    <div>
                      <strong>2. Camera &amp; Microphone</strong>
                      <p className="muted">Live video and audio are checked throughout your attempt.</p>
                    </div>
                    <div className="contest-proctor-badges">
                      <span className={`contest-badge ${proctor.cameraReady ? "is-ok" : "is-warn"}`}>
                        {proctor.cameraReady ? "Camera ready" : "Camera needed"}
                      </span>
                      <span className={`contest-badge ${proctor.micReady ? "is-ok" : "is-warn"}`}>
                        {proctor.micReady ? "Mic ready" : "Mic needed"}
                      </span>
                    </div>
                  </div>
                  <ProctorVideoPreview
                    stream={proctor.mediaStream}
                    className="contest-proctor-preview"
                    label="Camera self-preview"
                  />
                  {proctor.mediaError && <p className="contest-proctor-error" role="alert">{proctor.mediaError}</p>}
                  <div className="contest-proctor-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void proctor.enableCameraAndMic()}
                    >
                      {proctor.cameraReady && proctor.micReady ? "Re-test camera & mic" : "Enable camera & mic"}
                    </button>
                  </div>
                </div>

                <div className="contest-proctor-step">
                  <div className="contest-proctor-step-head">
                    <div>
                      <strong>3. Screen Capture</strong>
                      <p className="muted">Periodic screen snapshots verify only your contest workspace is visible.</p>
                    </div>
                    <span className={`contest-badge ${proctor.screenReady ? "is-ok" : "is-warn"}`}>
                      {proctor.screenReady ? "Screen capture ready" : "Not verified"}
                    </span>
                  </div>
                  {proctor.screenError && (
                    <div className="contest-proctor-guidance" role="alert">
                      <p className="contest-proctor-error">{proctor.screenError}</p>
                      <p className="muted">
                        If denied on macOS, open System Settings → Privacy &amp; Security → Screen &amp; System Audio Recording, allow this app, and click Verify screen capture again.
                      </p>
                    </div>
                  )}
                  <div className="contest-proctor-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void proctor.verifyScreenCapture()}
                    >
                      {proctor.screenReady ? "Re-verify screen capture" : "Verify screen capture"}
                    </button>
                    {proctor.screenError && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void proctor.openScreenSettings()}
                      >
                        Open Screen Settings
                      </button>
                    )}
                  </div>
                </div>

                <div className="contest-proctor-step">
                  <div className="contest-proctor-step-head">
                    <div>
                      <strong>4. Forced Fullscreen</strong>
                      <p className="muted">Fullscreen mode stays active until your attempt is submitted.</p>
                    </div>
                    <span className={`contest-badge ${proctor.isFullscreen ? "is-ok" : "is-warn"}`}>
                      {proctor.isFullscreen ? "Fullscreen active" : "Fullscreen required"}
                    </span>
                  </div>
                  <div className="contest-proctor-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={proctor.fullscreenBusy || proctor.isFullscreen}
                      onClick={() => void proctor.enterFullscreen()}
                    >
                      {proctor.fullscreenBusy ? "Entering…" : proctor.isFullscreen ? "Fullscreen active" : "Enter fullscreen"}
                    </button>
                  </div>
                </div>
                <div className="contest-proctor-step">
                  <div className="contest-proctor-step-head">
                    <div>
                      <strong>Wi-Fi recovery (optional)</strong>
                      <p className="muted">macOS uses Location Services permission to list nearby Wi-Fi networks and phone hotspots.</p>
                      {wifiPermission.permission === "unavailable" && (
                        <p className="muted">Allow Vedam LMS under System Settings → Privacy &amp; Security → Location Services before starting.</p>
                      )}
                      {wifiPermission.error && <p className="contest-proctor-error" role="alert">{wifiPermission.error}</p>}
                    </div>
                    <span className={`contest-badge ${wifiPermission.permission === "available" ? "is-ok" : ""}`}>
                      {wifiPermission.permission === "available" ? "Wi-Fi discovery ready" : "Permission needed"}
                    </span>
                  </div>
                  {wifiPermission.permission !== "available" && (
                    <div className="contest-proctor-actions">
                      <button type="button" className="btn btn-secondary" disabled={wifiPermission.requesting} onClick={wifiPermission.request}>
                        {wifiPermission.requesting ? "Waiting for macOS…" : wifiPermission.permission === "unavailable" ? "Recheck permission" : "Allow Wi-Fi discovery"}
                      </button>
                      {wifiPermission.permission === "unavailable" && (
                        <button type="button" className="btn btn-secondary" onClick={wifiPermission.openSettings}>
                          Open Location Settings
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
          {view.state === "ready" && proctoredDesktop && (
            <p>Starting clears the Mac clipboard. Paste is blocked. Switch off Siri in System Settings before starting. Three lockdown warnings submit the attempt for faculty review.</p>
          )}
          {view.state === "ready" ? (
            <button
              className="btn btn-primary"
              disabled={busy || lockdown.busy || wifiPermission.requesting || (proctoredDesktop && !proctor.allChecksPassed)}
              onClick={async () => { if (await lockdown.prepare(true)) await open("start"); }}
            >
              Start contest
            </button>
          ) : (
            <button className="btn btn-secondary" disabled={busy} onClick={() => void open("state")}>Check availability</button>
          )}
        </div>
      )}
      {view?.state === "ready" && lockdown.notice && <p role="alert">{lockdown.notice}</p>}
      {view?.state === "closed" && <p>This contest has closed.</p>}
      {view?.state === "cancelled" && <p>This contest was cancelled.</p>}
      {view?.state === "occupied" && (
        <div className="contest-banner">
          <p>This attempt is open on another device. Moving it here keeps the original deadline and the work saved to the server.</p>
          <button className="btn btn-primary" disabled={busy} onClick={() => void open("takeover")}>Continue on this device</button>
        </div>
      )}
      {view?.state === "submitted" && (
        <>
          <div className="contest-banner">
            <h2>Submission received</h2>
            <p>{view.finishReason === "lockdown"
              ? "The server submitted your last saved answers after three warnings and flagged the attempt for faculty review."
              : view.finishReason === "expired" ? "The deadline passed and the server submitted your last saved answers." : "Your answers were submitted."}</p>
            {view.submittedAt && <p>Submitted {contestTime(view.submittedAt)} · {Object.keys(view.answers ?? {}).length} answered</p>}
            {view.gradingStatus && <p role="status">{gradingMessage[view.gradingStatus]}</p>}
            <SubmittedPerformancePreview contestId={id} />
            <div className="contest-proctor-actions">
              <a className="btn btn-primary" href={`#/contests/${id}/results`}>Review test</a>
              <a className="btn btn-secondary" href="#/dashboard">Back to dashboard</a>
            </div>
            <p className="contest-receipt">Receipt {view.attemptId}</p>
          </div>
          {integrityEnabled && <SubmittedIntegrityPanel contestId={id} />}
        </>
      )}
      {view?.state === "active" && question && (
        <>
          <div className="contest-status">
            <span role="timer" aria-label="Time remaining">{timer}</span>
            <span role="status">{remaining === 0 ? "Confirming submission…" : saving ? "Saving…" : dirty ? localDurable ? "Changes saved on this device" : "Changes still unsaved" : "Saved to server"}</span>
            <div className="contest-status-actions">
              {proctoredDesktop ? (
                <>
                  <div className="contest-proctor-status" aria-label="Proctoring active">
                    <span className="contest-proctor-rec-dot" aria-hidden="true" />
                    <span className="contest-proctor-pill-text">
                      REC · Cam {proctor.cameraChunksUploaded} · Screen {proctor.screenShotsUploaded}
                    </span>
                    <ProctorVideoPreview
                      stream={proctor.mediaStream}
                      className="contest-proctor-pip"
                      label="Live facecam preview"
                    />
                  </div>
                  {proctor.lastUploadError && (
                    <span className="contest-proctor-upload-warn" title={proctor.lastUploadError}>
                      Upload warning
                    </span>
                  )}
                </>
              ) : integrityEnabled ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void (integrity.isFullscreen ? integrity.exitFullscreen() : integrity.enterFullscreen())}
                >
                  {integrity.isFullscreen ? "Exit fullscreen mode" : "Enter fullscreen mode"}
                </button>
              ) : null}
              {confirmingSubmit ? (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={locked || saving || submittingCode || !!sizeError}
                    onClick={() => {
                      setConfirmingSubmit(false);
                      void flush(true);
                    }}
                  >
                    Confirm submit
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={saving || busy}
                    onClick={() => setConfirmingSubmit(false)}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={locked || saving || submittingCode || !!sizeError}
                  onClick={() => setConfirmingSubmit(true)}
                >
                  Submit attempt
                </button>
              )}
            </div>
          </div>
          {proctoredDesktop && (
            <ContestWifiRecovery
              serverReachable={serverReachable}
              checkingConnection={checkingConnection}
              reconnect={reconnect}
              restricted={proctor.lockdownViolation || lockdown.closing || !!lockdown.activeWarning}
              portalOpen={wifiPortalOpen}
              onPortalOpenChange={setWifiPortalOpen}
            />
          )}
          {sizeError && <p role="alert">{sizeError}</p>}
          {proctoredDesktop && lockdown.warnings > 0 && (
            <div className="contest-banner" role="alert">
              <strong>Lockdown warnings {lockdown.warnings} of 3</strong>
              <p>{lockdown.closing ? "Closing the attempt. Waiting for the server receipt." : lockdown.notice}</p>
            </div>
          )}
          {proctoredDesktop && lockdown.activeWarning && !lockdown.closing && (
            <div
              className="contest-lockdown-overlay"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="contest-warning-title"
            >
              <div className="contest-lockdown-card">
                <span className="contest-badge is-warn">
                  Rule Violation · Warning {lockdown.warnings} of 3
                </span>
                <h2 id="contest-warning-title">
                  {lockdown.activeWarning.reason === "paste_blocked"
                    ? "Copy & paste is not allowed during this contest"
                    : "Do not switch screens or open other applications"}
                </h2>
                <p>
                  You were brought back to the contest screen. Switching screens, exiting fullscreen,
                  opening external applications, or pasting violates contest rules.
                </p>
                <p>
                  <strong>Violation {lockdown.warnings} of 3</strong> —{" "}
                  {3 - lockdown.warnings} warning{3 - lockdown.warnings === 1 ? "" : "s"} remaining.
                  On the 3rd violation, your contest will be automatically submitted and flagged to faculty.
                </p>
                <div className="contest-proctor-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => lockdown.dismissWarning()}
                  >
                    I understand — Return to contest
                  </button>
                </div>
              </div>
            </div>
          )}
          {proctoredDesktop && proctor.lockdownViolation && !lockdown.activeWarning && (
            <div
              className="contest-lockdown-overlay"
              role="dialog"
              aria-modal="true"
              aria-labelledby="contest-lockdown-title"
            >
              <div className="contest-lockdown-card">
                <span className="contest-badge is-warn">Proctoring lockdown</span>
                <h2 id="contest-lockdown-title">Workspace locked until checks are restored</h2>
                <p>Your contest timer continues running. Resolve every item below to resume working.</p>
                <ul className="contest-lockdown-reasons">
                  {proctor.openApps.length > 0 && (
                    <li>
                      <div>
                        <strong>External applications open ({proctor.openApps.length}):</strong>{" "}
                        {proctor.openApps.map((app) => app.name).join(", ")}
                        {proctor.appsError && (
                          <p className="contest-proctor-error" role="alert">{proctor.appsError}</p>
                        )}
                      </div>
                      <div className="contest-proctor-actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={proctor.appsBusy}
                          onClick={() => void proctor.quitOtherApps()}
                        >
                          {proctor.appsBusy ? "Closing…" : "Quit other apps"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={proctor.appsBusy}
                          onClick={() => void proctor.refreshApps()}
                        >
                          Recheck
                        </button>
                      </div>
                    </li>
                  )}
                  {!proctor.isFullscreen && (
                    <li>
                      <div>
                        <strong>Fullscreen required:</strong> Return to fullscreen mode to unlock your contest.
                      </div>
                      <div className="contest-proctor-actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={proctor.fullscreenBusy}
                          onClick={() => void proctor.enterFullscreen()}
                        >
                          {proctor.fullscreenBusy ? "Entering…" : "Return to fullscreen"}
                        </button>
                      </div>
                    </li>
                  )}
                  {(!proctor.cameraReady || !proctor.micReady) && (
                    <li>
                      <div>
                        <strong>
                          {!proctor.cameraReady && !proctor.micReady
                            ? "Camera & microphone disconnected:"
                            : !proctor.cameraReady
                              ? "Camera feed lost:"
                              : "Microphone feed lost:"}
                        </strong>{" "}
                        {proctor.mediaError || "Live camera and microphone feeds are required."}
                      </div>
                      <div className="contest-proctor-actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void proctor.enableCameraAndMic()}
                        >
                          Re-enable camera &amp; mic
                        </button>
                      </div>
                    </li>
                  )}
                  {!proctor.screenReady && (
                    <li>
                      <div>
                        <strong>Screen capture interrupted:</strong>{" "}
                        {proctor.screenError || "Screen capture permission is required throughout the contest."}
                      </div>
                      <div className="contest-proctor-actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void proctor.verifyScreenCapture()}
                        >
                          Re-verify screen
                        </button>
                      </div>
                    </li>
                  )}
                </ul>
              </div>
            </div>
          )}
          <div
            className={proctoredDesktop && (proctor.lockdownViolation || lockdown.closing) ? "contest-workspace is-locked" : "contest-workspace"}
            inert={proctoredDesktop && (proctor.lockdownViolation || lockdown.closing)}
          >
            <nav className="contest-navigation" aria-label="Contest questions">
              {view.questions?.map((_, index) => (
                <button key={index} className="btn btn-secondary" type="button" aria-current={!review && selected === index ? "step" : undefined}
                  onClick={() => { setSelected(index); setReview(false); }}>
                  {index + 1}. {flags.has(index) ? "Flagged" : answers[index] ? "Answered" : "Unanswered"}
                </button>
              ))}
              <button className="btn btn-secondary" onClick={() => setReview(true)}>Review answers</button>
            </nav>
            <div className="contest-question">
              {review ? (
                <>
                  <h2>Review answers</h2>
                  <p>{Object.keys(answers).length} of {view.questions?.length} answered. {flags.size} flagged for review.</p>
                  <p>Use Submit attempt at the top right to finish your contest.</p>
                  {view.officialCoding && <p>{view.codingSubmissions?.length ?? 0} official coding submissions. Only official submissions count for coding.</p>}
                </>
              ) : (
                <>
                  <h2>Question {selected + 1} · {question.points} pts</h2>
                  <p className="contest-prompt">{question.prompt}</p>
                  {question.kind === "mcq" ? (
                    <div className="contest-mcq-review">
                      <fieldset className="contest-choices" disabled={locked}>
                        <legend>Choose one answer</legend>
                        {question.choices?.map((choice, index) => {
                          const isChecked = !!answer && "choice" in answer && answer.choice === index;
                          return (
                            <label key={index}>
                              <input
                                type="radio"
                                name={`contest-question-${selected}`}
                                checked={isChecked}
                                onClick={() => {
                                  if (isChecked && !locked) clearAnswer(selected);
                                }}
                                onChange={() => {
                                  edit(selected, { choice: index });
                                  integrity.recordMcqSelect(selected, index);
                                }}
                              />
                              {choice}
                            </label>
                          );
                        })}
                      </fieldset>
                      {!!answer && "choice" in answer && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={locked}
                            onClick={() => clearAnswer(selected)}
                          >
                            Clear selection
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <CodingQuestion key={selected} question={question} answer={answer} locked={locked}
                      edit={(next) => {
                        edit(selected, next);
                        if ("source" in next) {
                          integrity.recordCodeChange(selected, next.language, next.source);
                        }
                      }}
                      onPasteCapture={integrityEnabled ? integrity.handleEditorPasteCapture(selected) : undefined}
                      official={view.officialCoding}
                      submissions={view.codingSubmissions?.filter((submission) => submission.questionIndex === selected)}
                      submitting={submittingCode} submitDisabled={saving}
                      submit={() => void submitCode(selected)}
                    />
                  )}
                  <button className="btn btn-secondary" aria-pressed={flags.has(selected)} onClick={() => setFlags((previous) => {
                    const next = new Set(previous);
                    if (next.has(selected)) next.delete(selected);
                    else next.add(selected);
                    return next;
                  })}>Flag for review</button>
                </>
              )}
              {codeError && <p role="alert">{codeError}</p>}
              {dirty && !locked && <button className="btn btn-secondary" disabled={saving || submittingCode || !!sizeError} onClick={() => void flush(false)}>Save now</button>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function SubmittedPerformancePreview({ contestId }: { contestId: string }) {
  const [state, setState] = useState<{ loading: boolean; review: StudentReport | null }>({
    loading: true,
    review: null,
  });

  useEffect(() => {
    let active = true;
    void api<StudentReport>(`/contests/${contestId}/review`)
      .then((review) => {
        if (active) setState({ loading: false, review });
      })
      .catch(() => {
        if (active) setState({ loading: false, review: null });
      });
    return () => {
      active = false;
    };
  }, [contestId]);

  if (state.loading) {
    return <p className="muted" role="status">Checking your results…</p>;
  }
  const review = state.review;
  if (!review || review.status === "withheld") return null;
  if (review.status === "pending") {
    return <p className="muted" role="status">Preliminary scores will be available after the contest closes.</p>;
  }

  const questions = reportQuestions(review);
  let correct = 0;
  let wrong = 0;
  let unanswered = 0;
  for (const q of questions) {
    const { earned, possible } = questionPoints(q);
    if (q.kind === "mcq") {
      const choice = q.studentChoice ?? q.selectedChoice ?? q.choice;
      if (typeof choice !== "number") unanswered += 1;
      else if (q.verdict?.toLowerCase() === "correct" || (possible > 0 && earned >= possible)) correct += 1;
      else wrong += 1;
    } else {
      const v = (q.verdict ?? q.status ?? "").toLowerCase();
      if (v === "accepted" || (possible > 0 && earned >= possible)) correct += 1;
      else if (!(q.submittedCode ?? q.source ?? q.code) && (v === "not_submitted" || !v)) unanswered += 1;
      else wrong += 1;
    }
  }

  const pct =
    review.points !== undefined && review.points !== null && review.possiblePoints > 0
      ? Math.round((review.points / review.possiblePoints) * 100)
      : null;

  return (
    <div className="contest-submitted-performance" aria-label="Test performance">
      <div className="contest-breakdown-pill">
        <span className="muted">Score</span>
        <strong className="contest-tabular">
          {review.points !== undefined && review.points !== null
            ? `${review.points} / ${review.possiblePoints}`
            : `— / ${review.possiblePoints}`}
          {pct !== null ? ` (${pct}%)` : ""}
        </strong>
      </div>
      <div className="contest-breakdown-pill">
        <span className="muted">Correct / Wrong / Missed</span>
        <strong className="contest-tabular">
          {correct} / {wrong} / {unanswered}
        </strong>
      </div>
    </div>
  );
}

function SubmittedIntegrityPanel({ contestId }: { contestId: string }) {
  const [data, setData] = useState<StudentAppealPayload | null>(null);
  const [loadError, setLoadError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [kind, setKind] = useState<"concern" | "appeal">("concern");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitNotice, setSubmitNotice] = useState("");

  const loadAppeals = useCallback(async () => {
    try {
      const result = await api<StudentAppealPayload>(`/contests/${contestId}/appeal`);
      setData(result);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load appeal status.");
    }
  }, [contestId]);

  useEffect(() => {
    let active = true;
    void api<StudentAppealPayload>(`/contests/${contestId}/appeal`)
      .then((result) => {
        if (active) {
          setData(result);
          setLoadError("");
        }
      })
      .catch((e: Error) => {
        if (active) setLoadError(e.message);
      });
    return () => { active = false; };
  }, [contestId]);

  async function submitAppeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = message.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setSubmitError("");
    setSubmitNotice("");
    try {
      await api(`/contests/${contestId}/appeal`, "POST", { kind, message: trimmed });
      setMessage("");
      setFormOpen(false);
      setSubmitNotice("Your submission has been recorded for staff review.");
      await loadAppeals();
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "Could not submit concern or appeal.");
    } finally {
      setSubmitting(false);
    }
  }

  const reviewStatus = data?.review?.status ?? data?.reviewStatus;
  const reviewReason = data?.review?.reason ?? data?.review?.note ?? data?.reviewReason ?? data?.reviewNote;
  const appeals: StudentAppeal[] = data?.appeals ?? (data?.appeal ? [data.appeal] : []);

  return (
    <section className="contest-banner contest-appeal-panel" aria-label="Review and appeals">
      {loadError && <p role="alert">{loadError}</p>}
      {reviewStatus && (reviewStatus === "under_review" || reviewStatus === "confirmed_violation" || !!reviewReason) && (
        <div className="contest-review-note" role="status">
          <p>
            <strong>Private review status:</strong> {reviewStatusLabel[reviewStatus] ?? reviewStatus}
          </p>
          {reviewReason ? (
            <p className="contest-prompt">{reviewReason}</p>
          ) : reviewStatus === "under_review" ? (
            <p className="contest-prompt">Your attempt is queued for human review. You can share context or report a concern below.</p>
          ) : reviewStatus === "confirmed_violation" ? (
            <p className="contest-prompt">A reviewer recorded a violation on this attempt. You may submit an appeal below.</p>
          ) : null}
        </div>
      )}
      <div>
        <button
          type="button"
          className="btn btn-secondary"
          aria-expanded={formOpen}
          onClick={() => {
            setFormOpen((open) => !open);
            setSubmitError("");
          }}
        >
          {formOpen ? "Hide concern or appeal form" : "Report a concern or appeal"}
        </button>
      </div>
      {submitNotice && <p role="status">{submitNotice}</p>}
      {formOpen && (
        <form className="portal-form contest-appeal-form" onSubmit={(e) => { void submitAppeal(e); }}>
          <label>
            Type
            <select value={kind} disabled={submitting} onChange={(e) => setKind(e.target.value as "concern" | "appeal")}>
              <option value="concern">Report a concern</option>
              <option value="appeal">Appeal a review outcome</option>
            </select>
          </label>
          <label>
            Details
            <textarea
              required
              rows={4}
              maxLength={4000}
              disabled={submitting}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe technical issues, interruptions, or context for reviewers."
            />
          </label>
          {submitError && <p role="alert">{submitError}</p>}
          <button type="submit" className="btn btn-primary" disabled={submitting || !message.trim()}>
            {submitting ? "Submitting…" : "Submit"}
          </button>
        </form>
      )}
      {appeals.length > 0 && (
        <div className="contest-appeals-list">
          <h3>Your concerns &amp; appeals</h3>
          <ul>
            {appeals.map((appeal) => (
              <li key={appeal.id} className="contest-appeal-item">
                <div className="contest-appeal-meta">
                  <span className="contest-badge">{appeal.kind === "appeal" ? "Appeal" : "Concern"}</span>
                  <span className="contest-badge">{appealStatusLabel[appeal.status] ?? appeal.status}</span>
                  {appeal.createdAt && <span className="muted">{contestTime(appeal.createdAt)}</span>}
                </div>
                <p className="contest-prompt">{appeal.message}</p>
                {appeal.resolution && (
                  <p className="contest-appeal-resolution">
                    <strong>Resolution:</strong> {appeal.resolution}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function CodingQuestion({
  question, answer, locked, edit, onPasteCapture, official, submissions, submitting, submitDisabled, submit,
}: {
  question: Question;
  answer?: Answer;
  locked: boolean;
  edit: (answer: Answer) => void;
  onPasteCapture?: (event: ClipboardEvent<HTMLElement>) => void;
  official: boolean;
  submissions?: CodingSubmission[];
  submitting: boolean;
  submitDisabled: boolean;
  submit: () => void;
}) {
  const draft = answer && "language" in answer ? answer : { language: "python" as const, source: "" };
  return (
    <div className="contest-code">
      {question.examples?.map((example, i) => (
        <details key={i}>
          <summary>Example {i + 1}</summary>
          <p>Input</p><pre>{example.input}</pre>
          <p>Expected output</p><pre>{example.expected}</pre>
        </details>
      ))}
      <label>Language <select value={draft.language} disabled={locked}
        onChange={(event) => edit({ ...draft, language: event.target.value as Language })}>
        <option value="python">Python</option>
        <option value="java">Java</option>
      </select></label>
      {locked ? <pre aria-label="Saved code">{draft.source}</pre> : (
        <div className="contest-editor-wrap" onPasteCapture={onPasteCapture}>
          <CodeEditor source={draft.source} language={draft.language} onChange={(source) => edit({ ...draft, source })} />
        </div>
      )}
      {official && (
        <>
          <p>Send this version to the judge before the deadline.</p>
          <button className="btn btn-primary" onClick={submit}
            disabled={locked || submitDisabled || submitting || !draft.source.trim() || draft.source.includes("\0") || new TextEncoder().encode(draft.source).length > 32 * 1024}>
            {submitting ? "Submitting to judge…" : "Submit code to judge"}
          </button>
        </>
      )}
      {!!submissions?.length && (
        <ul className="space-y-2" aria-label="Official coding submissions" aria-live="polite">
          {submissions.map((submission) => (
            <li key={submission.id}>{contestTime(submission.submittedAt)} · {codingStatus[submission.status]}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProctorVideoPreview({
  stream,
  className,
  label,
}: {
  stream: MediaStream | null;
  className: string;
  label: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    element.srcObject = stream;
    return () => {
      element.srcObject = null;
    };
  }, [stream]);
  if (!stream) return null;
  return (
    <video
      ref={videoRef}
      className={className}
      autoPlay
      muted
      playsInline
      aria-label={label}
    />
  );
}
