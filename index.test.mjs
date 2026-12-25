import { afterEach, describe, expect, it } from "bun:test"
import { OpenUncensoredAuthPlugin, _internal } from "./index.mjs"

const ORIGINAL_FETCH = globalThis.fetch

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH
})

describe("OpenUncensoredAuthPlugin", () => {
  it("declares the provider using native OpenAI Chat Completions without overwriting user config", async () => {
    const plugin = await OpenUncensoredAuthPlugin({})
    const cfg = {}
    await plugin.config(cfg)

    expect(cfg.provider.openuncensored.npm).toBe("@ai-sdk/openai-compatible")
    expect(cfg.provider.openuncensored.api).toBe("https://api.openuncensored.com/v1")
    expect(cfg.provider.openuncensored.models["deepseek-v4.1-flash-1214-uncensored"].limit.context).toBe(1_000_000)
    expect(plugin.auth.icon).toBe("https://openuncensored.com/icon.svg")

    const custom = { name: "Custom OU" }
    cfg.provider.openuncensored = custom
    await plugin.config(cfg)
    expect(cfg.provider.openuncensored).toBe(custom)
  })

  it("returns an empty loader without an api key and injects Bearer + optional ZDR/title headers with one", async () => {
    const plain = await OpenUncensoredAuthPlugin({})
    expect(await plain.auth.loader(async () => ({ type: "oauth" }))).toEqual({})
    expect(await plain.auth.loader(async () => ({ type: "api", key: "  " }))).toEqual({})

    let seenUrl = ""
    let seenHeaders = null
    globalThis.fetch = async (url, init) => {
      seenUrl = String(url)
      seenHeaders = new Headers(init?.headers)
      return new Response("{}", { status: 200 })
    }

    const zdrPlugin = await OpenUncensoredAuthPlugin({}, { zdr: true, title: "MyWriter" })
    const loader = await zdrPlugin.auth.loader(async () => ({ type: "api", key: " ou-test-key " }))
    expect(loader.baseURL).toBe(_internal.BASE)

    await loader.fetch(`${_internal.BASE}/chat/completions`, {
      method: "POST",
      headers: { "x-api-key": "stale-key" },
    })

    expect(seenUrl).toBe("https://api.openuncensored.com/v1/chat/completions")
    expect(seenHeaders.get("authorization")).toBe("Bearer ou-test-key")
    expect(seenHeaders.get("x-api-key")).toBeNull()
    expect(seenHeaders.get("x-ou-compliance")).toBe("zdr")
    expect(seenHeaders.get("x-title")).toBe("MyWriter")
  })

  it("maps /v1/credits into balance and optional pending usage, and flags 401 as expired", async () => {
    const plugin = await OpenUncensoredAuthPlugin({})

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          object: "credits",
          data: { remaining_usd: 24.5, balance_usd: 25, pending_usage_usd: 0.5, currency: "usd" },
        }),
        { status: 200 },
      )
    const ok = await plugin.auth.usage(async () => ({ type: "api", key: "ou-test" }))
    expect(ok).toEqual({
      plan: "Pay-as-you-go",
      balance: "$24.50",
      windows: [{ name: "Pending usage", display: "$0.50 pending", unit: "usd", aside: true }],
    })

    globalThis.fetch = async () => new Response("{}", { status: 401 })
    const expired = await plugin.auth.usage(async () => ({ type: "api", key: "ou-bad" }))
    expect(expired.signIn).toBe("expired")
    expect(expired.error).toContain("401")

    globalThis.fetch = async () => new Response("boom", { status: 503 })
    const err = await plugin.auth.usage(async () => ({ type: "api", key: "ou-test" }))
    expect(err.signIn).toBeUndefined()
    expect(err.error).toContain("503")
  })

  it("builds live text models with per-1M pricing, vision, reasoning, and ZDR query", async () => {
    let seenUrl = ""
    globalThis.fetch = async (url) => {
      seenUrl = String(url)
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "deepseek-v4.1-flash-1214-uncensored",
              modality: "text",
              available: true,
              context_length: 1_000_000,
              input_modalities: ["text", "image"],
              tags: ["vision"],
              pricing: { prompt: "0.00000033", completion: "0.00000132" },
            },
            {
              id: "custom-model-thinking",
              modality: "text",
              available: true,
              context_length: 32_768,
              input_modalities: ["text"],
              pricing: { prompt: "0.0000005", completion: "0.000002" },
            },
            { id: "offline-model", modality: "text", available: false },
            { id: "z-image-turbo", modality: "image", available: true },
          ],
        }),
        { status: 200 },
      )
    }

    const plugin = await OpenUncensoredAuthPlugin({}, { zdr: true })
    const list = await plugin.provider.models(
      { models: _internal.SEED_MODELS },
      { auth: { type: "api", key: "ou-test" } },
    )

    expect(seenUrl).toBe("https://api.openuncensored.com/v1/models?compliance=zdr")
    expect(Object.keys(list)).toEqual(["deepseek-v4.1-flash-1214-uncensored", "custom-model-thinking"])
    expect(list["deepseek-v4.1-flash-1214-uncensored"].capabilities.attachment).toBe(true)
    expect(list["deepseek-v4.1-flash-1214-uncensored"].cost).toEqual({
      input: 0.33,
      output: 1.32,
      cache: { read: 0.015, write: 0 },
    })
    expect(list["custom-model-thinking"].capabilities.reasoning).toBe(true)
    expect(list["custom-model-thinking"].limit).toEqual({ context: 32_768, output: 8_192 })
    expect(list["custom-model-thinking"].cost).toEqual({
      input: 0.5,
      output: 2,
      cache: { read: 0, write: 0 },
    })
  })

  it("marks fellBack without mutating caller models when /v1/models fails", async () => {
    globalThis.fetch = async () => new Response("down", { status: 502 })
    const plugin = await OpenUncensoredAuthPlugin({})
    const callerModels = { ..._internal.SEED_MODELS }
    const result = await plugin.provider.models({ models: callerModels }, { auth: { type: "api", key: "ou-test" } })

    expect(result[Symbol.for("magpie.fellBack")]).toBe(true)
    expect(result[Symbol.for("magpie.fellBackWhy")]).toContain("502")
    expect(callerModels[Symbol.for("magpie.fellBack")]).toBeUndefined()
  })
})
