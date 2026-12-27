import { useState, useRef, useEffect, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Send, Loader2, MessageSquare } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";

const QUICK_REPLIES = [
  "Is this still available?",
  "Where can we meet on campus?",
  "Is the price negotiable?",
  "I'd like to check it out.",
];

export function DealChat({
  dealId,
  otherPartyName,
  dealStatus,
}: {
  dealId: number;
  otherPartyName: string;
  dealStatus?: string;
}) {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const isTerminal = dealStatus === "PAID" || dealStatus === "CANCELLED";

  const [history, setHistory] = useState<number[]>([]);
  const before = history.at(-1);
  const utils = trpc.useUtils();
  const {
    data: messages,
    isLoading,
    isError,
    refetch,
  } = trpc.messages.getByDealId.useQuery(
    { dealId, before },
    {
      staleTime: 0,
      gcTime: 60000,
      refetchOnMount: "always",
    }
  );
  const [pollFailed, setPollFailed] = useState(false);
  // Reuse the formatter and message elements while typing in the composer.
  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }),
    []
  );
  const messageRows = useMemo(
    () =>
      messages?.map(msg => {
        const mine = msg.senderId === user?.id;
        return (
          <div
            key={msg.id}
            className={`flex flex-col ${mine ? "items-end" : "items-start"}`}
          >
            <p
              className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere] ${mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border bg-card"}`}
            >
              <span className="sr-only">{mine ? "You" : otherPartyName}: </span>
              {msg.text}
            </p>
            <time
              className="mt-1 text-xs text-muted-foreground"
              dateTime={new Date(msg.createdAt).toISOString()}
            >
              {clock.format(new Date(msg.createdAt))}
            </time>
          </div>
        );
      }),
    [messages, user?.id, otherPartyName, clock]
  );
  const [retry, setRetry] = useState(0);
  const updates = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const followLatest = useRef(true);

  // Keep one live window. A reader browsing older history can jump back
  // without retaining every earlier page or letting polls move their place.
  useEffect(() => {
    if (before || !messages || isError) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const after = messages.at(-1)?.id;
    async function poll() {
      if (document.hidden) {
        schedule();
        return;
      }
      try {
        const batch = await utils.messages.getByDealId.fetch(
          { dealId, after },
          {
            staleTime: 0,
            gcTime: 60000,
          }
        );
        if (disposed) return;
        setPollFailed(false);
        updates.current++;
        if (batch.length) {
          utils.messages.getByDealId.setData(
            { dealId, before: undefined },
            old => {
              if (old?.at(-1)?.id !== after) return old;
              return [...(old ?? []), ...batch].slice(-100);
            }
          );
        }
        schedule();
      } catch {
        if (!disposed) setPollFailed(true);
      }
    }
    function schedule() {
      timer = setTimeout(
        poll,
        isTerminal
          ? 30000
          : updates.current < 5
            ? 5000
            : updates.current < 12
              ? 10000
              : 30000
      );
    }
    if (retry && pollFailed) void poll();
    else schedule();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [messages, before, dealId, isTerminal, isError, retry, utils]);

  const sendMessage = trpc.messages.send.useMutation({
    onSuccess: (_, sent) => {
      setText(draft => (draft.trim() === sent.text ? "" : draft));
      followLatest.current = true;
      setHistory([]);
      void utils.messages.getByDealId.invalidate(
        { dealId },
        { refetchType: "active" }
      );
    },
  });

  useEffect(() => {
    const pane = scrollRef.current;
    if (pane && followLatest.current) pane.scrollTop = pane.scrollHeight;
  }, [messages]);

  function handleSend() {
    if (!text.trim() || !user || sendMessage.isPending) return;
    sendMessage.mutate({ dealId, text: text.trim() });
    input.current?.focus();
  }

  return (
    <div className="flex h-[min(36rem,90dvh)] min-w-0 flex-col overflow-hidden rounded-xl border bg-card">
      <DialogTitle className="flex items-center gap-2 border-b py-4 pl-4 pr-12 text-base">
        <MessageSquare
          aria-hidden="true"
          className="size-5 shrink-0 text-primary"
        />
        Chat with {otherPartyName}
      </DialogTitle>
      <DialogDescription className="sr-only">
        Review messages and arrange a pickup. Press Shift and Enter for a new
        line.
      </DialogDescription>
      <div className="flex flex-wrap justify-center">
        {messages && messages.length >= 50 && (
          <Button
            variant="link"
            onClick={() => {
              followLatest.current = false;
              setHistory(stack => [...stack, messages[0].id]);
            }}
          >
            Older messages
          </Button>
        )}
        {history.length > 1 && (
          <Button
            variant="link"
            onClick={() => setHistory(stack => stack.slice(0, -1))}
          >
            Newer messages
          </Button>
        )}
        {before && (
          <Button
            variant="link"
            onClick={() => {
              followLatest.current = true;
              setHistory([]);
            }}
          >
            Latest messages
          </Button>
        )}
        {((pollFailed && !before) || (isError && messages)) && (
          <Button
            variant="link"
            onClick={() => {
              if (isError) void refetch();
              else setRetry(n => n + 1);
            }}
          >
            Updates paused. Retry
          </Button>
        )}
      </div>
      <div
        role="log"
        aria-label="Conversation"
        tabIndex={0}
        className="flex-1 space-y-3 overflow-y-auto bg-muted/40 p-4 focus-visible:-outline-offset-2"
        ref={scrollRef}
        onScroll={event => {
          const pane = event.currentTarget;
          followLatest.current =
            pane.scrollHeight - pane.scrollTop - pane.clientHeight < 48;
        }}
      >
        {isLoading ? (
          <p className="text-center text-sm text-muted-foreground">
            Loading messages…
          </p>
        ) : isError && !messages ? (
          <div className="text-center text-sm">
            <p>Couldn’t load messages.</p>
            <Button variant="link" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : !messages?.length ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm">
            <MessageSquare
              className="size-8 text-muted-foreground"
              aria-hidden="true"
            />
            <p>{before ? "No earlier messages" : "No messages yet"}</p>
          </div>
        ) : (
          messageRows
        )}
      </div>
      <div className="space-y-2 border-t p-3">
        {!text && (
          <div className="flex gap-2 overflow-x-auto p-1 [@media(max-height:420px)]:hidden">
            {QUICK_REPLIES.map(reply => (
              <button
                key={reply}
                type="button"
                onClick={() => {
                  setText(reply);
                  input.current?.focus();
                }}
                className="min-h-9 shrink-0 rounded-full border px-3 text-sm hover:bg-muted"
              >
                {reply}
              </button>
            ))}
          </div>
        )}
        {sendMessage.isError && (
          <p role="alert" className="text-sm text-destructive">
            Message failed to send. Please try again.
          </p>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            ref={input}
            value={text}
            onChange={event => setText(event.target.value)}
            maxLength={2000}
            rows={1}
            placeholder="Write a message…"
            aria-label="Message"
            className="max-h-28 min-h-11 resize-none py-2.5"
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                handleSend();
              }
            }}
          />
          <Button
            type="button"
            size="icon"
            onClick={handleSend}
            disabled={!text.trim() || !user || sendMessage.isPending}
            aria-label={
              sendMessage.isPending ? "Sending message" : "Send message"
            }
          >
            {sendMessage.isPending ? (
              <Loader2 className="animate-spin" />
            ) : (
              <Send />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
