# Notepad Agent Inbox

## Design and ownership

The Plannotator Inbox reference shows a project/agent sidebar, grouped
conversations, a full message timeline, inline question cards with visual
choices, attachment tiles, and a footer with Reply and an open-question
navigator. Human Review reuses its own workspace, theme tokens, artifact
viewer, TanStack reviewer, admission queue, and durable Send/Poll/Ack
handoff. No second server, database, or agent dispatcher is introduced.

The **Agent Inbox** is separate from the existing Notepad backlog and Issue
Inbox. It contains only admitted agent messages. An approved conversation
does not create a duplicate note; approval of a message is not an answer
to its question. The widget remains a submission-review surface.

## Implementation plan

1. Define the bounded structured message/question contract, stable request
   identity, registered project-owned attachments, and replacement references.
2. Route messages through the existing admission queue, including regeneration
   through the submitting project's existing handoff.
3. Derive thread grouping and open questions from published messages and
   durable response events. Atomically persist answers, skips, re-asks and
   replies with their existing handoffs; keep operation IDs idempotent.
4. Extend the existing Notepad shell with grouped list, project/agent search,
   conversation detail, choice previews, artifact tiles, and footer navigator.
5. Exercise the real API, CLI, polling, persistence, scoped artifacts, and
   browser DOM interactions with isolated fixtures.

## Agent contract

Schema: `src/notepad/conversations/message.schema.json`. Submit with the
existing Human Review CLI. Use a stable caller-generated requestId for each
new message. Repeat the same request on uncertain delivery; do not invent
another request ID to retry. The agent label is presentation metadata, not
authenticated identity.

Register the existing local prototype or image first using
`human-review notes attach /absolute/path/to/prototype.html --scope /actual/repo`.
Use the returned artifact ID in the message. Images are optional and must
be registered in the same project. HTML and documents open in the existing
artifact viewer; HTML previews remain inert.

Example message file (replace the example IDs with actual values):

```json
{
  "requestId": "reader-design-1",
  "agent": "Codex",
  "title": "Reader design",
  "text": "Requested: choose the reader design. Remaining: approval. Next: select an option. Evidence: registered prototypes.",
  "questions": [
    {
      "id": "reader",
      "kind": "single",
      "prompt": "Which reader should guide the production design?",
      "options": [
        {"id": "feed", "label": "Feed", "description": "Read full posts in order."},
        {"id": "index", "label": "Index", "description": "Select titles alongside a preview."},
        {"id": "focus", "label": "Focus", "description": "Read individual posts deliberately."}
      ]
    }
  ]
}
```

```sh
human-review notes message message.json --scope /actual/repo
human-review notes submissions --scope /actual/repo
human-review notes conversations --scope /actual/repo
```

An approved first message returns a thread ID. Use it as threadId on
subsequent messages with new requestIds. To regenerate an unapproved
message, use `notes revise-message <submission-id> <revision> message.json`
with the original requestId and agent. The reviewer never authors the
replacement. For a human re-ask of an approved question, submit a new
message in the same thread with a question containing
`replaces: { "messageId": "...", "questionId": "..." }`.
The previous question remains open until the replacement passes review.

Question kinds: single, multiple, text. Option IDs and question IDs must be
unique within their respective lists. Each message is bounded to 30 KB of
normalized JSON. A message can contain up to eight questions and sixteen
attachments. Optional image artifactId values on options enable inline
previews. Decisions must be materially necessary for user-requested work,
not routine status, passing checks, or speculative approvals.

## Human workflow

Open **Agent Inbox** in Notepad. Waiting on you includes threads with open
questions; New since you looked contains unread threads without open
questions; Quiet contains read threads with no outstanding questions.
Group headers collapse; search and filters narrow the list. Recent agent
threads and project filters are in the existing sidebar.

Select a thread, inspect the decision cards and registered artifacts, then
send a choice or written answer. Other clears the selection; Add note
preserves it. Skip is explicit and delivered. Reply sends free-form
feedback. Q opens the question navigator, R opens Reply, Ctrl/Cmd+K focuses
conversation search while this view is active. Each navigator row jumps
to its real card; Re-ask sends a request to the project agent. All actions
use the same durable handoff consumed by notes inbox/poll and notes ack.
Delivery state is visible in the timeline. Acknowledgment is receipt only,
not completion.

## Boundaries

Delivery remains project-scoped, not a guaranteed exact live agent session.
Conversation history remains separate from notes and is protected from
notebook deletion; an explicit conversation archive/deletion workflow has
not been added. Attachments are existing file references, not immutable
copies. No cross-machine agent launch, Plannotator sync, or background
notification expansion is introduced. The UI uses existing Notepad CSS
tokens and native form semantics; no new UI framework is installed.
