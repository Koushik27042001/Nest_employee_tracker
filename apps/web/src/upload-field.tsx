import { useId, useState } from "react";

export const attachmentTypes = ["application/pdf", "image/jpeg", "image/png"];

export function UploadField({ label, hint, accept, disabled, file, onSelect, name }: {
  label: string;
  hint: string;
  accept: string[];
  disabled: boolean;
  file?: File | null;
  onSelect: (file: File) => void;
  name?: string;
}) {
  const id = useId();
  const [dragging, setDragging] = useState(false);
  const size = file && (file.size >= 1048576
    ? (file.size / 1048576).toFixed(1) + " MB"
    : Math.ceil(file.size / 1024) + " KB");
  return <label className="upload-field" data-dragging={dragging} aria-disabled={disabled}>
    <span className="upload-icon" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round">
        {file ? <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8m-8 4h5" />
          : <path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />}
      </svg>
    </span>
    <span className="upload-copy" id={id} aria-live="polite">
      <strong>{file ? file.name : label}</strong>
      <small>{file ? size : hint}</small>
    </span>
    {name && <span className="upload-browse">{file ? "Replace" : "Browse files"}</span>}
    <input type="file" name={name} aria-label={name ? "Supporting file" : label} aria-describedby={id}
      accept={accept.join(",")} disabled={disabled}
      onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        const selected = event.dataTransfer.files[0];
        if (!disabled && selected) onSelect(selected);
      }}
      onChange={event => {
        const selected = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (selected) onSelect(selected);
      }} />
  </label>;
}
