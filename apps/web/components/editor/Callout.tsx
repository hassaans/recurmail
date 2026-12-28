import styles from "../ScheduleEditor.module.css";

export default function Callout({
  tone,
  role,
  children,
  calloutRef,
}: {
  tone: "danger" | "warn";
  role: "alert" | "status";
  children: React.ReactNode;
  calloutRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={calloutRef}
      className={`${styles.callout} ${tone === "danger" ? styles.calloutDanger : styles.calloutWarn}`}
      role={role}
      tabIndex={-1}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 3l9.5 16.5h-19z"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M12 10v4.5M12 17.2v.3"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <p>{children}</p>
    </div>
  );
}
