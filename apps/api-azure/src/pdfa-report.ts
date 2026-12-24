import { z } from 'zod'
import type { PdfaValidationResult } from '@app/einvoice-service'

const validationReportSchema = z.object({
  report: z.object({
    jobs: z
      .array(
        z.object({
          validationResult: z
            .array(
              z.object({
                profileName: z.literal('PDF/A-3b validation profile'),
                jobEndStatus: z.literal('normal'),
                compliant: z.boolean(),
                details: z.object({
                failedRules: z.number().int().nonnegative(),
                failedChecks: z.number().int().nonnegative(),
                  ruleSummaries: z
                    .array(z.object({ clause: z.string().max(64) }))
                    .optional(),
                }),
              }),
            )
            .length(1),
        }),
      )
      .length(1),
    batchSummary: z.object({
      totalJobs: z.literal(1),
      outOfMemory: z.literal(0),
      veraExceptions: z.literal(0),
      failedParsingJobs: z.literal(0),
      failedEncryptedJobs: z.literal(0),
      validationSummary: z.object({
        totalJobCount: z.literal(1),
        failedJobCount: z.literal(0),
        successfulJobCount: z.literal(1),
        compliantPdfaCount: z.number().int().nonnegative(),
        nonCompliantPdfaCount: z.number().int().nonnegative(),
      }),
    }),
  }),
})

/** Treat inconsistent, partial and malformed validator output as unavailable. */
export function parsePdfaReport(
  output: string,
  exitCode: number | null,
): PdfaValidationResult {
  try {
    const parsed: unknown = JSON.parse(output)
    const result = validationReportSchema.safeParse(parsed)
    if (!result.success) return { kind: 'unavailable' }
    const { jobs, batchSummary } = result.data.report
    const validation = jobs[0]?.validationResult[0]
    if (!validation) return { kind: 'unavailable' }
    const summary = batchSummary.validationSummary
    if (
      validation.compliant &&
      exitCode === 0 &&
      validation.details.failedRules === 0 &&
      validation.details.failedChecks === 0 &&
      summary.compliantPdfaCount === 1 &&
      summary.nonCompliantPdfaCount === 0
    )
      return { kind: 'compliant' }
    if (
      !validation.compliant &&
      exitCode === 1 &&
      validation.details.failedRules > 0 &&
      validation.details.failedChecks > 0 &&
      summary.compliantPdfaCount === 0 &&
      summary.nonCompliantPdfaCount === 1
    ) {
      const clauses = (validation.details.ruleSummaries ?? [])
        .map((rule) => rule.clause)
        .filter((clause) => /^[\d.]+$/.test(clause))
        .slice(0, 10)
      return { kind: 'noncompliant', clauses: [...new Set(clauses)] }
    }
  } catch {
    // Neither malformed output nor validator errors may become a pass.
  }
  return { kind: 'unavailable' }
}
