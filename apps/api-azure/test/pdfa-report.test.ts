import { describe, expect, it } from 'vitest'
import { parsePdfaReport } from '../src/pdfa-report'

function report(compliant: boolean) {
  return {
    report: {
      jobs: [
        {
          validationResult: [
            {
              profileName: 'PDF/A-3b validation profile',
              jobEndStatus: 'normal',
              compliant,
              details: {
              failedRules: compliant ? 0 : 1,
              failedChecks: compliant ? 0 : 1,
                ruleSummaries: compliant ? [] : [{ clause: '6.2.11.4.1' }],
              },
            },
          ],
        },
      ],
      batchSummary: {
        totalJobs: 1,
        outOfMemory: 0,
        veraExceptions: 0,
        failedParsingJobs: 0,
        failedEncryptedJobs: 0,
        validationSummary: {
          totalJobCount: 1,
          failedJobCount: 0,
          successfulJobCount: 1,
          compliantPdfaCount: compliant ? 1 : 0,
          nonCompliantPdfaCount: compliant ? 0 : 1,
        },
      },
    },
  }
}

describe('veraPDF report parsing', () => {
  it('accepts a complete and consistent PDF/A-3b pass', () => {
    expect(parsePdfaReport(JSON.stringify(report(true)), 0)).toEqual({
      kind: 'compliant',
    })
  })

  it('reports noncompliance without document data', () => {
    expect(parsePdfaReport(JSON.stringify(report(false)), 1)).toEqual({
      kind: 'noncompliant',
      clauses: ['6.2.11.4.1'],
    })
  })

  it('fails closed for malformed, incomplete or contradictory reports', () => {
    const wrongProfile = report(true)
    wrongProfile.report.jobs[0].validationResult[0].profileName =
      'PDF/A-1b validation profile'
    const wrongSummary = report(true)
    wrongSummary.report.batchSummary.validationSummary.compliantPdfaCount = 0
    const wrongChecks = report(true)
    wrongChecks.report.jobs[0].validationResult[0].details.failedChecks = 1
    for (const [output, code] of [
      ['', 0],
      ['{}', 0],
      [JSON.stringify(wrongProfile), 0],
      [JSON.stringify(wrongSummary), 0],
      [JSON.stringify(wrongChecks), 0],
      [JSON.stringify(report(true)), 1],
      [JSON.stringify(report(false)), 0],
      [JSON.stringify(report(true)), null],
    ] as const) {
      expect(parsePdfaReport(output, code)).toEqual({ kind: 'unavailable' })
    }
  })
})
