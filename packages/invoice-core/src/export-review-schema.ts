import { z } from 'zod'

const amount = z.number().int().safe().nonnegative()
const source = z.object({
  page: z.number().int().positive(),
  sourceText: z.string(),
  sourceItemIds: z.array(z.string()),
  boundingBox: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    })
    .optional(),
})

export const exportReviewSchema = z.object({
  sourcePdfIdentity: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  payment: z.object({
    payableMinor: amount,
    confirmed: z.literal(true),
    binding: z.string().min(1),
    evidence: z.object({
      texts: z.array(z.string()),
      amounts: z.array(amount),
      observations: z
        .array(
          z.object({
            amountMinor: amount,
            source,
            ambiguous: z.literal(true).optional(),
          }),
        )
        .optional(),
    }),
  }),
  zeroVat: z
    .object({ confirmed: z.literal(true), binding: z.string().min(1) })
    .optional(),
})
