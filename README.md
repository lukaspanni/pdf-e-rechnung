# PDF E-Rechnung

A web and desktop application for reviewing PDF invoices and generating a PDF with embedded ZUGFeRD / Factur-X invoice data.

> **Not for real invoices.** Payable-amount detection is incomplete: an unrecognized amount due can allow incorrect data to be exported. Manual review does not eliminate this risk.

![Invoice review with the synthetic sample invoice](docs/images/invoice-review.png)

The app also includes a short [guided introduction](docs/images/welcome.png).

## Run locally

Install Node.js and [pnpm](https://pnpm.io/) (the repository specifies pnpm 12.30.1), then:

```bash
pnpm install
pnpm dev:api  # terminal 1: API on localhost:7071
pnpm dev      # terminal 2: web app; open the URL printed by Vite
```

The web app proxies `/api` to the local API. Set `PORT` to change the API port, or `VITE_EINVOICE_API_BASE_URL` to use another API origin. The [desktop app](docs/operations.md#desktop-app) requires Bun and Rust:

```bash
pnpm desktop
```

## Review an invoice

1. Open a PDF, for example the synthetic [`test-data/sample-invoice.pdf`](test-data/sample-invoice.pdf).
2. Compare the extracted fields and line items with the original PDF, correct them, and complete the review confirmations.
3. Generate the PDF with embedded invoice data. Review any validation warnings before using the output.

The XML uses the gross total as the amount due; prepayments, payment rounding and other adjustments are not modeled. The reviewer must compare and confirm the unconditional amount due against the PDF. Automatic detection can miss amounts and is not a substitute for review. For 0% VAT, choose and confirm the category and, where required, its reason; this does not establish legal correctness.

PDF/A validation is skipped by default in the web UI. The desktop app can validate only when veraPDF is bundled. Skipped output is unchecked and may not conform to PDF/A or ZUGFeRD. When selected, validation fails closed; even a PDF/A pass does not prove full ZUGFeRD conformance or agreement with the visual invoice. Input PDFs are not converted to PDF/A. See [validation and deployment details](docs/operations.md#portability-model).

Review data stays in memory unless local drafts are enabled in Settings. Drafts contain **unencrypted** invoice data and PDF-derived text in local browser storage, but not the PDF; they can be deleted in the app. Recovery requires the exact source PDF and renewed payment and 0% confirmations. Autosave can fail or lose work; it is not a backup. See [local review drafts](docs/operations.md#local-review-drafts) for privacy and recovery details.

## Development and releases

```bash
pnpm build
pnpm check  # dependency boundaries, typecheck, lint and tests
```

The service also runs on Azure Functions. See the [operational reference](docs/operations.md) for API and PDF/A configuration, temporary-file handling, desktop builds, updater signing and release requirements, and Azure Terraform/OpenTofu setup. Desktop releases require a persistent updater signing key; Windows installers are not Authenticode-signed.
