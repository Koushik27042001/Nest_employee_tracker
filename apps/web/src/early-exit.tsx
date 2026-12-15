import { useState } from "react";
import { ApiError } from "./api";

type ExitRequest = {
  path: string;
  beforeCheckIn?: boolean;
  send: (reason: string) => void;
};

export function useEarlyExit() {
  const [pending, setPending] = useState<ExitRequest | null>(null);
  function handleExitError(error: unknown, request: ExitRequest) {
    if (!(error instanceof ApiError) || (error.code !== "EARLY_EXIT_REQUIRED" && error.code !== "LOGIN_REASON_REQUIRED")) return false;
    setPending({ ...request, beforeCheckIn: error.code === "LOGIN_REASON_REQUIRED" });
    return true;
  }
  return {
    ask: setPending, handleExitError,
    dialog: pending && <ExitDialog request={pending} close={() => setPending(null)} />,
  };
}

function ExitDialog({ request, close }: { request: ExitRequest; close: () => void }) {
  const [reason, setReason] = useState("");
  const signOut = request.path === "/auth/logout-all" ? "sign out everywhere" : "sign out";
  const action = request.beforeCheckIn ? (request.path === "/auth/logout-all" ? "Sign out everywhere" : "Sign out")
    : request.path === "/attendance/check-out" ? "Check out" : "Check out and " + signOut;
  return <dialog aria-labelledby="early-title" onCancel={close}
    ref={node => { if (node && !node.open) node.showModal(); }}>
    <h2 id="early-title">{request.beforeCheckIn ? "Sign out before check-in?" : "Leave early?"}</h2>
    <p>{request.beforeCheckIn
      ? "You signed in less than eight hours ago and have not checked in."
      : "You have worked less than eight hours. Checking out ends your shift and any open break. If you plan to return, take a break instead."}</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (!reason.trim()) return;
      close();
      request.send(reason.trim());
    }}>
      <label>Reason for leaving early
        <textarea required maxLength={300} rows={3} value={reason} onChange={event => setReason(event.target.value)}
          placeholder="Illness, family emergency, or another reason" />
      </label>
      <div className="actions">
        <button type="button" className="secondary" onClick={close}>Cancel</button>
        <button className="primary" disabled={!reason.trim()}>{action}</button>
      </div>
    </form>
  </dialog>;
}
