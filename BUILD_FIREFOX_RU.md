# Сборка Firefox-версии

В PowerShell, открытом в корне проекта:

```powershell
$env:Path = "C:\Program Files\Git\bin;$env:Path"

pnpm install --frozen-lockfile
pnpm build:firefox
```

В этой версии:

- Node.js lifecycle-скриптам автоматически задан heap 4096 МБ через `.npmrc`;
- `turbo build` выполняется последовательно (`--concurrency=1`), чтобы не падать по памяти;
- готовый временно устанавливаемый Firefox-проект появляется в `dist`;
- для установки откройте `about:debugging#/runtime/this-firefox` и выберите `dist/manifest.json`.

Прокси запускается отдельно:

```powershell
npx -y @srbhptl39/mcp-superassistant-proxy@latest --config "C:\1c\mcp\mcp_superassistant\config.json" --outputTransport streamableHttp
```

Расширение по умолчанию подключается к `http://localhost:3006/mcp` через Streamable HTTP.
