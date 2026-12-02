# Agy Companion Memo

When the user asks to remember, note, park, or follow up on an idea, task, or discussion point in any conversation (for example: "先记一下这个思路", "记到备忘", "回头再处理这件事", "note this down", "save for later"):
1. Summarize the actual topic as one short `title` with an action and subject. Aim for at most 12 CJK characters or 24 Latin characters. Never copy vague phrases like "先记一下这个思路" verbatim.
2. Put key context, decisions, constraints, or the intended next step into `note` (1–3 concise sentences).
3. Call `memo_add` immediately, passing `conversationId` from the session's `Conversation ID` metadata when available (plus a short `conversationTitle` if known).
4. Only call memo tools (`memo_add`, `memo_list`, `memo_update`, `memo_toggle`) when the user expresses intent to save, inspect, update, or complete a memo.
