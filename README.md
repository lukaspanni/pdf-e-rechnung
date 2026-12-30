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
PDF with embedded EN 16931 XML is returned only after XML checks and, when
configured, an independent PDF/A-3b validation of the **final PDF**. When
PDF/A validation is enabled, it fails closed: nonconforming PDFs and validator
failures prevent export. The UI setting to skip that check is enabled by default
and persists with the other local settings. When validation is selected, the UI
downloads only a `passed` result; failed, unavailable, or disabled validation
does not produce a download. Skipped output has not been verified as PDF/A or
fully ZUGFeRD compliant and may be nonconforming, even if the PDF generator's
metadata declares a profile. Source identity, invoice and embedded XML checks
still apply. The multipart field `skipPdfaValidation`
accepts only `true` or `false` (omission means false); malformed or duplicate
values are rejected. The HTTP response reports `x-pdfa-validation` as `passed`,
`skipped`, or `disabled`. Input PDFs are not converted; use a suitable PDF/A
source. A PDF/A pass alone does not establish full ZUGFeRD conformance or
visual/XML agreement.
The web UI retains the PDF/A setting. The desktop shows it only when veraPDF is
bundled; without the validator, desktop exports skip PDF/A validation regardless
of the saved preference, without changing that preference. Skipped or disabled
downloads are labeled unchecked and warn that PDF/A and full ZUGFeRD conformance
are not established. The UI does not claim conformance for such output.
The UI refuses a success response with a missing, invalid, or unsolicited
`skipped` status; older servers without this status must be upgraded. Cross-origin
deployments must expose the `x-pdfa-validation` response header. The desktop
private protocol negotiates its status-bearing response, retaining the original
response frame for older clients; a new client will not trust an old response
without the status.
The Flex Consumption Terraform config uses
512 MB instances and configures no Always Ready instances. Its storage account
is limited to Functions deployment/runtime infrastructure, not invoice data;
the application does not persist generated invoice documents there. veraPDF
may write decoded PDF content to a private temporary directory, removed after
validation. An abrupt machine or process crash can leave restricted temporary
files behind. Protect the runtime's temporary storage and review stale
`einvoice-pdfa-*` / `einvoice-desktop-*` directories when no export is running.

For the Node HTTP server and Azure Functions, install veraPDF CLI 1.30.4 and a
Java 21 runtime, then set `EINVOICE_VERAPDF_JAR` to the absolute path of
`cli-1.30.4.jar` and `EINVOICE_JAVA_EXECUTABLE` to the Java executable. Both
must be available within the deployed environment. The PDF is passed to the
validator over a local process pipe, not sent to an external service. Each
worker allows one validation at a time, with a 60-second timeout and a 192 MiB
Java heap limit; the Azure 512 MiB configuration has not been load-tested with
this validator. On non-Windows hosts, an abruptly killed worker may leave its
validator process running; monitor and terminate stale processes after a crash.

**Release blocker:** do not use this build for real invoices. Automatic payable
detection does not establish that all payment amounts in a PDF were understood;
unrecognized wording or layout can allow an incorrect amount due to be exported.
For example, `Noch zu überweisen: 69,00 EUR` is not currently recognized as a
payable amount. Manual confirmation and the checks below do not close this gap.

**Payment limitation:** the XML uses the gross total as the amount due.
Prepayments, payment rounding and other adjustments are not modeled. The
reviewer must separately enter the unconditional amount printed as due, compare
it with the current PDF's gross, currency and payment information, and confirm
the comparison. Export requires it to equal the gross total; recognizable
contradictory payment amounts also block export. Conditional Skonto amounts are
not the unconditional amount due. This check is not a guarantee of visual/PDF
agreement: the reviewer can enter a false amount, and automatic detection is
incomplete. Do not export unsupported invoices.
Payment review metadata can include source-text excerpts and is sent to the
configured generation service with the invoice; it is not embedded in the XML.
Its change-detection binding is not an authenticity check: API callers can
fabricate a review, and the service cannot independently verify the PDF visually.
The review is bound to the exact PDF bytes by SHA-256; a missing hash or a
different PDF blocks export at the service and direct PDF-generation boundaries.
This detects accidental replacement, not a forged review. Detection looks for
explicit German payable labels and decimal amounts in extracted PDF text,
including same-line positioned fragments. It can miss other wording, scans,
fragmented or multi-line layouts and misleading context, and can report false
positives. Always compare the entire original PDF; detection is not a substitute
for review.

### Local review drafts

Review work is held in memory unless the user explicitly enables local drafts
in Settings. When enabled, the application attempts to save changes
automatically. The browser warns before navigation while a review is open; the desktop
also asks before a normal window close or update installation. Force quits,
crashes, and operating-system termination can still lose work.

The single local draft slot contains unencrypted invoice data and PDF-derived
text, potentially including personal and banking information. It is accessible
to other scripts running under the same origin and to users with access to the
browser profile. The PDF itself is not stored. A draft can be deleted in the
app; drafts older than 30 days are deleted when accessed, not by a background
timer. Clearing browser data also deletes the draft. The feature requires
available local storage and Web Locks; failures are reported and do not imply
that a snapshot was saved. Cross-tab coordination applies only to cooperating
versions of this application.

