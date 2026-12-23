import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmButton } from "../../app/ConfirmButton";
import { deleteRecording, listRecordings, type Recording } from "../../services/callRecorder";

/** Recordings on this phone: play, check, delete. */
export function RecordingsSection({ owner }: { owner: string }) {
  const { t } = useTranslation();
  const [recordings, setRecordings] = useState<Recording[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    listRecordings(owner).then(setRecordings, () => setFailed(true));
  }, [owner]);

  async function remove(name: string) {
    try {
      await deleteRecording(owner, name);
      setRecordings((current) => current?.filter((item) => item.name !== name) ?? null);
    } catch {
      setFailed(true);
    }
  }

  return (
    <section>
      <h2>{t("recordings.title")}</h2>
      <p className="panel-note">{t("recordings.note")}</p>
      {failed && <p role="alert" className="field-error">{t("common.somethingWentWrong")}</p>}
      {recordings?.length === 0 && <p className="empty-state">{t("recordings.empty")}</p>}
      {!!recordings?.length && (
        <ul className="panel-list">
          {recordings.map((item) => (
            <li key={item.name}>
              <div>
                <strong>{item.name.replace(".m4a", "").replace("_", " · ")}</strong>
                <small>
                  {Math.floor(item.durationSeconds / 60)}:{String(item.durationSeconds % 60).padStart(2, "0")} ·{" "}
                  {(item.sizeBytes / 1_048_576).toFixed(1)} MB
                </small>
                <audio controls preload="none" src={item.url} />
              </div>
              <ConfirmButton label={t("common.delete")} onConfirm={() => remove(item.name)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
