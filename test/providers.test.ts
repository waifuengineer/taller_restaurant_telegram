import { ChatDeepSeek } from "@langchain/deepseek";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiKeyFor, createModel, providerOf } from "../src/brain/model";
import { createTranscriber, downloadTelegramFile } from "../src/speech";
import { env } from "./helpers";

afterEach(() => vi.restoreAllMocks());

const withKeys = (extra: Record<string, string>) =>
  ({ ...env, DEEPSEEK_API_KEY: "ds-key", OPENAI_API_KEY: "oa-key", GEMINI_API_KEY: "gm-key", ...extra }) as typeof env;

describe("modelo de texto", () => {
  it("el prefijo elige el proveedor", () => {
    expect(providerOf("deepseek-flash")).toBe("deepseek");
    expect(providerOf("gpt-5.4-mini")).toBe("openai");
    expect(providerOf("gemini-3.8-flash")).toBe("gemini");
    expect(() => providerOf("claude-x")).toThrow(/deepseek-, gpt- o gemini-/);
  });

  it("crea el cliente del proveedor con el modelo pedido", () => {
    const ds = createModel(withKeys({ TEXT_MODEL: "deepseek-flash" })) as any;
    expect(ds).toBeInstanceOf(ChatDeepSeek);
    expect(ds.model).toBe("deepseek-flash");

    const gpt = createModel(withKeys({ TEXT_MODEL: "gpt-5.4-mini" })) as any;
    expect(gpt).toBeInstanceOf(ChatOpenAI);
    expect(gpt.model).toBe("gpt-5.4-mini");

    const gemini = createModel(withKeys({ TEXT_MODEL: "gemini-3.8-flash" })) as any;
    expect(gemini).toBeInstanceOf(ChatGoogleGenerativeAI);
    expect(gemini.model).toBe("gemini-3.8-flash");
  });

  it("por default usa deepseek-flash", () => {
    const model = createModel(withKeys({ TEXT_MODEL: "" })) as any;
    expect(model.model).toBe("deepseek-flash");
  });

  it("si falta la llave del proveedor elegido, el error dice cuál poner", () => {
    expect(() => createModel({ ...env, TEXT_MODEL: "gpt-5.4-mini" })).toThrow(/Falta OPENAI_API_KEY/);
    expect(() => apiKeyFor({ ...env }, "gemini")).toThrow(/Falta GEMINI_API_KEY/);
  });
});

describe("voz a texto", () => {
  const audio = new Uint8Array([79, 103, 103, 83, 1, 2, 3]).buffer; // "OggS…"

  it("gpt-transcribe manda el audio a /v1/audio/transcriptions", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      expect(String(input)).toBe("https://api.openai.com/v1/audio/transcriptions");
      expect(new Headers(init!.headers).get("Authorization")).toBe("Bearer oa-key");
      const form = init!.body as FormData;
      expect(form.get("model")).toBe("gpt-transcribe");
      const file = form.get("file") as File;
      expect(file.type).toBe("audio/ogg");
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array(audio));
      return Response.json({ text: " mesa dos, dos de pastor y un refresco " });
    });
    const transcribe = createTranscriber(withKeys({ STT_MODEL: "gpt-transcribe" }));
    expect(await transcribe(audio)).toBe("mesa dos, dos de pastor y un refresco");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("gemini manda el audio en línea a la Interactions API y junta el texto", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      expect(String(input)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
      expect(new Headers(init!.headers).get("x-goog-api-key")).toBe("gm-key");
      const body = JSON.parse(String(init!.body));
      expect(body.model).toBe("gemini-3.8-flash");
      expect(body.input[1]).toEqual({ type: "audio", data: btoa("OggS\x01\x02\x03"), mime_type: "audio/ogg" });
      return Response.json({
        steps: [
          { type: "user_input", content: [{ type: "text", text: "ignorar" }] },
          { type: "model_output", content: [{ type: "text", text: "mesa dos, dos de pastor" }] },
        ],
      });
    });
    const transcribe = createTranscriber(withKeys({ STT_MODEL: "gemini-3.8-flash" }));
    expect(await transcribe(audio)).toBe("mesa dos, dos de pastor");
  });

  it("si el proveedor responde con error, la transcripción truena", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("cuota agotada", { status: 429 }));
    const transcribe = createTranscriber(withKeys({ STT_MODEL: "gpt-transcribe" }));
    await expect(transcribe(audio)).rejects.toThrow(/429/);
  });

  it("DeepSeek no sirve para voz y falta de llave se avisa", () => {
    expect(() => createTranscriber(withKeys({ STT_MODEL: "deepseek-flash" }))).toThrow(/no transcribe audio/);
    expect(() => createTranscriber({ ...env, STT_MODEL: "gemini-3.8-flash" })).toThrow(/Falta GEMINI_API_KEY/);
  });

  it("baja la nota de voz de Telegram con getFile", async () => {
    const urls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      urls.push(String(input));
      if (urls.length === 1) return Response.json({ ok: true, result: { file_path: "voice/file_7.oga" } });
      return new Response(audio);
    });
    const bytes = await downloadTelegramFile("123:abc", "FILE-ID");
    expect(urls).toEqual([
      "https://api.telegram.org/bot123:abc/getFile?file_id=FILE-ID",
      "https://api.telegram.org/file/bot123:abc/voice/file_7.oga",
    ]);
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array(audio));
  });
});
