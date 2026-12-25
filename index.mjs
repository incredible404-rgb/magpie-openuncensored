const PROVIDER = "openuncensored"
const NAME = "OpenUncensored"
const BASE = "https://api.openuncensored.com/v1"
const ICON_URL = "https://openuncensored.com/icon.svg"
const OPENAI_COMPAT = "@ai-sdk/openai-compatible"
const REQUEST_TIMEOUT_MS = 15_000
const DEFAULT_CONTEXT = 128_000
const LARGE_OUTPUT = 32_768
const SMALL_OUTPUT = 8_192

const SEED_MODELS = {
  "deepseek-v4.1-flash-1214-uncensored": {
    id: "deepseek-v4.1-flash-1214-uncensored",
    name: "DeepSeek V4.1 Flash 1214 Uncensored",
    limit: { context: 1_000_000, output: LARGE_OUTPUT },
    reasoning: false,
    tool_call: true,
    modalities: { input: ["text", "image"] },
    cost: { input: 0.33, output: 1.32, cache_read: 0.015 },
  },
  "deepseek-v4.1-flash-1214-uncensored-thinking": {
    id: "deepseek-v4.1-flash-1214-uncensored-thinking",
    name: "DeepSeek V4.1 Flash 1214 Uncensored Thinking",
    limit: { context: 1_000_000, output: LARGE_OUTPUT },
    reasoning: true,
    tool_call: true,
    modalities: { input: ["text", "image"] },
    cost: { input: 0.33, output: 1.32, cache_read: 0.015 },
  },
  "glm-5.3-flash-uncensored": {
    id: "glm-5.3-flash-uncensored",
    name: "GLM 5.3 Flash Uncensored",
    limit: { context: 1_000_000, output: LARGE_OUTPUT },
    reasoning: false,
    tool_call: true,
    modalities: { input: ["text"] },
    cost: { input: 0.11, output: 0.45, cache_read: 0.045 },
  },
  "kimi-k3.1-pro-uncensored": {
    id: "kimi-k3.1-pro-uncensored",
    name: "Kimi K3.1 Pro Uncensored",
    limit: { context: 1_000_000, output: LARGE_OUTPUT },
    reasoning: false,
    tool_call: true,
    modalities: { input: ["text"] },
    cost: { input: 2.25, output: 4.5 },
  },
}

const FELL_BACK = Symbol.for("magpie.fellBack")
const FELL_BACK_WHY = Symbol.for("magpie.fellBackWhy")

function apiKeyOf(auth) {
  if (auth?.type !== "api") return ""
  const key = typeof auth.key === "string" ? auth.key.trim() : ""
  return key
}

function toPerMillion(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return undefined
  return Number((n * 1_000_000).toFixed(6))
}

function formatUsd(amount) {
  const n = Number(amount)
  if (!Number.isFinite(n)) return ""
  return n < 0 ? `-$${Math.abs(n).toFixed(2)}` : `$${n.toFixed(2)}`
}

function humanizeModelId(id) {
  return id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase()
      if (lower === "deepseek") return "DeepSeek"
      if (lower === "glm" || lower === "rp" || lower === "tee" || lower === "ai") return lower.toUpperCase()
      if (lower === "qwen") return "Qwen"
      if (/^[a-z]\d+b$/i.test(part) || /^\d+b$/i.test(part) || /^a\d+b$/i.test(part)) return part.toUpperCase()
      if (/^v\d/i.test(part)) return `V${part.slice(1)}`
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(" ")
}

function outputLimitFor(contextLength) {
  return contextLength >= 65_536 ? LARGE_OUTPUT : SMALL_OUTPUT
}

function buildModelsMap(payload, fallbackModels = {}) {
  const rows = Array.isArray(payload?.data) ? payload.data : null
  if (!rows) return null

  const out = {}
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id.trim()) continue
    if (row.available === false) continue
    if (typeof row.modality === "string" && row.modality && row.modality !== "text") continue

    const id = row.id.trim()
    const seed = fallbackModels[id] ?? SEED_MODELS[id]
    const context =
      typeof row.context_length === "number" && Number.isFinite(row.context_length) && row.context_length > 0
        ? Math.trunc(row.context_length)
        : (seed?.limit?.context ?? DEFAULT_CONTEXT)
    const output = seed?.limit?.output ?? outputLimitFor(context)

    const inputMods = Array.isArray(row.input_modalities)
      ? row.input_modalities.filter((m) => typeof m === "string" && m.trim())
      : (seed?.modalities?.input ?? ["text"])
    const hasImage = inputMods.includes("image") || (Array.isArray(row.tags) && row.tags.includes("vision"))
    const reasoning = /(?:^|-)thinking$/i.test(id) || Boolean(seed?.reasoning)

    const inputCost = toPerMillion(row.pricing?.prompt)
    const outputCost = toPerMillion(row.pricing?.completion)
    const cacheRead = seed?.cost?.cache_read
    const hasCost = inputCost !== undefined && outputCost !== undefined

    out[id] = {
      id,
      name: seed?.name ?? (typeof row.name === "string" && row.name.trim() ? row.name.trim() : humanizeModelId(id)),
      api: { id, url: BASE, npm: OPENAI_COMPAT },
      limit: { context, output },
      capabilities: {
        reasoning,
        toolcall: true,
        attachment: hasImage,
        input: { text: true, image: hasImage },
      },
      ...(hasCost
        ? {
            cost: {
              input: inputCost,
              output: outputCost,
              cache: { read: cacheRead ?? 0, write: 0 },
            },
          }
        : {}),
    }
  }

  return Object.keys(out).length > 0 ? out : null
}

