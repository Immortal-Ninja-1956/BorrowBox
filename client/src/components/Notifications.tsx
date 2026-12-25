import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface Message {
  id: number;
  content: ReactNode;
  duration: number;
  error?: boolean;
}

function Notification({
  message,
  dismiss,
}: {
  message: Message;
  dismiss: (id: number) => void;
}) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => dismiss(message.id), message.duration);
    return () => clearTimeout(timer);
  }, [message, dismiss, paused]);

  return (
    <div
      role={message.error ? "alert" : "status"}
      className="pointer-events-auto"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {message.content}
    </div>
  );
}

function useMessages() {
  const [messages, setMessages] = useState<Message[]>([]);
  // Each sender closes over this provider's state. Even a late mutation
  // callback cannot enqueue anything in a replacement session.
  const toast = useMemo(() => {
    let sequence = 0;
    const add = (message: Message) => {
      setMessages(previous => [...previous.slice(-2), message]);
      return message.id;
    };
    const show = (text: string, error = false) =>
      add({
        id: ++sequence,
        duration: 4000,
        error,
        content: (
          <div className="bg-popover text-popover-foreground rounded-lg p-4 border shadow-lg text-sm break-words">
            {text}
          </div>
        ),
      });
    return {
      success: (text: string) => show(text),
      error: (text: string) => show(text, true),
      custom(render: (id: number) => ReactNode, options: { duration: number }) {
        const id = ++sequence;
        return add({ id, content: render(id), ...options });
      },
      dismiss(id: number) {
        setMessages(previous => previous.filter(message => message.id !== id));
      },
    };
  }, []);
  return { messages, toast };
}

function missingProvider(): never {
  throw new Error("Missing session notifications provider");
}

const Notifications = createContext<ReturnType<typeof useMessages>["toast"]>({
  success: missingProvider,
  error: missingProvider,
  custom: missingProvider,
  dismiss: missingProvider,
});

export function useToast() {
  return useContext(Notifications);
}

export function SessionNotifications({ children }: { children: ReactNode }) {
  const { messages, toast } = useMessages();
  return (
    <Notifications.Provider value={toast}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[100] grid gap-2 w-96 max-w-[calc(100%-2rem)]">
        {messages.map(message => (
          <Notification
            key={message.id}
            message={message}
            dismiss={toast.dismiss}
          />
        ))}
      </div>
    </Notifications.Provider>
  );
}
