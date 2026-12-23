import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmButton } from "../../app/ConfirmButton";
import { conversationsApi } from "../../services/domainApi";
import type { Conversation, Message } from "../../types/domain";
import { ReportMessage } from "./ReportMessage";

type LoadState = "loading" | "loaded" | "error";

/**
 * Text chat with RAM Core, plus past conversations. The phone-call experience
 * is CallScreen.tsx: typing and talking are different modes people choose on
 * purpose, so they stay separate screens over the same backend pipeline.
 */
export function TalkScreen() {
  const { t, i18n } = useTranslation();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // A slow answer for a conversation the user has left must not land in the new one.
  const currentRef = useRef<string | null>(null);

  const open = useCallback(async (id: string) => {
    currentRef.current = id;
    setCurrentId(id);
    const history = await conversationsApi.listMessages(id);
    if (currentRef.current === id) setMessages(history);
  }, []);

  const init = useCallback(async () => {
    try {
      let existing = await conversationsApi.list();
      if (existing.length === 0) existing = [await conversationsApi.create()];
      setConversations(existing);
      await open(existing[0].id);
      setLoadState("loaded");
    } catch {
      setLoadState("error");
    }
  }, [open]);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, isSending]);

  async function startNew() {
    const created = await conversationsApi.create();
    setConversations((list) => [created, ...list]);
    currentRef.current = created.id;
    setCurrentId(created.id);
    setMessages([]);
  }

  async function removeCurrent() {
    if (!currentId) return;
    await conversationsApi.remove(currentId);
    setLoadState("loading");
    await init();
  }

  async function handleSend(event: FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || !currentId) return;
    const sentTo = currentId;
    setDraft("");
    setSendFailed(false);
    setIsSending(true);

    // Show the user's line at once; the backend stores it first regardless.
    const optimisticId = `optimistic-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: optimisticId, role: "user", content, is_fallback: false, created_at: new Date().toISOString() },
    ]);
    try {
      const exchange = await conversationsApi.sendMessage(sentTo, content);
      if (currentRef.current !== sentTo) return;
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticId),
        exchange.user_message,
        exchange.assistant_message,
      ]);
    } catch {
      if (currentRef.current !== sentTo) return;
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setDraft(content); // give the text back so nothing is lost
      setSendFailed(true);
    } finally {
      setIsSending(false);
    }
  }

  const label = (conversation: Conversation) =>
    `${conversation.title ?? t("nav.chat")} · ${new Date(conversation.last_message_at ?? conversation.created_at).toLocaleDateString(i18n.language)}`;

  return (
    <main className="talk-screen">
      <h1>{t("home.talkToRam")}</h1>

      {loadState === "loading" && <p className="empty-state" role="status">{t("common.loading")}</p>}
      {loadState === "error" && (
        <div className="empty-state empty-state--error">
          <p>{t("common.somethingWentWrong")}</p>
          <button type="button" onClick={() => { setLoadState("loading"); void init(); }}>{t("common.retry")}</button>
        </div>
      )}

      {loadState === "loaded" && (
        <>
          <div className="talk-screen__bar">
            <select
              aria-label={t("talk.history")}
              value={currentId ?? ""}
              onChange={(event) => void open(event.target.value)}
            >
              {conversations.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
            </select>
            <button type="button" className="button-small" onClick={() => void startNew()}>{t("talk.new")}</button>
            <ConfirmButton label={t("common.delete")} onConfirm={removeCurrent} />
          </div>

          <div className="talk-screen__messages" ref={scrollRef} aria-live="polite">
            {messages.length === 0 && <p className="empty-state">{t("talk.sayToStart")}</p>}
            {messages.map((message) => (
              <div
                key={message.id}
                className={`talk-bubble talk-bubble--${message.role} ${message.is_fallback ? "talk-bubble--fallback" : ""}`}
              >
                {message.content}
                {message.role === "assistant" && !message.is_fallback && <ReportMessage messageId={message.id} />}
              </div>
            ))}
            {isSending && <p className="talk-screen__thinking">{t("call.thinking")}</p>}
          </div>
          <p className="panel-note">{t("talk.aiNote")}</p>
          {sendFailed && <p role="alert" className="field-error">{t("talk.sendFailed")}</p>}

          <form onSubmit={(event) => void handleSend(event)} className="talk-screen__composer">
            <input
              type="text"
              value={draft}
              maxLength={8000}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t("talk.composerPlaceholder")}
              aria-label={t("talk.composerPlaceholder")}
              disabled={isSending}
            />
            <button type="submit" disabled={isSending || !draft.trim()}>{t("talk.send")}</button>
          </form>
        </>
      )}
    </main>
  );
}
