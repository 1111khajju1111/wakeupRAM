import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/** Two taps to do something that can't be undone. */
export function ConfirmButton({ label, onConfirm }: { label: string; onConfirm: () => void | Promise<void> }) {
  const { t } = useTranslation();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? "button-small button-small--danger" : "button-small"}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        void onConfirm();
      }}
    >
      {armed ? t("common.confirmDelete") : label}
    </button>
  );
}