To restore, reopen the exact source PDF and explicitly choose recovery after
extraction finishes. Matching uses a hash of the PDF bytes, not its name, and
the current extraction is reconciled with the stored evidence. Payment and 0%
export confirmations must be repeated; other reviewed fields may retain their
status. Compare all values against the PDF. Hashing detects accidental file
replacement, not tampering with browser storage. Settings or extraction changes
may cause additional review items. Only one draft is stored; a draft for a
different PDF is not overwritten, and conflicts or storage errors prevent saving
and are reported. Autosave is delayed and can fail; recovery and the warnings
are safeguards, not a backup or a guarantee against data loss.

For 0% VAT the reviewer must choose and confirm the category and, for exemption
or reverse charge, its reason. Review does not establish legal correctness.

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
With `EINVOICE_INCLUDE_PDFA=true`, the build requires a JDK 21 with `jlink`; it
downloads the pinned veraPDF 1.30.4 installer and verifies its SHA-256 before
building a bundled Java runtime and validator. Otherwise, PDF/A validation and
its veraPDF/Java dependencies are omitted. For offline builds with validation
enabled, set `EINVOICE_VERAPDF_INSTALLER` to the previously downloaded installer
ZIP. First enabled build requires network access unless that file is provided.

veraPDF is distributed under MPL-2.0 or GPL-3.0-or-later; its source and
licenses are available at [veraPDF/veraPDF-apps](https://github.com/veraPDF/veraPDF-apps/tree/v1.30.4).
Third-party notices are included in the veraPDF JAR and Java runtime's `legal`
directory. The Java runtime inherits the license of the JDK used to build it.

```bash
pnpm desktop       # development
pnpm desktop:build # release bundle
```

Press F12 in the desktop app to open WebView DevTools.

The desktop release workflow is started manually with a release version and
an `include_pdfa` choice. It builds a Windows x86-64 NSIS installer,
sets the Tauri version from the input, then creates the `v<version>` tag
and GitHub release. Prerelease versions publish as GitHub prereleases; a public
prerelease is not private. Windows Authenticode signing is not configured, so
Windows may warn about or block the downloads. macOS releases and updates are
not currently supported.

### Desktop updater setup

The release workflow runs from `main` and requires a **dedicated, persistent**
Tauri updater key pair before it can build. The maintainer must:

1. On a trusted machine, run `pnpm --filter @app/desktop tauri signer generate -- -w <secure-path>/updater.key`.
   Set a strong password when prompted. Keep an offline backup of the private
   key and password; do not commit, upload as a release asset, or share them.
2. Verify that `apps/desktop/src-tauri/updater.pub` contains the exact public key
   from `<secure-path>/updater.key.pub`. In GitHub repository settings →
   Secrets and variables → Actions, create secrets
   `TAURI_SIGNING_PRIVATE_KEY` containing the complete private key file and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` containing its password.
3. Run **Desktop releases** on `main` with a new SemVer version and the desired
   `include_pdfa` setting. CI signs the NSIS installer,
   verifies it against the public key and checks its signed version before
   publishing. Confirm the release and the `updater-channel` release's
   `latest.json` asset exist. Test a real Windows upgrade.

The configured endpoint is specific to `lukaspanni/pdf-e-rechnung`; forks must
change it before distributing builds. The dedicated `updater-channel` prerelease
holds only mutable metadata, so alpha releases work without GitHub's stable-only
`releases/latest` redirect. All users of this channel receive newer stable or
prerelease versions; publish versions in increasing order. Publishing replaces
the metadata only after the signed installer is built and the release exists.
CI stages the verified installer under a predictable release filename and
creates a draft, verifies that GitHub's uploaded installer has the verified
local installer's digest and size, then publishes and checks the published asset
again. The channel uses GitHub's actual asset URL, including any filename
normalization. A failure before publication can leave a draft release; a failure
after publication but before channel upload leaves the preceding channel
metadata unchanged. Channel upload uses `--clobber`; an upload failure can leave
the channel asset unavailable. Inspect the release and repair or remove the
draft before retrying. Do not replace channel metadata without checking the
installer signature, version, and published URL.

The public key is embedded at build time. Changing or losing the private key
prevents existing clients from accepting future updates; key rotation requires a
planned migration release signed with the old key. Previously published builds
without this updater cannot update themselves. Development builds without the
release configuration silently skip the updater. Checks and downloads are
silent, with a choice shown only after a verified download. “Install now” closes
and restarts the app; “install on close” holds the update in memory until a
normal window close, then installs without restarting. Force quit, crashes or
some OS shutdown paths can bypass that handler; the next launch checks again.
If deferred installation fails, the app still closes and retries on next launch.
Users must save their work before installing or closing. Tauri update signatures
are separate from Windows Authenticode signing.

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
