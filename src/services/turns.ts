export async function saveTurn(
  db: D1Database,
  turn: { chatId: string; message: string; role: string; initialState: unknown; finalState: unknown; reply: string },
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO turns (chat_id, message, role, initial_state, final_state, reply, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      turn.chatId,
      turn.message,
      turn.role,
      JSON.stringify(turn.initialState),
      JSON.stringify(turn.finalState),
      turn.reply,
      Date.now(),
    )
    .run();
}
