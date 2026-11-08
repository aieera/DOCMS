/** A question in the thread: plain text at the inline end, in the direction of its own script. */
export function UserMessage({ text }: { text: string }) {
  return (
    <div className="flex justify-end" data-testid="ask-msg-user">
      <p
        dir="auto"
        className="max-w-[80%] whitespace-pre-wrap rounded-[14px] bg-muted px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]"
      >
        {text}
      </p>
    </div>
  )
}
