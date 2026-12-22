# PDF E-Rechnung

Technical foundation for an application that processes and eventually creates ZUGFeRD / Factur-X invoices.

## Current structure

```text
apps/web
packages/invoice-core
packages/pdf-core
packages/invoice-extraction
packages/api-contract
packages/zugferd-adapter
packages/einvoice-service
apps/api-azure
```

## Portability model

```text
Application Core
      │
      ▼
Cloud Abstraction Layer
      │
  ┌───┴────┐
  │        │
Azure   future AWS /
        Workers / other
```

`@app/einvoice-service` owns the ZUGFeRD use case and depends only on the small
`CloudPlatform` interface (logger and clock). `apps/api-azure` is the first
deployment adapter; Azure Functions and its HTTP types stay in that app. The
Factur-X library is isolated in `@app/zugferd-adapter`. Replacing Azure later
means implementing a new platform adapter, not changing invoice generation.

Generation is stateless: a verified invoice and source PDF enter memory, and a
PDF with embedded EN 16931 XML is returned. The embedded XML is validated and
checked after embedding; the PDF container itself is not independently checked
for PDF/A conformance, and arbitrary input PDFs are not converted to PDF/A.
The Flex Consumption Terraform config uses
512 MB instances and configures no Always Ready instances. Its storage account
is limited to Functions deployment/runtime infrastructure, not invoice data;
generated invoice documents are never persisted.

**Payment limitation:** the XML currently uses the gross total as the amount
due. Prepayments, payment rounding and other adjustments are not supported or
reliably detected, and export is not blocked when the printed payable differs.
Do not export an invoice unless its unconditional amount due has been checked
against the gross total.

The same multipart endpoint also runs as a plain Node HTTP server, without Azure
Functions Core Tools or Azure resources. Start `pnpm dev:api` in one terminal
and `pnpm dev` in another. The API listens on `http://localhost:7071` by
default; Vite proxies `/api` to it. Set `PORT` to override the API port, or set
`VITE_EINVOICE_API_BASE_URL` to use a different API origin.

## Desktop app

The Tauri desktop wrapper serves the same web app and starts a private bundled
Bun sidecar for each export, communicating through Tauri IPC and process pipes.
Desktop exports do not use the HTTP server or port 7071. Bun compiles the backend
and runtime into a target-specific executable, including for cross-compilation;
the build also packages the XML validation schemas. Bun and Rust are required.

```bash
pnpm desktop       # development
pnpm desktop:build # release bundle
```

Press F12 in the desktop app to open WebView DevTools.

## Azure infrastructure with Terraform / OpenTofu

The Azure app infrastructure lives in `apps/api-azure/infra/terraform`. It uses
the AzureRM Flex Consumption resource (`azurerm_function_app_flex_consumption`)
and remains compatible with OpenTofu. To initialize remote state, first create
a dedicated state storage account/container outside this stack, then copy
`backend.tf.example` to `backend.hcl` and initialize with:

```bash
cd apps/api-azure/infra/terraform
cp backend.tf.example backend.hcl
tofu init -backend-config=backend.hcl
cp terraform.tfvars.example terraform.tfvars
tofu plan
```

Keep state storage separate from this stack's runtime/deployment storage so
state initialization does not depend on resources managed by that same state.
Use Azure authentication supported by the AzureRM provider (for example Azure
CLI locally or workload identity in CI); backend state access uses Entra ID
(`use_azuread_auth = true`), no account keys in backend config.
Terraform CLI can use the same `terraform` commands in place of `tofu`.

The API project uses the Azure Functions Core Tools v4 programming model and
the official Node.js v4 registration API. Scaffold/runtime commands:

```bash
cd apps/api-azure
func init . --worker-runtime node --language typescript
func new --template "HTTP trigger" --name GenerateEInvoice
```

`func init`/`func new` are the supported CLI scaffolding commands. The checked-in
app uses that model's code registration and does not include generated per-
function `function.json` files.

Set `VITE_EINVOICE_API_BASE_URL` to the API origin for the web client.
The endpoint is `POST /api/einvoices/generate` using multipart fields `pdf` and
`invoice`; successful responses are `application/pdf`.

## Development

```bash
pnpm install
pnpm dev
pnpm build
pnpm check
```