function fellBack(baseModels, why) {
  const copy = { ...(baseModels ?? SEED_MODELS) }
  copy[FELL_BACK] = true
  copy[FELL_BACK_WHY] = why
  return copy
}

function parseUsagePayload(payload) {
  const data = payload?.data
  if (!data || typeof data !== "object") {
    return { plan: "Pay-as-you-go", windows: [], error: "OpenUncensored returned an unexpected credits response." }
  }

  const remaining = Number(data.remaining_usd ?? data.balance_usd)
  if (!Number.isFinite(remaining)) {
    return { plan: "Pay-as-you-go", windows: [], error: "OpenUncensored credits response is missing remaining_usd." }
  }

  const pending = Number(data.pending_usage_usd)
  const windows =
    Number.isFinite(pending) && pending > 0
      ? [
          {
            name: "Pending usage",
            display: `${formatUsd(pending)} pending`,
            unit: "usd",
            aside: true,
          },
        ]
      : []

  return {
    plan: "Pay-as-you-go",
    balance: formatUsd(remaining),
    windows,
  }
}

export const OpenUncensoredAuthPlugin = async (_input, options = {}) => {
  const zdrOnly = options?.zdr === true
  const customTitle = typeof options?.title === "string" ? options.title.trim() : ""

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: NAME,
        npm: OPENAI_COMPAT,
        api: BASE,
        models: structuredClone(SEED_MODELS),
      }
    },

    auth: {
      provider: PROVIDER,
      icon: ICON_URL,
      maxConcurrency: 32,
      methods: [
        {
          type: "api",
          label: "OpenUncensored API key (ou-...)",
          placeholder: "ou-...",
        },
      ],

      async loader(getAuth) {
        const key = apiKeyOf(await getAuth())
        if (!key) return {}

        return {
          baseURL: BASE,
          async fetch(input, init) {
            const headers = new Headers(init?.headers)
            headers.set("authorization", `Bearer ${key}`)
            headers.delete("x-api-key")
            if (zdrOnly) headers.set("x-ou-compliance", "zdr")
            if (customTitle && !headers.has("x-title")) headers.set("x-title", customTitle)
            return fetch(input, { ...init, headers })
          },
        }
      },

      async usage(getAuth) {
        const key = apiKeyOf(await getAuth())
        if (!key) return { plan: "Pay-as-you-go", windows: [], error: "No OpenUncensored API key configured." }

        let res
        try {
          res = await fetch(`${BASE}/credits`, {
            headers: { authorization: `Bearer ${key}` },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          })
        } catch (err) {
          return {
            plan: "Pay-as-you-go",
            windows: [],
            error: `Couldn't reach OpenUncensored credits endpoint: ${err?.message ?? err}`,
          }
        }

        if (res.status === 401) {
          return {
            plan: "Pay-as-you-go",
            windows: [],
            error: "OpenUncensored rejected this API key (401). Check or replace your ou- key.",
            signIn: "expired",
          }
        }

        if (!res.ok) {
          return {
            plan: "Pay-as-you-go",
            windows: [],
            error: `OpenUncensored credits returned HTTP ${res.status}.`,
          }
        }

        let payload
        try {
          payload = await res.json()
        } catch {
          return {
            plan: "Pay-as-you-go",
            windows: [],
            error: "OpenUncensored credits returned invalid JSON.",
          }
        }

        return parseUsagePayload(payload)
      },
    },

    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        const baseModels = provider?.models && Object.keys(provider.models).length > 0 ? provider.models : SEED_MODELS
        const key = apiKeyOf(auth)
        const headers = key ? { authorization: `Bearer ${key}` } : {}
        const url = zdrOnly ? `${BASE}/models?compliance=zdr` : `${BASE}/models`

        let res
        try {
          res = await fetch(url, {
            headers,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          })
        } catch (err) {
          return fellBack(baseModels, `Couldn't reach OpenUncensored /v1/models: ${err?.message ?? err}`)
        }

        if (!res.ok) {
          return fellBack(baseModels, `OpenUncensored /v1/models returned HTTP ${res.status}.`)
        }

        let payload
        try {
          payload = await res.json()
        } catch {
          return fellBack(baseModels, "OpenUncensored /v1/models returned invalid JSON.")
        }

        const mapped = buildModelsMap(payload, baseModels)
        if (!mapped) {
          return fellBack(baseModels, "OpenUncensored /v1/models returned no available text models.")
        }
        return mapped
      },
    },
  }
}

export const _internal = {
  BASE,
  ICON_URL,
  PROVIDER,
  SEED_MODELS,
  buildModelsMap,
  formatUsd,
  humanizeModelId,
  parseUsagePayload,
  toPerMillion,
}
