import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmButton } from "../../app/ConfirmButton";
import { memoriesApi } from "../../services/domainApi";
import type { Memory, MemoryCategory } from "../../types/domain";

const ADDABLE: MemoryCategory[] = ["fact", "preference", "goal_context", "lesson"];

/** Everything Ram keeps about the user, how he knows it, and a way to remove it. */
export function MemoryScreen() {
  const { t } = useTranslation();
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "loaded" | "error">("loading");
  const [draft, setDraft] = useState("");
  const [category, setCategory] = useState<MemoryCategory>("fact");
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setMemories(await memoriesApi.list());
      setLoadState("loaded");
    } catch {
      setLoadState("error");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function add(event: FormEvent) {
    event.preventDefault();
    setIsSaving(true);
    try {
      await memoriesApi.create(draft.trim(), category);
      setDraft("");
      await load();
    } finally {
      setIsSaving(false);
    }
  }

  async function correct(memory: Memory) {
    const content = window.prompt(t("memory.correct"), memory.content)?.trim();
    if (!content || content === memory.content) return;
    await memoriesApi.correct(memory.id, content.slice(0, 500));
    await load();
  }

  async function remove(id: string) {
    await memoriesApi.remove(id);
    setMemories((current) => current.filter((memory) => memory.id !== id));
  }

  const known = memories.filter((memory) => memory.source === "user_stated");
  const inferred = memories.filter((memory) => memory.source !== "user_stated");

  const list = (items: Memory[], empty: string) =>
    items.length === 0 ? (
      <p className="empty-state">{empty}</p>
    ) : (
      <ul className="panel-list">
        {items.map((memory) => (
          <li key={memory.id}>
            <div>
              <p>{memory.content}</p>
              <small>
                {t(`memory.category.${memory.category}`)}
                {memory.source !== "user_stated" &&
                  ` · ${t(`memory.source.${memory.source}`)} · ${t("memory.confidence", { percent: Math.round(memory.confidence * 100) })}`}
              </small>
            </div>
            <button type="button" className="button-small" onClick={() => void correct(memory)}>{t("memory.correct")}</button>
            <ConfirmButton label={t("memory.forget")} onConfirm={() => remove(memory.id)} />
          </li>
        ))}
      </ul>
    );

  return (
    <main className="panel-screen">
      <h1>{t("nav.memory")}</h1>
      <p>{t("memory.intro")}</p>
      {loadState === "loading" && <p className="empty-state" role="status">{t("common.loading")}</p>}
      {loadState === "error" && (
        <div className="empty-state empty-state--error">
          <p>{t("common.somethingWentWrong")}</p>
          <button type="button" onClick={() => { setLoadState("loading"); void load(); }}>{t("common.retry")}</button>
        </div>
      )}
      {loadState === "loaded" && (
        <>
          <form className="panel-form" onSubmit={(event) => void add(event)}>
            <label>
              {t("memory.addLabel")}
              <input value={draft} maxLength={500} onChange={(event) => setDraft(event.target.value)} />
            </label>
            <label>
              {t("memory.kind")}
              <select value={category} onChange={(event) => setCategory(event.target.value as MemoryCategory)}>
                {ADDABLE.map((option) => <option key={option} value={option}>{t(`memory.category.${option}`)}</option>)}
              </select>
            </label>
            <button type="submit" disabled={isSaving || !draft.trim()}>{t("common.save")}</button>
          </form>
          <h2>{t("memory.knownTitle")}</h2>
          {list(known, t("memory.knownEmpty"))}
          <h2>{t("memory.inferredTitle")}</h2>
          <p className="panel-note">{t("memory.inferredNote")}</p>
          {list(inferred, t("memory.inferredEmpty"))}
        </>
      )}
    </main>
  );
}
