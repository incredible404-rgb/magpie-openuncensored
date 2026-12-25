# magpie-openuncensored

English | [简体中文](README.md)

Unofficial [magpie](https://usemagpie.ai) and [OpenCode](https://opencode.ai) provider plugin for [OpenUncensored](https://openuncensored.com) (`https://api.openuncensored.com/v1`).

## Features

- **Prepaid API key auth**: paste your `ou-` key from [openuncensored.com/credits](https://openuncensored.com/credits) (no account required).
- **Native OpenAI Chat Completions**: uses `@ai-sdk/openai-compatible` against `https://api.openuncensored.com/v1`, matching OpenUncensored's native upstream protocol and avoiding double translation through Responses/Messages adapters.
- **Live catalog & pricing**: queries `GET /v1/models` for available text models, context windows, vision support, reasoning (`*-thinking`), and per-1M token input/output prices (falls back to seed models with `magpie.fellBack` on failure).
- **USD balance card**: implements magpie's `auth.usage` hook against `GET /v1/credits`, showing `remaining_usd` (and `pending_usage_usd` when non-zero) and flagging HTTP `401` as expired.
- **Official icon**: uses `https://openuncensored.com/icon.svg`.
- **Optional ZDR-only routing**: sends `X-OU-Compliance: zdr` and queries `/v1/models?compliance=zdr` when `zdr: true` is set in plugin options.

## Install

In magpie, open **Plugins → Discover** and install `magpie-openuncensored`, or run:

```sh
magpie plugin add github:incredible404-rgb/magpie-openuncensored
magpie plugin login openuncensored
magpie provider test openuncensored
magpie quota
```

> If you already configured a manual custom provider with id `openuncensored`, remove or rename it first so the ids do not collide.

## Optional settings (`~/.config/magpie/plugins.json`)

```json
{
  "spec": "github:incredible404-rgb/magpie-openuncensored",
  "options": {
    "zdr": true,
    "title": "my-app"
  }
}
```

- `zdr` (`boolean`, default `false`): restricts routing and `/v1/models` discovery to zero-data-retention hosts (`X-OU-Compliance: zdr`).
- `title` (`string`, optional): sets `X-Title` if the request does not already carry one.

## Notes

- Non-text models (image/video generation endpoints) are filtered out of `/v1/models`.
- Per-provider cache read prices are only populated in the live catalog for the verified seed models because `/v1/models` currently reports `pricing.prompt` and `pricing.completion` only.
- Unofficial community plugin; not affiliated with OpenUncensored or magpie.

## Development

```sh
bun test
```

## License

[MIT](LICENSE)
