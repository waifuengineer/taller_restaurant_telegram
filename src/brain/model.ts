import { ChatDeepSeek } from "@langchain/deepseek";
import type { Env, Model } from "../env";

export function createModel(env: Env): Model {
  return new ChatDeepSeek({
    apiKey: env.DEEPSEEK_API_KEY,
    model: env.BRAIN_MODEL || "deepseek-chat",
    temperature: 0,
  }) as unknown as Model;
}
